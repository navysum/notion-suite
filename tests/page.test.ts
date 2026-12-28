/**
 * A database opened as its own page: which view it shows, and where a setting
 * changed there is kept.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { all, click, host, installDom, texts, type } from "./dom";
import { clickMenuItem, Component, currentModal, menuTitles, openMenus, openModals, pressButton } from "./obsidian-stub";

installDom();

import { DatabaseItemView } from "../src/views/databaseView";
import { DatabaseSidebarView } from "../src/views/sidebar";
import { DatabaseSchema, ViewConfig } from "../src/types";
import { flush } from "./fakeVault";

function makeSchema(views: ViewConfig[] = []): DatabaseSchema {
	return {
		id: "db",
		name: "Tasks",
		folder: "Tasks",
		createdAt: 0,
		views,
		properties: [
			{ id: "status", name: "Status", type: "text" },
			{ id: "where", name: "Where", type: "text" },
		],
	};
}

const TABLE: ViewConfig = { id: "view-1", name: "Table", type: "table", databaseId: "db" };

interface Surface {
	contentEl: HTMLElement;
	app: unknown;
	databaseId: string;
	viewType: string;
	viewId?: string;
	render: () => void;
	getState: () => Record<string, unknown>;
}

function open(schema: DatabaseSchema, state: Partial<Surface> = {}) {
	const rows = [
		{ path: "Tasks/a.md", name: "a", values: { status: "Done" }, ctime: 0, mtime: 0 },
		{ path: "Tasks/b.md", name: "b", values: { status: "Todo" }, ctime: 1, mtime: 0 },
	];
	const plugin = {
		store: {
			get: () => schema,
			all: () => [schema],
			rows: () => rows,
			optionFor: () => undefined,
			getFile: () => null,
			updateDatabase: async (_id: string, change: (s: DatabaseSchema) => void) => {
				change(schema);
				page.render();
			},
		},
		settings: { sidePeek: true },
		mapAccess: () => undefined,
	};
	const surface = (view: unknown) =>
		Object.assign(view as object, {
			contentEl: host(),
			app: { workspace: { requestSaveLayout: () => undefined } },
			addChild: (child: Component) => child,
			removeChild: (child: Component) => child,
		}) as unknown as Surface;
	const page = Object.assign(surface(new DatabaseItemView(null as never, plugin as never)), {
		databaseId: schema.id,
		...state,
	});
	const sidebar = surface(new DatabaseSidebarView(null as never, plugin as never));
	document.body.appendChild(page.contentEl);
	page.render();
	const tool = (label: string) =>
		all(page.contentEl, ".nfo-toolbar-btn").find(
			(b) => b.textContent === label || b.getAttribute("aria-label") === label
		);
	const choose = (label: string, item: string) => {
		openMenus.length = 0;
		click(tool(label));
		clickMenuItem(item);
	};
	return {
		el: page.contentEl,
		page,
		choose,
		tool,
		listed: () => {
			sidebar.render();
			return texts(sidebar.contentEl, ".nfo-sidebar-view");
		},
		tab: (name: string) => click(all(page.contentEl, ".nfo-page-tab").find((t) => t.textContent === name)),
		active: () => texts(page.contentEl, ".nfo-page-tab.is-active"),
	};
}

const press = (el: Element | undefined, key: string) =>
	el!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

/* ------------------------------------------------ a page's own settings */

test("a setting changed on a page does not add a second saved view", async () => {
	const schema = makeSchema([{ ...TABLE }]);
	const view = open(schema);
	view.choose("More", "Wrap text");
	await flush();
	assert.deepEqual(view.listed(), ["Table"]);
	assert.equal(schema.views.find((v) => v.id === "page-db-table")?.wrap, true);

	view.tab("Dashboard");
	openMenus.length = 0;
	click(all(view.el, "button").find((b) => b.textContent === "Add panel"));
	assert.deepEqual(menuTitles().filter((t) => t.startsWith("Saved view")), ["Saved view: Table"]);
	clickMenuItem("Saved view: Table");
	await flush();
	assert.equal(view.el.querySelector(".nfo-dash-panel .nfo-table.nfo-wrap"), null, "the panel shows the page's settings, not the saved view's");
	assert.deepEqual(view.listed(), ["Table"]);
});

