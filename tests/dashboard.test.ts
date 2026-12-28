/**
 * The dashboard view: several views, charts and widgets of a database in a grid.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { all, click, host, installDom, settle, texts, type } from "./dom";
import { clickMenuItem, Component, currentModal, markdownRenders, menuTitles, pressButton } from "./obsidian-stub";

installDom();

import { renderDatabaseView } from "../src/views/renderer";
import { ViewContext } from "../src/views/context";
import { parseViewBlock } from "../src/views/config";
import { setBlockKey } from "../src/views/blockEdit";
import { InsertViewModal } from "../src/ui/modals";
import { WidgetPanelModal } from "../src/ui/widgetPanelModal";
import { DatabaseStore } from "../src/db/store";
import { slashCommands } from "../src/slash/commands";
import { DashboardPanel, DatabaseRow, DatabaseSchema, ViewConfig, VIEW_TYPES } from "../src/types";

function makeSchema(): DatabaseSchema {
	return {
		id: "db-dash",
		name: "Tasks",
		folder: "Tasks",
		createdAt: 0,
		properties: [{ id: "status", name: "Status", type: "select", options: [] }],
		views: [
			{ id: "view-open", name: "Open work", type: "list", databaseId: "db-dash" },
			{
				id: "view-inner",
				name: "Inner",
				type: "dashboard",
				databaseId: "db-dash",
				panels: [{ type: "list" }],
			},
		],
	};
}

const rows: DatabaseRow[] = ["Alpha", "Beta"].map((name, i) => ({
	path: `Tasks/${name}.md`,
	name,
	values: { status: i ? "Done" : "Todo" },
	ctime: i,
	mtime: i,
}));

function mount(panels: DashboardPanel[] | undefined, { block = true } = {}) {
	const schema = makeSchema();
	const container = host();
	const persisted: Array<[string, string]> = [];
	const parent = new Component();
	parent.load();
	const config = {
		id: block ? "inline-dashboard" : "page-db-dash-dashboard",
		name: "",
		type: "dashboard",
		databaseId: schema.id,
		panels,
	} as ViewConfig;
	const ctx = {
		app: { workspace: {}, vault: { cachedRead: () => Promise.resolve("Body") } },
		store: {
			rows: () => rows,
			getFile: (path: string) => ({ path }),
			optionFor: () => undefined,
			get: (name: string) => ([schema.name, schema.id].includes(name) ? schema : undefined),
			all: () => [schema],
			updateDatabase: (_id: string, mutate: (s: DatabaseSchema) => void) => {
				mutate(schema);
				return Promise.resolve();
			},
		} as unknown as DatabaseStore,
		schema,
		component: parent,
		sourcePath: "Note.md",
		persistKey: block ? (key: string, value: string) => persisted.push([key, value]) : undefined,
		refresh: () => renderDatabaseView(container, ctx, config),
	} as unknown as ViewContext;
	renderDatabaseView(container, ctx, config);
	const panelEls = () => all(container, ".nfo-dash-panel");
	return { container, config, ctx, schema, persisted, panelEls };
}

const button = (el: Element, label: string) =>
	all(el, "button").find((b) => b.textContent === label || b.getAttribute("aria-label") === label);

/** The panels written back into the block, read the way the block would read them. */
function written(persisted: Array<[string, string]>): DashboardPanel[] {
	const [key, value] = persisted[persisted.length - 1];
	assert.equal(key, "panels");
	const source = setBlockKey("database: Tasks\nview: dashboard", key, value);
	return parseViewBlock(source).config!.panels ?? [];
}

const PANELS: DashboardPanel[] = [
	{ view: "Open work", width: "half" },
	{ type: "table", width: "full" },
	{ chart: { group: "status", chart: "pie", title: "By status, all" }, width: "third" },
	{ widget: { widget: "metric", label: "How many" }, width: "third" },
];

test("panels draw the existing views, charts and widgets", () => {
	const { panelEls } = mount(PANELS);
	const [saved, table, chart, widget] = panelEls();
	assert.deepEqual(texts(saved, ".nfo-row-title"), ["Alpha", "Beta"]);
	assert.ok(table.querySelector(".nfo-table"));
	assert.ok(chart.querySelector("svg"));
	assert.equal(widget.querySelector(".nfo-widget-number")?.textContent, "2");
	assert.ok(table.classList.contains("nfo-dash-full"));
	// A panel is a view inside the dashboard: it offers no view switching of its own.
	assert.equal(saved.querySelector(".nfo-toolbar .nfo-toolbar-btn:not(.nfo-toolbar-primary)"), null);
});

