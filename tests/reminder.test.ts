/**
 * Reminders: the time logic, with the clock passed in, and the pieces the user
 * touches, in a DOM. Every date is built from local parts so the answers are the
 * same in every time zone the runner uses.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { all, click, installDom, texts, type } from "./dom";

installDom();

import { openModals, pressButton, typeInto } from "./obsidian-stub";
import { TFile, TFolder } from "obsidian";
import {
	collectReminders,
	emptyState,
	fireTime,
	formatReminder,
	keepTime,
	parseMoment,
	parseReminder,
	renameReminders,
	Reminder,
	takeDue,
	upcoming,
} from "../src/db/reminder";
import { Reminders, reminderFields, ReminderModal } from "../src/ui/reminders";
import { DatabaseStore } from "../src/db/store";
import { PropertyModal } from "../src/ui/propertyModal";
import { DatabaseSchema } from "../src/types";

const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min);
const wall = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()];
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

/* ---------------------------------------------------------------- the text form */

test("a reminder survives being written and read back", () => {
	for (const text of ["off", "at time", "5 minutes before", "1 hour before", "2 days before"]) {
		const rule = parseReminder(text);
		assert.ok(rule, text);
		assert.equal(formatReminder(rule), text);
	}
});

test("a reminder is read the ways a person writes it, and nothing else", () => {
	assert.deepEqual(parseReminder("  2 Days  Before "), { amount: 2, unit: "days" });
	assert.deepEqual(parseReminder("1 hours before"), { amount: 1, unit: "hours" });
	assert.deepEqual(parseReminder("at the time"), { amount: 0, unit: "minutes" });
	// Some YAML readers turn an unquoted `off` into false.
	assert.equal(parseReminder(false), "off");
	for (const nonsense of ["", "soon", "-1 days before", "2 days", null, undefined, true]) {
		assert.equal(parseReminder(nonsense), null, String(nonsense));
	}
});

/* ------------------------------------------------------------------- moments */

test("a date with and without a time, in local time", () => {
	const day = parseMoment("2026-03-14");
	assert.equal(day?.hasTime, false);
	assert.deepEqual(wall(day!.date), [2026, 3, 14, 0, 0]);

	const timed = parseMoment("2026-03-14T15:30:00");
	assert.equal(timed?.hasTime, true);
	assert.deepEqual(wall(timed!.date), [2026, 3, 14, 15, 30]);
	assert.equal(timed?.key, "2026-03-14T15:30");
	assert.equal(parseMoment("2026-03-14 15:30")?.key, "2026-03-14T15:30");
	assert.equal(parseMoment("not a date"), null);
});

test("a time with a zone is an instant, and a YAML date is a calendar day", () => {
	assert.equal(parseMoment("2026-03-14T15:30Z")!.date.getTime(), Date.UTC(2026, 2, 14, 15, 30));
	const yaml = parseMoment(new Date(Date.UTC(2026, 2, 14)));
	assert.equal(yaml?.hasTime, false);
	assert.equal(yaml?.key, "2026-03-14");
});

test("a date without a time fires at the time of day from the settings", () => {
	const day = parseMoment("2026-03-14")!;
	assert.deepEqual(wall(fireTime(day, { amount: 0, unit: "minutes" }, "08:45")), [2026, 3, 14, 8, 45]);
	assert.deepEqual(wall(fireTime(day, { amount: 1, unit: "days" }, "nonsense")), [2026, 3, 13, 9, 0]);
});

test("days before keep the wall clock across both clock changes", () => {
	for (const iso of ["2026-03-09", "2026-03-30", "2026-11-02", "2026-10-26"]) {
		const fired = fireTime(parseMoment(iso)!, { amount: 2, unit: "days" }, "09:00");
		assert.equal(fired.getHours(), 9, iso);
		assert.equal(fired.getMinutes(), 0, iso);
	}
});

test("hours before are real hours, also over a clock change", () => {
	for (const iso of ["2026-03-08T03:30", "2026-03-29T03:30", "2026-11-01T01:30"]) {
		const moment = parseMoment(iso)!;
		const fired = fireTime(moment, { amount: 2, unit: "hours" }, "09:00");
		assert.equal(moment.date.getTime() - fired.getTime(), 2 * 3600e3, iso);
	}
});

test("a new date keeps the old time of day", () => {
	assert.equal(keepTime("2026-03-14T15:30", "2026-03-20"), "2026-03-20T15:30");
	assert.equal(keepTime("2026-03-14", "2026-03-20"), "2026-03-20");
	assert.equal(keepTime("2026-03-14T15:30", "2026-03-20T08:00"), "2026-03-20T08:00");
	assert.equal(keepTime("2026-03-14T15:30", null), null);
});

/* ------------------------------------------------------- firing, exactly once */

