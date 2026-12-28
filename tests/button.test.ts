/**
 * Button properties: a label and a list of actions, run on one row.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { all, click, host, installDom, type } from "./dom";

installDom();

import { currentModal, dismissModal, pressButton, openModals, notices } from "obsidian";
import { fakeVault, flush } from "./fakeVault";
import { renderDatabaseView } from "../src/views/renderer";
import { ViewContext } from "../src/views/context";
import { PropertyModal } from "../src/ui/propertyModal";
import { rowsToCsv } from "../src/db/csv";
import { queryRows } from "../src/db/query";
import { ButtonAction } from "../src/db/button";
import { DatabaseSchema, ViewConfig } from "../src/types";

function schemas(actions: ButtonAction[], confirm = false): DatabaseSchema[] {
	return [
		{
			id: "tasks",
			name: "Tasks",
			folder: "Tasks",
			createdAt: 0,
			views: [],
			properties: [
				{ id: "status", name: "Status", type: "select", options: [] },
				{ id: "done", name: "Done", type: "checkbox" },
				{ id: "count", name: "Count", type: "number" },
				{ id: "when", name: "When", type: "date" },
				{ id: "stamp", name: "Stamp", type: "text" },
				{ id: "total", name: "Total", type: "formula", formula: "1" },
				{ id: "go", name: "Go", type: "button", button: { label: "Do it", actions, confirm } },
			],
		},
		{
			id: "log",
			name: "Log",
			folder: "Log",
			createdAt: 0,
			views: [],
			properties: [
				{ id: "task", name: "Task", type: "relation", relationDatabaseId: "tasks" },
			],
		},
	];
}

function mount(actions: ButtonAction[], options: { confirm?: boolean; files?: Record<string, Record<string, unknown>> } = {}) {
	const defined = schemas(actions, options.confirm);
	const vault = fakeVault(defined, options.files ?? { "Tasks/a.md": { count: 2, done: false } });
	const container = host();
	const view: ViewConfig = { id: "v", name: "", type: "table", databaseId: "tasks" };
	const opened: string[] = [];
	const ctx: ViewContext = {
		app: {
			...vault.app,
			workspace: { getLeaf: () => ({ openFile: async (f: { path: string }) => opened.push(f.path) }) },
		} as never,
		store: vault.store,
		schema: defined[0],
		sourcePath: "N.md",
		sidePeek: false,
		refresh: () => renderDatabaseView(container, ctx, view),
	};
	renderDatabaseView(container, ctx, view);
	const press = async () => {
		click(container.querySelector(".nfo-button-cell"));
		await flush();
	};
	return { ...vault, container, opened, press, schema: defined[0] };
}

/** Every notice raised while `work` ran. */
async function said(work: () => Promise<unknown>): Promise<string> {
	notices.length = 0;
	await work();
	return notices.join("\n");
}

