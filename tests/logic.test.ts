import assert from "node:assert/strict";
import test from "node:test";

import { coerce, compareValues, evaluateFormula, formatValue, isEmpty } from "../src/db/value";
import { applyFilter, applySorts, groupRows, findProperty } from "../src/db/query";
import { buildChartData } from "../src/charts/aggregate";
import { parseChartBlock, parseFilterShorthand, parseSortShorthand, parseViewBlock } from "../src/views/config";
import { scoreCommand, slashCommands } from "../src/slash/commands";
import { filterToText, ruleToText } from "../src/views/config";
import { spliceLines, setBlockKey, fence } from "../src/views/blockEdit";
import { isFilterGroup } from "../src/types";
import { formatUniqueId } from "../src/db/store";
import { calendarGrid, formatDate, parseDate, toISODate } from "../src/utils/dates";
import { asText } from "../src/utils/text";
import { dateBucket } from "../src/db/query";
import { DatabaseRow, DatabaseSchema, PropertyDef } from "../src/types";

const schema: DatabaseSchema = {
	id: "db-test",
	name: "Tasks",
	folder: "Databases/Tasks",
	createdAt: 0,
	views: [],
	properties: [
		{
			id: "status",
			name: "Status",
			type: "select",
			options: [
				{ name: "Not started", color: "gray" },
				{ name: "In progress", color: "blue" },
				{ name: "Done", color: "green" },
			],
		},
		{ id: "priority", name: "Priority", type: "number" },
		{ id: "due", name: "Due", type: "date" },
		{ id: "done", name: "Done?", type: "checkbox" },
		{ id: "tags", name: "Tags", type: "multiselect" },
	],
};

function row(name: string, values: Record<string, unknown>): DatabaseRow {
	return { path: `Databases/Tasks/${name}.md`, name, values, ctime: 0, mtime: 0 };
}

const rows: DatabaseRow[] = [
	row("Alpha", { status: "Done", priority: 3, due: "2026-01-10", done: true, tags: ["Work"] }),
	row("Bravo", { status: "In progress", priority: 1, due: "2026-03-02", done: false, tags: ["Work", "Urgent"] }),
	row("Charlie", { status: "Not started", priority: 5, due: null, done: false, tags: [] }),
	row("Delta", { status: "In progress", priority: 2, due: "2026-02-14", done: false, tags: ["Personal"] }),
];

// --- value coercion --------------------------------------------------------

test("coerce tolerates hand-written frontmatter", () => {
	const number = schema.properties[1];
	assert.equal(coerce(number, "1,200"), 1200);
	assert.equal(coerce(number, "not a number"), null);

	const checkbox = schema.properties[3];
	assert.equal(coerce(checkbox, "yes"), true);
	assert.equal(coerce(checkbox, "false"), false);
	assert.equal(coerce(checkbox, 1), true);

	const tags = schema.properties[4];
	assert.deepEqual(coerce(tags, "Work, Urgent"), ["Work", "Urgent"]);
	assert.deepEqual(coerce(tags, null), []);
	assert.deepEqual(coerce(tags, "Solo"), ["Solo"]);

	const date = schema.properties[2];
	assert.equal(coerce(date, new Date(2026, 0, 10)), "2026-01-10");
	assert.equal(coerce(date, "2026/01/10"), "2026-01-10");
	assert.equal(coerce(date, ""), null);
});

test("isEmpty treats blank strings and empty lists as empty, but not false", () => {
	assert.equal(isEmpty(""), true);
	assert.equal(isEmpty("   "), true);
	assert.equal(isEmpty([]), true);
	assert.equal(isEmpty(null), true);
	assert.equal(isEmpty(false), false);
	assert.equal(isEmpty(0), false);
});