test("a panel whose view was deleted says so, and can be removed", () => {
	const { panelEls, persisted } = mount([{ view: "Gone" }, { type: "list" }]);
	assert.match(panelEls()[0].textContent ?? "", /“Gone” no longer exists/);
	assert.equal(texts(panelEls()[1], ".nfo-row-title").length, 2);
	click(button(panelEls()[0], "Remove panel"));
	assert.equal(panelEls().length, 1);
	assert.deepEqual(written(persisted), [{ type: "list" }]);
});

test("a dashboard cannot contain a dashboard", () => {
	const { panelEls } = mount([{ view: "Inner" }, { type: "dashboard" }]);
	for (const panel of panelEls()) {
		assert.match(panel.textContent ?? "", /cannot contain a dashboard/);
		assert.equal(panel.querySelector(".nfo-dash-panel"), null);
	}
});

test("panels are added from the interface", () => {
	const { container, persisted, panelEls } = mount(undefined);
	const add = () => click(button(container, "Add panel"));
	add();
	assert.ok(!menuTitles().some((t) => /dashboard|Inner/i.test(t)), menuTitles().join());
	clickMenuItem("Saved view: Open work");
	add();
	clickMenuItem("Board view");
	add();
	clickMenuItem("Widget…");
	pressButton("Add");
	add();
	clickMenuItem("Chart…");
	pressButton("Insert");
	assert.equal(panelEls().length, 4);
	const panels = written(persisted);
	assert.equal(panels[0].view, "Open work");
	assert.equal(panels[1].type, "board");
	assert.equal(panels[2].widget?.widget, "metric");
	assert.equal(panels[3].chart?.group, "status");
});

test("panels are reordered, resized and removed, and written back", () => {
	const { panelEls, persisted } = mount(PANELS.slice(0, 2));
	click(button(panelEls()[1], "Move earlier"));
	assert.deepEqual(written(persisted).map((p) => p.type ?? p.view), ["table", "Open work"]);
	click(button(panelEls()[0], "Move later"));
	assert.deepEqual(written(persisted).map((p) => p.type ?? p.view), ["Open work", "table"]);
	const width = panelEls()[0].querySelector<HTMLSelectElement>(".nfo-dash-width")!;
	width.value = "wide";
	width.dispatchEvent(new Event("change"));
	assert.equal(written(persisted)[0].width, "wide");
	assert.ok(panelEls()[0].classList.contains("nfo-dash-wide"));
});

test("outside a block, panels are kept on a saved view", async () => {
	const { container, schema } = mount(undefined, { block: false });
	click(button(container, "Add panel"));
	clickMenuItem("List view");
	await settle(10);
	const saved = schema.views.find((v) => v.id === "page-db-dash-dashboard");
	assert.deepEqual(saved?.panels, [{ type: "list", width: "half" }]);
});

test("a panel keeps its search while the dashboard redraws", async () => {
	const { panelEls, ctx } = mount([{ type: "list" }]);
	type(panelEls()[0].querySelector(".nfo-search"), "alp");
	await settle();
	ctx.refresh();
	assert.deepEqual(texts(panelEls()[0], ".nfo-row-title"), ["Alpha"]);
});

test("redrawing the dashboard unloads what a feed panel started", async () => {
	markdownRenders.length = 0;
	const { ctx } = mount([{ type: "feed" }]);
	await settle(20);
	const first = markdownRenders[0].component as unknown as Component;
	assert.equal(first.loaded, true);
	ctx.refresh();
	assert.equal(first.loaded, false);
});

// --- text form --------------------------------------------------------------

