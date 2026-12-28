/**
 * How a view looks: column widths, wrapping, the frozen first column and colour
 * rules -- both their text form in a block and what gets drawn.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { all, click, host, installDom, texts } from "./dom";
import { clickMenuItem, currentModal, dismissModal, menuTitles, openMenus, openModals, pressButton, notices, TFile } from "obsidian";

installDom();

import { renderDatabaseView } from "../src/views/renderer";
import { ViewContext } from "../src/views/context";
import { DatabaseItemView } from "../src/views/databaseView";
import { parseChartBlock, parseViewBlock, colorRulesValue } from "../src/views/config";
import { setBlockKey } from "../src/views/blockEdit";
import { rowColors } from "../src/views/ruleColors";
import { ColorRulesModal } from "../src/ui/colorRulesModal";
import { InsertChartModal, InsertViewModal, VIEW_DIALOG_KEYS } from "../src/ui/modals";
import { keepOtherKeys, updateBlockBody } from "../src/views/blockEdit";
import { FilterBuilder } from "../src/ui/filterBuilder";
import { applyFilter } from "../src/db/query";
import { createInlineRow } from "../src/views/table";
import { DatabaseStore } from "../src/db/store";
import { toISODate } from "../src/utils/dates";
import { ColorRule, DatabaseRow, DatabaseSchema, FilterGroup, FilterNode, VIEW_TYPES, ViewConfig } from "../src/types";

function day(offset: number): string {
	const d = new Date();
	d.setDate(d.getDate() + offset);
	return toISODate(d);
}

function makeSchema(): DatabaseSchema {
	return {
		id: "db-look",
		name: "Tasks",
		folder: "Databases/Tasks",
		createdAt: 0,
		views: [],
		properties: [
			{
				id: "status",
				name: "Status",
				type: "status",
				options: [{ name: "Doing", color: "blue" }, { name: "Done", color: "green" }],
			},
			{ id: "due", name: "Due", type: "date" },
			{ id: "note", name: "Note", type: "text" },
		],
	};
}

function row(name: string, values: Record<string, unknown>): DatabaseRow {
	return { path: `Databases/Tasks/${name}.md`, name, values, file: null as never };
}

const rows: DatabaseRow[] = [
	row("late", { status: "Doing", due: day(-1), note: "a, b" }),
	row("now", { status: "Doing", due: day(0) }),
	row("finished", { status: "Done", due: day(-5) }),
];

/** A view in the document, with a store that counts its saves. */
function mount(view: ViewConfig, options: { schema?: DatabaseSchema; persist?: boolean } = {}) {
	const schema = options.schema ?? makeSchema();
	const container = host();
	document.body.appendChild(container);
	let saves = 0;
	const persisted: [string, string][] = [];
	const ctx = {
		app: { workspace: {} },
		store: {
			rows: () => rows,
			get: () => schema,
			getFile: () => null,
			optionFor: () => undefined,
			rawValue: () => undefined,
			updateDatabase: async (_id: string, mutate: (s: DatabaseSchema) => void) => {
				mutate(schema);
				saves++;
			},
		} as unknown as DatabaseStore,
		schema,
		sourcePath: "Note.md",
		persistKey: options.persist
			? (key: string, value: string) => void persisted.push([key, value])
			: undefined,
		refresh: () => renderDatabaseView(container, ctx, view),
	} as unknown as ViewContext;
	renderDatabaseView(container, ctx, view);
	openMenus.length = 0;
	return { container, schema, persisted, saves: () => saves, ctx };
}

const view = (extra: Partial<ViewConfig> = {}): ViewConfig => ({
	id: "inline-table",
	name: "",
	type: "table",
	databaseId: "Tasks",
	...extra,
});

function pointer(el: Element | Document, kind: string, x: number): void {
	el.dispatchEvent(new MouseEvent(kind, { bubbles: true, clientX: x, button: 0 }));
}

function key(el: Element, kind: "keydown" | "keyup", name: string): void {
	el.dispatchEvent(new KeyboardEvent(kind, { bubbles: true, key: name }));
}

const handles = (root: Element) => all(root, ".nfo-col-resize");
const headings = (root: Element) => all(root, "thead th");
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/* ---------------------------------------------------------- column widths */

test("dragging a column edge saves once, on release", async () => {
	const schema = makeSchema();
	schema.properties[0].width = 200;
	const m = mount(view(), { schema });
	const handle = handles(m.container)[1];

	pointer(handle, "pointerdown", 500);
	pointer(document, "pointermove", 520);
	pointer(document, "pointermove", 560);
	assert.equal(m.saves(), 0, "nothing is saved while dragging");
	assert.equal(headings(m.container)[1].style.width, "260px", "the column follows the pointer");
	pointer(document, "pointerup", 560);
	await flush();

	assert.equal(m.saves(), 1);
	assert.equal(schema.properties[0].width, 260);
	// Nothing left listening.
	pointer(document, "pointermove", 900);
	pointer(document, "pointerup", 900);
	await flush();
	assert.equal(m.saves(), 1);
});

