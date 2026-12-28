/**
 * Undo for what is edited in a table: a cell, a title, or one value set on several
 * rows. It puts a value back only while it still holds what the edit wrote.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { all, click, host, installDom, type } from "./dom";

installDom();

import { clickMenuItem, currentModal, notices, pressButton } from "obsidian";
import { fakeVault, flush } from "./fakeVault";
import { renderDatabaseView } from "../src/views/renderer";
import { ViewContext } from "../src/views/context";
import { surfaceState } from "../src/views/viewState";
import {
	UNDO_LIMIT,
	canUndo,
	clearUndo,
	nextUndoLabel,
	recordEdit,
	sameValue,
	undoLast,
	undoMessage,
} from "../src/db/undo";
import { DatabaseSchema, ViewConfig } from "../src/types";

const schema = (): DatabaseSchema => ({
	id: "tasks",
	name: "Tasks",
	folder: "Tasks",
	createdAt: 0,
	views: [],
	properties: [
		{ id: "status", name: "Status", type: "select", options: [{ name: "Todo" }, { name: "Done" }] },
		{ id: "count", name: "Count", type: "number" },
		{ id: "notes", name: "Notes", type: "text" },
	],
});

const files = () => ({
	"Tasks/a.md": { count: 1, status: "Todo" },
	"Tasks/b.md": { count: 2 },
	"Tasks/c.md": { count: 3 },
});

function mount(initial: Record<string, Record<string, unknown>> = files()) {
	clearUndo();
	const defined = schema();
	const vault = fakeVault([defined, { ...schema(), id: "other", name: "Other", folder: "Other" }], initial);
	const container = host();
	document.body.appendChild(container);
	const view: ViewConfig = { id: "v", name: "", type: "table", databaseId: "tasks" };
	const ctx = {
		app: vault.app as never,
		store: vault.store,
		schema: vault.store.get("tasks")!,
		sourcePath: "N.md",
		sidePeek: false,
		refresh: () => renderDatabaseView(container, ctx, view),
	} as unknown as ViewContext;
	renderDatabaseView(container, ctx, view);
	const row = (name: string) =>
		all(container, "tr").find((tr) => tr.querySelector(".nfo-row-title")?.textContent === name)!;
	/** Edit a text or number cell the way a user does. */
	const edit = async (name: string, column: string, value: string) => {
		const index = ["Status", "Count", "Notes"].indexOf(column);
		const cell = all(row(name), "td.nfo-td:not(.nfo-td-name)")[index];
		click(cell.querySelector(".nfo-cell-display"));
		const input = cell.querySelector("input")!;
		type(input, value);
		input.dispatchEvent(Object.assign(new Event("keydown", { bubbles: true, cancelable: true }), { key: "Enter" }));
		await flush();
	};
	const undoButton = () => container.querySelector<HTMLElement>(".nfo-undo");
	const key = (init: Record<string, unknown>, target: Element = container.querySelector(".nfo-table-scroll")!) => {
		const evt = Object.assign(new Event("keydown", { bubbles: true, cancelable: true }), init);
		target.dispatchEvent(evt);
		return evt;
	};
	return { ...vault, container, ctx, row, edit, undoButton, key, view };
}

// --- the log -----------------------------------------------------------------

test("empty is empty, and anything else is compared as it is written", () => {
	assert.equal(sameValue(undefined, ""), true);
	assert.equal(sameValue(null, undefined), true);
	assert.equal(sameValue(["a", "b"], ["a", "b"]), true);
	assert.equal(sameValue(["a"], ["a", "b"]), false);
	assert.equal(sameValue(0, undefined), false);
	assert.equal(sameValue(false, undefined), false);
});

test("an edit that changed nothing is not recorded, and only the latest few are kept", async () => {
	clearUndo();
	const same = { kind: "value" as const, path: "Tasks/a.md", property: "count", before: 1, after: 1 };
	recordEdit({ schema: "tasks", label: "nothing", edits: [same] });
	assert.equal(canUndo(), false);
	for (let i = 0; i < UNDO_LIMIT + 5; i++) {
		recordEdit({ schema: i % 2 ? "odd" : "even", label: `edit ${i}`, edits: [{ ...same, after: 2 }] });
	}
	assert.equal(nextUndoLabel(), `edit ${UNDO_LIMIT + 4}`);
	assert.equal(nextUndoLabel("odd"), `edit ${UNDO_LIMIT + 3}`);
	assert.equal(nextUndoLabel("none"), null);
	const { store } = fakeVault([schema()]);
	let kept = 0;
	while ((await undoLast(store)) !== null) kept++;
	assert.equal(kept, UNDO_LIMIT);
	assert.equal(nextUndoLabel(), null);
	assert.equal(undoMessage(null), "Nothing to undo.");
});

// --- in a table --------------------------------------------------------------