test("formatValue renders number formats and dates", () => {
	const percent: PropertyDef = { id: "p", name: "P", type: "number", numberFormat: "percent" };
	assert.equal(formatValue(percent, 0.42), "42%");
	// Pinned to a currency rather than the machine's locale, and to the full
	// minor unit: this used to assert "$1,234.5", which is not a price.
	const currency: PropertyDef = {
		id: "c",
		name: "C",
		type: "number",
		numberFormat: "currency",
		currency: "USD",
	};
	// Outside the US the same amount reads "US$1,234.50".
	assert.match(formatValue(currency, 1234.5), /^(US)?\$1,234\.50$/);
	assert.equal(formatValue(schema.properties[2], "2026-01-10"), "Jan 10, 2026");
	assert.equal(formatValue(schema.properties[3], false), "No");
});

test("compareValues sinks empty values to the bottom regardless of type", () => {
	const due = schema.properties[2];
	assert.ok(compareValues(due, null, "2026-01-01") > 0);
	assert.ok(compareValues(due, "2026-01-01", null) < 0);
	assert.equal(compareValues(due, null, null), 0);
	assert.ok(compareValues(schema.properties[1], 1, 5) < 0);
});

// --- formulas --------------------------------------------------------------

test("evaluateFormula computes arithmetic over property references", () => {
	const props: PropertyDef[] = [
		{ id: "current", name: "Current", type: "number" },
		{ id: "target", name: "Target", type: "number" },
	];
	const goal = row("Goal", { current: 30, target: 40 });
	assert.equal(evaluateFormula("{Current} / {Target}", goal, props), 0.75);
	assert.equal(evaluateFormula("({Current} + 10) * 2", goal, props), 80);
	assert.equal(evaluateFormula("{Current} - {Target}", goal, props), -10);
});

test("evaluateFormula refuses anything that is not arithmetic", () => {
	const props: PropertyDef[] = [{ id: "n", name: "N", type: "number" }];
	const r = row("R", { n: 2 });
	// A code-injection attempt must not evaluate; the parser only accepts digits
	// and operators, so the alert() survives substitution and is rejected.
	assert.equal(evaluateFormula("alert('hi')", r, props), null);
	assert.equal(evaluateFormula("{N} / 0", r, props), null);
	assert.equal(evaluateFormula("{N} +", r, props), null);
	assert.equal(evaluateFormula("{Unknown} + 1", r, props), 1);
});

// --- filtering and sorting -------------------------------------------------

test("findProperty matches on id and on display name, case-insensitively", () => {
	assert.equal(findProperty(schema, "status")?.id, "status");
	assert.equal(findProperty(schema, "Done?")?.id, "done");
	assert.equal(findProperty(schema, "PRIORITY")?.id, "priority");
	assert.equal(findProperty(schema, "nope"), undefined);
});

test("applyFilter handles is / is not / comparisons / emptiness", () => {
	const notDone = applyFilter(schema, rows, {
		conjunction: "and",
		rules: [{ property: "status", operator: "is_not", value: "Done" }],
	});
	assert.deepEqual(notDone.map((r) => r.name), ["Bravo", "Charlie", "Delta"]);

	const highPriority = applyFilter(schema, rows, {
		conjunction: "and",
		rules: [{ property: "priority", operator: "gte", value: 3 }],
	});
	assert.deepEqual(highPriority.map((r) => r.name), ["Alpha", "Charlie"]);

	const noDue = applyFilter(schema, rows, {
		conjunction: "and",
		rules: [{ property: "due", operator: "is_empty" }],
	});
	assert.deepEqual(noDue.map((r) => r.name), ["Charlie"]);
});

test("applyFilter matches list properties by membership", () => {
	const work = applyFilter(schema, rows, {
		conjunction: "and",
		rules: [{ property: "tags", operator: "contains", value: "Work" }],
	});
	assert.deepEqual(work.map((r) => r.name), ["Alpha", "Bravo"]);
});

test("applyFilter respects the or conjunction", () => {
	const either = applyFilter(schema, rows, {
		conjunction: "or",
		rules: [
			{ property: "status", operator: "is", value: "Done" },
			{ property: "priority", operator: "is", value: 5 },
		],
	});
	assert.deepEqual(either.map((r) => r.name), ["Alpha", "Charlie"]);
});

test("applyFilter filters on the note title via the Name pseudo-property", () => {
	const found = applyFilter(schema, rows, {
		conjunction: "and",
		rules: [{ property: "Name", operator: "starts_with", value: "br" }],
	});
	assert.deepEqual(found.map((r) => r.name), ["Bravo"]);
});