test("a width stops at a sensible minimum and maximum", async () => {
	const { container, schema } = mount(view());
	const handle = handles(container)[1];
	pointer(handle, "pointerdown", 500);
	pointer(document, "pointermove", -5000);
	pointer(document, "pointerup", -5000);
	await flush();
	assert.equal(schema.properties[0].width, 80);
});

test("a cancelled drag saves nothing", async () => {
	const { container, saves } = mount(view());
	pointer(handles(container)[1], "pointerdown", 500);
	pointer(document, "pointermove", 600);
	pointer(document, "pointercancel", 600);
	await flush();
	assert.equal(saves(), 0);
});

test("the edge neither opens the column menu nor starts a column drag", async () => {
	const { container } = mount(view());
	const handle = handles(container)[1];
	click(handle);
	assert.equal(openMenus.length, 0);

	// Released over the heading rather than the edge: the browser then clicks the heading.
	pointer(handle, "pointerdown", 500);
	pointer(document, "pointermove", 100);
	pointer(document, "pointerup", 100);
	click(headings(container)[1]);
	assert.equal(openMenus.length, 0, "the click ending a resize is not a heading click");
	await flush();

	const drag = new Event("dragstart", { bubbles: true, cancelable: true });
	handle.dispatchEvent(drag);
	assert.ok(drag.defaultPrevented);
});

test("a double-click on the edge clears the width", async () => {
	const schema = makeSchema();
	schema.properties[0].width = 300;
	const { container } = mount(view(), { schema });
	handles(container)[1].dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
	await flush();
	assert.equal(schema.properties[0].width, undefined);
});

test("arrow keys resize, save on release of the key, and keep focus", async () => {
	const schema = makeSchema();
	schema.properties[0].width = 200;
	const m = mount(view(), { schema });
	const handle = handles(m.container)[1];
	assert.equal(handle.getAttribute("tabindex"), "0");
	assert.equal(handle.getAttribute("role"), "separator");
	handle.focus();

	key(handle, "keydown", "ArrowRight");
	key(handle, "keydown", "ArrowRight");
	assert.equal(m.saves(), 0, "a held key does not save on every repeat");
	key(handle, "keyup", "ArrowRight");
	await flush();

	assert.equal(m.saves(), 1);
	assert.equal(schema.properties[0].width, 220);
	m.ctx.refresh();
	assert.equal(document.activeElement, handles(m.container)[1]);
});

test("the name column resizes too, and its width lives on the database", async () => {
	const schema = makeSchema();
	schema.nameWidth = 200;
	const { container } = mount(view(), { schema });
	const handle = handles(container)[0];
	pointer(handle, "pointerdown", 500);
	pointer(document, "pointermove", 620);
	pointer(document, "pointerup", 620);
	await flush();
	assert.equal(schema.nameWidth, 320);
	const again = mount(view(), { schema }).container;
	assert.equal(headings(again)[0].style.width, "320px");
	assert.ok(all(again, "tbody .nfo-td-name")[0].classList.contains("nfo-col-sized"));
});

test("a negative, absurd or non-numeric stored width cannot break the table", () => {
	for (const [stored, drawn] of [[-40, ""], [999999, "1000px"], [NaN, ""], [3, "80px"]] as const) {
		const schema = makeSchema();
		schema.properties[0].width = stored;
		const { container } = mount(view(), { schema });
		assert.equal(headings(container)[1].style.width, drawn, `width ${stored}`);
	}
});

/* -------------------------------------------------------- wrap and freeze */

test("wrap and freeze are parsed, and left unset when absent or odd", () => {
	const plain = parseViewBlock("database: Tasks").config!;
	assert.equal(plain.wrap, undefined);
	assert.equal(plain.freeze, undefined);
	assert.equal(parseViewBlock("database: Tasks\nwrap: sideways").config!.wrap, undefined);
	const set = parseViewBlock("database: Tasks\nwrap: false\nfreeze: true").config!;
	assert.equal(set.wrap, false);
	assert.equal(set.freeze, true);
});

test("the table draws wrap, cut-off and freeze, and nothing new by default", () => {
	const table = (extra: Partial<ViewConfig>) => mount(view(extra)).container.querySelector(".nfo-table")!;
	assert.equal(table({}).className, "nfo-table");
	assert.ok(table({ wrap: true }).classList.contains("nfo-wrap"));
	assert.ok(table({ wrap: false }).classList.contains("nfo-clip"));
	assert.ok(table({ freeze: true }).classList.contains("nfo-freeze"));
});

function openMore(container: HTMLElement): void {
	click(container.querySelector('[aria-label="More"]'));
}

test("wrap and freeze can be switched from the view's menu, and are written to the block", () => {
	const config = view();
	const m = mount(config, { persist: true });
	openMore(m.container);
	clickMenuItem("Wrap text");
	openMore(m.container);
	clickMenuItem("Freeze first column");
	openMore(m.container);
	clickMenuItem("Wrap text");
	assert.deepEqual(m.persisted, [["wrap", "true"], ["freeze", "true"], ["wrap", "false"]]);
	assert.equal(config.wrap, false);
});

