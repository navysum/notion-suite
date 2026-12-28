/**
 * Duplicating a row: the same values and body, its own name and ID.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { installDom } from "./dom";

installDom();

import { clickMenuItem } from "obsidian";
import { fakeVault, flush } from "./fakeVault";
import { rowContextMenu, ViewContext } from "../src/views/context";
import { DatabaseSchema } from "../src/types";

const tasks: DatabaseSchema = {
	id: "tasks",
	name: "Tasks",
	folder: "Tasks",
	createdAt: 0,
	views: [],
	defaultTemplate: { added: "by template" },
	parentProperty: "parent",
	properties: [
		{ id: "uid", name: "ID", type: "uniqueid" },
		{ id: "notes", name: "Notes", type: "text" },
		{ id: "project", name: "Project", type: "relation", relationDatabaseId: "projects", reverseProperty: "tasks" },
		{ id: "parent", name: "Parent", type: "relation", relationDatabaseId: "tasks", reverseProperty: "children" },
		{ id: "children", name: "Children", type: "relation", relationDatabaseId: "tasks", reverseProperty: "parent" },
	],
};

const projects: DatabaseSchema = {
	id: "projects",
	name: "Projects",
	folder: "Projects",
	createdAt: 0,
	views: [],
	properties: [{ id: "tasks", name: "Tasks", type: "relation", relationDatabaseId: "tasks", reverseProperty: "project" }],
};

function setup() {
	const vault = fakeVault([structuredClone(tasks), structuredClone(projects)], {
		"Tasks/sub/Launch.md": {
			uid: 4,
			notes: "yes",
			project: ["Apollo"],
			children: ["Draft"],
			icon: "🚀",
			custom: [1, 2],
		},
		"Tasks/Draft.md": { parent: ["Launch"] },
		"Projects/Apollo.md": { tasks: ["Launch"] },
	});
	vault.notes.get("Tasks/sub/Launch.md")!.body = "The body.\n";
	return vault;
}

test("a duplicate has the values and body, a free name and a fresh ID", async () => {
	const vault = setup();
	const copy = await vault.store.duplicateRow(vault.store.get("tasks")!, "Tasks/sub/Launch.md");
	assert.equal(copy?.path, "Tasks/sub/Launch 2.md", "a duplicate stays beside its original");
	const note = vault.notes.get("Tasks/sub/Launch 2.md")!;
	assert.equal(note.body, "The body.\n");
	assert.equal(note.frontmatter.notes, "yes");
	assert.equal(note.frontmatter.icon, "🚀");
	assert.deepEqual(note.frontmatter.custom, [1, 2], "a key with no property was dropped");
	assert.equal(note.frontmatter.added, undefined, "a copy is not a new row from a template");
	assert.equal(note.frontmatter.uid, 5);
	assert.equal(vault.frontmatter("Tasks/sub/Launch.md")?.uid, 4);
});

test("two-way relations name the copy, and sub-items keep one parent", async () => {
	const vault = setup();
	await vault.store.duplicateRow(vault.store.get("tasks")!, "Tasks/sub/Launch.md");
	assert.deepEqual(vault.frontmatter("Projects/Apollo.md")?.tasks, ["Launch", "Launch 2"]);
	assert.deepEqual(vault.frontmatter("Tasks/Draft.md")?.parent, ["Launch"], "the sub-item gained a second parent");
	assert.equal(vault.frontmatter("Tasks/sub/Launch 2.md")?.children, undefined);
});

test("the row menu offers Duplicate", async () => {
	const vault = setup();
	let refreshed = 0;
	const ctx = {
		app: vault.app,
		store: vault.store,
		schema: vault.store.get("tasks")!,
		sourcePath: "N.md",
		refresh: () => refreshed++,
	} as unknown as ViewContext;
	rowContextMenu(ctx, "Tasks/sub/Launch.md", new MouseEvent("contextmenu"));
	clickMenuItem("Duplicate");
	await flush();
	assert.ok(vault.notes.has("Tasks/sub/Launch 2.md"));
	assert.equal(refreshed, 1);
});