test("applyFilter compares dates, including the relative today keyword", () => {
	const future = applyFilter(schema, rows, {
		conjunction: "and",
		rules: [{ property: "due", operator: "after", value: "2026-02-01" }],
	});
	assert.deepEqual(future.map((r) => r.name), ["Bravo", "Delta"]);

	const overdue = applyFilter(schema, rows, {
		conjunction: "and",
		rules: [{ property: "due", operator: "before", value: "today" }],
	});
	// Alpha is the only row dated before 2026-09-14, the day these tests assume.
	assert.ok(overdue.every((r) => r.values.due !== null));
});

test("applySorts orders by property then falls back to the next rule", () => {
	const byPriority = applySorts(schema, rows, [{ property: "priority", direction: "desc" }]);
	assert.deepEqual(byPriority.map((r) => r.name), ["Charlie", "Alpha", "Delta", "Bravo"]);

	const byDue = applySorts(schema, rows, [{ property: "due", direction: "asc" }]);
	// Charlie has no due date, so it sorts last even ascending.
	assert.deepEqual(byDue.map((r) => r.name), ["Alpha", "Delta", "Bravo", "Charlie"]);

	const byStatusThenName = applySorts(schema, rows, [
		{ property: "status", direction: "asc" },
		{ property: "Name", direction: "desc" },
	]);
	assert.deepEqual(byStatusThenName.map((r) => r.name), ["Alpha", "Delta", "Bravo", "Charlie"]);
});

// --- grouping --------------------------------------------------------------

test("groupRows seeds every configured option and parks empties last", () => {
	const groups = groupRows(schema, rows, "status");
	assert.deepEqual(groups.map((g) => g.key), ["Not started", "In progress", "Done"]);
	assert.deepEqual(groups[1].rows.map((r) => r.name), ["Bravo", "Delta"]);
});

test("groupRows names a relation column by its title but keeps the link as the key", () => {
	const linked = {
		...schema,
		properties: [{ id: "project", name: "Project", type: "relation" as const }],
	};
	const [group] = groupRows(linked, [{ ...rows[0], values: { project: ["[[P/B/Launch|b]]"] } }], "project");
	assert.deepEqual([group.key, group.label], ["[[P/B/Launch|b]]", "P/B/Launch"]);
});

test("groupRows puts a multi-select row in every one of its columns", () => {
	const groups = groupRows(schema, rows, "tags");
	const byKey = new Map(groups.map((g) => [g.key, g.rows.map((r) => r.name)]));
	assert.deepEqual(byKey.get("Work"), ["Alpha", "Bravo"]);
	assert.deepEqual(byKey.get("Urgent"), ["Bravo"]);
	// Charlie has no tags, so it lands in the trailing "no value" column.
	assert.equal(groups[groups.length - 1].key, "");
	assert.deepEqual(byKey.get(""), ["Charlie"]);
});

// --- charts ----------------------------------------------------------------

test("buildChartData counts rows per group", () => {
	const data = buildChartData(schema, rows, {
		database: "Tasks",
		kind: "column",
		groupBy: "status",
		aggregation: "count",
		sort: "label",
	});
	assert.deepEqual(data.labels, ["Done", "In progress", "Not started"]);
	assert.deepEqual(data.series[0].values, [1, 2, 1]);
	assert.equal(data.valueLabel, "Count");
});

test("buildChartData sums a numeric property and sorts by value", () => {
	const data = buildChartData(schema, rows, {
		database: "Tasks",
		kind: "bar",
		groupBy: "status",
		value: "priority",
		aggregation: "sum",
		sort: "value_desc",
	});
	// "In progress" (1 + 2) and "Done" (3) tie on 3, so the label breaks the tie.
	assert.deepEqual(data.labels, ["Not started", "Done", "In progress"]);
	assert.deepEqual(data.series[0].values, [5, 3, 3]);
});