test("a saved view keeps the switch on the database", async () => {
	const schema = makeSchema();
	const saved = view({ id: "view-1", name: "Mine" });
	schema.views = [saved];
	const m = mount(saved, { schema });
	openMore(m.container);
	clickMenuItem("Freeze first column");
	await flush();
	assert.equal(m.saves(), 1);
	assert.equal(schema.views[0].freeze, true);
});

test("a full-page database keeps the switch after the tab is closed", async () => {
	const schema = makeSchema();
	const plugin = {
		store: {
			get: () => schema,
			rows: () => rows,
			optionFor: () => undefined,
			rawValue: () => undefined,
			getFile: () => null,
			updateDatabase: async (_id: string, change: (s: DatabaseSchema) => void) => change(schema),
		},
		settings: { sidePeek: true },
		mapAccess: () => undefined,
	};
	const page = new DatabaseItemView(null as never, plugin as never) as unknown as {
		contentEl: HTMLElement;
		app: unknown;
		databaseId: string;
		render: () => void;
	};
	page.contentEl = host();
	page.app = { workspace: {} };
	page.databaseId = schema.id;
	page.render();
	openMore(page.contentEl);
	clickMenuItem("Freeze first column");
	await flush();
	page.render();
	assert.ok(page.contentEl.querySelector(".nfo-table.nfo-freeze"));
	assert.equal(schema.views.find((v) => v.type === "table")?.freeze, true);
});

test("replacing a key replaces its whole value, list lines and all", () => {
	const body = "database: Tasks\ncolors:\n  - red when Due before today\n\n  - blue when Note is x\nview: table";
	assert.equal(setBlockKey(body, "colors", "[]"), "database: Tasks\ncolors: []\nview: table");
});

/* ----------------------------------------------------------- colour rules */

const rule = (line: string): ColorRule =>
	parseViewBlock(`database: Tasks\ncolors:\n  - ${line}`).config!.colorRules![0];

const rulesOf = (...lines: string[]): ColorRule[] => lines.map(rule);

test("a rule's text form says colour, target and condition", () => {
	assert.deepEqual(rule("red when Due before today"), {
		color: "red",
		filter: { conjunction: "and", rules: [{ property: "Due", operator: "before", value: "today" }] },
	});
	assert.equal(rule("green Status when Status is Done").property, "Status");
	assert.equal(rule("Blue Due when Note contains now when then").property, "Due");
	assert.equal(rule("blue when Note contains now when then").property, undefined);
});

test("malformed rules are dropped and the rest of the view still reads", () => {
	const block = parseViewBlock(
		"database: Tasks\ncolors:\n  - mauve when Status is Done\n  - red\n  - red when banana\n  - red when Status is Done"
	);
	assert.equal(block.config!.colorRules!.length, 1);
	assert.equal(parseViewBlock("database: Tasks\ncolors: 7").config!.colorRules, undefined);
	assert.equal(parseViewBlock("database: Tasks").config!.colorRules, undefined);
});

test("rules survive the trip to a block and back", () => {
	const rules: ColorRule[] = [
		{ color: "red", filter: { conjunction: "and", rules: [
			{ property: "Due", operator: "before", value: "today" },
			{ property: "Status", operator: "is_not", value: "Done" },
		] } },
		{ color: "blue", property: "Note", filter: { conjunction: "or", rules: [
			{ property: "Note", operator: "is", value: "a, b" },
			{ conjunction: "and", rules: [
				{ property: "Status", operator: "is", value: "Done" },
				{ property: "Due", operator: "is_not_empty" },
			] },
		] } },
	];
	const value = colorRulesValue(rules);
	assert.match(value, /before today/, "the date stays relative");
	const back = parseViewBlock(setBlockKey("database: Tasks", "colors", value)).config!.colorRules!;
	assert.equal(back.length, 2);
	assert.deepEqual(back.map((r) => [r.color, r.property]), [["red", undefined], ["blue", "Note"]]);
	const schema = makeSchema();
	for (let i = 0; i < rules.length; i++) {
		assert.deepEqual(applyFilter(schema, rows, back[i].filter), applyFilter(schema, rows, rules[i].filter));
	}
});

