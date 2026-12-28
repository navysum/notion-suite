/**
 * Renaming a row, and everything pointing at it.
 *
 * Relations and sub-item links hold a note's **title**, because a title is what
 * survives a vault sync and what a human would type. The cost is that renaming
 * a row breaks every link into it: Obsidian rewrites `[[wikilinks]]` on rename,
 * but a bare title is a string it has no reason to touch. Nothing errored --
 * the link simply stopped matching, and sub-items quietly became top-level rows.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { installDom } from "./dom";

installDom();

import { createApi } from "../src/api";
import { DatabaseStore } from "../src/db/store";
import { DatabaseSchema, PropertyDef } from "../src/types";

const props: PropertyDef[] = [
	{ id: "parent", name: "Parent", type: "text" },
	{ id: "blocks", name: "Blocks", type: "relation", relationDatabaseId: "db" },
	{ id: "notes", name: "Notes", type: "text" },
];

const schema: DatabaseSchema = {
	id: "db",
	name: "Tasks",
	folder: "Tasks",
	createdAt: 0,
	views: [],
	parentProperty: "parent",
	properties: props,
};

/** A vault of frontmatter, enough for the store's rename path to work on. */
function vault(files: Record<string, Record<string, unknown>>) {
	const written: string[] = [];
	const app = {
		vault: {
			getAbstractFileByPath: (path: string) => {
				if (path === "Tasks") {
					return Object.assign(Object.create({ constructor: { name: "TFolder" } }), {
						children: Object.keys(files).map((p) => fileFor(p)),
					});
				}
				return files[path] ? fileFor(path) : null;
			},
		},
		metadataCache: {
			getFileCache: (file: { path: string }) => ({ frontmatter: files[file.path] }),
		},
		fileManager: {
			processFrontMatter: async (
				file: { path: string },
				mutate: (fm: Record<string, unknown>) => void
			) => {
				mutate(files[file.path]);
				written.push(file.path);
			},
		},
	};
	function fileFor(path: string) {
		return {
			path,
			basename: path.split("/").pop()!.replace(/\.md$/, ""),
			extension: "md",
			stat: { ctime: 0, mtime: 0 },
		};
	}
	return { app, files, written };
}

/**
 * The store walks the folder with `instanceof TFolder`, which a plain stub
 * cannot satisfy. Reaching in for the private walker keeps the test on the real
 * relink logic rather than on a reimplementation of it.
 */
function storeFor(app: unknown, files: Record<string, unknown>): DatabaseStore {
	const store = new DatabaseStore(app as never, async () => undefined);
	store.load([schema]);
	(store as unknown as { folderFiles: (folder: string) => unknown[] }).folderFiles = () =>
		Object.keys(files).map((path) => ({
			path,
			basename: path.split("/").pop()!.replace(/\.md$/, ""),
			extension: "md",
			stat: { ctime: 0, mtime: 0 },
		}));
	return store;
}

test("a bare parent link follows the row it points at", async () => {
	const { app, files } = vault({
		"Tasks/Launch.md": {},
		"Tasks/Draft copy.md": { parent: "Launch" },
	});
	const store = storeFor(app, files);

	await store.relinkRenamed("Tasks/Launch.md", "Tasks/Go live.md");

	assert.equal(files["Tasks/Draft copy.md"].parent, "Go live");
});

test("a wikilink stays a wikilink", async () => {
	const { app, files } = vault({
		"Tasks/Launch.md": {},
		"Tasks/Draft copy.md": { parent: "[[Launch]]" },
	});
	await storeFor(app, files).relinkRenamed("Tasks/Launch.md", "Tasks/Go live.md");

	assert.equal(files["Tasks/Draft copy.md"].parent, "[[Go live]]");
});

test("an alias and a heading survive the move", async () => {
	const { app, files } = vault({
		"Tasks/Launch.md": {},
		"Tasks/A.md": { parent: "[[Launch|the big one]]" },
		"Tasks/B.md": { parent: "[[Launch#Scope]]" },
	});
	await storeFor(app, files).relinkRenamed("Tasks/Launch.md", "Tasks/Go live.md");

	assert.equal(files["Tasks/A.md"].parent, "[[Go live|the big one]]");
	assert.equal(files["Tasks/B.md"].parent, "[[Go live#Scope]]");
});

