import {
	DatabaseRow,
	DatabaseSchema,
	FilterGroup,
	FilterNode,
	FilterRule,
	PropertyDef,
	SelectOption,
	SortRule,
	isFilterGroup,
} from "../types";
import { compareValues, isEmpty } from "./value";
import { parseDate } from "../utils/dates";
import { asKey, linkTarget } from "../utils/text";

export function findProperty(schema: DatabaseSchema, key: string): PropertyDef | undefined {
	const needle = key.trim().toLowerCase();
	return schema.properties.find(
		(p) => p.id.toLowerCase() === needle || p.name.toLowerCase() === needle
	);
}

function matchesRule(schema: DatabaseSchema, row: DatabaseRow, rule: FilterRule): boolean {
	// `Name` is not a frontmatter key -- it is the note's own title.
	const isName = rule.property.trim().toLowerCase() === "name";
	const prop = findProperty(schema, rule.property);
	// A button holds no value, so a rule about one says nothing.
	if ((!prop && !isName) || prop?.type === "button") return true;

	const actual = isName ? row.name : row.values[prop!.id];
	const expected = rule.value;

	switch (rule.operator) {
		case "is_empty":
			return isEmpty(actual);
		case "is_not_empty":
			return !isEmpty(actual);
	}

	if (Array.isArray(actual)) {
		// A relation answers to its title however the link is written.
		const list = actual.flatMap((v) =>
			prop?.type === "relation"
				? [asKey(v), asKey(linkTarget(v)), asKey(linkTarget(v).split("/").pop())]
				: [asKey(v)]
		);
		const needle = asKey(expected);
		switch (rule.operator) {
			case "contains":
			case "is":
				return list.includes(needle);
			case "not_contains":
			case "is_not":
				return !list.includes(needle);
			default:
				return true;
		}
	}

	// `Due is today` compares days; a text property holding the word is still text.
	const dated = prop && ["date", "created", "updated"].includes(prop.type);
	if (dated && asKey(expected) === "today" && ["is", "is_not"].includes(rule.operator)) {
		return compareDates(actual, expected, "is") === (rule.operator === "is");
	}

	switch (rule.operator) {
		case "is":
			return looseEquals(actual, expected);
		case "is_not":
			return !looseEquals(actual, expected);
		case "contains":
			return asKey(actual).includes(asKey(expected));
		case "not_contains":
			return !asKey(actual).includes(asKey(expected));
		case "starts_with":
			return asKey(actual).startsWith(asKey(expected));
		case "ends_with":
			return asKey(actual).endsWith(asKey(expected));
		case "gt":
			return Number(actual) > Number(expected);
		case "gte":
			return Number(actual) >= Number(expected);
		case "lt":
			return Number(actual) < Number(expected);
		case "lte":
			return Number(actual) <= Number(expected);
		case "before":
		case "after":
		case "on_or_before":
		case "on_or_after":
			return compareDates(actual, expected, rule.operator);
		default:
			return true;
	}
}

function looseEquals(actual: unknown, expected: unknown): boolean {
	if (typeof actual === "boolean") {
		const want = typeof expected === "boolean"
			? expected
			: ["true", "yes", "checked", "1"].includes(asKey(expected));
		return actual === want;
	}
	if (isEmpty(actual) && isEmpty(expected)) return true;
	return asKey(actual) === asKey(expected);
}

function compareDates(actual: unknown, expected: unknown, op: string): boolean {
	const a = parseDate(actual);
	// `today` is accepted wherever a literal date is, matching Notion's relative filters.
	const b = String(expected).toLowerCase() === "today" ? new Date() : parseDate(expected);
	if (!a || !b) return false;
	const at = new Date(a.getFullYear(), a.getMonth(), a.getDate()).getTime();
	const bt = new Date(b.getFullYear(), b.getMonth(), b.getDate()).getTime();
	switch (op) {
		case "is":
			return at === bt;
		case "before":
			return at < bt;
		case "after":
			return at > bt;
		case "on_or_before":
			return at <= bt;
		case "on_or_after":
			return at >= bt;
		default:
			return false;
	}
}

/**
 * Evaluate a filter tree against one row.
 *
 * Short-circuits rather than mapping every branch: a filter runs once per row
 * on every render, and an `or` whose first rule matched has no reason to
 * evaluate the rest.
 */
function matchesNode(schema: DatabaseSchema, row: DatabaseRow, node: FilterNode): boolean {
	if (!isFilterGroup(node)) return matchesRule(schema, row, node);
	// An empty group constrains nothing, so it must not exclude every row.
	if (node.rules.length === 0) return true;
	if (node.conjunction === "or") {
		return node.rules.some((child) => matchesNode(schema, row, child));
	}
	return node.rules.every((child) => matchesNode(schema, row, child));
}

export function applyFilter(
	schema: DatabaseSchema,
	rows: DatabaseRow[],
	filter?: FilterGroup
): DatabaseRow[] {
	if (!filter || filter.rules.length === 0) return rows;
	return rows.filter((row) => matchesNode(schema, row, filter));
}