function reminder(key: string, fireAt: Date, due = fireAt, hasTime = true): Reminder {
	return { key, path: "T/a.md", rowName: "a", databaseName: "T", propertyName: "Due", due, hasTime, fireAt };
}

test("a reminder fires once, not before its time and not again after a reload", () => {
	const list = [reminder("T/a.md|due|2026-03-14", at(2026, 3, 14, 9))];
	const early = takeDue(list, emptyState(), at(2026, 3, 14, 8, 59));
	assert.deepEqual(early.due, []);
	assert.equal(early.changed, false, "nothing to write");

	const first = takeDue(list, early.state, at(2026, 3, 14, 9));
	assert.equal(first.due.length, 1);
	const reloaded = JSON.parse(JSON.stringify(first.state)) as typeof first.state;
	const again = takeDue(list, reloaded, at(2026, 3, 14, 9, 1));
	assert.deepEqual(again.due, []);
	assert.equal(again.changed, false, "an idle scan does not write");
});

test("moving the date arms it again", () => {
	const first = takeDue([reminder("T/a.md|due|2026-03-14", at(2026, 3, 14, 9))], emptyState(), at(2026, 3, 14, 9));
	const moved = takeDue([reminder("T/a.md|due|2026-03-15", at(2026, 3, 15, 9))], first.state, at(2026, 3, 15, 9));
	assert.equal(moved.due.length, 1);
});

test("a snoozed reminder comes back when the snooze runs out", () => {
	const list = [reminder("k", at(2026, 3, 14, 9))];
	const { state } = takeDue(list, emptyState(), at(2026, 3, 14, 9));
	state.snoozed.k = at(2026, 3, 14, 10).getTime();
	assert.equal(takeDue(list, state, at(2026, 3, 14, 9, 59)).due.length, 0);
	const back = takeDue(list, state, at(2026, 3, 14, 10));
	assert.equal(back.due.length, 1);
	assert.equal(takeDue(list, back.state, at(2026, 3, 14, 10, 1)).due.length, 0);
});

test("very old dates stay quiet and old records are dropped, so the store cannot grow", () => {
	assert.equal(takeDue([reminder("old", at(2025, 1, 1, 9))], emptyState(), at(2026, 3, 14)).due.length, 0);
	const list = [reminder("k", at(2026, 3, 14, 9))];
	const shown = takeDue(list, emptyState(), at(2026, 3, 14, 9)).state;
	const later = takeDue(list, shown, at(2026, 5, 1));
	assert.deepEqual(later.state.shown, {});
	assert.equal(later.due.length, 0);
});

test("renaming a row does not fire its reminder again", () => {
	const state = emptyState();
	state.shown["T/a.md|due|2026-03-14"] = 1;
	state.snoozed["T/ab.md|due|2026-03-14"] = 2;
	assert.equal(renameReminders(state, "T/a.md", "T/b.md"), true);
	assert.deepEqual(state.shown, { "T/b.md|due|2026-03-14": 1 });
	assert.deepEqual(state.snoozed, { "T/ab.md|due|2026-03-14": 2 });
	assert.equal(renameReminders(state, "T/zz.md", "T/y.md"), false);
});

test("upcoming is what is overdue and what falls due within seven days", () => {
	const now = at(2026, 3, 14, 12);
	const list = [
		reminder("today, no time", at(2026, 3, 14, 9), at(2026, 3, 14), false),
		reminder("yesterday", at(2026, 3, 13, 9), at(2026, 3, 13), false),
		reminder("an hour ago", at(2026, 3, 14, 11), at(2026, 3, 14, 11)),
		reminder("in six days", at(2026, 3, 20, 9), at(2026, 3, 20), false),
		reminder("in nine days", at(2026, 3, 23, 9), at(2026, 3, 23), false),
		reminder("in nine days, told three early", at(2026, 3, 20, 9), at(2026, 3, 23), false),
	];
	const { overdue, soon } = upcoming(list, now);
	assert.deepEqual(overdue.map((r) => r.key), ["yesterday", "an hour ago"]);
	assert.deepEqual(soon.map((r) => r.key), [
		"today, no time",
		"in six days",
		"in nine days, told three early",
	]);
});

/* ---------------------------------------------------------- reading the vault */

const schema: DatabaseSchema = {
	id: "db",
	name: "Tasks",
	folder: "Tasks",
	createdAt: 0,
	views: [],
	recurrence: { rule: "repeat", date: "due", trigger: "tick" },
	properties: [
		{ id: "due", name: "Due", type: "date", reminder: "1 day before" },
		{ id: "start", name: "Start", type: "date" },
		{ id: "status", name: "Status", type: "status", statusStages: { Shipped: "done", Doing: "doing" } },
		{ id: "tick", name: "Done", type: "checkbox" },
		{ id: "repeat", name: "Repeat", type: "text" },
	],
};