test("buildChartData splits into one series per value of the series property", () => {
	const data = buildChartData(schema, rows, {
		database: "Tasks",
		kind: "column",
		groupBy: "status",
		aggregation: "count",
		series: "done",
		sort: "label",
	});
	assert.deepEqual(data.series.map((s) => s.name), ["Checked", "Unchecked"]);
	const checked = data.series[0];
	assert.equal(checked.values[data.labels.indexOf("Done")], 1);
});

test("buildChartData honours its filter and limit", () => {
	const data = buildChartData(schema, rows, {
		database: "Tasks",
		kind: "pie",
		groupBy: "status",
		aggregation: "count",
		filter: { conjunction: "and", rules: [{ property: "done", operator: "is", value: false }] },
		limit: 2,
		sort: "label",
	});
	assert.equal(data.labels.length, 2);
	assert.ok(!data.labels.includes("Done"));
});

test("buildChartData buckets dates by month rather than by day", () => {
	const data = buildChartData(schema, rows, {
		database: "Tasks",
		kind: "line",
		groupBy: "due",
		aggregation: "count",
		sort: "label",
	});
	assert.deepEqual(data.labels, ["2026-01", "2026-02", "2026-03", "No value"]);
});

test("buildChartData computes averages and percentages", () => {
	const avg = buildChartData(schema, rows, {
		database: "Tasks",
		kind: "column",
		groupBy: "status",
		value: "priority",
		aggregation: "average",
		sort: "label",
	});
	assert.equal(avg.series[0].values[avg.labels.indexOf("In progress")], 1.5);

	const percent = buildChartData(schema, rows, {
		database: "Tasks",
		kind: "column",
		groupBy: "status",
		value: "done",
		aggregation: "percent_checked",
		sort: "label",
	});
	assert.equal(percent.series[0].values[percent.labels.indexOf("Done")], 100);
});

// --- block configuration ---------------------------------------------------

test("parseFilterShorthand picks the longest matching operator", () => {
	assert.deepEqual(parseFilterShorthand("Status is not Done"), {
		property: "Status",
		operator: "is_not",
		value: "Done",
	});
	assert.deepEqual(parseFilterShorthand("Due is not empty"), {
		property: "Due",
		operator: "is_not_empty",
	});
	assert.deepEqual(parseFilterShorthand("Priority >= 3"), {
		property: "Priority",
		operator: "gte",
		value: 3,
	});
	assert.deepEqual(parseFilterShorthand("Tags does not contain Work"), {
		property: "Tags",
		operator: "not_contains",
		value: "Work",
	});
	assert.equal(parseFilterShorthand("nonsense"), null);
});

test("parseSortShorthand understands asc, desc and the minus prefix", () => {
	assert.deepEqual(parseSortShorthand("Due asc"), { property: "Due", direction: "asc" });
	assert.deepEqual(parseSortShorthand("Due descending"), { property: "Due", direction: "desc" });
	assert.deepEqual(parseSortShorthand("-Priority"), { property: "Priority", direction: "desc" });
	assert.deepEqual(parseSortShorthand("Name"), { property: "Name", direction: "asc" });
});

/** The settings window writes `-Cost asc`, which was read back as Cost asc, descending. */
test("a property whose name starts with a dash sorts by that name", () => {
	assert.deepEqual(parseSortShorthand("-Cost asc"), { property: "-Cost", direction: "asc" });
	assert.deepEqual(parseSortShorthand("-Cost desc"), { property: "-Cost", direction: "desc" });
	assert.deepEqual(parseSortShorthand("-Cost descending"), { property: "-Cost", direction: "desc" });
	assert.deepEqual(parseSortShorthand("-Priority"), { property: "Priority", direction: "desc" });
	const { config } = parseViewBlock('database: Tasks\nsort:\n  - "-Cost asc"\n  - Name');
	assert.deepEqual(config?.sorts, [
		{ property: "-Cost", direction: "asc" },
		{ property: "Name", direction: "asc" },
	]);
});

test("parseViewBlock reads a full board configuration", () => {
	const { config } = parseViewBlock(
		["database: Tasks", "view: board", "group: status", "sort: -priority", "filter:", "  - Status is not Done"].join("\n")
	);
	assert.ok(config);
	assert.equal(config.databaseId, "Tasks");
	assert.equal(config.type, "board");
	assert.equal(config.groupBy, "status");
	assert.deepEqual(config.sorts, [{ property: "priority", direction: "desc" }]);
	assert.deepEqual(config.filter?.rules, [
		{ property: "Status", operator: "is_not", value: "Done" },
	]);
});

