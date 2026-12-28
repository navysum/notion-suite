import { CsvImportModal } from "../ui/csvImportModal";
import { ItemView, Menu, Notice, WorkspaceLeaf, setIcon } from "obsidian";
import type NotionForObsidian from "../main";
import { DatabaseSchema, ViewConfig, ViewType, VIEW_TYPES } from "../types";
import { surfaceState } from "./viewState";
import { renderDatabaseView } from "./renderer";
import { ViewContext } from "./context";
import { viewIcon } from "./renderer";
import { runDetached } from "../utils/async";
import { RecurrenceModal } from "../ui/recurrenceModal";
import { AutomationModal } from "../ui/automationModal";
import { ManageTemplatesModal } from "../ui/templateModal";

export const DATABASE_VIEW_TYPE = "notion-suite-database";

/** Marks the "this database is gone" message so a later render can clear it. */
const MISSING_CLASS = "nfo-page-missing";

/**
 * Put the page into the right state for whether the database exists.
 *
 * Returns false when it does not, meaning the caller should stop.
 *
 * The clearing half is the part that matters. A tab restored at startup can
 * draw before the store has finished loading, and the message shown then was
 * never removed: the next render inserted the header *before* it and the body
 * *after* it, so a perfectly working database sat underneath a red box saying
 * it no longer existed.
 */
export function renderPageChrome(
	container: HTMLElement,
	schema: { name: string } | null
): boolean {
	if (!schema) {
		container.empty();
		container.createDiv({
			cls: `nfo-callout-error ${MISSING_CLASS}`,
			text: "This database no longer exists. It may have been removed from settings.",
		});
		return false;
	}
	container.querySelector(`.${MISSING_CLASS}`)?.remove();
	return true;
}

export interface DatabaseViewState {
	databaseId: string;
	viewType: ViewType;
	/** A saved view on the database, when one was chosen. */
	viewId?: string;
}

/**
 * A database opened as its own tab.
 *
 * Until now a database only existed where someone had pasted a code block, so
 * forgetting which note held it effectively lost it. This gives every database
 * a place of its own that does not depend on any note, which is what makes the
 * sidebar able to point at something.
 */
export class DatabaseItemView extends ItemView {
	private databaseId = "";
	private viewType: ViewType = "table";
	private detach: (() => void) | null = null;
	/**
	 * The element the view draws into, created once and reused.
	 *
	 * The renderer keys its per-view state -- the search box, collapsed
	 * sub-items, ticked rows, the calendar's month -- on the element it is
	 * handed. Building a fresh one each render would discard all of it, so
	 * typing in the search box would clear the search box.
	 */
	private bodyEl: HTMLElement | null = null;
	private viewId: string | undefined;
	/** The unsaved views, kept so a setting changed on one lasts as long as the tab. */
	private bare = new Map<string, ViewConfig>();

	constructor(leaf: WorkspaceLeaf, private plugin: NotionForObsidian) {
		super(leaf);
		this.icon = "database";
	}

	getViewType(): string {
		return DATABASE_VIEW_TYPE;
	}

	getDisplayText(): string {
		const schema = this.plugin.store.get(this.databaseId);
		return schema ? schema.name : "Database";
	}

	async setState(state: unknown, result: unknown): Promise<void> {
		const incoming = state as Partial<DatabaseViewState> | null;
		if (incoming?.databaseId) this.databaseId = incoming.databaseId;
		if (incoming?.viewType) this.viewType = incoming.viewType;
		this.viewId = incoming?.viewId;
		await super.setState(state, result as Parameters<ItemView["setState"]>[1]);
		this.render();
	}

	getState(): Record<string, unknown> {
		return { databaseId: this.databaseId, viewType: this.viewType, viewId: this.viewId };
	}

	protected async onOpen(): Promise<void> {
		// Redraw when any row or schema changes, the same signal the code
		// blocks use, so an edit in a note shows up here immediately.
		const handler = () => this.render();
		this.plugin.store.on("changed", handler);
		this.detach = () => this.plugin.store.off("changed", handler);
		this.render();
	}

	protected async onClose(): Promise<void> {
		this.detach?.();
		this.detach = null;
		if (this.bodyEl) surfaceState(this.bodyEl).cleanup?.();
		this.bodyEl = null;
	}

	private render(): void {
		const container = this.contentEl;
		container.addClass("nfo-page");

		const schema = this.plugin.store.get(this.databaseId);
		if (!schema || !renderPageChrome(container, schema)) {
			renderPageChrome(container, null);
			this.bodyEl = null;
			return;
		}

		// Redraw the header, but keep the body element itself so the view state
		// hanging off it survives.
		container.querySelector(".nfo-page-header")?.remove();
		const header = container.createDiv({ cls: "nfo-page-header" });
		container.insertBefore(header, container.firstChild);
		this.renderHeader(header, schema);

		if (!this.bodyEl || !this.bodyEl.isConnected) {
			this.bodyEl = container.createDiv({ cls: "nfo-page-body" });
		}
		const body = this.bodyEl;
		// A saved view brings its own filter, sort and hidden properties. Falling
		// back to a bare config rather than to nothing means a saved view that
		// has since been deleted still opens the database.
		const saved = this.viewId ? schema.views.find((v) => v.id === this.viewId) : undefined;
		// A setting chosen in the page itself (a date, a location) is kept as a
		// saved view under this id, so reopening the tab finds it.
		const pageId = `page-${schema.id}-${this.viewType}`;
		let view = saved ?? schema.views.find((v) => v.id === pageId) ?? this.bare.get(pageId);
		if (!view) {
			view = { id: pageId, name: "", type: this.viewType, databaseId: schema.id };
			this.bare.set(pageId, view);
		}

		// The tab decides the type, for a saved view as much as for a bare one.
		surfaceState(body).viewType = this.viewType;
		const ctx: ViewContext = {
			app: this.app,
			store: this.plugin.store,
			schema,
			sourcePath: "",
			sidePeek: this.plugin.settings.sidePeek,
			component: this,
			map: this.plugin.mapAccess(),
			allowRemote: this.plugin.settings.allowRemoteCovers,
			refresh: () => this.render(),
			// A full-page database has no block to write settings back into, so
			// view changes are held for the session rather than persisted.
			persistKey: undefined,
			switchType: (type) => this.show(type),
		};
		renderDatabaseView(body, ctx, view);
	}