/** A sentence cannot hold all of these; whatever is written has to read back the same. */
test("rules with awkward names and values read back exactly", () => {
	const awkward = [
		"When", "when", "a when b", "R and D", "this or that", "and", "or", "is", "x is y", 'say "hi"', "it's",
		"'quoted'", "a, b", "#tag", "a # b", "key: value", "(a", "a) or (b", "[x]", "{y}", " padded ", "", "true",
		"yes", "3", "-", "back\\slash", "two\nlines", ">= 3", "contains", "Due before today", "$& $1",
	];
	const both = (one: FilterNode, conjunction: "and" | "or" = "and"): FilterGroup => ({
		conjunction,
		rules: [one, { property: "Status", operator: "is", value: "Done" }],
	});
	const rules: ColorRule[] = awkward.flatMap((word): ColorRule[] => [
		{ color: "red", filter: both({ property: "Team", operator: "is", value: word }) },
		{ color: "blue", filter: both({ property: "Team", operator: "is_not", value: word }, "or") },
		...(word
			? [
					{ color: "green" as const, property: word, filter: both({ property: "Due", operator: "is_not_empty" }) },
					{ color: "gray" as const, filter: both({ property: word, operator: "is_empty" }) },
				]
			: []),
		{ color: "pink", filter: both(both({ property: "Team", operator: "contains", value: word }, "or")) },
	]);
	rules.push(
		{ color: "red", filter: { conjunction: "and", rules: [{ property: "n", operator: "gte", value: 3 }] } },
		{ color: "red", filter: { conjunction: "or", rules: [{ property: "n", operator: "is", value: true }] } }
	);
	for (const each of rules) {
		const value = colorRulesValue([each]);
		assert.ok(!value.includes("\n"));
		const back = parseViewBlock(setBlockKey("database: Tasks", "colors", value)).config!.colorRules;
		assert.deepEqual(back, [each], value);
	}
	assert.deepEqual(
		parseViewBlock(setBlockKey("database: Tasks", "colors", colorRulesValue(rules))).config!.colorRules,
		rules
	);
	// An ordinary rule stays a sentence somebody can edit.
	assert.equal(colorRulesValue(rulesOf("red Due when Due before today")), '["red Due when Due before today"]');
});

test("a spelled-out rule that makes no sense is dropped", () => {
	const colors = (value: unknown) =>
		parseViewBlock(`database: Tasks\ncolors: ${JSON.stringify(value)}`).config!.colorRules;
	const when = { property: "Status", operator: "is", value: "Done" };
	assert.equal(colors([{ color: "red", when }])?.length, 1);
	assert.equal(colors([{ color: "mauve", when }]), undefined);
	assert.equal(colors([{ color: "red" }]), undefined);
	assert.equal(colors([{ color: "red", when: { ...when, operator: "resembles" } }]), undefined);
	assert.equal(colors([{ color: "red", when: { ...when, operator: "constructor" } }]), undefined);
	assert.equal(colors([{ color: "red", when: { operator: "is" } }]), undefined);
});

test("relative dates and 'is not' pick the right rows", () => {
	const names = (line: string) => applyFilter(makeSchema(), rows, rule(`red when ${line}`).filter).map((r) => r.name);
	assert.deepEqual(names("Due before today"), ["late", "finished"]);
	assert.deepEqual(names("Due is today"), ["now"]);
	assert.deepEqual(names("Due is not today"), ["late", "finished"]);
	assert.deepEqual(names("Status is not done"), ["late", "now"]);
	// A text property holding the word is still text.
	assert.deepEqual(names("Note is today"), []);
});

test("first match wins, an unknown property matches nothing, and junk is ignored", () => {
	const config = view({
		colorRules: [
			...rulesOf("purple when Nonsense is x", "red Nonsense when Status is Done", "orange when Due before today", "gray when Status is not Done"),
			{ color: "puce" as never, filter: { conjunction: "and", rules: [] } },
			null as never,
		],
	});
	const colours = rows.map((r) => rowColors(makeSchema(), config, r).row?.color);
	assert.deepEqual(colours, ["orange", "gray", "orange"]);
});

const painted = (el: Element | undefined | null) =>
	[...(el?.classList ?? [])].find((c) => c.startsWith("nfo-rule-"))?.slice("nfo-rule-".length);

test("a table colours whole rows and single cells", () => {
	const { container } = mount(
		view({ colorRules: rulesOf("red Due when Due before today", "blue when Status is Doing") })
	);
	const [late, , finished] = all(container, "tbody tr.nfo-tr");
	assert.deepEqual([...late.children].map(painted), ["blue", "blue", "red", "blue", "blue"]);
	assert.deepEqual([...finished.children].map(painted), [undefined, undefined, "red", undefined, undefined]);
	assert.equal(late.querySelector(".nfo-rule-note"), null, "the columns already say why");
});

test("a rule about a hidden property says so in words", () => {
	const { container } = mount(
		view({ hiddenProperties: ["status"], colorRules: rulesOf("blue when Status is Done") })
	);
	assert.deepEqual(texts(container, ".nfo-rule-note"), ["Status is Done"]);
});

for (const [type, selector] of [
	["board", ".nfo-card"],
	["gallery", ".nfo-gallery-card:not(.nfo-gallery-add)"],
	["list", ".nfo-list-item"],
	["calendar", ".nfo-calendar-event"],
	["timeline", ".nfo-timeline-bar"],
	["feed", ".nfo-feed-post"],
] as const) {
	test(`the ${type} view applies the rules`, () => {
		const { container } = mount(
			view({ type, groupBy: type === "board" ? "status" : undefined, dateProperty: "due",
				colorRules: rulesOf("red when Note is a, b") })
		);
		const coloured = all(container, selector).filter((el) => painted(el) === "red");
		assert.equal(coloured.length, 1, `${type}: exactly the matching row`);
		assert.match(coloured[0].textContent ?? "", /late/);
	});
}