function vault(rows: Record<string, Record<string, unknown>>) {
	const local = new Map<string, unknown>();
	const opened: string[] = [];
	const folder = Object.assign(new TFolder(), { path: "Tasks", children: [] as TFile[] });
	const files = new Map<string, TFile>();
	for (const name of Object.keys(rows)) {
		const file = Object.assign(new TFile(), {
			path: `Tasks/${name}.md`,
			basename: name,
			extension: "md",
			stat: { ctime: 0, mtime: 0 },
		});
		files.set(file.path, file);
		folder.children.push(file);
	}
	const app = {
		vault: { getAbstractFileByPath: (path: string) => (path === "Tasks" ? folder : files.get(path) ?? null) },
		metadataCache: { getFileCache: (file: TFile) => ({ frontmatter: rows[file.basename] }) },
		fileManager: {
			processFrontMatter: async (file: TFile, fn: (fm: Record<string, unknown>) => void) =>
				fn(rows[file.basename]),
		},
		workspace: { openLinkText: async (path: string) => void opened.push(path) },
		loadLocalStorage: (key: string) => local.get(key) ?? null,
		saveLocalStorage: (key: string, data: unknown) => void local.set(key, JSON.parse(JSON.stringify(data))),
	};
	const store = new DatabaseStore(app as never, async () => undefined);
	store.load([structuredClone(schema)]);
	return { app: app as never, store, rows, local, opened };
}

test("rows get the property's reminder, their own, or none", () => {
	const { app, store } = vault({
		plain: { due: "2026-03-14" },
		own: { due: "2026-03-14", due_reminder: "at time" },
		muted: { due: "2026-03-14", due_reminder: "off" },
		extra: { start: "2026-03-14T10:00", start_reminder: "1 hour before" },
		undated: { status: "Doing" },
		shipped: { due: "2026-03-14", status: "Shipped" },
		ticked: { due: "2026-03-14", tick: true },
	});
	const found = collectReminders(app, store, "09:00");
	assert.deepEqual(
		found.map((r) => [r.rowName, r.propertyName, ...wall(r.fireAt).slice(2)]),
		[
			["plain", "Due", 13, 9, 0],
			["own", "Due", 14, 9, 0],
			["extra", "Start", 14, 9, 0],
		]
	);
});

/* ------------------------------------------------------------------ in a DOM */

async function runCheck(reminders: Reminders): Promise<HTMLElement[]> {
	const { Notice } = await import("./obsidian-stub");
	Notice.shown.length = 0;
	reminders.check();
	return Notice.shown.map((n) => n.messageEl);
}

const settings = () => ({ reminderTime: "09:00", systemNotifications: false });

test("one reminder offers Open and Snooze, and snoozing brings it back", async () => {
	const v = vault({ "Ship it": { due: "2026-03-15" } });
	let now = at(2026, 3, 14, 9);
	const reminders = new Reminders(v.app, v.store, settings, () => now);

	const [notice] = await runCheck(reminders);
	assert.match(notice.textContent ?? "", /Ship it/);
	assert.deepEqual(texts(notice, "button"), ["Open", "Snooze"]);
	click(notice.querySelectorAll("button")[0]);
	assert.deepEqual(v.opened, ["Tasks/Ship it.md"]);

	assert.equal((await runCheck(reminders)).length, 0, "not twice");
	click(notice.querySelectorAll("button")[1]);
	pressButton("1 hour");
	await settle();
	now = at(2026, 3, 14, 10, 1);
	assert.equal((await runCheck(reminders)).length, 1);
});

test("many missed reminders make one notice, not one each", async () => {
	const rows: Record<string, Record<string, unknown>> = {};
	for (let i = 0; i < 20; i++) rows[`r${i}`] = { due: "2026-03-10" };
	const v = vault(rows);
	const shown = await runCheck(new Reminders(v.app, v.store, settings, () => at(2026, 3, 14)));
	assert.equal(shown.length, 1);
	assert.match(shown[0].textContent ?? "", /20 reminders/);
	assert.match(shown[0].textContent ?? "", /and 12 more/);
	assert.equal((await runCheck(new Reminders(v.app, v.store, settings, () => at(2026, 3, 14, 1)))).length, 0);
});

test("the upcoming list opens its row", async () => {
	const v = vault({ late: { due: "2026-03-01" }, soon: { due: "2026-03-16" }, far: { due: "2026-06-01" } });
	const reminders = new Reminders(v.app, v.store, settings, () => at(2026, 3, 14));
	reminders.showUpcoming();
	const modal = openModals[openModals.length - 1];
	assert.deepEqual(texts(modal.contentEl, "h3"), ["Overdue", "Next 7 days"]);
	assert.deepEqual(texts(modal.contentEl, ".nfo-upcoming-name"), ["late", "soon"]);
	click(all(modal.contentEl, ".nfo-upcoming-item")[1]);
	assert.deepEqual(v.opened, ["Tasks/soon.md"]);
	assert.ok(!openModals.includes(modal));
});