test("a relation list repoints only the entry that moved", async () => {
	const { app, files } = vault({
		"Tasks/Launch.md": {},
		"Tasks/A.md": { blocks: ["Launch", "Something else", "[[Launch]]"] },
	});
	await storeFor(app, files).relinkRenamed("Tasks/Launch.md", "Tasks/Go live.md");

	assert.deepEqual(files["Tasks/A.md"].blocks, ["Go live", "Something else", "[[Go live]]"]);
});

test("matching ignores case, the way relation resolution does", async () => {
	const { app, files } = vault({
		"Tasks/Launch.md": {},
		"Tasks/A.md": { parent: "launch" },
	});
	await storeFor(app, files).relinkRenamed("Tasks/Launch.md", "Tasks/Go live.md");

	assert.equal(files["Tasks/A.md"].parent, "Go live");
});

/** Rewriting a note that mentions nothing is a needless write and a needless risk. */
test("notes that reference nothing are left untouched", async () => {
	const { app, files, written } = vault({
		"Tasks/Launch.md": {},
		"Tasks/A.md": { parent: "Something else", notes: "Launch is mentioned here" },
	});
	await storeFor(app, files).relinkRenamed("Tasks/Launch.md", "Tasks/Go live.md");

	assert.deepEqual(written, [], "rewrote a note it had no business touching");
	assert.equal(files["Tasks/A.md"].notes, "Launch is mentioned here");
});

test("a property that merely contains the name is not a link", async () => {
	const { app, files } = vault({
		"Tasks/Launch.md": {},
		"Tasks/A.md": { parent: "Launch party" },
	});
	await storeFor(app, files).relinkRenamed("Tasks/Launch.md", "Tasks/Go live.md");

	assert.equal(files["Tasks/A.md"].parent, "Launch party", "matched on a substring");
});

test("a rename that changes nothing does nothing", async () => {
	const { app, files, written } = vault({
		"Tasks/Launch.md": {},
		"Tasks/A.md": { parent: "Launch" },
	});
	await storeFor(app, files).relinkRenamed("Tasks/Launch.md", "Elsewhere/Launch.md");

	assert.deepEqual(written, []);
	assert.equal(files["Tasks/A.md"].parent, "Launch");
});

/* ------------------------------------------------- only the note that moved */

const projects: DatabaseSchema = {
	id: "projects",
	name: "Projects",
	folder: "Projects",
	createdAt: 0,
	views: [],
	properties: [],
};

const linked: DatabaseSchema = {
	...schema,
	properties: [
		...props,
		{ id: "project", name: "Project", type: "relation", relationDatabaseId: "projects" },
		{ id: "lost", name: "Lost", type: "relation", relationDatabaseId: "deleted" },
	],
};

/** Two databases, with each folder holding only its own notes. */
function twoDatabases(files: Record<string, Record<string, unknown>>) {
	const { app, written } = vault(files);
	const store = storeFor(app, files);
	store.load([linked, projects]);
	// One object per note for as long as it exists, as in Obsidian.
	const notes = new Map<string, object>();
	(store as unknown as { folderFiles: (folder: string) => unknown[] }).folderFiles = (folder) =>
		Object.keys(files)
			.filter((path) => path.startsWith(`${folder}/`))
			.map((path) => {
				const basename = path.split("/").pop()!.replace(/\.md$/, "");
				if (!notes.has(path)) notes.set(path, { path, basename, extension: "md", stat: { ctime: 0, mtime: 0 } });
				return notes.get(path);
			});
	return { store, files, written };
}

/**
 * Reported in #4. Links were matched on the title alone, so renaming any note in
 * the vault rewrote every relation that happened to hold the same title.
 */
test("renaming a note outside the related database leaves its links alone", async () => {
	const { store, files, written } = twoDatabases({
		"Tasks/Action.md": { project: ["Équipe"], parent: "Équipe" },
		"Projects/Équipe.md": {},
		"Elsewhere/Équipe rénovée.md": {},
	});
	await store.relinkRenamed("Elsewhere/Équipe.md", "Elsewhere/Équipe rénovée.md");

	assert.deepEqual(files["Tasks/Action.md"].project, ["Équipe"]);
	assert.equal(files["Tasks/Action.md"].parent, "Équipe");
	assert.deepEqual(written, [], "rewrote a note it had no business touching");
});