export function applySorts(
	schema: DatabaseSchema,
	rows: DatabaseRow[],
	sorts?: SortRule[]
): DatabaseRow[] {
	if (!sorts || sorts.length === 0) return rows;

	// Resolve each sort once, not once per comparison. findProperty is a scan
	// of the schema, and a sort performs n log n comparisons -- so on a large
	// database this was doing millions of scans to answer the same question.
	const resolved: { prop: PropertyDef; isName: boolean; descending: boolean }[] = [];
	for (const sort of sorts) {
		const isName = sort.property.trim().toLowerCase() === "name";
		const prop = findProperty(schema, sort.property);
		if ((!prop && !isName) || prop?.type === "button") continue;
		resolved.push({
			prop: prop ?? { id: "name", name: "Name", type: "text" },
			isName,
			descending: sort.direction === "desc",
		});
	}
	if (resolved.length === 0) return rows;

	const sorted = [...rows];
	sorted.sort((a, b) => {
		for (const sort of resolved) {
			const av = sort.isName ? a.name : a.values[sort.prop.id];
			const bv = sort.isName ? b.name : b.values[sort.prop.id];
			const cmp = compareValues(sort.prop, av, bv);
			if (cmp !== 0) return sort.descending ? -cmp : cmp;
		}
		return 0;
	});
	return sorted;
}

/** Order status options to-do first, complete last. */
function byStage(prop: PropertyDef): (a: SelectOption, b: SelectOption) => number {
	const rank: Record<string, number> = { todo: 0, doing: 1, done: 2 };
	return (a, b) => {
		const sa = rank[prop.statusStages?.[a.name] ?? "todo"] ?? 0;
		const sb = rank[prop.statusStages?.[b.name] ?? "todo"] ?? 0;
		return sa - sb;
	};
}

export interface RowGroup {
	key: string;
	label: string;
	rows: DatabaseRow[];
}

/**
 * Group rows for the board view. Multi-select rows legitimately belong to
 * several columns at once, so they are emitted into each of them.
 */
/**
 * Bucket a date into the horizons a board is actually useful at.
 *
 * Grouping a board by a raw date gives one column per day, which is useless.
 * These buckets are what people mean when they group a board by "when".
 */
export function dateBucket(value: unknown, today = new Date()): string {
	const date = parseDate(value);
	if (!date) return "";

	const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
	const days = Math.round((startOfDay(date) - startOfDay(today)) / 86400000);

	if (days < 0) return "Overdue";
	if (days === 0) return "Today";
	if (days === 1) return "Tomorrow";
	// "This week" runs to the end of the current week, not seven days out.
	const daysLeftThisWeek = 6 - today.getDay();
	if (days <= daysLeftThisWeek) return "This week";
	if (days <= daysLeftThisWeek + 7) return "Next week";
	return "Later";
}

/** The order date buckets read in, regardless of which ones are present. */
export const DATE_BUCKET_ORDER = ["Overdue", "Today", "Tomorrow", "This week", "Next week", "Later"];

export function groupRows(
	schema: DatabaseSchema,
	rows: DatabaseRow[],
	groupBy: string,
	options: { dateBuckets?: boolean } = {}
): RowGroup[] {
	const found = findProperty(schema, groupBy);
	const prop = found?.type === "button" ? undefined : found;
	const buckets = new Map<string, DatabaseRow[]>();
	const push = (key: string, row: DatabaseRow) => {
		const existing = buckets.get(key);
		if (existing) existing.push(row);
		else buckets.set(key, [row]);
	};

	// Seed with the configured options so empty columns still render. A status
	// property seeds in stage order (to do, in progress, complete) rather than
	// the order its options happen to be listed in -- that ordering is the
	// whole reason the type exists.
	if (prop?.options) {
		const ordered =
			prop.type === "status" ? [...prop.options].sort(byStage(prop)) : prop.options;
		for (const option of ordered) buckets.set(option.name, []);
	}

	const bucketDates =
		options.dateBuckets && prop && ["date", "created", "updated"].includes(prop.type);
	if (bucketDates) {
		// Seed in horizon order so empty columns still sit in the right place.
		for (const label of DATE_BUCKET_ORDER) buckets.set(label, []);
	}

	for (const row of rows) {
		const value = prop ? row.values[prop.id] : undefined;
		if (bucketDates) {
			push(dateBucket(value), row);
			continue;
		}
		if (Array.isArray(value)) {
			if (value.length === 0) push("", row);
			else for (const v of value) push(String(v), row);
		} else if (isEmpty(value)) {
			push("", row);
		} else if (typeof value === "boolean") {
			push(value ? "Checked" : "Unchecked", row);
		} else {
			push(String(value), row);
		}
	}

	const groups: RowGroup[] = [];
	for (const [key, groupRowsList] of buckets) {
		// A seeded date bucket nobody landed in is noise, so drop it.
		if (bucketDates && groupRowsList.length === 0) continue;
		// The key is what a dropped card gets, so a link keeps its brackets there.
		const label = prop?.type === "relation" ? linkTarget(key) : key;
		groups.push({ key, label: label === "" ? "No value" : label, rows: groupRowsList });
	}
	// Empty-value column last, mirroring Notion's board layout.
	groups.sort((a, b) => {
		if (a.key === "" ) return 1;
		if (b.key === "") return -1;
		return 0;
	});
	return groups;
}

export function queryRows(
	schema: DatabaseSchema,
	rows: DatabaseRow[],
	filter?: FilterGroup,
	sorts?: SortRule[],
	limit?: number
): DatabaseRow[] {
	let result = applyFilter(schema, rows, filter);
	result = applySorts(schema, result, sorts);
	if (limit && limit > 0) result = result.slice(0, limit);
	return result;
}
