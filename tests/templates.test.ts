/**
 * A database's default row template: what every "New" starts from.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { all, click, host, installDom } from "./dom";

installDom();

import { clickMenuItem, currentMenu, currentModal, dismissModal, menuTitles, pressButton } from "obsidian";
import { fakeVault, flush } from "./fakeVault";
import { renderDatabaseView } from "../src/views/renderer";
import { ViewContext } from "../src/views/context";
import { ManageTemplatesModal, SaveTemplateModal } from "../src/ui/templateModal";
import { NewRowModal } from "../src/ui/modals";
import { BasesBoardView } from "../src/bases/boardView";
import { DatabaseSchema, ViewConfig } from "../src/types";

function tasks(): DatabaseSchema {
	return {
		id: "tasks",
		name: "Tasks",
		folder: "Tasks",
		createdAt: 0,
		views: [],
		defaultTemplate: { source: "everywhere" },
		rowTemplates: [
			{ id: "bug", name: "Bug", values: { status: "Todo", priority: "High", due: "2026-01-01" }, body: "## Steps" },
			{ id: "chore", name: "Chore", values: { priority: "Low" } },
		],
		defaultRowTemplate: "bug",
		properties: [
			{
				id: "status",
				name: "Status",
				type: "select",
				options: [
					{ name: "Todo", color: "gray" },
					{ name: "Done", color: "green" },
				],
			},
			{ id: "priority", name: "Priority", type: "text" },
			{ id: "due", name: "Due", type: "date" },
		],
	};
}

function mount(view: Partial<ViewConfig>, schema = tasks(), files = {}) {
	const vault = fakeVault([schema], files);
	const container = host();
	const config = { id: "v", name: "", databaseId: schema.id, ...view } as ViewConfig;
	const ctx: ViewContext = {
		app: vault.app as never,
		store: vault.store,
		schema,
		sourcePath: "Note.md",
		refresh: () => renderDatabaseView(container, ctx, config),
	};
	renderDatabaseView(container, ctx, config);
	return { ...vault, container, schema };
}

const only = (vault: ReturnType<typeof fakeVault>) => {
	const paths = vault.paths("Tasks");
	assert.equal(paths.length, 1, `expected one row, got ${paths.join(", ")}`);
	return vault.notes.get(paths[0])!;
};

test("New uses the default template, body and all", async () => {
	const view = mount({ type: "table" });
	click(view.container.querySelector(".nfo-toolbar-primary"));
	await flush();
	const note = only(view);
	assert.equal(note.frontmatter.priority, "High");
	assert.equal(note.frontmatter.source, "everywhere", "the every-row frontmatter was lost");
	assert.match(note.body, /## Steps/);
	assert.deepEqual(view.paths("Tasks"), ["Tasks/Untitled.md"]);
});

test("the column a row is added in wins over the template", async () => {
	const view = mount({ type: "board", groupBy: "status" });
	const done = all(view.container, ".nfo-board-column").find((c) => c.textContent?.startsWith("Done"))!;
	click(done.querySelector(".nfo-board-add"));
	await flush();
	assert.equal(only(view).frontmatter.status, "Done");
	assert.equal(only(view).frontmatter.priority, "High");
});

test("the No value column means no value, whatever the template says", async () => {
	const view = mount({ type: "board", groupBy: "status" }, tasks(), { "Tasks/Old.md": {} });
	const none = all(view.container, ".nfo-board-column").find((c) => c.textContent?.startsWith("No value"))!;
	click(none.querySelector(".nfo-board-add"));
	await flush();
	assert.equal(view.frontmatter("Tasks/Untitled.md")?.status, undefined);
});

test("the calendar day wins over the template's date", async () => {
	const view = mount({ type: "calendar", dateProperty: "due" });
	click(view.container.querySelector(".nfo-calendar-add"));
	await flush();
	const note = only(view);
	assert.notEqual(note.frontmatter.due, "2026-01-01");
	assert.equal(note.frontmatter.priority, "High");
});

test("the command's dialog uses the default template too", async () => {
	const vault = fakeVault([tasks()]);
	new NewRowModal(vault.app as never, vault.store, tasks(), () => undefined).open();
	pressButton("Create");
	await flush();
	assert.equal(only(vault).frontmatter.priority, "High");
});

test("Blank stays on offer, and another template can be picked", async () => {
	const view = mount({ type: "list" });
	click(view.container.querySelector(".nfo-new-row-templates"));
	assert.ok(menuTitles().includes("Blank"), menuTitles().join(", "));
	assert.equal(currentMenu().items.find((i) => i.title === "Bug")?.checked, true, "the default is not marked");
	clickMenuItem("Blank");
	await flush();
	assert.equal(only(view).frontmatter.priority, undefined);
	assert.equal(only(view).frontmatter.source, "everywhere");
});

test("a template picked from a board column still lands in that column", async () => {
	const view = mount({ type: "board", groupBy: "status" });
	const done = all(view.container, ".nfo-board-column").find((c) => c.textContent?.startsWith("Done"))!;
	click(done.querySelector(".nfo-new-row-templates"));
	clickMenuItem("Chore");
	await flush();
	assert.equal(only(view).frontmatter.status, "Done");
	assert.equal(only(view).frontmatter.priority, "Low");
});

test("a template can be made the default, unmarked, and deleting it clears the mark", async () => {
	const schema = tasks();
	delete schema.defaultRowTemplate;
	const vault = fakeVault([schema]);
	const open = () => {
		const modal = new ManageTemplatesModal(vault.app as never, vault.store, schema, () => undefined);
		modal.open();
		return modal;
	};
	open();
	pressButton("Make default");
	await flush();
	assert.equal(schema.defaultRowTemplate, "bug");
	dismissModal();

	open();
	pressButton("Stop using as default");
	await flush();
	assert.equal(schema.defaultRowTemplate, undefined);
	dismissModal();

	open();
	pressButton("Make default");
	await flush();
	dismissModal();
	open();
	pressButton("Delete");
	await flush();
	assert.equal(schema.defaultRowTemplate, undefined, "the mark outlived its template");
	assert.equal(schema.rowTemplates?.length, 1);
});

test("a template never carries a unique ID into the rows made from it", async () => {
	const schema = tasks();
	schema.properties.push({ id: "uid", name: "ID", type: "uniqueid" });
	schema.rowTemplates![0].values.uid = 7;
	const vault = fakeVault([schema]);
	await vault.store.createRow(schema, "a");
	await vault.store.createRow(schema, "b");
	assert.notEqual(vault.frontmatter("Tasks/a.md")?.uid, vault.frontmatter("Tasks/b.md")?.uid);

	const row = vault.store.rows(schema)[0];
	new SaveTemplateModal(vault.app as never, vault.store, schema, row, () => undefined).open();
	pressButton("Save template");
	await flush();
	assert.equal("uid" in schema.rowTemplates![2].values, false);
	assert.equal(currentModal !== undefined, true);
});

test("a Bases board agrees: default template, then the column", async () => {
	const schema = tasks();
	schema.properties.push({ id: "uid", name: "ID", type: "uniqueid" });
	const vault = fakeVault([schema], { "Tasks/Old.md": { status: "Done" } });
	const root = host();
	const view = new (BasesBoardView as unknown as new (c: unknown, r: HTMLElement, s: unknown) => BasesBoardView)(
		{},
		root,
		vault.store
	);
	const entry = { file: { path: "Tasks/Old.md", basename: "Old" }, getValue: () => null };
	Object.assign(view, {
		app: vault.app,
		data: { groupedData: [{ hasKey: () => true, key: "Done", entries: [entry] }], properties: [] },
		config: { getAsPropertyId: () => "note.status", getDisplayName: () => "Status" },
		createFileForView: async (_name: string, processor: (fm: Record<string, unknown>) => void) => {
			const frontmatter = {};
			processor(frontmatter);
			await vault.app.vault.create("Tasks/From base.md", `---\n${JSON.stringify(frontmatter)}\n---\n`);
		},
	});
	view.onDataUpdated();
	click(root.querySelector(".nfo-board-add"));
	await flush();
	const note = vault.notes.get("Tasks/From base.md")!;
	assert.equal(note.frontmatter.status, "Done");
	assert.equal(note.frontmatter.priority, "High");
	assert.equal(note.frontmatter.source, "everywhere");
	assert.equal(note.frontmatter.uid, 1);
	assert.match(note.body, /## Steps/);
});

test("a template made from a row keeps the time of day and the row's own reminder", async () => {
	const schema = tasks();
	const vault = fakeVault([schema], { "Tasks/a.md": { due: "2026-03-14T15:30", due_reminder: "off" } });
	new SaveTemplateModal(vault.app as never, vault.store, schema, vault.store.rows(schema)[0], () => undefined).open();
	pressButton("Save template");
	await flush();
	assert.deepEqual(schema.rowTemplates![2].values, { due: "2026-03-14T15:30", due_reminder: "off" });
	new ManageTemplatesModal(vault.app as never, vault.store, schema, () => undefined).open();
	assert.match(currentModal().contentEl.textContent ?? "", /1 propert(y|ies) pre-filled/);
});

test("a Bases card links what was written, into the note Bases made for it", async () => {
	const schema = tasks();
	schema.rowTemplates![0].values = { boss: ["Template"] };
	schema.properties.push({ id: "boss", name: "Boss", type: "relation", relationDatabaseId: "people", reverseProperty: "work" });
	const people: DatabaseSchema = {
		id: "people",
		name: "People",
		folder: "People",
		createdAt: 0,
		views: [],
		properties: [{ id: "work", name: "Work", type: "relation", relationDatabaseId: "tasks", reverseProperty: "boss" }],
	};
	const vault = fakeVault([schema, people], { "Tasks/Old.md": {}, "People/Ann.md": {}, "People/Template.md": {} });
	const root = host();
	const view = new (BasesBoardView as unknown as new (c: unknown, r: HTMLElement, s: unknown) => BasesBoardView)(
		{},
		root,
		vault.store
	);
	const entry = { file: { path: "Tasks/Old.md", basename: "Old" }, getValue: () => null };
	Object.assign(view, {
		app: vault.app,
		data: { groupedData: [{ hasKey: () => true, key: "Done", entries: [entry] }], properties: [] },
		config: { getAsPropertyId: () => "note.status", getDisplayName: () => "Status" },
		createFileForView: async (_name: string, processor: (fm: Record<string, unknown>) => void) => {
			// The Base's own filter says whose work this is.
			const frontmatter = { boss: ["Ann"] };
			processor(frontmatter);
			await vault.app.vault.create("Tasks/Card.md", `---\n${JSON.stringify(frontmatter)}\n---\n`);
			await vault.app.vault.create("Tasks/Synced in.md", "---\n{}\n---\n");
		},
	});
	view.onDataUpdated();
	click(root.querySelector(".nfo-board-add"));
	await flush();
	assert.deepEqual(vault.frontmatter("People/Ann.md")?.work, ["Card"]);
	assert.equal(vault.frontmatter("People/Template.md")?.work, undefined);
	assert.match(vault.notes.get("Tasks/Card.md")!.body, /## Steps/);
	assert.doesNotMatch(vault.notes.get("Tasks/Synced in.md")!.body, /## Steps/);
});