test("a folder whose name merely starts the same is outside", async () => {
	const { store, files } = twoDatabases({
		"Tasks/Action.md": { project: ["Launch"] },
		"Projects/Launch.md": {},
		"Projects archive/Go live.md": {},
	});
	await store.relinkRenamed("Projects archive/Launch.md", "Projects archive/Go live.md");

	assert.deepEqual(files["Tasks/Action.md"].project, ["Launch"]);
});

test("renaming a project repoints the relation but not a sub-item link", async () => {
	const { store, files } = twoDatabases({
		"Tasks/Launch.md": {},
		"Tasks/Action.md": { project: ["Launch", "Other"], parent: "Launch" },
		"Projects/Sub/Go live.md": {},
	});
	await store.relinkRenamed("Projects/Sub/Launch.md", "Projects/Sub/Go live.md");

	assert.deepEqual(files["Tasks/Action.md"].project, ["Go live", "Other"]);
	assert.equal(files["Tasks/Action.md"].parent, "Launch", "the parent is a task, not a project");
});

test("renaming a task repoints the sub-item link but not the relation", async () => {
	const { store, files } = twoDatabases({
		"Tasks/Go live.md": {},
		"Tasks/Action.md": { project: ["Launch"], parent: "Launch" },
		"Projects/Launch.md": {},
	});
	await store.relinkRenamed("Tasks/Launch.md", "Tasks/Go live.md");

	assert.deepEqual(files["Tasks/Action.md"].project, ["Launch"]);
	assert.equal(files["Tasks/Action.md"].parent, "Go live");
});

/** The title still names a real note, and nothing says which one was meant. */
test("a title another note in the database still has is left alone", async () => {
	const { store, files, written } = twoDatabases({
		"Tasks/Action.md": { project: ["Launch"] },
		"Projects/A/Go live.md": {},
		"Projects/B/Launch.md": {},
	});
	await store.relinkRenamed("Projects/A/Launch.md", "Projects/A/Go live.md");

	assert.deepEqual(files["Tasks/Action.md"].project, ["Launch"]);
	assert.deepEqual(written, []);
});

test("changing only the capitals of a title still repoints", async () => {
	const { store, files } = twoDatabases({
		"Tasks/Action.md": { project: ["launch"] },
		"Projects/Launch.md": {},
	});
	await store.relinkRenamed("Projects/launch.md", "Projects/Launch.md");

	assert.deepEqual(files["Tasks/Action.md"].project, ["Launch"]);
});

test("a relation to a database that is gone is not guessed at", async () => {
	const { store, files } = twoDatabases({
		"Tasks/Action.md": { lost: ["Launch"] },
		"Projects/Go live.md": {},
	});
	await store.relinkRenamed("Projects/Launch.md", "Projects/Go live.md");

	assert.deepEqual(files["Tasks/Action.md"].lost, ["Launch"]);
});

/* ------------------------------------------------ links that spell out a path */

test("a link with a path follows its own note, renamed or moved", async () => {
	const start = () => ({
		"Tasks/Action.md": { project: ["[[Projects/A/Launch]]", "[[Projects/B/Launch|b]]", "Launch"] },
		"Projects/B/Launch.md": {},
	});
	const renamed = twoDatabases({ ...start(), "Projects/A/Go live.md": {} });
	await renamed.store.relinkRenamed("Projects/A/Launch.md", "Projects/A/Go live.md");
	assert.deepEqual(renamed.files["Tasks/Action.md"].project, ["[[Projects/A/Go live]]", "[[Projects/B/Launch|b]]", "Launch"]);

	const moved = twoDatabases({ ...start(), "Projects/C/Launch.md": {} });
	await moved.store.relinkRenamed("Projects/A/Launch.md", "Projects/C/Launch.md");
	assert.deepEqual(moved.files["Tasks/Action.md"].project, ["[[Projects/C/Launch]]", "[[Projects/B/Launch|b]]", "Launch"]);
});

test("taking a title another note has spells the link out", async () => {
	const { store, files } = twoDatabases({
		"Tasks/Action.md": { project: ["Draft", "[[Draft|mine]]"] },
		"Projects/A/Launch.md": {},
		"Projects/B/Launch.md": {},
	});
	await store.relinkRenamed("Projects/B/Draft.md", "Projects/B/Launch.md");
	assert.deepEqual(files["Tasks/Action.md"].project, ["[[Projects/B/Launch]]", "[[Projects/B/Launch|mine]]"]);
});

