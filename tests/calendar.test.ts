/**
 * The calendar: a month or a week, and entries dragged to another day. The suite
 * runs in three time zones, two with clock changes, and the week shown here holds
 * the American one (8 March 2026).
 */
import assert from "node:assert/strict";
import test from "node:test";

import { all, click, host, installDom, settle, texts } from "./dom";

installDom();

import { addDays, weekDays, weekTitle } from "../src/utils/dates";
import { LONG_PRESS_MS } from "../src/utils/drag";
import { renderDatabaseView } from "../src/views/renderer";
import { surfaceState } from "../src/views/viewState";
import { ViewContext } from "../src/views/context";
import { DatabaseStore } from "../src/db/store";
import { coerce } from "../src/db/value";
import { DatabaseRow, DatabaseSchema, ViewConfig } from "../src/types";

// --- the dates ---------------------------------------------------------------

const names = (days: Date[]) => days.map((d) => `${d.getMonth() + 1}/${d.getDate()}`);

test("a week runs from Sunday to Saturday, across clock changes and new years", () => {
	assert.deepEqual(names(weekDays(new Date(2026, 2, 11))), ["3/8", "3/9", "3/10", "3/11", "3/12", "3/13", "3/14"]);
	// A Sunday is its own week's first day; a Saturday its last.
	assert.equal(names(weekDays(new Date(2026, 2, 8)))[0], "3/8");
	assert.equal(names(weekDays(new Date(2026, 2, 14)))[0], "3/8");
	assert.deepEqual(names(weekDays(new Date(2026, 2, 29))), ["3/29", "3/30", "3/31", "4/1", "4/2", "4/3", "4/4"]);
	assert.deepEqual(names(weekDays(new Date(2026, 11, 31))), ["12/27", "12/28", "12/29", "12/30", "12/31", "1/1", "1/2"]);
	assert.equal(addDays(new Date(2026, 2, 7), 1).getDate(), 8);
	assert.equal(addDays(new Date(2026, 2, 28), 2).getDate(), 30);
	assert.equal(addDays(new Date(2026, 0, 31), 1).getMonth(), 1);
});

test("a week is titled without repeating what it shares", () => {
	assert.equal(weekTitle(new Date(2026, 2, 11)), "Mar 8 – 14, 2026");
	assert.equal(weekTitle(new Date(2026, 2, 31)), "Mar 29 – Apr 4, 2026");
	assert.equal(weekTitle(new Date(2026, 11, 31)), "Dec 27, 2026 – Jan 2, 2027");
});

// --- the view ----------------------------------------------------------------

const schema: DatabaseSchema = {
	id: "db-cal",
	name: "Plan",
	folder: "Plan",
	createdAt: 0,
	views: [],
	properties: [
		{ id: "due", name: "Due", type: "date" },
		{ id: "made", name: "Made", type: "created" },
	],
};

type Raw = Record<string, Record<string, unknown>>;

const week = (): Raw => ({
	Late: { due: "2026-03-10T14:00", made: "2026-03-01" },
	Early: { due: "2026-03-10T09:30", made: "2026-03-01" },
	Plain: { due: "2026-03-12", made: "2026-03-01" },
	Later: { due: "2026-03-20", made: "2026-03-01" },
});

function mount(raw: Raw = week(), view: Partial<ViewConfig> = {}, day = new Date(2026, 2, 11)) {
	const container = host();
	document.body.appendChild(container);
	surfaceState(container).calendarMonth = day;
	const writes: string[] = [];
	const opened: string[] = [];
	const path = (name: string) => `Plan/${name}.md`;
	const nameOf = (p: string) => p.slice(5, -3);
	const rows = (): DatabaseRow[] =>
		Object.entries(raw).map(([name, values]) => ({
			path: path(name),
			name,
			// As the store reads a note: a date loses its time of day, and the note still holds it.
			values: Object.fromEntries(Object.entries(values).map(([key, value]) => [key, coerce(schema.properties.find((p) => p.id === key)!, value)])),
			ctime: 0,
			mtime: 0,
		})) as unknown as DatabaseRow[];
	const config = { id: "v", name: "", type: "calendar", databaseId: schema.id, dateProperty: "due", ...view } as ViewConfig;
	const ctx = {
		app: { workspace: {} },
		store: {
			rows,
			getFile: (p: string) => (opened.push(p), null),
			optionFor: () => undefined,
			rawValue: (p: string, key: string) => raw[nameOf(p)]?.[key],
			changeValue: async (_s: unknown, p: string, key: string, change: (held: unknown) => unknown) => {
				const value = change(raw[nameOf(p)][key]);
				writes.push(`${nameOf(p)}.${key}=${String(value)}`);
				raw[nameOf(p)][key] = value;
				return value;
			},
		} as unknown as DatabaseStore,
		schema,
		sourcePath: "Note.md",
		refresh: () => renderDatabaseView(container, ctx, config),
	} as unknown as ViewContext;
	renderDatabaseView(container, ctx, config);
	const chip = (name: string) =>
		all(container, ".nfo-calendar-event").find((el) => el.getAttribute("data-path") === path(name))!;
	const cell = (day: string) => container.querySelector<HTMLElement>(`.nfo-calendar-cell[data-day="${day}"]`)!;
	const title = () => container.querySelector(".nfo-calendar-title")?.textContent ?? "";
	return { container, writes, opened, raw, chip, cell, title, ctx };
}

