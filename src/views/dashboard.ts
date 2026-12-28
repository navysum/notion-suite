/**
 * The dashboard view: several views of a database, and charts and widgets, in a
 * grid. Each panel is drawn by the renderer that draws it anywhere else.
 */
import { Menu, Notice, parseYaml } from "obsidian";
import { DashboardPanel, DatabaseSchema, PANEL_WIDTHS, PanelWidth, ViewConfig, VIEW_TYPES } from "../types";
import { ViewContext } from "./context";
import { parseChartBlock } from "./config";
import { buildChartData } from "../charts/aggregate";
import { renderChart } from "../charts/svg";
import { buildWidgetConfig, renderWidget } from "../widgets/widget";
import { InsertChartModal } from "../ui/modals";
import { WidgetPanelModal } from "../ui/widgetPanelModal";
import { renderDatabaseView } from "./renderer";
import { saveViewSetting } from "./viewSetting";
import { PanelHost, SurfaceState, surfaceState } from "./viewState";

type Content = Omit<DashboardPanel, "width">;

const WIDTH_LABELS: Record<PanelWidth, string> = {
	third: "One third",
	half: "Half",
	wide: "Two thirds",
	full: "Full width",
};

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function renderDashboard(
	container: HTMLElement,
	ctx: ViewContext,
	view: ViewConfig,
	state: SurfaceState
): void {
	const panels = view.panels ?? [];
	const save = (next: DashboardPanel[]) =>
		saveViewSetting(ctx, view, "panels", JSON.stringify(next), { panels: next });

	const dash = container.createDiv({ cls: "nfo-dash" });
	const add = dash
		.createDiv({ cls: "nfo-dash-bar" })
		.createEl("button", { cls: "nfo-view-choice", text: "Add panel" });
	add.addEventListener("click", (evt) =>
		pickContent(ctx, evt, (content) => save([...panels, { ...content, width: "half" }]))
	);
	if (panels.length === 0) {
		dash.createDiv({ cls: "nfo-empty-row", text: "No panels yet. Add a view, a chart or a widget." });
	}

	// A view panel keeps its search box and month on its own element, so that
	// element has to outlive the redraw.
	const previous = state.panelHosts;
	const hosts = new Map<string, PanelHost>();
	state.panelHosts = hosts;
	state.cleanup = () => {
		for (const { host } of hosts.values()) {
			const inner = surfaceState(host);
			inner.cleanup?.();
			inner.cleanup = undefined;
		}
	};

	const grid = dash.createDiv({ cls: "nfo-dash-grid" });
	panels.forEach((panel, at) => {
		const { width = "half", ...content } = panel;
		const box = grid.createDiv({ cls: `nfo-dash-panel nfo-dash-${width}` });
		const head = box.createDiv({ cls: "nfo-dash-head" });
		head.createSpan({ cls: "nfo-dash-title", text: panelTitle(content) });

		const select = head.createEl("select", {
			cls: "dropdown nfo-dash-width",
			attr: { "aria-label": "Panel width" },
		});
		for (const each of PANEL_WIDTHS) {
			select.createEl("option", { text: WIDTH_LABELS[each], attr: { value: each } });
		}
		select.value = width;
		const change = (next: DashboardPanel) => save(panels.map((p, i) => (i === at ? next : p)));
		select.addEventListener("change", () => change({ ...panel, width: select.value as PanelWidth }));

		const tool = (label: string, text: string, run: (evt: MouseEvent) => void) => {
			const button = head.createEl("button", { text, attr: { "aria-label": label, title: label } });
			button.addEventListener("click", run);
			return button;
		};
		const swap = (to: number) => {
			const next = [...panels];
			[next[at], next[to]] = [next[to], next[at]];
			save(next);
		};
		tool("Move earlier", "↑", () => swap(at - 1)).disabled = at === 0;
		tool("Move later", "↓", () => swap(at + 1)).disabled = at === panels.length - 1;
		tool("Change panel", "✎", (evt) => {
			const keep = (next: Content) => change({ ...next, width });
			const elsewhere = content.database === undefined ? undefined : ctx.store.get(content.database);
			if (content.chart) editChart(ctx, content.chart, keep);
			else if (content.widget) editWidget(ctx, content.widget, keep);
			// A panel from another database is changed within it, not back to the dashboard's own.
			else if (elsewhere) pickContent(ctx, evt, keep, elsewhere);
			else pickContent(ctx, evt, keep);
		});
		tool("Remove panel", "×", () => save(panels.filter((_, i) => i !== at)));

		const body = box.createDiv({ cls: "nfo-dash-body" });
		let key = JSON.stringify(content);
		while (hosts.has(key)) key += "+";
		const kept = previous?.get(key) ?? { host: body.createDiv() };
		body.appendChild(kept.host);
		hosts.set(key, kept);
		renderPanel(kept, ctx, content);
	});
}

function panelTitle(content: Content): string {
	const where = content.database === undefined ? "" : `${content.database} · `;
	if (content.view !== undefined) return where + content.view;
	if (content.type) return where + capital(content.type);
	if (content.chart) return "Chart";
	return content.widget ? "Widget" : "Empty panel";
}

function problem(host: HTMLElement, text: string): void {
	host.empty();
	host.createDiv({ cls: "nfo-callout-error", text });
}