test("saving a view leaves the page's own settings alone", async () => {
	const schema = makeSchema([{ ...TABLE }]);
	const view = open(schema);
	view.choose("More", "Wrap text");
	await flush();
	openModals.length = 0;
	view.choose("More", "Save this view…");
	pressButton("Save");
	await flush();
	assert.deepEqual(view.listed(), ["Table"], "saved over the one of that name, as the dialog says");
	assert.equal(schema.views.find((v) => v.name === "Table")?.wrap, true);
	assert.equal(schema.views.find((v) => v.id === "page-db-table")?.wrap, true);
});

test("a page's form keeps its title without becoming a saved view", async () => {
	const schema = makeSchema();
	const view = open(schema, { viewType: "form" });
	const edit = (title?: string) => {
		openModals.length = 0;
		click(view.el.querySelector(".nfo-form-edit"));
		const input = currentModal().contentEl.querySelector<HTMLInputElement>(".nfo-form-title-input")!;
		const before = input.value;
		if (title !== undefined) type(input, title);
		pressButton("Save");
		return before;
	};
	edit();
	await flush();
	assert.deepEqual(view.listed(), []);
	edit("Report a bug");
	await flush();
	assert.deepEqual(view.listed(), []);
	assert.equal(view.el.querySelector(".nfo-form-title")?.textContent, "Report a bug");
	assert.equal(edit(), "Report a bug", "the dialog lost the title");
});

/* ------------------------------------------------------- changing type */

test("the toolbar's switcher changes the page's own view type", async () => {
	const schema = makeSchema();
	const view = open(schema);
	view.choose("Table", "Map");
	assert.deepEqual(view.active(), ["Map"]);
	assert.equal(view.page.getState().viewType, "map");
	click(all(view.el, "button").find((b) => b.textContent === "Use Where"));
	await flush();
	assert.deepEqual(schema.views.map((v) => [v.id, v.type, v.locationProperty]), [["page-db-map", "map", "where"]]);

	view.tab("Gallery");
	assert.deepEqual(view.active(), ["Gallery"]);
	assert.ok(view.el.querySelector(".nfo-gallery"), "the switcher's type was drawn instead of the tab's");
});

test("a saved view keeps its filter when a tab shows it another way", async () => {
	const done: ViewConfig = {
		...TABLE,
		name: "Done",
		filter: { conjunction: "and", rules: [{ property: "Status", operator: "is", value: "Done" }] },
	};
	const schema = makeSchema([done]);
	const view = open(schema, { viewId: "view-1" });
	view.tab("List");
	assert.ok(view.el.querySelector(".nfo-list"));
	assert.deepEqual(texts(view.el, ".nfo-row-title"), ["a"]);
	assert.equal(schema.views[0].type, "table", "looking at it another way changed the saved view");

	openModals.length = 0;
	view.choose("More", "Save this view…");
	pressButton("Save");
	await flush();
	assert.equal(schema.views.find((v) => v.name === "Done")?.type, "list");
});

/* ---------------------------------------------------------- keyboard */

test("every button in the toolbar can be reached and pressed from the keyboard", () => {
	const view = open(makeSchema());
	const buttons = all(view.el, ".nfo-toolbar-btn");
	assert.equal(buttons.length, 4);
	for (const button of buttons) {
		assert.equal(button.getAttribute("tabindex"), "0", button.textContent ?? "");
		assert.equal(button.getAttribute("role"), "button");
	}
	openMenus.length = 0;
	press(view.tool("More"), "Enter");
	assert.ok(menuTitles().includes("Export to CSV"));
	openMenus.length = 0;
	press(view.tool("Properties"), " ");
	assert.ok(menuTitles().includes("Status"));
});

test("Edit form opens from the keyboard", () => {
	const view = open(makeSchema(), { viewType: "form" });
	openModals.length = 0;
	const edit = view.el.querySelector(".nfo-form-edit")!;
	assert.equal(edit.getAttribute("tabindex"), "0");
	press(edit, "Enter");
	assert.equal(openModals.length, 1);
});