test("a feed colours one property, and explains a rule it shows no reason for", () => {
	const { container } = mount(
		view({ type: "feed", hiddenProperties: ["note"], colorRules: rulesOf("red Due when Note is a, b") })
	);
	const post = all(container, ".nfo-feed-post").find((el) => /late/.test(el.textContent ?? ""))!;
	assert.equal(painted(post), undefined);
	assert.equal(painted(post.querySelector('[data-nfo-prop="due"]')), "red");
	assert.deepEqual(texts(post, ".nfo-rule-note"), ["Note is a, b"]);
});

test("colour rules are offered only where there are rows to colour", () => {
	for (const type of VIEW_TYPES) {
		const { container } = mount(view({ type }));
		openMore(container);
		assert.equal(menuTitles().includes("Colour rules…"), !["form", "dashboard"].includes(type), type);
	}
});

test("a card colours the one property a cell rule names, and explains unseen ones", () => {
	const { container } = mount(
		view({ type: "list", hiddenProperties: ["note"], colorRules: rulesOf("red Due when Note is a, b") })
	);
	const item = all(container, ".nfo-list-item")[0];
	assert.equal(painted(item), undefined);
	assert.equal(painted(item.querySelector('[data-nfo-prop="due"]')), "red");
	assert.deepEqual(texts(item, ".nfo-rule-note"), ["Note is a, b"]);
});

/* ------------------------------------------------------- the rules dialog */

function openRules(initial: ColorRule[]) {
	let saved: ColorRule[] | null = null;
	openModals.length = 0;
	new ColorRulesModal({} as never, makeSchema(), initial, (next) => (saved = next)).open();
	const body = (currentModal() as unknown as { contentEl: HTMLElement }).contentEl;
	return { body, saved: () => saved as ColorRule[] | null };
}

function pick(el: Element | null, value: string): void {
	(el as HTMLSelectElement).value = value;
	el!.dispatchEvent(new Event("change", { bubbles: true }));
}

test("rules are added, targeted, coloured, reordered and removed in the dialog", () => {
	const { body, saved } = openRules(rulesOf("red when Status is Done"));
	click(body.querySelector(".nfo-rules-add"));
	const second = all(body, ".nfo-rules-item")[1];
	pick(second.querySelector(".nfo-rules-color"), "green");
	pick(second.querySelector(".nfo-rules-target"), "Due");
	click(all(body, '[aria-label="Move rule up"]')[1]);
	pressButton("Save");
	assert.deepEqual(saved()!.map((r) => [r.color, r.property]), [["green", "Due"], ["red", undefined]]);

	const again = openRules(saved()!);
	click(all(again.body, '[aria-label="Remove rule"]')[0]);
	pressButton("Save");
	assert.deepEqual(again.saved()!.map((r) => r.color), ["red"]);
});

test("dismissing the rules dialog changes nothing", () => {
	const initial = rulesOf("red when Status is Done");
	const { body, saved } = openRules(initial);
	pick(body.querySelector(".nfo-rules-color"), "blue");
	dismissModal();
	assert.equal(saved(), null);
	assert.equal(initial[0].color, "red");
});

test("the view's menu opens the rules dialog and writes the result", () => {
	const config = view({ type: "board", groupBy: "status" });
	const m = mount(config, { persist: true });
	openModals.length = 0;
	openMore(m.container);
	assert.ok(!menuTitles().includes("Wrap text"), "wrapping is a table setting");
	clickMenuItem("Colour rules…");
	const body = (currentModal() as unknown as { contentEl: HTMLElement }).contentEl;
	click(body.querySelector(".nfo-rules-add"));
	pressButton("Save");
	assert.equal(m.persisted[0][0], "colors");
	assert.equal(config.colorRules!.length, 1);
});

test("saving view settings keeps every setting the dialog has no control for", () => {
	const schema = makeSchema();
	const old = [
		"database: Tasks", "view: board", "group: Status", "filter:", "  - Status is Done", "hide: [Due]", "calculate: {Due: count_all}",
		"collapsed: [Done]", "limits: {Doing: 3}", "limit_mode: ask", "subgroup: Due", "wrap: false", "freeze: true", "colors:", "- red when Due before today",
	].join("\n");
	const before = parseViewBlock(old).config!;
	let body = "";
	openModals.length = 0;
	const store = { all: () => [schema], get: () => schema } as unknown as DatabaseStore;
	new InsertViewModal({} as never, store, (_block, next) => (body = next), { ...before, filter: undefined }).open();
	pressButton("Save");
	const saved = keepOtherKeys(old, body, VIEW_DIALOG_KEYS)!;
	const after = parseViewBlock(saved).config!;
	for (const key of ["hiddenProperties", "calculate", "collapsedGroups", "limits", "limitMode", "subGroupBy", "wrap", "freeze", "colorRules"] as const) {
		assert.ok(before[key] !== undefined, `the example block has no ${key}`);
		assert.deepEqual(after[key], before[key], key);
	}
	assert.equal(after.filter, undefined, "a filter cleared in the dialog stays cleared");
	assert.equal(saved.match(/^group:/gm)?.length, 1);
});

/* ------------------------------------------------- "today" in the builder */

test("the filter builder can say 'before today'", () => {
	let text = "";
	const el = host();
	new FilterBuilder(el, makeSchema(), "Due before 2026-01-01", (next) => (text = next));
	pick(el.querySelector(".nfo-filter-when"), "today");
	assert.equal(text, "Due before today");
	assert.equal(el.querySelector('input[type="date"]'), null);
});