const mode = (container: HTMLElement, label: string) =>
	all(container, ".nfo-calendar-mode").find((el) => el.textContent === label)!;

test("the Week button shows the seven days around the day on show, with their entries", () => {
	const { container, title, cell } = mount();
	assert.equal(all(container, ".nfo-calendar-cell").length, 42);
	click(mode(container, "Week"));
	assert.equal(title(), "Mar 8 – 14, 2026");
	assert.equal(all(container, ".nfo-calendar-cell").length, 7);
	assert.equal(mode(container, "Week").getAttribute("aria-pressed"), "true");
	assert.equal(mode(container, "Month").getAttribute("aria-pressed"), "false");
	assert.deepEqual(
		all(container, ".nfo-calendar-cell").map((c) => c.getAttribute("data-day")),
		["2026-03-08", "2026-03-09", "2026-03-10", "2026-03-11", "2026-03-12", "2026-03-13", "2026-03-14"]
	);
	assert.deepEqual(texts(cell("2026-03-10"), ".nfo-calendar-event"), ["09:30Early", "14:00Late"]);
	assert.deepEqual(texts(cell("2026-03-12"), ".nfo-calendar-event"), ["Plain"]);
	assert.equal(all(container, ".nfo-calendar-event").length, 3, "an entry from another week was drawn");
});

test("the arrows move a week at a time, Today comes back, and Month goes back to the month", () => {
	const { container, title } = mount();
	click(mode(container, "Week"));
	const next = all(container, ".nfo-calendar-nav-btn")[1];
	click(next);
	assert.equal(title(), "Mar 15 – 21, 2026");
	assert.deepEqual(texts(container, ".nfo-calendar-event"), ["Later"]);
	click(all(container, ".nfo-calendar-nav-btn")[0]);
	click(all(container, ".nfo-calendar-nav-btn")[0]);
	assert.equal(title(), "Mar 1 – 7, 2026");
	click(container.querySelector(".nfo-calendar-today"));
	assert.equal(title(), weekTitle(new Date()));
	click(mode(container, "Month"));
	assert.match(title(), /^[A-Z][a-z]+ \d{4}$/);
	assert.equal(all(container, ".nfo-calendar-cell").length, 42);
});

test("a view can start on the week, and the choice made on the page wins", () => {
	const { container, title } = mount(week(), { timelineScale: "week" });
	assert.equal(all(container, ".nfo-calendar-cell").length, 7);
	assert.equal(title(), "Mar 8 – 14, 2026");
	click(mode(container, "Month"));
	assert.equal(all(container, ".nfo-calendar-cell").length, 42);
});

// --- dragging ------------------------------------------------------------------

function pointer(el: Element | Document, type: string, x = 0, pointerType = "mouse") {
	const evt = new Event(type, { bubbles: true, cancelable: true });
	Object.assign(evt, { clientX: x, clientY: 0, pointerType, button: 0 });
	el.dispatchEvent(evt);
}

/** Drag an entry and let go over `over`, which is what the page reports under the pointer there. */
async function drag(el: Element, over: Element | null, pointerType = "mouse") {
	(document as unknown as { elementFromPoint: () => Element | null }).elementFromPoint = () => over;
	pointer(el, "pointerdown", 0, pointerType);
	if (pointerType === "touch") await settle(LONG_PRESS_MS + 60);
	pointer(document, "pointermove", 60, pointerType);
	pointer(document, "pointerup", 60, pointerType);
	await settle(10);
}

test("dragging an entry to another day moves its date, and keeps its time", async () => {
	const { container, chip, cell, writes, opened, raw } = mount();
	click(mode(container, "Week"));
	await drag(chip("Late"), cell("2026-03-13"));
	assert.deepEqual(writes, ["Late.due=2026-03-13T14:00"]);
	assert.equal(raw.Late.due, "2026-03-13T14:00");
	assert.deepEqual(opened, [], "the drag also opened the row");
	// The calendar is drawn again with it in its new day.
	assert.deepEqual(texts(cell("2026-03-13"), ".nfo-calendar-event"), ["14:00Late"]);
	assert.deepEqual(texts(cell("2026-03-10"), ".nfo-calendar-event"), ["09:30Early"]);
});