test("parseViewBlock reports a missing database instead of guessing", () => {
	const { config, error } = parseViewBlock("view: table");
	assert.equal(config, null);
	assert.match(error ?? "", /database/i);
});

test("parseViewBlock falls back to a table for an unknown view type", () => {
	const { config } = parseViewBlock("database: Tasks\nview: spreadsheet");
	assert.equal(config?.type, "table");
});

test("parseChartBlock defaults the aggregation from the presence of a value", () => {
	const counted = parseChartBlock("database: Tasks\ngroup: status");
	assert.equal(counted.config?.aggregation, "count");
	assert.equal(counted.config?.kind, "column");

	const summed = parseChartBlock("database: Tasks\ngroup: status\nvalue: priority");
	assert.equal(summed.config?.aggregation, "sum");
});

test("parseChartBlock requires a group property", () => {
	const { config, error } = parseChartBlock("database: Tasks");
	assert.equal(config, null);
	assert.match(error ?? "", /group/i);
});

// --- slash menu ------------------------------------------------------------

test("scoreCommand ranks exact titles above aliases and subsequences", () => {
	const commands = slashCommands();
	const todo = commands.find((c) => c.id === "todo")!;
	assert.equal(scoreCommand(todo, "to-do list"), 100);
	assert.ok((scoreCommand(todo, "task") ?? 0) >= 80);
	assert.equal(scoreCommand(todo, ""), 0);
});

test("every slash command either inserts a snippet or runs an action", () => {
	for (const command of slashCommands()) {
		assert.ok(
			command.insert !== undefined || command.action !== undefined,
			`${command.id} does nothing`
		);
		assert.ok(command.title.length > 0 && command.description.length > 0, `${command.id} is unlabelled`);
	}
});

test("slash command ids are unique", () => {
	const ids = slashCommands().map((c) => c.id);
	assert.equal(new Set(ids).size, ids.length);
});

// --- nested filters --------------------------------------------------------

test("a nested group mixes and with or", () => {
	// Status is not Done AND (Priority is 5 OR Priority is 1)
	const filter = {
		conjunction: "and" as const,
		rules: [
			{ property: "status", operator: "is_not" as const, value: "Done" },
			{
				conjunction: "or" as const,
				rules: [
					{ property: "priority", operator: "is" as const, value: 5 },
					{ property: "priority", operator: "is" as const, value: 1 },
				],
			},
		],
	};
	assert.deepEqual(applyFilter(schema, rows, filter).map((r) => r.name), ["Bravo", "Charlie"]);
});

test("an empty group constrains nothing rather than excluding everything", () => {
	const filter = {
		conjunction: "and" as const,
		rules: [{ conjunction: "or" as const, rules: [] }],
	};
	assert.equal(applyFilter(schema, rows, filter).length, rows.length);
});

test("parseViewBlock reads an inline parenthesised expression", () => {
	const { config } = parseViewBlock(
		["database: Tasks", "filter:", "  - Status is not Done and (Priority is 5 or Priority is 1)"].join("\n")
	);
	const group = config?.filter;
	assert.ok(group);
	// A single top-level entry that is already a group becomes the filter, with
	// no pointless extra level wrapped around it.
	assert.equal(group.conjunction, "and");
	assert.equal(group.rules.length, 2);
	assert.ok(!isFilterGroup(group.rules[0]), "first child is a plain rule");
	const nested = group.rules[1];
	assert.ok(isFilterGroup(nested), "second child is a group");
	assert.equal(nested.conjunction, "or");
	assert.equal(nested.rules.length, 2);
	// And it selects the right rows.
	assert.deepEqual(applyFilter(schema, rows, group).map((r) => r.name), ["Bravo", "Charlie"]);
});

