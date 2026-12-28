/**
 * Relations that point both ways.
 *
 * A relation stores titles, which makes it readable and portable but strictly
 * one-way: link a task to a project and the project has no idea, so every
 * rollup on the project side has nothing to roll up.
 *
 * The deciding is what gets subtly wrong -- a title removed twice, a link
 * added that was already there, a list whose wikilinks get flattened on the
 * way through -- so it is pure, and tested on its own.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { firedBy } from "../src/db/automation";
import { runFormula } from "../src/db/formula";
import { indexLinks, linkChange, linkFor, linkTitles, mirrored, resolveLink } from "../src/db/relations";
import { compareValues } from "../src/db/value";

const note = (path: string) => ({ path });
const title = (n: { path: string }) => n.path.split("/").pop()!.replace(/\.md$/, "");
const index = (...paths: string[]) => indexLinks(paths.map(note), title);
const paths = (notes: { path: string }[]) => notes.map((n) => n.path);
const abc = index("T/Alpha.md", "T/Beta.md", "T/Gamma.md");
const link = (current: unknown, name: string, linked = true) =>
	mirrored(current, abc, note(`T/${name}.md`), [], name, linked);

test("titles, wikilinks, aliases, headings and paths all find their note", () => {
	for (const written of ["Alpha", "alpha", "[[Alpha]]", "[[Alpha|first]]", "[[Alpha#Scope]]", "T/Alpha", "[[T/Alpha.md]]", "[[/T/Alpha]]"]) {
		assert.deepEqual(paths(resolveLink(abc, written)), ["T/Alpha.md"], written);
	}
	for (const nothing of [null, undefined, "", {}, "Alph", "Other/Alpha"]) {
		assert.deepEqual(resolveLink(abc, nothing), []);
	}
});

test("a shared title could mean either note, a path only one", () => {
	const two = index("P/A/Launch.md", "P/B/Launch.md", "Old/P/A/Launch.md");
	assert.equal(resolveLink(two, "Launch").length, 3);
	assert.deepEqual(paths(resolveLink(two, "[[P/A/Launch]]")), ["P/A/Launch.md"], "a deeper folder ending the same way got in");
	assert.deepEqual(paths(resolveLink(two, "B/Launch")), ["P/B/Launch.md"]);
});

test("a link is a plain title until two notes share it", () => {
	assert.equal(linkFor(abc, note("T/Alpha.md"), "Alpha"), "Alpha");
	const two = index("Launch.md", "P/B/Launch.md");
	assert.equal(linkFor(two, note("P/B/Launch.md"), "Launch"), "[[P/B/Launch]]");
	const top = linkFor(two, note("Launch.md"), "Launch");
	assert.deepEqual(paths(resolveLink(two, top)), ["Launch.md"], "a note at the top of the vault was not told apart");
});

test("a change says what was linked and what was let go", () => {
	const change = linkChange(abc, ["Alpha", "Beta"], ["Beta", "Gamma"]);
	assert.deepEqual([paths(change.added), paths(change.removed)], [["T/Gamma.md"], ["T/Alpha.md"]]);
	assert.deepEqual(linkChange(abc, null, ["Alpha"]).added.length, 1);
	assert.deepEqual(linkChange(abc, "Alpha", null).removed.length, 1);
	const same = linkChange(abc, ["Alpha"], ["[[T/Alpha]]"]);
	assert.deepEqual(same, { added: [], removed: [] }, "rewriting a link another way was read as a change");
});

/** The other side is somebody's note: what is already there stays as written. */
test("mirroring preserves how the existing entries were written", () => {
	const current = ["[[Alpha]]", "Beta", "Not a row"];
	assert.deepEqual(link(current, "Gamma"), [...current, "Gamma"]);
	assert.deepEqual(link(link(current, "Gamma"), "Gamma", false), current);
	assert.deepEqual(link(current, "Alpha"), current);
	assert.deepEqual(link(current, "Alpha", false), ["Beta", "Not a row"]);
	assert.deepEqual(link("Alpha", "Beta"), ["Alpha", "Beta"]);
	assert.deepEqual(link("Alpha", "Alpha", false), []);
	assert.deepEqual(link(null, "Beta", false), []);
});

