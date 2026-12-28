import { Menu, Notice, setIcon } from "obsidian";
import { DatabaseRow, PropertyDef, ViewConfig, ViewType, VIEW_TYPES } from "../types";
import { queryRows } from "../db/query";
import { runWrite, undoInView, ViewContext } from "./context";
import { nextUndoLabel } from "../db/undo";
import { runDetached } from "../utils/async";
import { makeId } from "../db/store";
import { SaveViewModal } from "../ui/saveViewModal";
import { renderTable, createInlineRow, iconForType } from "./table";
import { renderBoard } from "./board";
import { renderGallery } from "./gallery";
import { renderList } from "./list";
import { renderCalendar } from "./calendar";
import { renderTimeline } from "./timeline";
import { newestFirst, renderFeed } from "./feed";
import { renderMap } from "./map";
import { renderDashboard } from "./dashboard";
import { renderForm } from "./form";
import { CsvImportModal } from "../ui/csvImportModal";
import { formatValue } from "../db/value";
import { pressable } from "../utils/dom";
import { PropertyModal } from "../ui/propertyModal";
import { addEditButton } from "./blockEdit";
import { SurfaceState, surfaceState } from "./viewState";
import { addViewOptions } from "./viewOptions";

/**
 * How many rows a view draws before offering the rest.
 *
 * Big enough that an ordinary database is never truncated, small enough that a
 * four-thousand-row import opens instantly instead of freezing the app.
 */
export const PAGE_SIZE = 100;

/**
 * How long the search box waits before re-running.
 *
 * Every keystroke used to redraw the whole view synchronously, so typing into a
 * large database stuttered a word behind. One render per pause instead.
 */
export const SEARCH_DEBOUNCE_MS = 150;

export function renderDatabaseView(
	container: HTMLElement,
	ctx: ViewContext,
	view: ViewConfig
): void {
	// `container` is the surface's stable host: the renderer empties it but never
	// replaces it. Everything below reads the state off `ctx`, so no sub-renderer
	// has an element to key state on. See viewState.ts.
	const state = surfaceState(container);

	// A dashboard's panel is taken out of the page before it redraws itself, so
	// what had the focus in it is handed on.
	const held = state.focused ?? container.ownerDocument.activeElement;
	state.focused = undefined;
	const panel = [...(state.panelHosts?.values() ?? [])].find(({ host }) => host.contains(held));
	if (panel) surfaceState(panel.host).focused = held ?? undefined;
	const active = !panel && container.contains(held) ? held : null;
	// Saving a column width redraws the view; a keyboard user stays on the edge they had.
	const resizing = active?.getAttribute("data-nfo-resize");
	// So does one moving a timeline bar with the arrow keys.
	const moving = active?.getAttribute("data-path");
	// A form is redrawn under the reader's hands; note which answer had them.
	const focused = active?.getAttribute("data-form-key") ?? null;

	state.cleanup?.();
	state.cleanup = undefined;
	container.empty();
	container.addClass("nfo-view");

	const activeType = state.viewType ?? view.type;
	if (ctx.embedded && activeType === "dashboard") {
		container.createDiv({ cls: "nfo-callout-error", text: "A dashboard cannot contain a dashboard." });
		return;
	}
	container.toggleClass("nfo-is-form", activeType === "form");

	// A freshly created row asks to be renamed; the table consumes this once.
	ctx.requestTitleFocus = (path: string) => {
		state.focusRow = path;
	};
	ctx.collapsed = state.collapsed;
	ctx.selected = state.selected;
	ctx.takeTitleFocus = () => {
		const path = state.focusRow ?? null;
		state.focusRow = undefined;
		return path;
	};

	const properties = visibleProperties(ctx, view);
	let rows = viewRows(ctx, view, activeType);
	if (state.search) rows = searchRows(rows, properties, state.search);

	renderToolbar(container, ctx, view, activeType, state, rows.length);

	// Changing the search is a new question, so start its answer at page one
	// rather than leaving a "show all" from the previous term in force.
	if (state.shownFor !== state.search) {
		state.shownFor = state.search;
		state.shown = PAGE_SIZE;
	}
	const total = rows.length;
	// A map draws every pin: a page of them would look like the whole set. A
	// dashboard draws no rows of its own.
	const paged = activeType !== "map" && activeType !== "dashboard";
	const shown = paged ? Math.min(state.shown ?? PAGE_SIZE, total) : total;
	if (shown < total) rows = rows.slice(0, shown);

	const bodyEl = container.createDiv({ cls: "nfo-view-body" });
	switch (activeType) {
		case "board":
			renderBoard(bodyEl, ctx, view, rows, properties);
			break;
		case "gallery":
			renderGallery(bodyEl, ctx, view, rows, properties);
			break;
		case "list":
			renderList(bodyEl, ctx, view, rows, properties);
			break;
		case "calendar":
			renderCalendar(bodyEl, ctx, view, rows, properties, state);
			break;
		case "timeline":
			renderTimeline(bodyEl, ctx, view, rows, properties, state);
			break;
		case "feed":
			renderFeed(bodyEl, ctx, view, rows, properties, state);
			break;
		case "map":
			renderMap(bodyEl, ctx, view, rows, state);
			break;
		case "dashboard":
			renderDashboard(bodyEl, ctx, view, state);
			break;
		case "form":
			renderForm(bodyEl, ctx, view, state, focused);
			break;
		default:
			renderTable(bodyEl, ctx, view, rows, properties);
	}

	if (shown < total && activeType !== "form") renderMore(container, ctx, state, shown, total);

	if (resizing) {
		Array.from(container.querySelectorAll<HTMLElement>(".nfo-col-resize"))
			.find((handle) => handle.getAttribute("data-nfo-resize") === resizing)
			?.focus();
	}
	if (moving) {
		Array.from(container.querySelectorAll<HTMLElement>(".nfo-timeline-bar"))
			.find((bar) => bar.getAttribute("data-path") === moving)
			?.focus();
	}
}