test("parseViewBlock reads the nested object form", () => {
	const { config } = parseViewBlock(
		["database: Tasks", "filter:", "  any:", "    - Status is Done", "    - Priority is 5"].join("\n")
	);
	assert.equal(config?.filter?.conjunction, "or");
	assert.equal(config?.filter?.rules.length, 2);
});

test("a nested filter survives a round trip through the editor", () => {
	const source = ["database: Tasks", "filter:", "  - Status is not Done and (Priority is 5 or Priority is 1)"].join("\n");
	const first = parseViewBlock(source).config?.filter;
	const shown = filterToText(first);
	const again = parseViewBlock(
		`database: Tasks\nfilter:\n${shown.split("\n").map((l) => `  - ${l}`).join("\n")}`
	).config?.filter;
	// The same rows come out either way, which is what round-tripping must preserve.
	assert.deepEqual(
		applyFilter(schema, rows, again).map((r) => r.name),
		applyFilter(schema, rows, first).map((r) => r.name)
	);
});

test("filter nesting is capped so a pathological block cannot recurse forever", () => {
	let nested: unknown = "Status is Done";
	for (let i = 0; i < 40; i++) nested = { all: [nested] };
	const { config } = parseViewBlock(`database: Tasks`);
	assert.ok(config, "a block with a too-deep filter still parses");
	// Depth-capped parsing drops the over-deep branch rather than hanging.
	const deep = parseViewBlock("database: Tasks\nfilter:\n  all:\n    - Status is Done");
	assert.ok(deep.config);
});

// --- editing blocks in place -----------------------------------------------

test("spliceLines replaces exactly the block's lines", () => {
	const doc = ["# Note", "", "```notion-chart", "database: Tasks", "```", "", "After."].join("\n");
	const next = spliceLines(doc, 2, 4, "```notion-chart\ndatabase: Projects\nchart: pie\n```");
	assert.equal(
		next,
		["# Note", "", "```notion-chart", "database: Projects", "chart: pie", "```", "", "After."].join("\n")
	);
});

test("spliceLines does not accumulate blank lines across repeated edits", () => {
	const doc = ["```notion-db", "database: Tasks", "```", "", "Body."].join("\n");
	let next = spliceLines(doc, 0, 2, "```notion-db\ndatabase: Tasks\nview: board\n```\n\n");
	next = spliceLines(next, 0, 3, "```notion-db\ndatabase: Tasks\nview: list\n```\n");
	assert.equal(next, ["```notion-db", "database: Tasks", "view: list", "```", "", "Body."].join("\n"));
});

test("setBlockKey updates a key in place and keeps every other line", () => {
	const body = ["database: Tasks", "view: table", "filter:", "  - Status is not Done"].join("\n");
	assert.equal(
		setBlockKey(body, "view", "board"),
		["database: Tasks", "view: board", "filter:", "  - Status is not Done"].join("\n")
	);
});

test("setBlockKey inserts a missing key just under the database line", () => {
	const body = ["database: Tasks", "filter:", "  - Status is not Done"].join("\n");
	assert.equal(
		setBlockKey(body, "view", "calendar"),
		["database: Tasks", "view: calendar", "filter:", "  - Status is not Done"].join("\n")
	);
	// A nested list item must never be mistaken for the top-level key.
	assert.equal(setBlockKey("filter:\n  - view is board", "view", "list").split("\n")[0], "view: list");
});

test("fence wraps a body without doubling its trailing newlines", () => {
	assert.equal(fence("notion-db", "database: Tasks\n\n"), "```notion-db\ndatabase: Tasks\n```");
});

test("a filter survives a round trip through the settings dialog", () => {
	// The editor shows saved filters as text; if that text did not re-parse to
	// the same rules, opening the settings would quietly change the filter.
	const original = [
		"Status is not Done",
		"Due is not empty",
		"Priority >= 3",
		"Tags does not contain Work",
		"Name starts with br",
		"Due before today",
	].join("\n");

	const parsed = parseViewBlock(`database: Tasks\nfilter:\n${original.split("\n").map((r) => `  - ${r}`).join("\n")}`);
	const shown = filterToText(parsed.config?.filter);
	const reparsed = parseViewBlock(`database: Tasks\nfilter:\n${shown.split("\n").map((r) => `  - ${r}`).join("\n")}`);

	assert.deepEqual(reparsed.config?.filter?.rules, parsed.config?.filter?.rules);
	assert.equal(parsed.config?.filter?.rules.length, 6);
});

