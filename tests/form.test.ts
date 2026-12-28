/**
 * The form view: questions on the page, a row when it is sent.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { all, click, host, installDom, tick, type } from "./dom";

installDom();

import { clickMenuItem, currentModal, openModals, pressButton } from "obsidian";
import { fakeVault, flush } from "./fakeVault";
import { renderDatabaseView } from "../src/views/renderer";
import { ViewContext } from "../src/views/context";
import { parseViewBlock } from "../src/views/config";
import { fence, setBlockKey } from "../src/views/blockEdit";
import { InsertViewModal } from "../src/ui/modals";
import { DatabaseSchema, ViewConfig } from "../src/types";

function schema(): DatabaseSchema {
	return {
		id: "tasks",
		name: "Tasks",
		folder: "Tasks",
		createdAt: 0,
		views: [],
		rowTemplates: [{ id: "t", name: "T", values: { priority: 9, done: true } }],
		defaultRowTemplate: "t",
		properties: [
			{ id: "status", name: "Status", type: "select", options: [{ name: "Todo", color: "gray" }] },
			{ id: "priority", name: "Priority", type: "number" },
			{ id: "due", name: "Due", type: "date" },
			{ id: "notes", name: "Notes", type: "text" },
			{ id: "done", name: "Done", type: "checkbox" },
			{ id: "uid", name: "ID", type: "uniqueid" },
			{ id: "sum", name: "Sum", type: "formula", formula: "1" },
			{ id: "made", name: "Made", type: "created" },
			{ id: "go", name: "Go", type: "button" },
		],
	};
}

function mount(view: Partial<ViewConfig> = {}, s = schema(), extra: Partial<ViewContext> = {}) {
	const vault = fakeVault([s]);
	const container = host();
	document.body.appendChild(container);
	const config = { id: "v", name: "", type: "form", databaseId: s.id, ...view } as ViewConfig;
	const ctx: ViewContext = {
		app: vault.app as never,
		store: vault.store,
		schema: s,
		sourcePath: "N.md",
		refresh: () => renderDatabaseView(container, ctx, config),
		...extra,
	};
	renderDatabaseView(container, ctx, config);
	const field = (id: string) => container.querySelector(`.nfo-form-field[data-property="${id}"]`)!;
	const input = (id: string) => field(id).querySelector("input") as HTMLInputElement;
	const submit = () => click(container.querySelector(".nfo-form-submit"));
	return { ...vault, container, ctx, config, schema: s, field, input, submit };
}

const asked = (container: HTMLElement) =>
	all(container, ".nfo-form-field").map((el) => el.getAttribute("data-property"));

test("a form asks for everything that can be answered, and nothing computed", () => {
	const view = mount();
	assert.deepEqual(asked(view.container), ["name", "status", "priority", "due", "notes", "done"]);
	assert.equal(view.container.querySelector(".nfo-form-title")?.textContent, "Tasks");
});

test("chosen questions keep their order, labels and help; computed ones are ignored", () => {
	const view = mount({
		name: "Report a bug",
		description: "One per bug.",
		questions: [
			{ property: "notes", label: "What happened?", help: "Be brief.", required: true },
			{ property: "sum" },
			{ property: "uid" },
			{ property: "made" },
			{ property: "go" },
			{ property: "gone" },
			{ property: "name", label: "Bug" },
		],
	});
	assert.deepEqual(asked(view.container), ["notes", "name"]);
	assert.equal(view.container.querySelector(".nfo-form-title")?.textContent, "Report a bug");
	assert.equal(view.container.querySelector(".nfo-form-description")?.textContent, "One per bug.");
	assert.match(view.field("notes").textContent ?? "", /What happened\?.*required.*Be brief\./);
	assert.equal(view.input("notes").getAttribute("aria-label"), "What happened?");
});

test("sending a form creates a row, confirms it and offers another", async () => {
	const view = mount();
	type(view.input("name"), "Fix it");
	type(view.input("notes"), "[[Not a link]]: yes");
	type(view.input("due"), "2026-12-28");
	type(view.input("priority"), "3");
	click(view.field("status").querySelector(".nfo-cell > .nfo-cell-select"));
	clickMenuItem("Todo");
	await flush();
	view.submit();
	await flush();
	const fm = view.frontmatter("Tasks/Fix it.md")!;
	assert.equal(fm.notes, "[[Not a link]]: yes");
	assert.equal(fm.due, "2026-12-28");
	assert.equal(fm.priority, 3);
	assert.equal(fm.status, "Todo");
	assert.equal(fm.done, false, "an unticked box was overruled by the template");
	assert.equal(fm.uid, 1);
	assert.match(view.container.textContent ?? "", /Added “Fix it”/);
	click(view.container.querySelector(".nfo-form-again"));
	assert.equal(view.input("name").value, "");
});

test("a blank answer is left to the default template", async () => {
	const view = mount({ questions: [{ property: "name" }, { property: "priority" }] });
	view.submit();
	await flush();
	assert.equal(view.frontmatter("Tasks/Untitled.md")?.priority, 9);
});

test("what has been typed survives a redraw, and a required question holds the form", async () => {
	const view = mount({
		questions: [
			{ property: "name", required: true },
			{ property: "notes", required: true },
			{ property: "done", required: true },
		],
	});
	type(view.input("notes"), "half written");
	view.ctx.refresh();
	assert.equal(view.input("notes").value, "half written");
	view.submit();
	await flush();
	assert.equal(view.paths("Tasks").length, 0);
	assert.match(view.container.querySelector(".nfo-form-error")?.textContent ?? "", /Name, Done/);
	assert.equal(view.input("notes").value, "half written");
	type(view.input("name"), "x");
	tick(view.input("done"));
	view.submit();
	await flush();
	assert.equal(view.paths("Tasks").length, 1);
});

test("a failed send keeps everything typed", async () => {
	const view = mount();
	view.app.vault.create = async () => {
		throw new Error("disk full");
	};
	type(view.input("name"), "Keep me");
	type(view.input("notes"), "and me");
	view.submit();
	await flush();
	assert.match(view.container.querySelector(".nfo-form-error")?.textContent ?? "", /disk full/);
	assert.equal(view.input("name").value, "Keep me");
	assert.equal(view.input("notes").value, "and me");
});

test("a double click on Submit makes one row", async () => {
	const view = mount();
	type(view.input("name"), "Once");
	view.submit();
	view.submit();
	await flush();
	assert.equal(view.paths("Tasks").length, 1);
	assert.equal(view.container.querySelector(".nfo-form-submit"), null);
});

test("menus in a form work from the keyboard", () => {
	const view = mount();
	const control = view.field("status").querySelector(".nfo-cell > .nfo-cell-select") as HTMLElement;
	assert.equal(control.getAttribute("tabindex"), "0");
	control.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
	clickMenuItem("Todo");
});

/* ------------------------------------------------------------- editing */