test("the reminder control reports the stored text form", () => {
	const root = document.createElement("div");
	const seen: string[] = [];
	reminderFields(root, "2 days before", (value) => seen.push(value), "Same as the property");
	const select = root.querySelector("select")!;
	const amount = root.querySelector("input")!;
	assert.equal(select.value, "days");
	assert.equal(amount.value, "2");

	type(amount, "3");
	select.value = "hours";
	select.dispatchEvent(new Event("change"));
	select.value = "off";
	select.dispatchEvent(new Event("change"));
	select.value = "";
	select.dispatchEvent(new Event("change"));
	assert.deepEqual(seen, ["3 days before", "3 hours before", "off", ""]);
});

test("a row's dialog writes the time and its own reminder into the note", async () => {
	const v = vault({ a: { due: "2026-03-14" } });
	new ReminderModal(v.app, v.store, v.store.all()[0], "Tasks/a.md", "due", () => undefined).open();
	const modal = openModals[openModals.length - 1];
	type(modal.contentEl.querySelector("input[type=time]"), "15:30");
	const select = modal.contentEl.querySelector<HTMLSelectElement>("select.nfo-reminder-kind")!;
	select.value = "off";
	select.dispatchEvent(new Event("change"));
	pressButton("Save");
	await settle();
	assert.deepEqual(v.rows.a, { due: "2026-03-14T15:30", due_reminder: "off" });
});

test("picking a new day in a view keeps the time of day", async () => {
	const v = vault({ a: { due: "2026-03-14T15:30" } });
	await v.store.setValue(v.store.all()[0], "Tasks/a.md", "due", "2026-03-20");
	assert.equal(v.rows.a.due, "2026-03-20T15:30");
});

test("the next occurrence of a repeating row keeps its time and its reminder", async () => {
	const v = vault({ water: { due: "2026-03-14T15:30", due_reminder: "off", repeat: "weekly" } });
	const made: Record<string, unknown>[] = [];
	v.store.createRow = async (_schema, _name, seed = {}) => (made.push(seed), null);
	await v.store.repeatIfDue(v.store.all()[0], "Tasks/water.md", "tick", true);
	assert.match(String(made[0].due), /^\d{4}-\d{2}-\d{2}T15:30$/);
	assert.equal(made[0].due_reminder, "off");
});

test("a date property's default reminder is set in its own dialog", async () => {
	const v = vault({});
	new PropertyModal(v.app, v.store, v.store.all()[0], v.store.all()[0].properties[1], () => undefined).open();
	const modal = openModals[openModals.length - 1];
	const select = modal.contentEl.querySelector<HTMLSelectElement>("select.nfo-reminder-kind")!;
	select.value = "at";
	select.dispatchEvent(new Event("change"));
	pressButton("Save");
	await settle();
	assert.equal(v.store.all()[0].properties[1].reminder, "at time");
});

test("a row's reminder is never written over a property with the same key", async () => {
	const { Notice } = await import("./obsidian-stub");
	const v = vault({ a: { due: "2026-03-14", due_reminder: "ring Sam" } });
	const db = v.store.all()[0];
	db.properties.push({ id: "due_reminder", name: "Due reminder", type: "text" });
	await assert.rejects(v.store.setReminder("Tasks/a.md", "due", "off"), /Due reminder/);

	new ReminderModal(v.app, v.store, db, "Tasks/a.md", "due", () => undefined).open();
	const modal = openModals[openModals.length - 1];
	const select = modal.contentEl.querySelector<HTMLSelectElement>("select.nfo-reminder-kind")!;
	select.value = "off";
	select.dispatchEvent(new Event("change"));
	Notice.shown.length = 0;
	pressButton("Save");
	await settle();
	assert.match(Notice.shown.map((n) => n.message).join(), /“Due reminder”/);
	assert.deepEqual(v.rows.a, { due: "2026-03-14", due_reminder: "ring Sam" });
});

test("a new property cannot take the key of a date's reminders", async () => {
	const { Notice } = await import("./obsidian-stub");
	const v = vault({});
	new PropertyModal(v.app, v.store, v.store.all()[0], null, () => undefined).open();
	typeInto("Due_reminder", "Status");
	Notice.shown.length = 0;
	pressButton("Create");
	await settle();
	assert.match(Notice.shown.map((n) => n.message).join(), /holds the reminders of “Due”/);
	assert.equal(v.store.all()[0].properties.length, 5);
});