test("a new row under 'Due is today' gets today's date, not the word", async () => {
	let seeded: Record<string, unknown> = {};
	const ctx = {
		schema: makeSchema(),
		store: {
			createRow: async (_s: unknown, _n: string, seed: Record<string, unknown>) => {
				seeded = seed;
				return null;
			},
		},
		refresh: () => undefined,
	} as unknown as ViewContext;
	for (const word of ["today", "Today"]) {
		await createInlineRow(ctx, view({ filter: rule(`red when Due is ${word}`).filter }));
		assert.equal(seeded.due, day(0), word);
	}
});

/* ------------------------------------------- the settings dialog and the block */

/** Open a block's settings, change some, save, and give the new body. */
function resave(old: string, change: { viewType?: string } = {}): string {
	const schema = makeSchema();
	const store = { all: () => [schema], get: () => schema } as unknown as DatabaseStore;
	let body = "";
	openModals.length = 0;
	const modal = new InsertViewModal({} as never, store, (_block, next) => (body = next), parseViewBlock(old).config!);
	modal.open();
	Object.assign(modal, change);
	pressButton("Save");
	return keepOtherKeys(old, body, VIEW_DIALOG_KEYS)!;
}

test("saving a view under another type keeps what the dialog no longer shows", () => {
	const panels = 'panels: [{"type":"list"}]';
	const old = `database: Tasks\nview: dashboard\n${panels}\nblocked_by: rel\nshift: true\nlocation: note\nstart: due\nend: due\ngroup: status`;
	const saved = resave(old, { viewType: "gallery" });
	const after = parseViewBlock(saved).config!;
	assert.equal(after.type, "gallery");
	assert.deepEqual(after.panels, [{ type: "list" }]);
	assert.equal(after.blockedBy, "rel");
	assert.equal(after.shiftDependents, true);
	assert.equal(after.locationProperty, "note");
	assert.equal(after.timelineStart, "due");
	assert.equal(after.timelineEnd, "due");
	assert.equal(after.groupBy, "status");
});

test("a board keeps its date buckets, and a timeline the date it was given", () => {
	assert.match(resave("database: Tasks\nview: board\ngroup: due\nbuckets: true"), /^buckets: true$/m);
	const schema = makeSchema();
	schema.properties.push({ id: "when", name: "When", type: "date" });
	const store = { all: () => [schema], get: () => schema } as unknown as DatabaseStore;
	let body = "";
	openModals.length = 0;
	const config = parseViewBlock("database: Tasks\nview: timeline\ndate: when").config!;
	new InsertViewModal({} as never, store, (_block, next) => (body = next), config).open();
	pressButton("Save");
	assert.match(body, /^start: when$/m);
});

test("text that bare YAML would misread is quoted by both dialogs", () => {
	const schema = { ...makeSchema(), name: "Bugs: new" };
	const store = { all: () => [schema], get: () => schema } as unknown as DatabaseStore;
	let body = "";
	openModals.length = 0;
	const config = { ...view({ name: "Open: #1", type: "table" }), databaseId: schema.name };
	new InsertViewModal({} as never, store, (_block, next) => (body = next), config).open();
	pressButton("Save");
	assert.match(body, /^title: "Open: #1"$/m);
	assert.match(body, /^database: "Bugs: new"$/m);

	const chart = parseChartBlock('database: Tasks\ngroup: status\ntitle: "Bugs: new"').config!;
	openModals.length = 0;
	new InsertChartModal({} as never, store, (_block, next) => (body = next), chart).open();
	pressButton("Save");
	assert.match(body, /^title: "Bugs: new"$/m);

	const awkward = parseChartBlock('database: Tasks\ngroup: "#1"\naggregate: sum\nvalue: "Cost: net"\nseries: "#2"').config!;
	openModals.length = 0;
	new InsertChartModal({} as never, store, (_block, next) => (body = next), awkward).open();
	pressButton("Save");
	const back = parseChartBlock(body).config!;
	assert.deepEqual([back.groupBy, back.value, back.series], ["#1", "Cost: net", "#2"], body);
});

test("the parts of a block that cannot be told apart stop the save", () => {
	const owned = new Set(["database", "view", "title"]);
	const keep = (old: string) => keepOtherKeys(old, "database: Tasks\nview: list", owned);
	const head = "database: Tasks\nview: list";
	assert.equal(keep('"title": Old\n"hide": [Due]'), `${head}\n"hide": [Due]`);
	assert.equal(keep("# mine\nview: board\nhide:\n- Due"), `${head}\n# mine\nhide:\n- Due`);
	assert.equal(keep("{database: Tasks, hide: [Due]}"), null);
	assert.equal(keep("  hide: [Due]"), null);
	assert.equal(keep("database: Tasks\nhide: [\n  Due\n]"), null);
});