/**
 * The footer offering the rows a view is holding back.
 *
 * Stating the real total matters as much as the button does: a silently
 * truncated view and a view that genuinely has a hundred rows look identical,
 * and the first one quietly lies about your data.
 */
function renderMore(
	container: HTMLElement,
	ctx: ViewContext,
	state: SurfaceState,
	shown: number,
	total: number
): void {
	const bar = container.createDiv({ cls: "nfo-more-bar" });
	bar.createSpan({
		cls: "nfo-more-count",
		text: `Showing ${shown.toLocaleString()} of ${total.toLocaleString()}`,
	});

	const step = Math.min(PAGE_SIZE, total - shown);
	const more = bar.createDiv({ cls: "nfo-more-btn", text: `Show ${step.toLocaleString()} more` });
	more.addEventListener("click", () => {
		state.shown = shown + PAGE_SIZE;
		ctx.refresh();
	});

	const rest = bar.createDiv({ cls: "nfo-more-btn nfo-more-all", text: "Show all" });
	rest.addEventListener("click", () => {
		state.shown = total;
		ctx.refresh();
	});
}

/** The rows a view holds: its filter, its order, then its limit. */
function viewRows(ctx: ViewContext, view: ViewConfig, type: ViewType): DatabaseRow[] {
	// An unsorted feed reads newest first, so it must be ordered before the
	// view's limit cuts it, not after.
	const feedOrder = type === "feed" && !view.sorts?.length;
	const rows = queryRows(
		ctx.schema,
		ctx.store.rows(ctx.schema),
		view.filter,
		view.sorts,
		feedOrder ? undefined : view.pageSize
	);
	return feedOrder ? newestFirst(ctx, view, rows).slice(0, view.pageSize || undefined) : rows;
}

/**
 * Write the rows this view is showing to a CSV beside the note.
 *
 * The view's own filter and sort decide what goes in: exporting "everything in
 * the database" from a view that visibly shows eleven rows would be a surprise,
 * and the sidebar's whole-database export is a click away for when that is what
 * you want.
 */
async function exportView(ctx: ViewContext, view: ViewConfig, type: ViewType): Promise<void> {
	const properties = visibleProperties(ctx, view);
	const rows = viewRows(ctx, view, type);
	const path = await ctx.store.writeCsv(ctx.schema, rows, properties, ctx.sourcePath);
	new Notice(`Exported ${rows.length} ${rows.length === 1 ? "row" : "rows"} to ${path}`);
}

/**
 * Resolve which properties this view shows.
 *
 * Two levels of hiding, and they mean different things: a property hidden on
 * the schema is hidden everywhere, while `hiddenProperties` on a view hides it
 * in that view alone. Notion only has the second, which is what people
 * actually want -- the same database read two ways.
 */