function openEditor(view: ReturnType<typeof mount>) {
	openModals.length = 0;
	click(view.container.querySelector(".nfo-form-edit"));
	const body = currentModal().contentEl;
	const q = (id: string) => body.querySelector(`.nfo-form-q[data-property="${id}"]`)!;
	return { body, q };
}

const nasty = 'Why: "this" #1 [a, b]\nsecond line';

function editForm(view: ReturnType<typeof mount>): void {
	const { body, q } = openEditor(view);
	type(body.querySelector(".nfo-form-title-input"), "Intake: new");
	type(body.querySelector(".nfo-form-desc-input"), nasty);
	for (const id of ["status", "priority", "due", "done"]) {
		tick(q(id).querySelector(".nfo-form-include"), false);
	}
	type(q("notes").querySelector(".nfo-form-label"), "Details, please");
	type(q("notes").querySelector(".nfo-form-help"), nasty);
	tick(q("notes").querySelector(".nfo-form-required"));
	click(q("notes").querySelector('[aria-label="Move up"]'));
	for (let i = 0; i < 3; i++) {
		click(body.querySelector('.nfo-form-q[data-property="notes"] [aria-label="Move up"]'));
	}
	pressButton("Save");
}

const edited = {
	title: "Intake: new",
	description: nasty,
	questions: [
		{ property: "notes", label: "Details, please", help: nasty, required: true },
		{ property: "name" },
	],
};

test("editing a saved form is kept on the database", async () => {
	const s = schema();
	s.views.push({ id: "v", name: "Old", type: "form", databaseId: s.id });
	const view = mount({ id: "v", name: "Old" }, s);
	editForm(view);
	await flush();
	assert.equal(s.views[0].title, edited.title);
	assert.equal(s.views[0].name, "Old", "dashboards find a saved view by its name");
	assert.equal(s.views[0].description, edited.description);
	assert.deepEqual(s.views[0].questions, edited.questions);
	assert.deepEqual(asked(view.container), ["notes", "name"]);
});

test("editing a form in a note rewrites a block that reads back the same", async () => {
	let block = "database: Tasks\nview: form\nquestions:\n  - name\n  - status";
	const view = mount({}, schema(), {
		persistKeys: (entries) => {
			for (const [key, value] of entries) block = setBlockKey(block, key, value);
		},
	});
	editForm(view);
	await flush();
	const parsed = parseViewBlock(block);
	assert.equal(parsed.error, undefined, block);
	assert.equal(parsed.config?.type, "form");
	assert.equal(parsed.config?.name, edited.title);
	assert.equal(parsed.config?.description, edited.description);
	assert.deepEqual(parsed.config?.questions, edited.questions);
	assert.doesNotMatch(block, /- status/, "lines of the old list were left behind");
});

test("a form with no block to write to is saved as a view", async () => {
	const view = mount({ id: "page-tasks" });
	editForm(view);
	await flush();
	assert.equal(view.schema.views[0].id, "page-tasks");
	assert.equal(view.schema.views[0].type, "form");
});

test("a form cannot be saved with no questions", async () => {
	const view = mount({ questions: [{ property: "name" }] });
	const { q } = openEditor(view);
	tick(q("name").querySelector(".nfo-form-include"), false);
	pressButton("Save");
	assert.equal(openModals.length, 1, "the dialog closed on an empty form");
});

test("the view settings dialog writes a form block back unchanged", () => {
	const vault = fakeVault([schema()]);
	const config: ViewConfig = {
		id: "inline-form",
		name: "Intake",
		type: "form",
		databaseId: "tasks",
		description: nasty,
		questions: edited.questions,
	};
	let block = "";
	new InsertViewModal(vault.app as never, vault.store, (b) => (block = b), config).open();
	pressButton("Save");
	const body = block.trim().split("\n").slice(1, -1).join("\n");
	const parsed = parseViewBlock(body).config!;
	assert.equal(parsed.type, "form");
	assert.equal(parsed.name, "Intake");
	assert.equal(parsed.description, nasty);
	assert.deepEqual(parsed.questions, edited.questions);
	assert.ok(fence("notion-db", body));
});

test("questions can be written by hand as a plain list", () => {
	const parsed = parseViewBlock("database: Tasks\nview: form\nquestions: [name, notes]").config;
	assert.deepEqual(parsed?.questions, [{ property: "name" }, { property: "notes" }]);
});
