/**
 * Timeline dependencies: arrows, conflicts, dragging bars, and shifting what a
 * moved bar blocks. The suite runs in three time zones, two with clock changes.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { all, click, host, installDom, settle } from "./dom";
import { clickMenuItem, menuTitles, Notice } from "./obsidian-stub";

installDom();

import { blockerGraph, conflicts, planShift, readStamp, shiftValue, Span } from "../src/db/dependencies";
import { LONG_PRESS_MS } from "../src/utils/drag";
import { renderDatabaseView } from "../src/views/renderer";
import { surfaceState } from "../src/views/viewState";
import { ViewContext } from "../src/views/context";
import { parseViewBlock } from "../src/views/config";
import { InsertViewModal } from "../src/ui/modals";
import { DatabaseStore } from "../src/db/store";
import { DatabaseRow, DatabaseSchema, ViewConfig } from "../src/types";

const span = (start: string, end = start): Span => ({
	start: readStamp(start)!,
	end: readStamp(end)!,
});

// --- the arithmetic ---------------------------------------------------------

test("a shifted value keeps its time and offset across a clock change", () => {
	// 8 March (America) and 29 March (Europe) 2026 are the clock changes.
	assert.equal(shiftValue("2026-03-07", 2), "2026-03-09");
	assert.equal(shiftValue("2026-03-28", 1), "2026-03-29");
	assert.equal(shiftValue("2026-03-29", 1), "2026-03-30");
	assert.equal(shiftValue("2026-03-07T02:30", 1), "2026-03-08T02:30");
	assert.equal(shiftValue("2026-03-28 23:30", 1), "2026-03-29 23:30");
	assert.equal(shiftValue("2026-03-08T02:30:00-05:00", 1), "2026-03-09T02:30:00-05:00");
	assert.equal(shiftValue("2026-12-31", 1), "2027-01-01");
	assert.equal(shiftValue(new Date("2026-03-07"), 1), "2026-03-08");
	assert.equal(shiftValue("soon", 1), null);
});

test("a row starting before its blocker ends is a conflict", () => {
	// A date-only end includes its whole day.
	assert.equal(conflicts(span("2026-03-08"), span("2026-03-06", "2026-03-08")), true);
	assert.equal(conflicts(span("2026-03-09"), span("2026-03-06", "2026-03-08")), false);
	// With times, the hour decides.
	assert.equal(conflicts(span("2026-03-08T09:00"), span("2026-03-08T08:00", "2026-03-08T10:00")), true);
	assert.equal(conflicts(span("2026-03-08T10:00"), span("2026-03-08T08:00", "2026-03-08T10:00")), false);
	// One with a time, one without.
	assert.equal(conflicts(span("2026-03-29"), span("2026-03-29T12:00")), true);
	assert.equal(conflicts(span("2026-03-29T00:00"), span("2026-03-28")), false);
});

const plan = (links: Record<string, string[]>, spans: Record<string, Span>, moved: string, to: Span) =>
	Object.fromEntries(
		planShift(new Map(Object.entries(links)), (path) => spans[path] ?? null, moved, to)
	);

test("shifting follows a chain, forwards only", () => {
	const spans = {
		b: span("2026-03-05", "2026-03-06"),
		c: span("2026-03-07"),
		d: span("2026-03-20"),
	};
	const links = { a: ["b"], b: ["c"], c: ["d"] };
	assert.deepEqual(plan(links, spans, "a", span("2026-03-02", "2026-03-08")), { b: 4, c: 4 });
	assert.deepEqual(plan(links, spans, "a", span("2026-02-01")), {});
});

test("a row blocked twice is pushed past the later blocker", () => {
	const spans = { b: span("2026-03-03"), c: span("2026-03-04", "2026-03-10"), d: span("2026-03-05") };
	const links = { a: ["b", "c"], b: ["d"], c: ["d"] };
	assert.deepEqual(plan(links, spans, "a", span("2026-03-05")), { b: 3, c: 2, d: 8 });
});

test("a dependency cycle stops instead of looping", () => {
	const spans = { a: span("2026-03-01"), b: span("2026-03-02"), c: span("2026-03-03") };
	const links = { a: ["b"], b: ["c"], c: ["a", "b"] };
	assert.deepEqual(plan(links, spans, "a", span("2026-03-05")), { b: 4, c: 4 });
});

test("links are resolved to notes, and ambiguous or self links are ignored", () => {
	const row = (path: string, blocked: unknown): DatabaseRow => ({
		path,
		name: path.split("/").pop()!.replace(".md", ""),
		values: { blocked },
		ctime: 0,
		mtime: 0,
	});
	const graph = blockerGraph(
		[
			row("T/A.md", []),
			row("T/B.md", ["[[A]]", "B", "missing"]),
			row("T/x/A2.md", []),
			row("T/C.md", "B"),
		],
		"blocked"
	);
	assert.deepEqual([...graph], [["T/A.md", ["T/B.md"]], ["T/B.md", ["T/C.md"]]]);
});

// --- the view ---------------------------------------------------------------

const schema: DatabaseSchema = {
	id: "db-deps",
	name: "Plan",
	folder: "Plan",
	createdAt: 0,
	views: [],
	properties: [
		{ id: "start", name: "Start", type: "date" },
		{ id: "end", name: "End", type: "date" },
		{ id: "blocked", name: "Blocked by", type: "relation", relationDatabaseId: "db-deps" },
		{ id: "made", name: "Made", type: "created" },
		{ id: "other", name: "Elsewhere", type: "relation", relationDatabaseId: "db-else" },
	],
};

type Raw = Record<string, Record<string, unknown>>;

const chain = (): Raw => ({
	Design: { start: "2026-03-02", end: "2026-03-04" },
	Build: { start: "2026-03-05T09:00", end: "2026-03-07T17:00", blocked: ["Design"] },
	Ship: { start: "2026-03-09", blocked: ["Build"] },
});

function mount(raw: Raw = chain(), view: Partial<ViewConfig> = {}) {
	const container = host();
	document.body.appendChild(container);
	surfaceState(container).timelineAnchor = new Date(2026, 2, 1);
	const writes: string[] = [];
	const opened: string[] = [];
	const persisted: Array<[string, string]> = [];
	/** Called before every write; throw from it to fail that one. */
	const failing: { next?: () => void } = {};
	const path = (name: string) => `Plan/${name}.md`;
	const nameOf = (p: string) => p.slice(5, -3);
	const rows = (): DatabaseRow[] =>
		Object.entries(raw).map(([name, values]) => ({
			path: path(name),
			name,
			values: Object.fromEntries(
				Object.entries(values).map(([k, v]) => [
					k,
					k === "blocked" ? v : String(v).slice(0, 10),
				])
			),
			ctime: 0,
			mtime: 0,
		}));
	const config = {
		id: "v",
		name: "",
		type: "timeline",
		databaseId: schema.id,
		timelineStart: "start",
		timelineEnd: "end",
		blockedBy: "blocked",
		...view,
	} as ViewConfig;
	const ctx = {
		app: { workspace: {} },
		store: {
			rows,
			getFile: (p: string) => (opened.push(p), null),
			optionFor: () => undefined,
			rawValue: (p: string, key: string) => raw[nameOf(p)]?.[key],
			changeValue: async (_s: unknown, p: string, key: string, change: (held: unknown) => unknown) => {
				await failing.next?.();
				const value = change(raw[nameOf(p)][key]);
				writes.push(`${nameOf(p)}.${key}=${String(value)}`);
				raw[nameOf(p)][key] = value;
				return value;
			},
		} as unknown as DatabaseStore,
		schema,
		sourcePath: "Note.md",
		persistKey: (key: string, value: string) => persisted.push([key, value]),
		refresh: () => renderDatabaseView(container, ctx, config),
	} as unknown as ViewContext;
	renderDatabaseView(container, ctx, config);
	const bar = (name: string) =>
		container.querySelector<HTMLElement>(`.nfo-timeline-bar[data-path="${path(name)}"]`)!;
	return { container, writes, opened, persisted, raw, bar, config, ctx, failing };
}