function visibleProperties(ctx: ViewContext, view: ViewConfig): PropertyDef[] {
	const hiddenHere = new Set(view.hiddenProperties ?? []);
	const all = ctx.schema.properties.filter((p) => !p.hidden && !hiddenHere.has(p.id));
	const requested = view.visibleProperties ?? [];
	if (requested.length === 0) return all;

	const resolved: PropertyDef[] = [];
	for (const key of requested) {
		const needle = key.trim().toLowerCase();
		const match = ctx.schema.properties.find(
			(p) => p.id.toLowerCase() === needle || p.name.toLowerCase() === needle
		);
		if (match && !resolved.includes(match) && !hiddenHere.has(match.id)) resolved.push(match);
	}
	return resolved.length > 0 ? resolved : all;
}

function searchRows(rows: DatabaseRow[], properties: PropertyDef[], term: string): DatabaseRow[] {
	const needle = term.toLowerCase();
	return rows.filter((row) => {
		if (row.name.toLowerCase().includes(needle)) return true;
		return properties.some((prop) =>
			formatValue(prop, row.values[prop.id]).toLowerCase().includes(needle)
		);
	});
}

function renderToolbar(
	container: HTMLElement,
	ctx: ViewContext,
	view: ViewConfig,
	activeType: ViewType,
	state: SurfaceState,
	rowCount: number
): void {
	const bar = container.createDiv({ cls: "nfo-toolbar" });

	const identity = bar.createDiv({ cls: "nfo-toolbar-identity" });
	if (ctx.schema.icon) identity.createSpan({ cls: "nfo-db-icon", text: ctx.schema.icon });
	identity.createSpan({
		cls: "nfo-db-name",
		text: view.name || ctx.schema.name,
	});
	identity.createSpan({ cls: "nfo-db-count", text: activeType === "dashboard" ? "" : `${rowCount}` });

	const actions = bar.createDiv({ cls: "nfo-toolbar-actions" });

	const undoLabel = activeType === "table" ? nextUndoLabel(ctx.schema.id) : null;
	if (undoLabel) {
		const undoBtn = actions.createDiv({ cls: "nfo-toolbar-btn nfo-undo" });
		setIcon(undoBtn.createSpan(), "undo-2");
		undoBtn.createSpan({ text: "Undo" });
		undoBtn.setAttribute("aria-label", `Undo ${undoLabel}`);
		pressable(undoBtn);
		undoBtn.addEventListener("click", () => undoInView(ctx));
	}

	const switcher = actions.createDiv({ cls: "nfo-toolbar-btn" });
	setIcon(switcher.createSpan(), viewIcon(activeType));
	switcher.createSpan({ text: capitalize(activeType) });
	switcher.addEventListener("click", (evt) => {
		const menu = new Menu();
		for (const type of VIEW_TYPES) {
			menu.addItem((item) =>
				item
					.setTitle(capitalize(type))
					.setIcon(viewIcon(type))
					.setChecked(type === activeType)
					.onClick(() => {
						if (ctx.switchType) {
							ctx.switchType(type);
							return;
						}
						// Switching sticks: write it back to the block, as Notion does.
						// Without a writable block it degrades to a session preview.
						state.viewType = type;
						if (ctx.persistKey) ctx.persistKey("view", type);
						else ctx.refresh();
					})
			);
		}
		menu.showAtMouseEvent(evt);
	});

	const moreBtn = actions.createDiv({ cls: "nfo-toolbar-btn" });
	setIcon(moreBtn.createSpan(), "more-horizontal");
	moreBtn.setAttribute("aria-label", "More");
	moreBtn.addEventListener("click", (evt) => {
		const menu = new Menu();
		menu.addItem((item) =>
			item
				.setTitle("Save this view…")
				.setIcon("bookmark")
				.onClick(() => {
					const shown: ViewConfig = { ...view, type: activeType };
					new SaveViewModal(ctx.app, ctx.schema, shown, (name) => {
						runWrite(
							ctx,
							"save that view",
							ctx.store.updateDatabase(ctx.schema.id, (schema) => {
								const saved: ViewConfig = { ...shown, id: makeId("view"), name };
								schema.views = [...schema.views.filter((v) => v.name !== name), saved];
							})
						);
					}).open();
				})
		);
		menu.addItem((item) =>
			item
				.setTitle("Export to CSV")
				.setIcon("download")
				.onClick(() => {
					runDetached("export that view", () => exportView(ctx, view, activeType));
				})
		);
		addViewOptions(menu, ctx, view, activeType);
		menu.addItem((item) =>
			item
				.setTitle("Import CSV…")
				.setIcon("upload")
				.onClick(() => new CsvImportModal(ctx.app, ctx.store, ctx.schema.id).open())
		);
		menu.showAtMouseEvent(evt);
	});

	const propsBtn = actions.createDiv({ cls: "nfo-toolbar-btn" });
	setIcon(propsBtn.createSpan(), "settings-2");
	propsBtn.createSpan({ text: "Properties" });
	propsBtn.addEventListener("click", (evt) => {
		const menu = new Menu();
		const hiddenHere = new Set(view.hiddenProperties ?? []);
		for (const prop of ctx.schema.properties) {
			const shown = !prop.hidden && !hiddenHere.has(prop.id);
			menu.addItem((item) =>
				item
					.setTitle(prop.name)
					.setIcon(iconForType(prop.type))
					.setChecked(shown)
					.onClick(() => {
						// Hide in this view when the block can be written back to;
						// fall back to hiding everywhere when it cannot.
						if (ctx.persistKey) {
							const next = new Set(hiddenHere);
							if (shown) next.add(prop.id);
							else next.delete(prop.id);
							view.hiddenProperties = [...next];
							ctx.persistKey("hide", `[${[...next].join(", ")}]`);
							return;
						}
						runWrite(
							ctx,
							"hide that property",
							ctx.store.updateDatabase(ctx.schema.id, (schema) => {
								const target = schema.properties.find((p) => p.id === prop.id);
								if (target) target.hidden = !target.hidden;
							})
						);
					})
			);
		}
		menu.addSeparator();
		menu.addItem((item) =>
			item
				.setTitle("New property…")
				.setIcon("plus")
				.onClick(() => {
					new PropertyModal(ctx.app, ctx.store, ctx.schema, null, () => ctx.refresh()).open();
				})
		);
		menu.showAtMouseEvent(evt);
	});

	for (const button of [switcher, moreBtn, propsBtn]) pressable(button);

	// A panel takes these from its dashboard, which has no rows of its own.
	if (ctx.embedded) for (const el of [identity, switcher, moreBtn, propsBtn]) el.remove();
	if (activeType === "dashboard") {
		propsBtn.remove();
		if (ctx.requestEdit) addEditButton(actions, "Settings", ctx.requestEdit);
		return;
	}

	const search = actions.createEl("input", { cls: "nfo-search", type: "search" });
	search.placeholder = "Search…";
	search.value = state.search;
	// Searching redraws the whole view, so wait for a pause in typing rather
	// than paying for it on every keystroke. The input is not re-rendered in
	// between, so what you typed stays on screen either way.
	let pending: number | null = null;
	search.addEventListener("input", () => {
		if (pending !== null) window.clearTimeout(pending);
		pending = window.setTimeout(() => {
			pending = null;
			state.search = search.value;
			ctx.refresh();
			// Re-rendering replaces the input, so restore focus and caret position.
			const next = container.querySelector<HTMLInputElement>(".nfo-search");
			if (next) {
				next.focus();
				next.setSelectionRange(next.value.length, next.value.length);
			}
		}, SEARCH_DEBOUNCE_MS);
	});

	if (ctx.requestEdit) {
		addEditButton(actions, "Settings", ctx.requestEdit);
	}

	// A form is itself the way to add a row.
	if (activeType === "form") return;

	const newBtn = actions.createDiv({ cls: "nfo-toolbar-btn nfo-toolbar-primary" });
	setIcon(newBtn.createSpan(), "plus");
	newBtn.createSpan({ text: "New" });
	pressable(newBtn);
	newBtn.addEventListener("click", () => void createInlineRow(ctx, view));
}

export function viewIcon(type: ViewType): string {
	switch (type) {
		case "board":
			return "columns";
		case "gallery":
			return "layout-grid";
		case "list":
			return "list";
		case "calendar":
			return "calendar";
		case "timeline":
			return "gantt-chart";
		case "feed":
			return "newspaper";
		case "map":
			return "map-pin";
		case "dashboard":
			return "layout-dashboard";
		case "form":
			return "clipboard-list";
		default:
			return "table";
	}
}

function capitalize(text: string): string {
	return text.charAt(0).toUpperCase() + text.slice(1);
}