test("panels survive the block and the settings dialog", () => {
	const source = setBlockKey("database: Tasks\nview: dashboard", "panels", JSON.stringify(PANELS));
	const parsed = parseViewBlock(source).config!;
	assert.equal(parsed.type, "dashboard");
	assert.deepEqual(parsed.panels, PANELS);
	const store = { get: makeSchema } as unknown as DatabaseStore;
	const modal = new InsertViewModal({} as never, store, () => undefined, parsed);
	const block = (modal as unknown as { buildBody(): string }).buildBody();
	const again = parseViewBlock(block.replace(/```(notion-db)?\n?/g, "")).config;
	assert.deepEqual(again, parsed);
});

test("hand-written panel names and unusable entries are kept, not dropped", () => {
	const parsed = parseViewBlock("database: Tasks\nview: dashboard\npanels:\n  - Open work\n").config;
	assert.deepEqual(parsed?.panels, [{ view: "Open work" }]);
});

test("replacing a key also replaces a value written over several lines", () => {
	const source = [
		"database: Tasks",
		"panels:",
		"  - view: Open work",
		"    width: half",
		"- type: list",
		"",
		"  - type: table",
		"title: Home",
	].join("\n");
	assert.equal(setBlockKey(source, "panels", "[]"), "database: Tasks\npanels: []\ntitle: Home");
});

test("every view type can be picked, and the new ones have slash commands", () => {
	for (const type of ["feed", "map", "dashboard", "form"] as const) {
		assert.ok(VIEW_TYPES.includes(type));
		assert.ok(
			slashCommands().some((c) => c.action === "insert-view" && c.viewType === type),
			`no slash command for ${type}`
		);
	}
});

test("editing a form panel leaves the dashboard's own block alone", async () => {
	const { panelEls, ctx, schema } = mount([{ type: "form" }]);
	const leaked: unknown[] = [];
	ctx.persistKeys = (entries) => void leaked.push(entries);
	ctx.refresh();
	const [panel] = panelEls();
	click(panel.querySelector(".nfo-form-edit"));
	type(currentModal().contentEl.querySelector(".nfo-form-title-input"), "Report a bug");
	pressButton("Save");
	await settle(5);
	assert.deepEqual(leaked, []);
	assert.equal(schema.views.find((v) => v.type === "form")?.title, "Report a bug");
	assert.match(panelEls()[0].textContent ?? "", /Report a bug/);
});

test("retitling a saved form leaves the panel that shows it working", async () => {
	const { panelEls, ctx, schema } = mount([{ view: "Bug form" }]);
	schema.views.push({ id: "f", name: "Bug form", type: "form", databaseId: schema.id });
	ctx.refresh();
	click(panelEls()[0].querySelector(".nfo-form-edit"));
	type(currentModal().contentEl.querySelector(".nfo-form-title-input"), "Report a bug");
	pressButton("Save");
	await settle(5);
	ctx.refresh();
	assert.equal(panelEls()[0].querySelector(".nfo-form-title")?.textContent, "Report a bug");
});

test("a widget changed from a fixed-date countdown to another kind can be saved", () => {
	const { schema } = mount([]);
	let saved: Record<string, unknown> | null = null;
	const initial = { widget: "countdown", label: "Exam", date: "2099-01-01" };
	const modal = new WidgetPanelModal({} as never, schema, initial, (widget) => (saved = widget));
	modal.open();
	(modal as unknown as { kind: string }).kind = "metric";
	pressButton("Save");
	assert.deepEqual(saved, { widget: "metric", label: "Exam", aggregate: "count_all" });
});

// --- what survives a redraw --------------------------------------------------

/** Every edit anywhere in the vault redraws the dashboard. */
test("typing in a form panel keeps the focus and the text when the dashboard redraws", () => {
	const { container, ctx } = mount([{ type: "table" }, { type: "form" }]);
	document.body.appendChild(container);
	const answer = () => container.querySelector<HTMLInputElement>(".nfo-form input")!;
	answer().focus();
	type(answer(), "half");
	ctx.refresh();
	assert.ok(document.activeElement === answer(), "the answer lost the focus");
	assert.equal(answer().value, "half");
});

test("the focus goes back to the panel that had it, not to the first like it", () => {
	const { container, ctx, panelEls } = mount([{ type: "table" }, { type: "table" }]);
	document.body.appendChild(container);
	const edge = (panel: number) => panelEls()[panel].querySelector<HTMLElement>('[data-nfo-resize="status"]')!;
	edge(1).focus();
	ctx.refresh();
	assert.ok(document.activeElement === edge(1), "the second panel lost the focus");
	edge(0).focus();
	ctx.refresh();
	assert.ok(document.activeElement === edge(0), "the first panel lost the focus");
	(document.activeElement as HTMLElement).blur();
	ctx.refresh();
	assert.ok(document.activeElement === document.body, "a redraw took the focus");
});

test("a group folded in a panel stays folded until its saved view changes", () => {
	const { ctx, schema, panelEls } = mount([{ view: "Grouped" }]);
	const grouped: ViewConfig = { id: "g", name: "Grouped", type: "table", databaseId: schema.id, groupBy: "status" };
	schema.views.push(grouped);
	ctx.refresh();
	const drawn = () => all(panelEls()[0], "tbody .nfo-tr").length;
	assert.equal(drawn(), 2);
	click(panelEls()[0].querySelector(".nfo-group-bar"));
	assert.equal(drawn(), 1);
	ctx.refresh();
	assert.equal(drawn(), 1, "the fold was lost");
	assert.equal(grouped.collapsedGroups, undefined, "the fold leaked into the saved view");

	schema.views[schema.views.length - 1] = { ...grouped, groupBy: undefined };
	ctx.refresh();
	assert.equal(all(panelEls()[0], ".nfo-group-bar").length, 0, "the panel ignored a change to its view");
	assert.equal(drawn(), 2);
});