function chartConfig(ctx: ViewContext, chart: Record<string, unknown>) {
	// JSON is YAML, so a panel's chart is read by the chart block's own parser.
	return parseChartBlock(JSON.stringify({ database: ctx.schema.name, ...chart }));
}

function renderPanel(panel: PanelHost, ctx: ViewContext, content: Content): void {
	const { host } = panel;
	if (content.chart) {
		host.empty();
		const { config, error } = chartConfig(ctx, content.chart);
		const schema = config && ctx.store.get(config.database);
		if (!config || !schema) {
			problem(host, error ?? `No database called “${config?.database}”.`);
			return;
		}
		renderChart(host, config, buildChartData(schema, ctx.store.rows(schema), config));
		return;
	}
	if (content.widget) {
		// A countdown to a fixed date must not be handed a database to search.
		const raw =
			content.widget.date === undefined
				? { database: ctx.schema.name, ...content.widget }
				: content.widget;
		const { config, error } = buildWidgetConfig(raw);
		if (!config) problem(host, error ?? "Could not read this widget.");
		else renderWidget(host, ctx, config);
		return;
	}

	// A panel may show a database other than the dashboard's own, with that database's rows.
	const target = content.database === undefined ? ctx.schema : ctx.store.get(content.database);
	if (!target) {
		problem(host, `No database called “${content.database}”. Change or remove this panel.`);
		return;
	}
	const stored = panelView(target, content);
	if (!stored) {
		problem(
			host,
			content.view === undefined
				? "This panel is empty. Change or remove it."
				: `The saved view “${content.view}” no longer exists. Change or remove this panel.`
		);
		return;
	}
	const source = JSON.stringify(stored);
	if (!panel.view || panel.source !== source) {
		panel.view = { ...stored };
		panel.source = source;
	}
	const view = panel.view;
	const inner: ViewContext = {
		...ctx,
		schema: target,
		embedded: true,
		// A panel must not write its own settings into the dashboard's block.
		persistKey: undefined,
		persistKeys: undefined,
		requestEdit: undefined,
		refresh: () => renderDatabaseView(host, inner, view),
	};
	renderDatabaseView(host, inner, view);
}

/** The view a panel shows: a saved view by name, or a plain view of one type. */
function panelView(schema: DatabaseSchema, content: Content): ViewConfig | null {
	const views = schema.views;
	if (content.view !== undefined) {
		const wanted = content.view.toLowerCase();
		return (
			views.find((v) => v.name && v.name.toLowerCase() === wanted) ??
			views.find((v) => v.id === content.view) ??
			null
		);
	}
	if (!content.type) return null;
	// Settings chosen inside the panel are saved under the same id a page uses.
	const id = `page-${schema.id}-${content.type}`;
	return views.find((v) => v.id === id) ?? { id, name: "", type: content.type, databaseId: schema.id };
}

function editChart(
	ctx: ViewContext,
	chart: Record<string, unknown> | undefined,
	onPick: (content: Content) => void
): void {
	new InsertChartModal(
		ctx.app,
		ctx.store,
		(block) => {
			try {
				const body = block.split("\n").slice(1).join("\n").replace(/```\s*$/, "");
				const raw = parseYaml(body) as Record<string, unknown>;
				// Left out, the panel follows its dashboard if the database is renamed.
				if (raw.database === ctx.schema.name) delete raw.database;
				onPick({ chart: raw });
			} catch {
				new Notice("Could not read that chart. A title or filter may need different punctuation.");
			}
		},
		chart ? chartConfig(ctx, chart).config ?? undefined : undefined,
		ctx.schema
	).open();
}

function editWidget(
	ctx: ViewContext,
	widget: Record<string, unknown> | undefined,
	onPick: (content: Content) => void
): void {
	new WidgetPanelModal(ctx.app, ctx.schema, widget, (next) => onPick({ widget: next })).open();
}

/**
 * Offer what a panel can show: views of one database, then the other databases.
 * With `inDatabase`, only that database's views, each remembered as being from it.
 */
function pickContent(
	ctx: ViewContext,
	evt: MouseEvent,
	onPick: (content: Content) => void,
	inDatabase?: DatabaseSchema
): void {
	const menu = new Menu();
	const entry = (title: string, run: () => void) =>
		menu.addItem((item) => item.setTitle(title).onClick(run));
	const from = inDatabase ?? ctx.schema;
	const pick = inDatabase ? (content: Content) => onPick({ ...content, database: inDatabase.name }) : onPick;
	for (const saved of from.views) {
		if (saved.type === "dashboard" || !saved.name) continue;
		entry(`Saved view: ${saved.name}`, () => pick({ view: saved.name }));
	}
	menu.addSeparator();
	for (const type of VIEW_TYPES) {
		if (type !== "dashboard") entry(`${capital(type)} view`, () => pick({ type }));
	}
	if (!inDatabase) {
		menu.addSeparator();
		entry("Chart…", () => editChart(ctx, undefined, onPick));
		entry("Widget…", () => editWidget(ctx, undefined, onPick));
		const others = ctx.store.all().filter((each) => each.id !== ctx.schema.id);
		if (others.length > 0) menu.addSeparator();
		for (const other of others) entry(`${other.name}…`, () => pickContent(ctx, evt, onPick, other));
	}
	menu.showAtMouseEvent(evt);
}