/** The database still has its old folder by then, so nothing there can be looked up. */
test("renaming the database's own folder keeps two same-title links apart", async () => {
	const { store, files, written } = twoDatabases({
		"Tasks/Action.md": { project: ["[[Projects/A/Launch]]", "[[Projects/B/Launch]]", "Launch"] },
		"Clients/A/Launch.md": {},
		"Clients/B/Launch.md": {},
	});
	await Promise.all([
		store.relinkRenamed("Projects/A/Launch.md", "Clients/A/Launch.md"),
		store.relinkRenamed("Projects/B/Launch.md", "Clients/B/Launch.md"),
	]);
	assert.deepEqual(files["Tasks/Action.md"].project, ["[[Clients/A/Launch]]", "[[Clients/B/Launch]]", "Launch"]);
	assert.deepEqual(written, ["Tasks/Action.md"], "a folder move was not handled in one go");

	await Promise.all([
		store.relinkRenamed("Clients/A/Launch.md", "Projects/A/Launch.md"),
		store.relinkRenamed("Clients/B/Launch.md", "Projects/B/Launch.md"),
	]);
	assert.deepEqual(files["Tasks/Action.md"].project, ["[[Projects/A/Launch]]", "[[Projects/B/Launch]]", "Launch"]);
});

/** Two databases on a vault whose cache only catches up when told to, as Obsidian's does. */
function laggingVault(files: Record<string, Record<string, unknown>>, unwritable = "") {
	const { store } = twoDatabases(files);
	const cache = structuredClone(files);
	Object.assign((store as unknown as { app: object }).app, {
		metadataCache: { getFileCache: (f: { path: string }) => ({ frontmatter: cache[f.path] }) },
		fileManager: {
			processFrontMatter: async (f: { path: string }, mutate: (fm: Record<string, unknown>) => void) => {
				await new Promise((resolve) => setTimeout(resolve, 1));
				if (f.path === unwritable) throw new Error("locked");
				mutate(files[f.path]);
			},
		},
	});
	return store;
}

test("a move undone before the cache catches up is undone in the links too", async () => {
	for (const wait of [0, 3, 30]) {
		const files: Record<string, Record<string, unknown>> = {};
		for (let i = 0; i < 5; i++) files[`Tasks/T${i}.md`] = { project: ["[[Projects/A/Launch]]"] };
		const store = laggingVault(files);
		const there = store.relinkRenamed("Projects/A/Launch.md", "Projects/X/Launch.md");
		await new Promise((resolve) => setTimeout(resolve, wait));
		await Promise.all([there, store.relinkRenamed("Projects/X/Launch.md", "Projects/A/Launch.md")]);
		for (const [path, fm] of Object.entries(files)) {
			assert.deepEqual(fm.project, ["[[Projects/A/Launch]]"], `${path}, undone after ${wait}ms`);
		}
	}
});

test("a rename then a move, and a swap, each end on the right note", async () => {
	const files = { "Tasks/T.md": { project: ["[[Projects/A/Launch]]", "[[Projects/B/Launch]]"] } };
	const store = laggingVault(files);
	await store.relinkRenamed("Projects/A/Launch.md", "Projects/t/Launch.md");
	await store.relinkRenamed("Projects/B/Launch.md", "Projects/A/Launch.md");
	await store.relinkRenamed("Projects/t/Launch.md", "Projects/B/Launch.md");
	assert.deepEqual(files["Tasks/T.md"].project, ["[[Projects/B/Launch]]", "[[Projects/A/Launch]]"]);

	await Promise.all([
		store.relinkRenamed("Projects/B/Launch.md", "Projects/B/Go.md"),
		store.relinkRenamed("Projects/B/Go.md", "Projects/C/Go.md"),
	]);
	assert.deepEqual(files["Tasks/T.md"].project, ["[[Projects/C/Go]]", "[[Projects/A/Launch]]"]);
});

test("one note that cannot be written does not leave the others behind", async () => {
	const link = () => ({ project: ["[[Projects/A/Launch]]"] });
	const files = { "Tasks/1.md": link(), "Tasks/2.md": link(), "Tasks/3.md": link() };
	const store = laggingVault(files, "Tasks/2.md");
	await assert.rejects(store.relinkRenamed("Projects/A/Launch.md", "Projects/C/Launch.md"), /locked/);
	assert.deepEqual([files["Tasks/1.md"].project, files["Tasks/3.md"].project], [["[[Projects/C/Launch]]"], ["[[Projects/C/Launch]]"]]);
});