/** Run one edit on a note, with Obsidian naming the given lines as the block. */
async function editBlock(
	text: string,
	from: number,
	to: number,
	change: (body: string) => string | null = (body) => setBlockKey(body, "view", "list"),
	seen = text
) {
	const file = Object.assign(new TFile(), { path: "N.md" });
	let after = text;
	const app = {
		vault: {
			getAbstractFileByPath: () => file,
			process: async (_file: TFile, work: (data: string) => string) => void (after = work(text)),
		},
	};
	const ctx = { sourcePath: "N.md", getSectionInfo: () => ({ text: seen, lineStart: from, lineEnd: to }) };
	notices.length = 0;
	const ok = await updateBlockBody(app as never, ctx as never, host(), "notion-db", change);
	return { ok, after, said: notices.join() };
}

test("a block is rewritten in place whatever its fence looks like", async () => {
	for (const [before, want] of [
		["a\n```notion-db\ndatabase: T\nview: board\n```\nb", "a\n```notion-db\ndatabase: T\nview: list\n```\nb"],
		["a\n~~~~ notion-db\ndatabase: T\nview: board\n~~~~\nb", "a\n~~~~ notion-db\ndatabase: T\nview: list\n~~~~\nb"],
		["a\n- ````notion-db\n  database: T\n  view: board\n  ````\nb", "a\n- ````notion-db\n  database: T\n  view: list\n  ````\nb"],
		["a\n> ```notion-db\n> database: T\n> view: board\n> ```\nb", "a\n> ```notion-db\n> database: T\n> view: list\n> ```\nb"],
		["a\r\n```notion-db\r\ndatabase: T\r\nview: board\r\n```\r\nb", "a\r\n```notion-db\r\ndatabase: T\r\nview: list\r\n```\r\nb"],
		["a\n```notion-db\n  database: T\n  view: board\n```\nb", "a\n```notion-db\ndatabase: T\nview: list\n```\nb"],
	]) {
		const { ok, after, said } = await editBlock(before, 1, 4);
		assert.equal(after, want);
		assert.equal(ok, true);
		assert.equal(said, "");
	}
});