/* ------------------------------------------------- writing the other side */

import { installDom } from "./dom";

installDom();

import { DatabaseStore } from "../src/db/store";
import { DatabaseSchema } from "../src/types";

const tasks: DatabaseSchema = {
	id: "tasks",
	name: "Tasks",
	folder: "Tasks",
	createdAt: 0,
	views: [],
	properties: [
		{
			id: "project",
			name: "Project",
			type: "relation",
			relationDatabaseId: "projects",
			reverseProperty: "tasks",
		},
		{ id: "oneway", name: "Loose link", type: "relation", relationDatabaseId: "projects" },
	],
};

const projects: DatabaseSchema = {
	id: "projects",
	name: "Projects",
	folder: "Projects",
	createdAt: 0,
	views: [],
	properties: [{ id: "tasks", name: "Tasks", type: "relation", relationDatabaseId: "tasks" }],
};

/** A vault of frontmatter, enough for the write path to work on. */
function vault(files: Record<string, Record<string, unknown>>) {
	const writes: string[] = [];
	const file = (path: string) => ({
		path,
		basename: path.split("/").pop()!.replace(/\.md$/, ""),
		extension: "md",
		stat: { ctime: 0, mtime: 0 },
	});
	const app = {
		vault: { getAbstractFileByPath: (p: string) => (files[p] ? file(p) : null) },
		metadataCache: { getFileCache: (f: { path: string }) => ({ frontmatter: files[f.path] }) },
		fileManager: {
			processFrontMatter: async (
				f: { path: string },
				mutate: (fm: Record<string, unknown>) => void
			) => {
				files[f.path] = files[f.path] ?? {};
				mutate(files[f.path]);
				writes.push(f.path);
			},
		},
	};
	const store = new DatabaseStore(app as never, async () => undefined);
	store.load([tasks, projects]);
	Object.assign(store, {
		getFile: (p: string) => (files[p] ? file(p) : null),
		folderFiles: (folder: string) =>
			Object.keys(files).filter((p) => p.startsWith(`${folder}/`)).map(file),
		invalidate: () => undefined,
	});
	return { store, files, writes };
}

test("linking a task to a project puts the task on the project", async () => {
	const { store, files } = vault({
		"Tasks/Ship it.md": {},
		"Projects/Launch.md": {},
	});
	await store.setValue(tasks, "Tasks/Ship it.md", "project", ["Launch"]);

	assert.deepEqual(files["Tasks/Ship it.md"].project, ["Launch"]);
	assert.deepEqual(files["Projects/Launch.md"].tasks, ["Ship it"], "the project was not told");
});

test("unlinking takes it off again", async () => {
	const { store, files } = vault({
		"Tasks/Ship it.md": { project: ["Launch"] },
		"Projects/Launch.md": { tasks: ["Ship it"] },
	});
	await store.setValue(tasks, "Tasks/Ship it.md", "project", []);

	assert.equal(files["Projects/Launch.md"].tasks, undefined, "the stale link was left behind");
});

test("moving a task from one project to the other updates both", async () => {
	const { store, files } = vault({
		"Tasks/Ship it.md": { project: ["Launch"] },
		"Projects/Launch.md": { tasks: ["Ship it"] },
		"Projects/Rewrite.md": {},
	});
	await store.setValue(tasks, "Tasks/Ship it.md", "project", ["Rewrite"]);

	assert.equal(files["Projects/Launch.md"].tasks, undefined);
	assert.deepEqual(files["Projects/Rewrite.md"].tasks, ["Ship it"]);
});