/* ------------------------------------------------------- edits from outside */

const twoWay: DatabaseSchema[] = [
	{
		...schema,
		properties: [
			{ id: "project", name: "Project", type: "relation", relationDatabaseId: "projects", reverseProperty: "tasks" },
			{ id: "total", name: "Total", type: "formula" },
			{ id: "no", name: "No", type: "uniqueid" },
			{ id: "hours", name: "Hours", type: "number" },
			{ id: "due", name: "Due", type: "date" },
			{ id: "done", name: "Done", type: "checkbox" },
			{ id: "tag", name: "Tag", type: "select" },
			{ id: "every", name: "Every", type: "text" },
		],
		recurrence: { trigger: "done", rule: "every", date: "due" },
	},
	{ ...projects, properties: [{ id: "tasks", name: "Tasks", type: "relation", relationDatabaseId: "db" }] },
];

/**
 * A vault that caches as Obsidian does: by content. Notes with the same text share
 * one object, and a note that returns to old text gets the old object back. The
 * cache catches up only when `settle` is called.
 */
function sharedCacheVault(files: Record<string, Record<string, unknown>>) {
	const byContent = new Map<string, object>();
	const current = new Map<string, object>();
	const notes = new Map<string, { path: string; basename: string; extension: string; stat: object }>();
	const note = (path: string) => {
		if (!notes.has(path)) {
			const [, basename, extension] = path.split("/").pop()!.match(/^(.*)\.(\w+)$/)!;
			notes.set(path, { path, basename, extension, stat: { ctime: 0, mtime: 0 } });
		}
		return notes.get(path)!;
	};
	const store = new DatabaseStore(
		{
			vault: {},
			metadataCache: { getFileCache: (f: { path: string }) => ({ frontmatter: current.get(f.path) }) },
			fileManager: {
				processFrontMatter: async (f: { path: string }, mutate: (fm: Record<string, unknown>) => void) => {
					await new Promise((resolve) => setTimeout(resolve, 1));
					if (f.path.endsWith(".md")) mutate(files[f.path]);
				},
			},
		} as never,
		async () => undefined
	);
	store.load(structuredClone(twoWay));
	(store as unknown as { folderFiles: (folder: string) => unknown[] }).folderFiles = (folder) =>
		Object.keys(files).filter((path) => path.startsWith(`${folder}/`) && path.endsWith(".md")).map(note);
	store.getFile = (path) => (files[path] ? (note(path) as never) : null);
	const settle = () => {
		for (const [path, fm] of Object.entries(files)) {
			const text = JSON.stringify(fm);
			if (!byContent.has(text)) byContent.set(text, structuredClone(fm));
			current.set(path, byContent.get(text)!);
		}
	};
	settle();
	return { store, settle, api: createApi(store) };
}

test("the api links both sides, and unlinks them before the cache catches up", async () => {
	const files: Record<string, Record<string, unknown>> = { "Tasks/T.md": { other: 1 }, "Projects/P.md": { other: 1 } };
	const { api } = sharedCacheVault(files);
	await api.set("Tasks/T.md", "Project", ["P"]);
	assert.deepEqual(files["Projects/P.md"].tasks, ["T"]);
	await api.set("Tasks/T.md", "project", []);
	assert.equal(files["Projects/P.md"].tasks, undefined, "the stale cache was believed");

	await Promise.all([api.set("Tasks/T.md", "Project", ["P"]), api.set("Tasks/T.md", "Project", [])]);
	assert.equal(files["Projects/P.md"].tasks, undefined, "the second edit overtook the first");
});

test("a note that returns to old text is linked again", async () => {
	const files: Record<string, Record<string, unknown>> = { "Tasks/T.md": { a: 1 }, "Projects/P.md": { b: 1 } };
	const { api, settle } = sharedCacheVault(files);
	for (const links of [["P"], [], ["P"]]) {
		await api.set("Tasks/T.md", "Project", links);
		settle();
	}
	assert.deepEqual(files["Projects/P.md"].tasks, ["T"]);
});