test("an edited cell can be undone from the toolbar, and the button then goes", async () => {
	const t = mount();
	assert.equal(t.undoButton(), null, "an Undo button with nothing to undo");
	await t.edit("b", "Count", "20");
	assert.equal(t.frontmatter("Tasks/b.md")?.count, 20);
	assert.match(t.undoButton()?.getAttribute("aria-label") ?? "", /Undo Count of “b”/);
	notices.length = 0;
	click(t.undoButton());
	await flush();
	assert.equal(t.frontmatter("Tasks/b.md")?.count, 2);
	assert.deepEqual(notices, ["Undid: Count of “b”."]);
	assert.equal(t.undoButton(), null);
});

test("a cell that was empty is empty again, and undo goes back through several edits in order", async () => {
	const t = mount();
	await t.edit("b", "Notes", "first");
	await t.edit("b", "Notes", "second");
	await t.edit("c", "Count", "30");
	click(t.undoButton());
	await flush();
	assert.equal(t.frontmatter("Tasks/c.md")?.count, 3);
	click(t.undoButton());
	await flush();
	assert.equal(t.frontmatter("Tasks/b.md")?.notes, "first");
	click(t.undoButton());
	await flush();
	assert.equal("notes" in (t.frontmatter("Tasks/b.md") ?? {}), false, "an empty cell left a key behind");
	assert.equal(t.undoButton(), null);
});

test("Ctrl+Z in the table undoes, but not while a box is being typed in", async () => {
	const t = mount();
	await t.edit("b", "Count", "20");
	const typing = document.createElement("input");
	t.container.querySelector(".nfo-table-scroll")!.appendChild(typing);
	const inBox = t.key({ key: "z", ctrlKey: true }, typing);
	await flush();
	assert.equal(inBox.defaultPrevented, false, "took Ctrl+Z from a box");
	assert.equal(t.frontmatter("Tasks/b.md")?.count, 20);
	for (const init of [{ key: "z" }, { key: "z", ctrlKey: true, shiftKey: true }, { key: "z", metaKey: true, altKey: true }, { key: "y", ctrlKey: true }]) {
		assert.equal(t.key(init).defaultPrevented, false, JSON.stringify(init));
	}
	assert.equal(t.frontmatter("Tasks/b.md")?.count, 20);
	const evt = t.key({ key: "z", ctrlKey: true });
	await flush();
	assert.equal(evt.defaultPrevented, true);
	assert.equal(t.frontmatter("Tasks/b.md")?.count, 2);
	// With nothing left to undo it is the note's, not ours.
	assert.equal(t.key({ key: "z", metaKey: true }).defaultPrevented, false);
});

test("an edit changed since is left alone, and the user is told", async () => {
	const t = mount();
	await t.edit("b", "Count", "20");
	t.frontmatter("Tasks/b.md")!.count = 99;
	notices.length = 0;
	click(t.undoButton());
	await flush();
	assert.equal(t.frontmatter("Tasks/b.md")?.count, 99);
	assert.deepEqual(notices, ["Could not undo: Count of “b”. It has changed since."]);
	assert.equal(canUndo(), false, "a failed undo was kept to fail again");
});

test("a row that has gone is skipped, not an error", async () => {
	const t = mount();
	await t.edit("b", "Count", "20");
	t.notes.delete("Tasks/b.md");
	notices.length = 0;
	click(t.undoButton());
	await flush();
	assert.match(notices.join(), /Could not undo/);
});

test("a title can be undone, and a later edit of that row is undone first", async () => {
	const t = mount();
	await t.edit("a", "Count", "10");
	click(t.row("a").querySelector(".nfo-row-title"));
	const input = t.row("a").querySelector<HTMLInputElement>(".nfo-title-input")!;
	type(input, "renamed");
	input.dispatchEvent(Object.assign(new Event("keydown", { bubbles: true, cancelable: true }), { key: "Enter" }));
	await flush();
	assert.ok(t.notes.has("Tasks/renamed.md"));
	assert.match(t.undoButton()?.getAttribute("aria-label") ?? "", /the name “a”/);
	click(t.undoButton());
	await flush();
	assert.ok(t.notes.has("Tasks/a.md"));
	assert.equal(t.notes.has("Tasks/renamed.md"), false);
	click(t.undoButton());
	await flush();
	assert.equal(t.frontmatter("Tasks/a.md")?.count, 1);
});

test("a name taken since is not taken over: the rename stays", async () => {
	const t = mount();
	click(t.row("a").querySelector(".nfo-row-title"));
	const input = t.row("a").querySelector<HTMLInputElement>(".nfo-title-input")!;
	type(input, "renamed");
	input.dispatchEvent(Object.assign(new Event("keydown", { bubbles: true, cancelable: true }), { key: "Enter" }));
	await flush();
	t.notes.set("Tasks/a.md", { frontmatter: {}, body: "" });
	notices.length = 0;
	click(t.undoButton());
	await flush();
	assert.ok(t.notes.has("Tasks/renamed.md"));
	assert.match(notices.join(), /Could not undo/);
});