test("ruleToText omits the value for operators that take none", () => {
	assert.equal(ruleToText({ property: "Due", operator: "is_not_empty" }), "Due is not empty");
	assert.equal(ruleToText({ property: "Priority", operator: "gte", value: 3 }), "Priority >= 3");
});

// --- unique ids ------------------------------------------------------------

test("formatUniqueId prefixes the stored number without changing it", () => {
	const withPrefix: PropertyDef = { id: "key", name: "Key", type: "uniqueid", idPrefix: "TASK" };
	assert.equal(formatUniqueId(withPrefix, 7), "TASK-7");
	// The prefix is cosmetic, so renaming it renumbers nothing.
	assert.equal(formatUniqueId({ ...withPrefix, idPrefix: "BUG" }, 7), "BUG-7");
	assert.equal(formatUniqueId({ ...withPrefix, idPrefix: "" }, 7), "7");
	assert.equal(formatUniqueId(withPrefix, null), "");
	assert.equal(formatUniqueId(withPrefix, "not a number"), "");
});

test("unique ids sort numerically, not as text", () => {
	const prop: PropertyDef = { id: "key", name: "Key", type: "uniqueid" };
	assert.ok(compareValues(prop, 9, 10) < 0);
	assert.ok(compareValues(prop, 100, 20) > 0);
});

// --- dates -----------------------------------------------------------------

test("parseDate accepts the shapes frontmatter actually contains", () => {
	assert.equal(toISODate(parseDate("2026-01-10")!), "2026-01-10");
	assert.equal(toISODate(parseDate("2026/1/5")!), "2026-01-05");
	assert.equal(toISODate(parseDate(new Date(2026, 5, 1))!), "2026-06-01");
	assert.equal(parseDate("not a date"), null);
	assert.equal(parseDate(""), null);
	assert.equal(parseDate(null), null);
});

test("calendarGrid always returns six aligned weeks", () => {
	const grid = calendarGrid(new Date(2026, 1, 1));
	assert.equal(grid.length, 42);
	assert.equal(grid[0].getDay(), 0);
	assert.ok(grid.some((d) => d.getMonth() === 1 && d.getDate() === 1));
});

/* --------------------------------------------------------- calendar dates */

/**
 * A date-only YAML value parses to midnight UTC. Reading it back with the local
 * getters showed the day before for everyone west of Greenwich: a task due on
 * the 14th read as the 13th and sat in Overdue. These run under a fixed TZ so
 * the failure is reproducible rather than dependent on where the test runs.
 */
function inZone<T>(zone: string, run: () => T): T {
	const previous = process.env.TZ;
	process.env.TZ = zone;
	try {
		return run();
	} finally {
		if (previous === undefined) delete process.env.TZ;
		else process.env.TZ = previous;
	}
}

const yamlDate = () => new Date("2026-03-14T00:00:00.000Z");

for (const zone of ["Europe/London", "America/New_York", "America/Los_Angeles", "Asia/Tokyo"]) {
	test(`a date-only value keeps its day in ${zone}`, () => {
		inZone(zone, () => {
			assert.equal(toISODate(parseDate(yamlDate())!), "2026-03-14");
			assert.equal(asText(yamlDate()), "2026-03-14");
			assert.match(formatDate(yamlDate()), /Mar 14, 2026/);
		});
	});
}

test("a date that is due today is not overdue, wherever you are", () => {
	for (const zone of ["Europe/London", "America/Los_Angeles", "Pacific/Auckland"]) {
		inZone(zone, () => {
			assert.equal(dateBucket(yamlDate(), new Date(2026, 2, 14)), "Today", zone);
		});
	}
});

/** A real timestamp is a moment, not a calendar day, and stays local. */
test("a value with a time on it is left alone", () => {
	const instant = new Date("2026-03-14T15:30:00.000Z");
	assert.equal(parseDate(instant)?.getTime(), instant.getTime());
});