test("an edit undone outside the plugin is not remembered", async () => {
	const files: Record<string, Record<string, unknown>> = { "Tasks/T.md": { a: 1 }, "Projects/P.md": { b: 1 } };
	const { api, store, settle } = sharedCacheVault(files);
	await api.set("Tasks/T.md", "Project", ["P"]);
	files["Tasks/T.md"] = { a: 1 };
	files["Projects/P.md"] = { b: 1 };
	settle();
	for (const path of Object.keys(files)) store.reread(store.getFile(path)!);
	await api.set("Tasks/T.md", "Project", ["P"]);
	assert.deepEqual(files["Projects/P.md"].tasks, ["T"]);
});

test("notes with identical text are each linked, and each follow a rename", async () => {
	const files: Record<string, Record<string, unknown>> = {
		"Tasks/T.md": { a: 1 },
		"Tasks/1.md": { project: ["Old"] },
		"Tasks/2.md": { project: ["Old"] },
		"Projects/P1.md": { b: 1 },
		"Projects/P2.md": { b: 1 },
		"Projects/New.md": { c: 1 },
	};
	const { api, store } = sharedCacheVault(files);
	await api.set("Tasks/T.md", "Project", ["P1", "P2"]);
	assert.deepEqual([files["Projects/P1.md"].tasks, files["Projects/P2.md"].tasks], [["T"], ["T"]]);

	await store.relinkRenamed("Projects/Old.md", "Projects/New.md");
	assert.deepEqual([files["Tasks/1.md"].project, files["Tasks/2.md"].project], [["New"], ["New"]]);
});

test("the api says why it cannot write instead of doing nothing", async () => {
	const files = { "Tasks/T.md": { no: 7, hours: 2 }, "Tasks/pic.png": {}, "Projects/P.md": {} };
	const { api } = sharedCacheVault(files);
	const refused: [string, string, unknown, RegExp][] = [
		["Elsewhere/T.md", "Project", [], /not a note in a database/],
		["Tasks/Gone.md", "Project", [], /not a note in a database/],
		["Tasks/pic.png", "Project", ["P"], /not a note in a database/],
		["Tasks/T.md", "Nope", 1, /no property "Nope"/],
		["Tasks/T.md", "Total", 1, /computed/],
		["Tasks/T.md", "No", null, /unique id/],
		["Tasks/T.md", "Hours", "high", /takes a number/],
		["Tasks/T.md", "Hours", undefined, /takes a number/],
		["Tasks/T.md", "Hours", NaN, /takes a number/],
		["Tasks/T.md", "Due", "soon", /takes a date/],
		["Tasks/T.md", "Done", "yes", /takes true or false/],
		["Tasks/T.md", "Project", "Launch, phase 2", /takes a list of texts/],
		["Tasks/T.md", "Tag", { a: 1 }, /takes text/],
	];
	for (const [path, property, value, reason] of refused) {
		await assert.rejects(api.set(path, property, value), reason);
	}
	assert.deepEqual(files, { "Tasks/T.md": { no: 7, hours: 2 }, "Tasks/pic.png": {}, "Projects/P.md": {} });
	assert.deepEqual(api.databases()[0], {
		id: "projects",
		name: "Projects",
		folder: "Projects",
		properties: [{ id: "tasks", name: "Tasks", type: "relation" }],
	});
});

test("the api does the rest of what a cell does", async () => {
	const files: Record<string, Record<string, unknown>> = {
		"Tasks/T.md": { hours: 2, due: "2099-03-14", every: "weekly" },
	};
	const { api, store } = sharedCacheVault(files);
	const created: unknown[] = [];
	store.createRow = (async (_: unknown, name: string, seed: Record<string, unknown>) => created.push([name, seed.due])) as never;

	await api.set("Tasks/T.md", "Hours", null);
	await api.set("Tasks/T.md", "Tag", "Urgent");
	assert.deepEqual(files["Tasks/T.md"], { due: "2099-03-14", every: "weekly", tag: "Urgent" });
	assert.equal(store.get("db")?.properties.find((p) => p.id === "tag")?.options?.[0].name, "Urgent");

	await api.set("Tasks/T.md", "Done", true);
	assert.deepEqual(created, [["T", "2099-03-21"]], "a repeating row did not repeat");
});

test("the api writes exactly the date it is given", async () => {
	const files: Record<string, Record<string, unknown>> = { "Tasks/T.md": { due: "2026-03-14T15:30" } };
	const { api } = sharedCacheVault(files);
	await api.set("Tasks/T.md", "Due", "2026-03-20");
	assert.equal(files["Tasks/T.md"].due, "2026-03-20");
});