function pointer(el: Element | Document, type: string, x = 0, pointerType = "mouse") {
	const evt = new Event(type, { bubbles: true, cancelable: true });
	Object.assign(evt, { clientX: x, clientY: 0, pointerType, button: 0 });
	el.dispatchEvent(evt);
}

/** Drag by whole days; a day column is 34px wide. */
async function drag(el: Element, days: number) {
	pointer(el, "pointerdown", 500);
	pointer(document, "pointermove", 500 + days * 34);
	pointer(document, "pointerup", 500 + days * 34);
	await settle(10);
}

test("arrows join each blocker to what it blocks, and conflicts are marked", () => {
	const raw = chain();
	raw.Ship.start = "2026-03-06";
	const { container, bar } = mount(raw);
	const arrows = all(container, ".nfo-dep-arrow").map(
		(a) => `${a.getAttribute("data-from")}>${a.getAttribute("data-to")}`
	);
	assert.deepEqual(arrows, [
		"Plan/Design.md>Plan/Build.md",
		"Plan/Build.md>Plan/Ship.md",
	]);
	assert.equal(container.querySelectorAll(".nfo-dep-conflict").length, 1);
	assert.ok(bar("Ship").classList.contains("nfo-timeline-conflict"));
	assert.match(bar("Ship").getAttribute("title") ?? "", /Starts before “Build” ends/);
	assert.ok(!bar("Build").classList.contains("nfo-timeline-conflict"));
});