	private show(type: ViewType): void {
		this.viewType = type;
		// Record it so reopening the tab returns to the same view.
		this.app.workspace.requestSaveLayout();
		this.render();
	}

	private renderHeader(header: HTMLElement, schema: DatabaseSchema): void {
		const title = header.createDiv({ cls: "nfo-page-title" });
		if (schema.icon) title.createSpan({ cls: "nfo-page-icon", text: schema.icon });
		title.createSpan({ text: schema.name });

		if (schema.description) {
			header.createDiv({ cls: "nfo-page-desc", text: schema.description });
		}

		const tabs = header.createDiv({ cls: "nfo-page-tabs" });
		for (const type of VIEW_TYPES) {
			const tab = tabs.createDiv({ cls: "nfo-page-tab" });
			if (type === this.viewType) tab.addClass("is-active");
			setIcon(tab.createSpan(), viewIcon(type));
			tab.createSpan({ text: type.charAt(0).toUpperCase() + type.slice(1) });
			tab.addEventListener("click", () => this.show(type));
		}

		const folder = header.createDiv({ cls: "nfo-page-folder" });
		setIcon(folder.createSpan(), "folder");
		folder.createSpan({ text: schema.folder });
		folder.setAttribute("aria-label", "Where this database's notes live");
	}
}

/** Open a database in a tab, reusing one that already shows it. */
export async function openDatabaseTab(
	plugin: NotionForObsidian,
	schema: DatabaseSchema,
	viewType: ViewType = "table",
	viewId?: string
): Promise<void> {
	const existing = plugin.app.workspace
		.getLeavesOfType(DATABASE_VIEW_TYPE)
		.find((leaf) => {
			const state = leaf.view.getState() as Partial<DatabaseViewState>;
			return state.databaseId === schema.id && state.viewId === viewId;
		});

	if (existing) {
		await plugin.app.workspace.revealLeaf(existing);
		return;
	}

	const leaf = plugin.app.workspace.getLeaf("tab");
	await leaf.setViewState({
		type: DATABASE_VIEW_TYPE,
		active: true,
		state: { databaseId: schema.id, viewType, viewId },
	});
	await plugin.app.workspace.revealLeaf(leaf);
}

/** Offer the view types for a database, for the sidebar's context menu. */
export function databaseContextMenu(
	evt: MouseEvent,
	plugin: NotionForObsidian,
	schema: DatabaseSchema
): void {
	const menu = new Menu();
	for (const type of VIEW_TYPES) {
		menu.addItem((item) =>
			item
				.setTitle(`Open as ${type}`)
				.setIcon(viewIcon(type))
				.onClick(() => void openDatabaseTab(plugin, schema, type))
		);
	}
	menu.addSeparator();
	menu.addItem((item) =>
		item
			.setTitle("Add a property…")
			.setIcon("plus")
			.onClick(() => plugin.openPropertyEditor(schema))
	);
	menu.addItem((item) =>
		item
			.setTitle("When this changes, do that…")
			.setIcon("zap")
			.onClick(() => {
				new AutomationModal(plugin.app, plugin.store, schema, () => undefined).open();
			})
	);
	menu.addItem((item) =>
		item
			.setTitle("Row templates…")
			.setIcon("copy-plus")
			.onClick(() => {
				new ManageTemplatesModal(plugin.app, plugin.store, schema, () => undefined).open();
			})
	);
	menu.addItem((item) =>
		item
			.setTitle("Repeating rows…")
			.setIcon("repeat")
			.onClick(() => {
				new RecurrenceModal(plugin.app, plugin.store, schema, () => undefined).open();
			})
	);
	menu.addItem((item) =>
		item
			.setTitle("Export to CSV")
			.setIcon("download")
			.onClick(() => {
				runDetached("export that database", async () => {
					const rows = plugin.store.rows(schema);
					const properties = schema.properties.filter((prop) => !prop.hidden);
					const path = await plugin.store.writeCsv(schema, rows, properties, schema.folder);
					new Notice(`Exported ${rows.length} rows to ${path}`);
				});
			})
	);
	menu.addItem((item) =>
		item
			.setTitle("Import CSV…")
			.setIcon("upload")
			.onClick(() => new CsvImportModal(plugin.app, plugin.store, schema.id).open())
	);
	menu.showAtMouseEvent(evt);
}