test("lines that are not this block are left alone, and the user is told", async () => {
	const block = "```notion-db\ndatabase: T\nview: board\n```";
	for (const [text, from, to] of [
		[`one\n${block}\ntwo`, 0, 3],
		[`${block}\n\n${block}`, 0, 8],
		["```notion-chart\ndatabase: T\n```", 0, 2],
		["- item\n- item\n- item", 0, 2],
		["> ```notion-db\ndatabase: T\n> ```", 0, 2],
	] as [string, number, number][]) {
		const { ok, after, said } = await editBlock(text, from, to);
		assert.equal(after, text);
		assert.equal(ok, false);
		assert.match(said, /Couldn't tell which block this is/);
	}
});

/** Seen in Obsidian: in reading view a block's section is its whole list or callout. */
test("a block inside a list or callout is found in it, unless the note has moved on", async () => {
	for (const text of [
		"> [!note] Title\n> before\n> ```notion-db\n> database: T\n> view: board\n> ```\n> after",
		"- one\n- two\n  ```notion-db\n  database: T\n  view: board\n  ```\n- three",
	]) {
		const to = text.split("\n").length - 1;
		const { ok, after } = await editBlock(text, 0, to);
		assert.equal(ok, true);
		assert.equal(after, text.replace("view: board", "view: list"));
		const stale = await editBlock(text, 0, to, undefined, `new line\n${text}`);
		assert.equal(stale.after, text);
		assert.equal(stale.ok, false);
	}
});

/** One that cannot be read must not leave the other looking like the only one. */
test("two blocks in one list or callout are never taken for each other", async () => {
	const settings = (name: string, lead: string) => `${lead}database: ${name}\n${lead}view: board\n`;
	const inCallout = "> ```notion-db\n" + settings("B", "> ") + "> ```";
	const inList = "- ```notion-db\n" + settings("B", "  ") + "  ```";
	for (const text of [
		"> [!note] T\n> ```notion-db\n>database: A\n> view: board\n> ```\n>\n" + inCallout,
		"- > ```notion-db\n" + settings("A", "  > ") + "  > ```\n" + inList,
		"- - ```notion-db\n" + settings("A", "    ") + "    ```\n" + inList,
		"- ````md\n  ```notion-db\n" + settings("A", "  ") + "  ```\n  ````\n- > ```notion-db\n" + settings("B", "  > ") + "  > ```",
		"> [!note] T\n" + inCallout + "\n>\n> ```notion-db\n" + settings("A", "> ").trimEnd(),
		"- ```notion-db\n" + settings("A", "  ") + inList,
	]) {
		const { ok, after, said } = await editBlock(text, 0, text.split("\n").length - 1, () => "database: C");
		assert.equal(after, text);
		assert.equal(ok, false);
		assert.match(said, /Couldn't tell which block this is/);
	}
});

/** Reproduced in 1.9.0: an unclosed block in a list borrowed a later item's closing fence and deleted the items between. */
test("a list block with no closing fence of its own never reaches a later item's fence", async () => {
	for (const text of [
		"- ~~~notion-db\n  database: A\n  group: s\n- buy milk\n- ~~~js\n  code()\n  ~~~\n- last",
		"1. ```notion-db\n   database: A\n2. buy milk\n3. ```js\n   code()\n   ```\n4. last",
		// A tab runs to the next multiple of four, so two spaces and a tab are four columns, not six.
		"- a\n    - ~~~notion-db\n      database: A\n  \t- milk\n  \t- ~~~js\n  \t  code\n  \t  ~~~",
	]) {
		const { ok, after, said } = await editBlock(text, 0, text.split("\n").length - 1, () => "database: C");
		assert.equal(after, text);
		assert.equal(ok, false);
		assert.match(said, /Couldn't tell which block this is/);
	}
});

/** A quote mark takes one space after it, so `>- ` has one space fewer than the lines under it would need. */
test("a list in a quote with no space after the mark is left alone", async () => {
	for (const text of [
		// Unclosed, and a later item's fence is close enough to look like its own.
		">- ~~~notion-db\n>   database: A\n>  - buy milk\n>  - call mum\n>  ~~~js\n>  code\n>  ~~~",
		// Closed, but the settings would be written one space short and drop out of the item.
		">- ```notion-db\n>   database: A\n>   ```",
		"> >1. ```notion-db\n> >    database: A\n> >    ```",
	]) {
		const { ok, after, said } = await editBlock(text, 0, text.split("\n").length - 1, () => "database: C");
		assert.equal(after, text);
		assert.equal(ok, false);
		assert.match(said, /Couldn't tell which block this is/);
	}
	// With the space it is read as before.
	const spaced = "> - ```notion-db\n>   database: A\n>   ```";
	assert.equal((await editBlock(spaced, 0, 2, () => "database: C")).after, "> - ```notion-db\n>   database: C\n>   ```");
});

test("a list block indented with tabs or more deeply than its fence is still found", async () => {
	for (const text of [
		"- ```notion-db\n\tdatabase: T\n\tview: board\n  ```\n- last",
		"- ```notion-db\n    database: T\n    view: board\n  ```\n- last",
		"\t- ```notion-db\n\t  database: T\n\t  view: board\n\t  ```\n- last",
		"-\t```notion-db\n\tdatabase: T\n\tview: board\n\t```\n- last",
		"1.\t```notion-db\n    database: T\n    view: board\n    ```\n2. last",
		"\t-\t```notion-db\n\t\tdatabase: T\n\t\tview: board\n\t\t```\n- last",
		"- one\n  ```notion-db\n  database: T\n\n  view: board\n  ```\n- last",
	]) {
		const { ok, after } = await editBlock(text, 0, text.split("\n").length - 1);
		assert.equal(ok, true, text);
		assert.match(after, /view: list/);
		assert.equal(after.split("\n").length, text.split("\n").length);
	}
});

test("an edit that would leave broken or missing settings is not written", async () => {
	const text = "```notion-db\n{database: T, hide: [a]}\n```";
	const refused = await editBlock(text, 0, 2, (old) => keepOtherKeys(old, "database: T", new Set(["database"])));
	assert.equal(refused.after, text);
	assert.match(refused.said, /could not be changed safely/);
	const broken = await editBlock('```notion-db\n{"database": "T"}\n```', 0, 2);
	assert.equal(broken.ok, false);
	assert.match(broken.after, /^```notion-db\n\{"database": "T"\}\n```$/);
});

/** The window once passed conditions around as text, which split this one in two. */
test("the colour rules window keeps a value holding 'or' in one piece", () => {
	const filter: FilterGroup = {
		conjunction: "or",
		rules: [
			{ property: "Name", operator: "is", value: "this or that" },
			{ property: "Name", operator: "is", value: "x" },
		],
	};
	const before = JSON.stringify(filter);
	const { body, saved } = openRules([{ color: "red", filter }]);
	const values = all(body, "input.nfo-filter-value") as HTMLInputElement[];
	assert.deepEqual(values.map((input) => input.value), ["this or that", "x"]);
	values[1].value = "R or D";
	values[1].dispatchEvent(new Event("input"));
	assert.equal(JSON.stringify(filter), before, "nothing changes before Save");
	pressButton("Save");
	const rules = saved()!;
	assert.deepEqual(rules[0].filter.rules.map((rule) => "value" in rule && rule.value), ["this or that", "R or D"]);
	assert.deepEqual(
		parseViewBlock(setBlockKey("database: Tasks", "colors", colorRulesValue(rules))).config!.colorRules,
		rules
	);
});

test("saving a view's settings keeps awkward property names whole", () => {
	const store = { get: () => makeSchema() } as never;
	const config = parseViewBlock(
		"database: Tasks\nview: board\ngroup: \"#1\"\nproperties: [\"Stage: now\", \"Cost, net\", \"Due\"]\nsort: [\"Cost, net desc\"]"
	).config!;
	const modal = new InsertViewModal({} as never, store, () => undefined, config);
	const body = (modal as unknown as { buildBody(): string }).buildBody();
	assert.match(body, /^group: "#1"$/m);
	assert.match(body, /^properties: \["Stage: now", "Cost, net", Due\]$/m);
	assert.match(body, /^sort:\n {2}- Cost, net desc$/m);
});