test("a value set on several rows is undone together, each row only if it still holds it", async () => {
	const t = mount();
	const bulk = async () => {
		const selected = surfaceState(t.container).selected;
		selected.clear();
		selected.add("Tasks/a.md");
		selected.add("Tasks/b.md");
		t.ctx.refresh();
		click(all(t.container, ".nfo-bulk-action").find((el) => el.textContent === "Set a property"));
		clickMenuItem("Count");
		(currentModal() as unknown as { texts: { handler?: (value: string) => void }[] }).texts[0].handler?.("20");
		pressButton("Apply");
		await flush();
	};
	await bulk();
	assert.deepEqual([1, 2].map((n) => t.frontmatter(`Tasks/${"ab"[n - 1]}.md`)?.count), [20, 20]);
	assert.match(t.undoButton()?.getAttribute("aria-label") ?? "", /Count on 2 rows/);
	click(t.undoButton());
	await flush();
	assert.deepEqual([t.frontmatter("Tasks/a.md")?.count, t.frontmatter("Tasks/b.md")?.count], [1, 2]);

	await bulk();
	t.frontmatter("Tasks/b.md")!.count = 99;
	notices.length = 0;
	click(t.undoButton());
	await flush();
	assert.deepEqual([t.frontmatter("Tasks/a.md")?.count, t.frontmatter("Tasks/b.md")?.count], [1, 99]);
	assert.deepEqual(notices, ["Undid 1 of 2: Count on 2 rows. The rest have changed since."]);
});

test("another database's edits are not this one's to undo", async () => {
	const t = mount();
	recordEdit({
		schema: "other",
		label: "elsewhere",
		edits: [{ kind: "value", path: "Other/x.md", property: "count", before: 1, after: 2 }],
	});
	assert.equal(t.undoButton(), null);
	await t.edit("b", "Count", "20");
	assert.match(t.undoButton()?.getAttribute("aria-label") ?? "", /Count of “b”/);
	assert.equal(nextUndoLabel(), "Count of “b”", "the newest edit anywhere comes first");
	assert.equal(nextUndoLabel("other"), "elsewhere");
});

test("ticking off a repeating row is not offered for undo, since its next row would stay", async () => {
	const defined = schema();
	defined.properties.push({ id: "done", name: "Done", type: "checkbox" });
	clearUndo();
	const vault = fakeVault([defined], { "Tasks/a.md": { done: false } });
	vault.store.repeatIfDue = async () => "2027-01-01";
	const container = host();
	document.body.appendChild(container);
	const view: ViewConfig = { id: "v", name: "", type: "table", databaseId: "tasks" };
	const ctx = {
		app: vault.app as never,
		store: vault.store,
		schema: vault.store.get("tasks")!,
		sourcePath: "N.md",
		sidePeek: false,
		refresh: () => renderDatabaseView(container, ctx, view),
	} as unknown as ViewContext;
	renderDatabaseView(container, ctx, view);
	const box = container.querySelector<HTMLInputElement>('td input[type="checkbox"]:not(.nfo-row-select)')!;
	box.checked = true;
	box.dispatchEvent(new Event("change", { bubbles: true }));
	await flush();
	assert.equal(vault.frontmatter("Tasks/a.md")?.done, true);
	assert.equal(canUndo(), false);
});

test("undoing an edit sets off no rule, so a rule cannot wipe what undo does not know of", async () => {
	clearUndo();
	const s = schema();
	s.automations = [{ id: "r", when: "status", becomes: "Todo", set: "notes", to: "" }];
	const vault = fakeVault([s], { "Tasks/a.md": { status: "Todo", notes: "keep me" } });
	await vault.store.setValue(s, "Tasks/a.md", "status", "Done");
	recordEdit({
		schema: "tasks",
		label: "Status",
		edits: [{ kind: "value", path: "Tasks/a.md", property: "status", before: "Todo", after: "Done" }],
	});
	const result = await undoLast(vault.store, "tasks");
	assert.equal(result?.undone, 1);
	assert.equal(vault.frontmatter("Tasks/a.md")!.status, "Todo");
	assert.equal(vault.frontmatter("Tasks/a.md")!.notes, "keep me");
});

test("the first edit to a note with no properties at all can be undone", async () => {
	const { edit, undoButton, store, app } = mount({ "Tasks/d.md": {} });
	// Obsidian caches no properties at all for a note that has none, and is slow to notice one.
	(app as unknown as { metadataCache: { getFileCache: () => object } }).metadataCache.getFileCache = () => ({});
	await edit("d", "Count", "5");
	assert.equal(store.rawValue("Tasks/d.md", "count"), 5);
	assert.ok(undoButton(), "an undo is offered");
	click(undoButton());
	await flush();
	assert.equal(store.rawValue("Tasks/d.md", "count"), undefined);
});