test("without a blocked-by setting there are no arrows", () => {
	const { container } = mount(chain(), { blockedBy: undefined });
	assert.equal(all(container, ".nfo-dep-arrow").length, 0);
});

test("dragging a bar moves it, keeping its length and times, and shifts nothing by default", async () => {
	const { bar, writes, opened } = mount();
	const moving = bar("Build");
	await drag(moving, 3);
	click(moving);
	assert.deepEqual(writes, ["Build.start=2026-03-08T09:00", "Build.end=2026-03-10T17:00"]);
	assert.deepEqual(opened, [], "the drag also opened the row");
});

test("a touch long press drags too", async () => {
	const { bar, writes } = mount();
	pointer(bar("Ship"), "pointerdown", 500, "touch");
	await settle(LONG_PRESS_MS + 60);
	pointer(document, "pointermove", 534, "touch");
	pointer(document, "pointerup", 534, "touch");
	await settle(10);
	assert.deepEqual(writes, ["Ship.start=2026-03-10"]);
});

test("the ends of a bar resize it, never past each other", async () => {
	const { bar, writes } = mount();
	await drag(bar("Design").querySelector(".nfo-timeline-resize-end")!, 2);
	assert.deepEqual(writes, ["Design.end=2026-03-06"]);
	writes.length = 0;
	await drag(bar("Design").querySelector(".nfo-timeline-resize-start")!, 30);
	assert.deepEqual(writes, ["Design.start=2026-03-06"]);
});

test("with shifting on, a later blocker pushes the whole chain", async () => {
	const { bar, writes } = mount(chain(), { shiftDependents: true });
	await drag(bar("Design"), 3);
	assert.deepEqual(writes, [
		"Design.start=2026-03-05",
		"Design.end=2026-03-07",
		"Build.start=2026-03-08T09:00",
		"Build.end=2026-03-10T17:00",
		"Ship.start=2026-03-11",
	]);
});

test("moving a blocker earlier moves nothing else", async () => {
	const { bar, writes } = mount(chain(), { shiftDependents: true });
	await drag(bar("Build"), -1);
	assert.equal(writes.length, 2, writes.join());
});

test("shifting round a cycle ends", async () => {
	const raw = chain();
	raw.Design.blocked = ["Ship"];
	const { bar, writes } = mount(raw, { shiftDependents: true });
	await drag(bar("Design"), 10);
	assert.equal(writes.filter((w) => w.startsWith("Design.")).length, 2, writes.join());
});

test("bars move and resize from the keyboard", async () => {
	const { bar, writes } = mount();
	const key = async (name: string, init: Record<string, unknown>) => {
		const evt = new Event("keydown", { bubbles: true, cancelable: true });
		Object.assign(evt, init);
		bar(name).dispatchEvent(evt);
		await settle(10);
	};
	await key("Design", { key: "ArrowRight" });
	await key("Design", { key: "ArrowRight", shiftKey: true });
	assert.deepEqual(writes, [
		"Design.start=2026-03-03",
		"Design.end=2026-03-05",
		"Design.end=2026-03-06",
	]);
});