/** The other side is somebody's note; a link already there is left as written. */
test("an existing wikilink on the other side is not rewritten", async () => {
	const { store, files, writes } = vault({
		"Tasks/Ship it.md": {},
		"Projects/Launch.md": { tasks: ["[[Ship it]]"] },
	});
	await store.setValue(tasks, "Tasks/Ship it.md", "project", ["Launch"]);

	assert.deepEqual(files["Projects/Launch.md"].tasks, ["[[Ship it]]"]);
	assert.deepEqual(
		writes.filter((p) => p.startsWith("Projects/")),
		[],
		"a note that already said the right thing was rewritten anyway"
	);
});

/** A one-way relation must stay one-way, as every relation was before this. */
test("a relation with no mirror set leaves the other side alone", async () => {
	const { store, files } = vault({
		"Tasks/Ship it.md": {},
		"Projects/Launch.md": {},
	});
	await store.setValue(tasks, "Tasks/Ship it.md", "oneway", ["Launch"]);

	assert.equal(files["Projects/Launch.md"].tasks, undefined);
});

test("linking to a row that does not exist is quietly skipped", async () => {
	const { store, files } = vault({ "Tasks/Ship it.md": {}, "Projects/Launch.md": {} });
	await store.setValue(tasks, "Tasks/Ship it.md", "project", ["Launch", "Does not exist"]);

	assert.deepEqual(files["Tasks/Ship it.md"].project, ["Launch", "Does not exist"]);
	assert.deepEqual(files["Projects/Launch.md"].tasks, ["Ship it"]);
});

test("several links at once all land", async () => {
	const { store, files } = vault({
		"Tasks/Ship it.md": {},
		"Projects/Launch.md": {},
		"Projects/Rewrite.md": {},
	});
	await store.setValue(tasks, "Tasks/Ship it.md", "project", ["Launch", "Rewrite"]);

	assert.deepEqual(files["Projects/Launch.md"].tasks, ["Ship it"]);
	assert.deepEqual(files["Projects/Rewrite.md"].tasks, ["Ship it"]);
});

/** A project with other tasks keeps them. */
test("mirroring adds to the other side rather than replacing it", async () => {
	const { store, files } = vault({
		"Tasks/Ship it.md": {},
		"Projects/Launch.md": { tasks: ["Something else"] },
	});
	await store.setValue(tasks, "Tasks/Ship it.md", "project", ["Launch"]);

	assert.deepEqual(files["Projects/Launch.md"].tasks, ["Something else", "Ship it"]);
});

/* --------------------------------------------- notes that share a title, #4 */

test("a link to one of two same-name projects tells that one", async () => {
	const { store, files, writes } = vault({
		"Tasks/Action.md": {},
		"Projects/A/Launch.md": {},
		"Projects/B/Launch.md": {},
	});
	await store.setValue(tasks, "Tasks/Action.md", "project", ["[[Projects/B/Launch]]"]);
	assert.deepEqual(files["Projects/B/Launch.md"].tasks, ["Action"]);
	assert.equal(files["Projects/A/Launch.md"].tasks, undefined, "the first one was told instead");

	await store.setValue(tasks, "Tasks/Action.md", "project", ["[[Projects/A/Launch|the first]]"]);
	assert.deepEqual(files["Projects/A/Launch.md"].tasks, ["Action"]);
	assert.equal(files["Projects/B/Launch.md"].tasks, undefined);

	writes.length = 0;
	await store.setValue(tasks, "Tasks/Action.md", "project", ["Launch"]);
	assert.ok(!writes.includes("Projects/B/Launch.md"), "a title that could mean either was guessed at");
});

test("two same-name tasks each keep their own link", async () => {
	const { store, files } = vault({
		"Tasks/A/Action.md": {},
		"Tasks/B/Action.md": {},
		"Projects/Launch.md": {},
	});
	await store.setValue(tasks, "Tasks/A/Action.md", "project", ["Launch"]);
	await store.setValue(tasks, "Tasks/B/Action.md", "project", ["Launch"]);
	assert.deepEqual(files["Projects/Launch.md"].tasks, ["[[Tasks/A/Action]]", "[[Tasks/B/Action]]"]);

	await store.setValue(tasks, "Tasks/A/Action.md", "project", []);
	assert.deepEqual(files["Projects/Launch.md"].tasks, ["[[Tasks/B/Action]]"], "unlinking one took the other with it");
});