test("a button sets values, dates, ticks and numbers on its row", async () => {
	const view = mount([
		{ type: "set", property: "status", mode: "value", value: "Done" },
		{ type: "set", property: "done", mode: "toggle" },
		{ type: "set", property: "count", mode: "add", value: "3" },
		{ type: "set", property: "when", mode: "today" },
		{ type: "set", property: "stamp", mode: "now" },
	]);
	assert.equal(view.container.querySelector(".nfo-button-cell")?.textContent, "Do it");
	await view.press();
	const fm = view.frontmatter("Tasks/a.md")!;
	assert.equal(fm.status, "Done");
	assert.equal(fm.done, true);
	assert.equal(fm.count, 5);
	assert.match(String(fm.when), /^\d{4}-\d{2}-\d{2}$/);
	assert.match(String(fm.stamp), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
	assert.equal("go" in fm, false, "a button holds no value");
	assert.deepEqual(view.schema.properties[0].options?.map((o) => o.name), ["Done"]);
});

test("two actions on one property build on each other", async () => {
	const view = mount([
		{ type: "set", property: "count", mode: "add", value: "1" },
		{ type: "set", property: "count", mode: "add", value: "1" },
		{ type: "set", property: "done", mode: "toggle" },
		{ type: "set", property: "done", mode: "toggle" },
	]);
	await view.press();
	assert.equal(view.frontmatter("Tasks/a.md")?.count, 4);
	assert.equal(view.frontmatter("Tasks/a.md")?.done, false);
});

test("a button creates a linked row in another database and opens the row", async () => {
	const view = mount([
		{ type: "create", database: "log", name: "Entry", linkProperty: "task" },
		{ type: "create", database: "", name: "Follow up" },
		{ type: "open" },
	]);
	await view.press();
	assert.deepEqual(view.frontmatter("Log/Entry.md")?.task, ["a"]);
	assert.ok(view.notes.has("Tasks/Follow up.md"));
	assert.deepEqual(view.opened, ["Tasks/a.md"]);
});

test("only safe links are opened", async () => {
	const seen: string[] = [];
	(window as unknown as { open: (url: string) => void }).open = (url) => void seen.push(url);
	for (const url of ["https://example.com", "http://example.com", "obsidian://open?vault=x", "mailto:a@b.co"]) {
		await mount([{ type: "link", url }]).press();
	}
	assert.equal(seen.length, 4);
	for (const url of ["javascript:alert(1)", "file:///etc/passwd", "vbscript:x", "data:text/html,x", "not a url"]) {
		const message = await said(() => mount([{ type: "link", url }]).press());
		assert.match(message, /stopped at step 1/, url);
	}
	assert.equal(seen.length, 4, "an unsafe link was opened");
});

test("a failing action stops the run and says what had already happened", async () => {
	const view = mount([
		{ type: "set", property: "status", mode: "value", value: "Done" },
		{ type: "set", property: "total", mode: "value", value: "9" },
		{ type: "set", property: "stamp", mode: "value", value: "never" },
	]);
	const message = await said(() => view.press());
	assert.match(message, /stopped at step 2 of 3/);
	assert.match(message, /Set Status/);
	assert.equal(view.frontmatter("Tasks/a.md")?.status, "Done");
	assert.equal(view.frontmatter("Tasks/a.md")?.stamp, undefined);
});

test("adding to something that is not a number destroys nothing", async () => {
	const view = mount([{ type: "set", property: "count", mode: "add", value: "1" }], {
		files: { "Tasks/a.md": { count: "lots" } },
	});
	assert.match(await said(() => view.press()), /stopped at step 1/);
	assert.equal(view.frontmatter("Tasks/a.md")?.count, "lots");
});

test("a button asks first when it reaches past its row, and dismissing runs nothing", async () => {
	const actions: ButtonAction[] = [
		{ type: "set", property: "status", mode: "value", value: "Done" },
		{ type: "create", database: "log", name: "Entry" },
	];
	const view = mount(actions, { confirm: true });
	openModals.length = 0;
	await view.press();
	dismissModal();
	await flush();
	assert.equal(view.frontmatter("Tasks/a.md")?.status, undefined);
	assert.equal(view.paths("Log").length, 0);

	await view.press();
	pressButton("Run");
	await flush();
	assert.equal(view.paths("Log").length, 1);

	openModals.length = 0;
	await mount([actions[0]], { confirm: true }).press();
	assert.equal(openModals.length, 0, "a change to this row alone does not ask");
});

test("a double click runs the actions once", async () => {
	const view = mount([{ type: "set", property: "count", mode: "add", value: "1" }]);
	const button = view.container.querySelector(".nfo-button-cell");
	click(button);
	click(button);
	await flush();
	assert.equal(view.frontmatter("Tasks/a.md")?.count, 3);
});

test("a button is never filtered, sorted, grouped or exported", async () => {
	const view = mount([]);
	const schema = view.schema;
	const rows = view.store.rows(schema);
	assert.equal(rows[0].values.go, null);
	const filtered = queryRows(schema, rows, {
		conjunction: "and",
		rules: [{ property: "Go", operator: "is_not_empty" }],
	});
	assert.equal(filtered.length, 1);
	assert.doesNotMatch(rowsToCsv(rows, schema.properties).split("\n")[0], /Go/);
	await view.store.setValue(schema, "Tasks/a.md", "go", "x");
	assert.equal("go" in view.frontmatter("Tasks/a.md")!, false);
	await view.store.createRow(schema, "b", { go: "x" });
	assert.equal("go" in view.frontmatter("Tasks/b.md")!, false);
	// The footer has no calculation for it, and its header offers no sort.
	const calc = all(view.container, ".nfo-calc-row .nfo-calc-pick");
	assert.equal(calc.length, schema.properties.length - 1);
});

/** Everything about a button is set up by clicking. */
test("the property dialog builds a button and its actions", async () => {
	const vault = fakeVault(schemas([]));
	const schema = vault.store.get("tasks")!;
	const prop = schema.properties.find((p) => p.id === "go")!;
	new PropertyModal(vault.app as never, vault.store, schema, prop, () => undefined).open();
	const body = currentModal().contentEl;

	type(body.querySelector(".nfo-button-label"), "Finish");
	click(body.querySelector(".nfo-button-add"));
	const choose = (selector: string, value: string) => {
		const select = body.querySelector(selector) as HTMLSelectElement;
		assert.ok(select, `no ${selector}`);
		select.value = value;
		select.dispatchEvent(new Event("change", { bubbles: true }));
	};
	choose(".nfo-action-type", "set");
	choose(".nfo-action-property", "status");
	choose(".nfo-action-mode", "value");
	type(body.querySelector(".nfo-action-value"), "Done");
	click(body.querySelector(".nfo-button-add"));
	choose(".nfo-action:nth-child(2) .nfo-action-type", "link");
	type(body.querySelector(".nfo-action-url"), "javascript:1");
	pressButton("Save");
	await flush();
	assert.equal(vault.store.get("tasks")!.properties.find((p) => p.id === "go")?.button?.actions.length, 0, "an unsafe link was saved");

	type(body.querySelector(".nfo-action-url"), "https://example.com");
	pressButton("Save");
	await flush();
	const saved = vault.store.get("tasks")!.properties.find((p) => p.id === "go")!;
	assert.deepEqual(saved.button, {
		label: "Finish",
		confirm: false,
		actions: [
			{ type: "set", property: "status", mode: "value", value: "Done" },
			{ type: "link", url: "https://example.com" },
		],
	});
});

/** Tasks that repeat weekly when ticked. */
function repeating(actions: ButtonAction[], files: Record<string, Record<string, unknown>>) {
	const view = mount(actions, { files });
	view.schema.properties.push({ id: "every", name: "Every", type: "text" });
	view.schema.recurrence = { rule: "every", date: "when", trigger: "done" };
	return view;
}

test("ticking a row that is already ticked does not repeat it again", async () => {
	const view = repeating([{ type: "set", property: "done", mode: "value", value: "true" }], {
		"Tasks/a.md": { done: false, when: "2099-01-01", every: "weekly" },
	});
	await view.press();
	assert.equal(view.paths("Tasks").length, 2);
	await view.press();
	await view.press();
	assert.equal(view.paths("Tasks").length, 2, view.paths("Tasks").join());
});

test("a button that sets the date and then ticks repeats from the new date", async () => {
	const view = repeating(
		[
			{ type: "set", property: "when", mode: "value", value: "2099-06-01" },
			{ type: "set", property: "stamp", mode: "value", value: "new" },
			{ type: "set", property: "done", mode: "toggle" },
		],
		{ "Tasks/a.md": { done: false, when: "2099-01-01", every: "weekly", stamp: "old" } }
	);
	// Obsidian reads a note again some time after it was written.
	const before = structuredClone(view.frontmatter("Tasks/a.md")!);
	const read = view.app.metadataCache.getFileCache;
	view.app.metadataCache.getFileCache = (file) =>
		file.path === "Tasks/a.md" ? { frontmatter: before } : read(file);
	await view.press();
	const next = view.frontmatter("Tasks/a 2.md")!;
	assert.equal(next.when, "2099-06-08");
	assert.equal(next.stamp, "new");
});

test("a button that sets a day keeps the time of day, and now writes its own", async () => {
	const files = () => ({ "Tasks/a.md": { when: "2026-01-01T15:30" } });
	const fixed = mount([{ type: "set", property: "when", mode: "value", value: "2026-05-05" }], { files: files() });
	await fixed.press();
	assert.equal(fixed.frontmatter("Tasks/a.md")?.when, "2026-05-05T15:30");
	const today = mount([{ type: "set", property: "when", mode: "today" }], { files: files() });
	await today.press();
	assert.match(String(today.frontmatter("Tasks/a.md")?.when), /^\d{4}-\d{2}-\d{2}T15:30$/);
	const now = mount([{ type: "set", property: "when", mode: "now" }], { files: files() });
	const stamp = () => {
		const d = new Date();
		return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
	};
	const early = stamp();
	await now.press();
	assert.ok([early, stamp()].includes(String(now.frontmatter("Tasks/a.md")?.when).slice(11)));
});

/** Obsidian has no cache for a note while it reads a change to it. */
test("a row keeps its values while Obsidian is reading a change to its note", async () => {
	const { app, store, schema } = mount([]);
	const count = () => store.rows(schema)[0].values.count;
	assert.equal(count(), 2);
	const cache = app.metadataCache.getFileCache;
	await store.setValue(schema, "Tasks/a.md", "count", 5);
	app.metadataCache.getFileCache = () => null;
	assert.equal(count(), 5, "the row lost its values");
	assert.equal(store.rows(schema)[0].values.done, false);
	app.metadataCache.getFileCache = cache;
	assert.equal(count(), 5);
});