test("a plain date stays a plain date, across the clock change, and back a day too", async () => {
	const { container, chip, cell, writes } = mount();
	click(mode(container, "Week"));
	await drag(chip("Plain"), cell("2026-03-08"));
	await drag(chip("Plain"), cell("2026-03-14"));
	assert.deepEqual(writes, ["Plain.due=2026-03-08", "Plain.due=2026-03-14"]);
});

test("dropping on its own day, or off the grid, writes nothing and opens nothing", async () => {
	const { container, chip, cell, writes, opened } = mount();
	click(mode(container, "Week"));
	await drag(chip("Plain"), cell("2026-03-12"));
	await drag(chip("Plain"), container.querySelector(".nfo-calendar-title"));
	await drag(chip("Plain"), null);
	assert.deepEqual(writes, []);
	// A drag that ends on the entry itself is followed by a click, which is not a click.
	await drag(chip("Plain"), cell("2026-03-12"));
	click(chip("Plain"));
	assert.deepEqual(opened, []);
	// A press that never became a drag is a click, and opens the row.
	pointer(chip("Plain"), "pointerdown");
	pointer(document, "pointerup");
	click(chip("Plain"));
	assert.deepEqual(opened, ["Plan/Plain.md"]);
});

test("an entry can be dragged to a day of another month in the month view", async () => {
	const { chip, cell, writes } = mount();
	const outside = all(cell("2026-03-10").parentElement!, ".nfo-calendar-cell").find((c) =>
		c.classList.contains("nfo-calendar-outside")
	)!;
	await drag(chip("Plain"), outside);
	assert.equal(writes.length, 1);
	assert.equal(writes[0], `Plain.due=${outside.getAttribute("data-day")}`);
});

test("a long press drags by finger", async () => {
	const { container, chip, cell, writes } = mount();
	click(mode(container, "Week"));
	await drag(chip("Plain"), cell("2026-03-09"), "touch");
	assert.deepEqual(writes, ["Plain.due=2026-03-09"]);
});

test("the arrow keys move a focused entry a day or a week", async () => {
	const { container, chip, writes } = mount();
	click(mode(container, "Week"));
	const press = (el: Element, key: string, init: Record<string, unknown> = {}) =>
		el.dispatchEvent(Object.assign(new Event("keydown", { bubbles: true, cancelable: true }), { key, ...init }));
	press(chip("Plain"), "ArrowRight");
	await settle(10);
	press(chip("Plain"), "ArrowLeft");
	await settle(10);
	press(chip("Plain"), "ArrowDown");
	await settle(10);
	assert.deepEqual(writes, ["Plain.due=2026-03-13", "Plain.due=2026-03-12", "Plain.due=2026-03-19"]);
	// With a modifier it is somebody else's shortcut.
	press(chip("Late"), "ArrowRight", { metaKey: true });
	press(chip("Late"), "ArrowRight", { shiftKey: true });
	await settle(10);
	assert.equal(writes.length, 3);
});

test("a date the plugin works out cannot be dragged", async () => {
	const { container, chip, cell, writes } = mount(week(), { dateProperty: "made" }, new Date(2026, 2, 1));
	click(mode(container, "Week"));
	assert.equal(all(container, ".nfo-calendar-event").length, 4);
	await drag(chip("Late"), cell("2026-03-03"));
	chip("Late").dispatchEvent(
		Object.assign(new Event("keydown", { bubbles: true, cancelable: true }), { key: "ArrowRight" })
	);
	await settle(10);
	assert.deepEqual(writes, []);
	assert.match(container.querySelector(".nfo-calendar")?.getAttribute("title") ?? "", /cannot be moved/);
});

test("a move that fails says so, and leaves the date as it was", async () => {
	const { container, chip, cell, ctx, raw } = mount();
	click(mode(container, "Week"));
	(ctx.store as unknown as { changeValue: () => Promise<never> }).changeValue = () => Promise.reject(new Error("disk full"));
	const errors = console.error;
	console.error = () => undefined;
	try {
		await drag(chip("Plain"), cell("2026-03-13"));
	} finally {
		console.error = errors;
	}
	assert.equal(raw.Plain.due, "2026-03-12");
	assert.deepEqual(texts(cell("2026-03-12"), ".nfo-calendar-event"), ["Plain"]);
});