test("a computed date cannot be dragged", async () => {
	const { container, writes } = mount(
		{ A: { made: "2026-03-05" } },
		{ timelineStart: "made", timelineEnd: undefined }
	);
	await drag(container.querySelector(".nfo-timeline-bar")!, 3);
	assert.deepEqual(writes, []);
});

test("the dependency settings are chosen in the view", () => {
	const { container, persisted, config } = mount(chain(), { blockedBy: undefined });
	const open = () => click(container.querySelector(".nfo-timeline-deps"));
	open();
	assert.ok(menuTitles().includes("Blocked by"));
	assert.ok(!menuTitles().includes("Elsewhere"), "a relation to another database was offered");
	clickMenuItem("Blocked by");
	open();
	clickMenuItem("Shift dependents when a blocker moves later");
	assert.deepEqual(persisted, [["blocked_by", "blocked"], ["shift", "true"]]);
	assert.equal(config.shiftDependents, true);
});

test("a blocked-by setting naming the wrong property says what to choose", () => {
	const { container } = mount(chain(), { blockedBy: "other" });
	assert.match(container.querySelector(".nfo-view-needs")?.textContent ?? "", /relation .*this database/i);
});

test("blocked_by and shift parse, and the settings dialog writes them back", () => {
	const source = "database: Plan\nview: timeline\nstart: start\nend: end\nblocked_by: blocked\nshift: true";
	const parsed = parseViewBlock(source).config!;
	assert.equal(parsed.blockedBy, "blocked");
	assert.equal(parsed.shiftDependents, true);
	assert.equal(parseViewBlock("database: Plan\nview: timeline").config!.shiftDependents, undefined);
	const store = { get: () => schema } as unknown as DatabaseStore;
	const modal = new InsertViewModal({} as never, store, () => undefined, parsed);
	const block = (modal as unknown as { buildBody(): string }).buildBody();
	const again = parseViewBlock(block.replace(/```(notion-db)?\n?/g, "")).config;
	assert.deepEqual(again, parsed);
});

test("a date written out in words can still be moved", () => {
	assert.equal(shiftValue("10 March 2026", 2), "2026-03-12");
	assert.equal(readStamp("10 March 2026")?.day, readStamp("2026-03-10")?.day);
});

function press(target: Element, init: Record<string, unknown>): void {
	target.dispatchEvent(Object.assign(new Event("keydown", { bubbles: true, cancelable: true }), init));
}

test("two quick arrow presses move a bar two days", async () => {
	const { bar, raw } = mount();
	const pressed = bar("Design");
	press(pressed, { key: "ArrowRight" });
	press(pressed, { key: "ArrowRight" });
	await settle(20);
	assert.deepEqual(raw.Design, { start: "2026-03-04", end: "2026-03-06" });
});

test("a move that fails part way says how far it got", async () => {
	const { bar, failing, writes } = mount(chain(), { shiftDependents: true });
	let left = 3;
	failing.next = () => {
		if (left-- === 0) throw new Error("locked");
	};
	Notice.shown.length = 0;
	await drag(bar("Design"), 3);
	assert.equal(writes.length, 3);
	assert.deepEqual(Notice.shown.map((n) => n.message), ["Moved 3 of 5 dates before stopping."]);

	failing.next = () => {
		throw new Error("locked");
	};
	Notice.shown.length = 0;
	await drag(bar("Design"), 1);
	assert.match(Notice.shown.map((n) => n.message).join(), /not changed/);

	failing.next = undefined;
	writes.length = 0;
	await drag(bar("Ship"), 1);
	assert.equal(writes.length, 1, "a failed move blocked the next one");
});

test("a bar moved from the keyboard keeps the focus however often it is redrawn", async () => {
	const { bar, ctx } = mount();
	const focused = () => document.activeElement?.getAttribute("data-path");
	bar("Design").focus();
	press(bar("Design"), { key: "ArrowRight" });
	await settle(10);
	assert.equal(focused(), "Plan/Design.md");
	// The store's own change event draws the view again a moment later.
	ctx.refresh();
	assert.equal(focused(), "Plan/Design.md");
});