/** What 1.8.2 and earlier wrote: one title standing for both. */
test("a collapsed entry from an older version is spelled out, not lost", async () => {
	const start = () => ({
		"Tasks/A/Action.md": { project: ["Launch"] },
		"Tasks/B/Action.md": { project: ["Launch"] },
		"Tasks/C/Action.md": {},
		"Projects/Launch.md": { tasks: ["Other", "Action"] },
	});
	const one = vault(start());
	await one.store.setValue(tasks, "Tasks/A/Action.md", "project", []);
	assert.deepEqual(one.files["Projects/Launch.md"].tasks, ["Other", "[[Tasks/B/Action]]"]);

	const two = vault(start());
	await two.store.setValue(tasks, "Tasks/C/Action.md", "project", ["Launch"]);
	assert.deepEqual(two.files["Projects/Launch.md"].tasks, [
		"Other",
		"[[Tasks/A/Action]]",
		"[[Tasks/B/Action]]",
		"[[Tasks/C/Action]]",
	]);
});

test("a shared title nobody else accounts for is kept when linking", async () => {
	const { store, files } = vault({
		"Tasks/A/Action.md": {},
		"Tasks/B/Action.md": {},
		"Projects/Launch.md": { tasks: ["Action"] },
	});
	await store.setValue(tasks, "Tasks/A/Action.md", "project", ["Launch"]);
	assert.deepEqual(files["Projects/Launch.md"].tasks, ["Action", "[[Tasks/A/Action]]"]);
});

test("a database inside another is mirrored by the names of the one linked back to", async () => {
	const { store, files } = vault({
		"Tasks/Action.md": { project: ["Launch"] },
		"Tasks/Sub/Action.md": { project: ["Launch"] },
		"Projects/Launch.md": { tasks: ["Action"] },
	});
	const nested = { ...tasks, id: "nested", folder: "Tasks/Sub" };
	store.load([tasks, projects, nested]);
	await store.setValue(nested, "Tasks/Sub/Action.md", "project", []);
	assert.deepEqual(files["Projects/Launch.md"].tasks, ["[[Tasks/Action]]"]);
	await store.setValue(nested, "Tasks/Sub/Action.md", "project", ["Launch"]);
	assert.deepEqual(files["Projects/Launch.md"].tasks, ["[[Tasks/Action]]", "[[Tasks/Sub/Action]]"]);
});

test("a folder no link can spell falls back to the title", () => {
	const two = index("P/C# apps/Launch.md", "P/B/Launch.md");
	assert.equal(linkFor(two, note("P/C# apps/Launch.md"), "Launch"), "Launch");
});

test("a relative link still finds its note", () => {
	assert.deepEqual(paths(resolveLink(index("P/A/Launch.md", "P/B/Launch.md"), "[[../B/Launch]]")), ["P/B/Launch.md"]);
});

test("formulas, sorting and rules read a spelled-out link as its title", () => {
	const project = tasks.properties[0];
	const row = { path: "Tasks/T.md", name: "T", values: { project: ["[[Projects/B/Launch|b]]", "Other"] }, file: null as never };
	assert.equal(runFormula('contains({Project}, "Launch")', row, [project]), true);
	assert.equal(runFormula("{Project}", row, [project]), "Launch, Other");
	assert.ok(compareValues(project, ["[[Projects/B/Launch]]"], ["Alpha"]) > 0);
	const rule = { id: "r", when: "project", becomes: "Launch", set: "x", to: "today" };
	const after = ["[[Projects/B/Launch]]"];
	assert.equal(firedBy([rule], "project", [], after, linkTitles(after)).length, 1);
	assert.equal(linkTitles("[[Launch]]"), "[[Launch]]", "a link without a path was rewritten");
});
