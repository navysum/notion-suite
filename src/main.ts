import {
	Editor,
	MarkdownPostProcessorContext,
	MarkdownRenderChild,
	MarkdownView,
	Notice,
	Plugin,
	requestUrl,
	TFile,
} from "obsidian";
import { DEFAULT_SETTINGS, NotionSettingTab, NotionSettings } from "./settings";
import { DatabaseStore } from "./db/store";
import { canUndo, undoLast, undoMessage } from "./db/undo";
import { parseChartBlock, parseViewBlock } from "./views/config";
import { renderDatabaseView } from "./views/renderer";
import { ViewContext } from "./views/context";
import { renderColumns } from "./views/columns";
import { buildChartData } from "./charts/aggregate";
import { renderChart } from "./charts/svg";
import { parseWidgetBlock, renderWidget } from "./widgets/widget";
import { SlashSuggest } from "./slash/suggest";
import { SlashCommand } from "./slash/commands";
import {
	DatabasePickerModal,
	ImportFolderModal,
	InsertChartModal,
	InsertViewModal,
	NewDatabaseModal,
	NewRowModal,
	VIEW_DIALOG_KEYS,
} from "./ui/modals";
import { PropertyModal } from "./ui/propertyModal";
import { addEditButton, keepOtherKeys, setBlockKey, updateBlockBody } from "./views/blockEdit";
import { DatabaseSchema, ViewType } from "./types";
import { DATABASE_VIEW_TYPE, DatabaseItemView, openDatabaseTab } from "./views/databaseView";
import { SIDEBAR_VIEW_TYPE, DatabaseSidebarView } from "./views/sidebar";
import { renderBreadcrumb, renderTableOfContents } from "./views/pageBlocks";
import { registerBanners } from "./ui/pageBanner";
import { registerPropertyPanel } from "./ui/propertyPanel";
import { registerReminders } from "./ui/reminders";
import { registerSynced, SyncedBlocks } from "./ui/synced";
import { registerBasesBoard } from "./bases/boardView";
import { PageStyleModal } from "./ui/pageStyleModal";
import { createStarterWorkspace } from "./ui/starter";
import { SetupModal } from "./ui/setupModal";
import { runDetached } from "./utils/async";
import { searchHost } from "./utils/geo";
import type { MapAccess } from "./views/map";
import { CsvImportModal } from "./ui/csvImportModal";
import { createApi, NotionSuiteApi } from "./api";

export default class NotionForObsidian extends Plugin {
	settings: NotionSettings = { ...DEFAULT_SETTINGS };
	store!: DatabaseStore;
	/** For other plugins and scripts. Documented in the README, so its shape is a promise. */
	api!: NotionSuiteApi;
	private synced!: SyncedBlocks;

	async onload(): Promise<void> {
		await this.loadSettings();

		this.store = new DatabaseStore(this.app, async () => {
			this.settings.databases = this.store.serialize();
			await this.saveData(this.settings);
		});
		this.store.load(this.settings.databases);
		this.api = createApi(this.store);

		this.registerMarkdownCodeBlockProcessor("notion-db", (source, el, ctx) =>
			this.renderViewBlock(source, el, ctx)
		);
		this.registerMarkdownCodeBlockProcessor("notion-chart", (source, el, ctx) =>
			this.renderChartBlock(source, el, ctx)
		);
		this.registerMarkdownCodeBlockProcessor("notion-toc", (source, el, ctx) =>
			renderTableOfContents(this.app, source, el, ctx)
		);
		this.registerMarkdownCodeBlockProcessor("notion-breadcrumb", (_source, el, ctx) =>
			renderBreadcrumb(el, ctx)
		);
		this.registerMarkdownCodeBlockProcessor("notion-widget", (source, el, ctx) =>
			this.renderWidgetBlock(source, el, ctx)
		);
		this.registerMarkdownCodeBlockProcessor("notion-columns", async (source, el, ctx) => {
			const child = new MarkdownRenderChild(el);
			ctx.addChild(child);
			await renderColumns(this.app, source, el, ctx.sourcePath, child);
		});

		this.registerEditorSuggest(
			new SlashSuggest({
				app: this.app,
				isEnabled: () => this.settings.enableSlashMenu,
				triggerCharacter: () => this.settings.slashTrigger,
				runAction: (action, editor, viewType) => this.runSlashAction(action, editor, viewType),
			})
		);

		this.registerView(
			DATABASE_VIEW_TYPE,
			(leaf) => new DatabaseItemView(leaf, this)
		);
		this.registerView(SIDEBAR_VIEW_TYPE, (leaf) => new DatabaseSidebarView(leaf, this));

		registerPropertyPanel(this, this.store, () => ({
			showPropertyPanel: this.settings.showPropertyPanel,
		}));

		registerBanners(this, () => ({
			showBanners: this.settings.showBanners,
			bannerHeight: this.settings.bannerHeight,
			allowRemoteCovers: this.settings.allowRemoteCovers,
		}));

		// Obsidian ships its own database feature now. Rather than compete with
		// it, the board is offered as a view type inside any Base.
		registerBasesBoard(this);
		registerReminders(this, this.store, () => this.settings);
		this.synced = registerSynced(this, this.store);

		this.registerVaultListeners();
		this.registerCommands();

		this.addRibbonIcon("database", "Notion Suite: databases", () => void this.revealSidebar());

		// Open the sidebar on first run so the databases are discoverable at all
		// rather than waiting to be found in the command palette.
		this.app.workspace.onLayoutReady(() => {
			if (this.settings.openSidebarOnStart) void this.revealSidebar(false);
			void this.offerStarter();
		});
		this.addSettingTab(new NotionSettingTab(this.app, this));
		this.applyBodyClasses();
	}

	/**
	 * Offer the setup, once, to a vault that has no databases.
	 *
	 * A new install used to show an empty sidebar and nothing else, so
	 * everything the plugin does sat behind a slash command nobody had a
	 * reason to type. This asks rather than creating: making notes in
	 * somebody's vault uninvited is not a first impression worth having.
	 */
	private async offerStarter(): Promise<void> {
		if (this.settings.starterOffered) return;
		this.settings.starterOffered = true;
		await this.saveSettings();
		// An existing user updating into this version is not a new user.
		if (this.store.all().length === 0) this.openSetup();
	}

	openSetup(onDone?: () => void): void {
		new SetupModal(this, onDone).open();
	}

	onunload(): void {
		document.body.removeClass("nfo-typography", "nfo-compact", "nfo-no-db-icons", "nfo-no-view-names");
	}

	// --- rendering ---------------------------------------------------------

	private renderViewBlock(
		source: string,
		el: HTMLElement,
		ctx: MarkdownPostProcessorContext
	): void {
		const { config, error } = parseViewBlock(source);
		if (!config) {
			this.renderBlockError(el, error ?? "Could not read this view.");
			return;
		}

		const schema = this.store.get(config.databaseId);
		if (!schema) {
			this.renderBlockError(
				el,
				`No database called “${config.databaseId}”. Create one with the “Notion: New database” command, or check the spelling.`
			);
			return;
		}

		const child = new BlockRenderChild(el, this.store, () => {
			const viewCtx: ViewContext = {
				app: this.app,
				store: this.store,
				schema,
				sourcePath: ctx.sourcePath,
				sidePeek: this.settings.sidePeek,
				component: child,
				map: this.mapAccess(),
				allowRemote: this.settings.allowRemoteCovers,
				refresh: () => child.rerender(),
				requestEdit: () => {
					new InsertViewModal(
						this.app,
						this.store,
						(_block, body) =>
							void updateBlockBody(this.app, ctx, el, "notion-db", (old) => keepOtherKeys(old, body, VIEW_DIALOG_KEYS)),
						// Hand the modal the view as parsed, so every control opens
						// showing what this block actually says.
						{ ...config, databaseId: schema.name }
					).open();
				},
				persistKey: (key, value) => {
					void updateBlockBody(this.app, ctx, el, "notion-db", (body) =>
						setBlockKey(body, key, value)
					);
				},
				persistKeys: (entries) => {
					runDetached("save those settings", () =>
						updateBlockBody(this.app, ctx, el, "notion-db", (body) =>
							entries.reduce((text, [key, value]) => setBlockKey(text, key, value), body)
						)
					);
				},
			};
			renderDatabaseView(el, viewCtx, config);
		});
		ctx.addChild(child);
	}

	private renderChartBlock(
		source: string,
		el: HTMLElement,
		ctx: MarkdownPostProcessorContext
	): void {
		const { config, error } = parseChartBlock(source);
		if (!config) {
			this.renderBlockError(el, error ?? "Could not read this chart.");
			return;
		}

		const schema = this.store.get(config.database);
		if (!schema) {
			this.renderBlockError(el, `No database called “${config.database}”.`);
			return;
		}

		const child = new BlockRenderChild(el, this.store, () => {
			el.empty();
			const data = buildChartData(schema, this.store.rows(schema), config);
			renderChart(el, config, data);

			// The gear is the whole point: the block's YAML is never something
			// the user has to open, remember or type.
			const bar = el.createDiv({ cls: "nfo-chart-actions" });
			addEditButton(bar, "Edit chart", () => {
				new InsertChartModal(
					this.app,
					this.store,
					(_block, body) => void updateBlockBody(this.app, ctx, el, "notion-chart", () => body),
					config
				).open();
			});
		});
		ctx.addChild(child);
	}

	private renderWidgetBlock(
		source: string,
		el: HTMLElement,
		ctx: MarkdownPostProcessorContext
	): void {
		const { config, error } = parseWidgetBlock(source);
		if (!config) {
			this.renderBlockError(el, error ?? "Could not read this widget.");
			return;
		}

		// Widgets read whichever databases their own config names, so the
		// context carries no single schema; each widget resolves its own.
		const child = new BlockRenderChild(el, this.store, () => {
			el.empty();
			const widgetCtx: ViewContext = {
				app: this.app,
				store: this.store,
				schema: this.store.all()[0],
				sourcePath: ctx.sourcePath,
				sidePeek: this.settings.sidePeek,
				refresh: () => child.rerender(),
			};
			renderWidget(el, widgetCtx, config);
		});
		ctx.addChild(child);
	}

	private renderBlockError(el: HTMLElement, message: string): void {
		el.empty();
		const box = el.createDiv({ cls: "nfo-callout-error" });
		box.createDiv({ cls: "nfo-callout-error-title", text: "Notion Suite" });
		box.createDiv({ text: message });
	}

	// --- commands ----------------------------------------------------------

	private registerCommands(): void {
		this.addCommand({
			id: "show-databases",
			name: "Show the databases sidebar",
			callback: () => void this.revealSidebar(),
		});

		this.addCommand({
			id: "open-database",
			name: "Open a database",
			callback: () => {
				this.pickDatabase((schema) => void openDatabaseTab(this, schema));
			},
		});

		this.addCommand({
			id: "assign-unique-ids",
			name: "Assign unique IDs to existing rows",
			callback: () => {
				this.pickDatabase((schema) => {
					runDetached("assign unique IDs", async () => {
						const filled = await this.store.backfillUniqueIds(schema);
						new Notice(
							filled === 0
								? "Every row already has an ID."
								: `Assigned IDs to ${filled} ${filled === 1 ? "row" : "rows"}.`
						);
					});
				});
			},
		});

		// Obsidian puts "Notion Suite: " in front of this.
		this.addCommand({
			id: "setup",
			name: "Set up…",
			callback: () => this.openSetup(),
		});

		this.addCommand({
			id: "starter-workspace",
			name: "Set up an example database and page",
			callback: () => {
				runDetached("set that up", () => createStarterWorkspace(this));
			},
		});

		this.addCommand({
			id: "import-csv",
			name: "Import a CSV file",
			callback: () => new CsvImportModal(this.app, this.store).open(),
		});

		this.addCommand({
			id: "new-database",
			name: "New database",
			callback: () => this.commandNewDatabase(),
		});

		this.addCommand({
			id: "insert-view",
			name: "Insert database view",
			editorCallback: (editor) => {
				new InsertViewModal(this.app, this.store, (block) => insertAtCursor(editor, block)).open();
			},
		});

		this.addCommand({
			id: "insert-chart",
			name: "Insert chart from database",
			editorCallback: (editor) => {
				new InsertChartModal(this.app, this.store, (block) => insertAtCursor(editor, block)).open();
			},
		});

		this.addCommand({
			id: "new-row",
			name: "Add item to a database",
			callback: () => {
				this.pickDatabase((schema) => {
					new NewRowModal(this.app, this.store, schema, (file) => {
						void this.app.workspace.getLeaf(false).openFile(file);
					}).open();
				});
			},
		});

		this.addCommand({
			id: "add-property",
			name: "Add a property to a database",
			callback: () => {
				this.pickDatabase((schema) => this.openPropertyEditor(schema));
			},
		});

		this.addCommand({
			id: "import-folder",
			name: "Turn a folder into a database",
			callback: () => {
				new ImportFolderModal(this.app, this.store, () => undefined).open();
			},
		});

		this.addCommand({
			id: "toggle-slash-menu",
			name: "Toggle the slash menu",
			callback: async () => {
				this.settings.enableSlashMenu = !this.settings.enableSlashMenu;
				await this.saveSettings();
				new Notice(`Slash menu ${this.settings.enableSlashMenu ? "enabled" : "disabled"}.`);
			},
		});

		this.addCommand({
			id: "page-style",
			name: "Set this note's icon and cover",
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file) return false;
				if (!checking) new PageStyleModal(this.app, file).open();
				return true;
			},
		});

		// Bound to nothing by default: Obsidian asks plugins not to claim
		// hotkeys, since anything popular collides with someone's setup.
		this.addCommand({
			id: "toggle-done",
			name: "Toggle the checkbox property on the active row",
			checkCallback: (checking) => {
				const file = this.app.workspace.getActiveFile();
				if (!file) return false;
				const schema = this.store
					.all()
					.find((candidate) => file.path.startsWith(`${candidate.folder}/`));
				const prop = schema?.properties.find((p) => p.type === "checkbox");
				if (!schema || !prop) return false;
				if (!checking) {
					const row = this.store.rows(schema).find((r) => r.path === file.path);
					runDetached(`set ${prop.name}`, () =>
						this.store.setValue(schema, file.path, prop.id, !row?.values[prop.id])
					);
				}
				return true;
			},
		});

		this.addCommand({
			id: "undo-edit",
			name: "Undo the last edit made in a database view",
			checkCallback: (checking) => {
				if (!canUndo()) return false;
				if (!checking) {
					undoLast(this.store).then(
						(result) => new Notice(undoMessage(result)),
						() => new Notice("Could not undo that edit.")
					);
				}
				return true;
			},
		});

		this.addCommand({
			id: "refresh-databases",
			name: "Refresh all database views",
			callback: () => {
				this.store.invalidate();
				new Notice("Database views refreshed.");
			},
		});
	}

	commandNewDatabase(): void {
		const editor = this.app.workspace.getActiveViewOfType(MarkdownView)?.editor;
		new NewDatabaseModal(
			this.app,
			this.store,
			this.settings.defaultDatabaseFolder,
			(schema: DatabaseSchema, block: string) => {
				if (editor) insertAtCursor(editor, block);
				else new Notice(`Created “${schema.name}”. Open a note and run “Insert database view”.`);
			}
		).open();
	}

	mapAccess(): MapAccess {
		return {
			prefs: this.settings,
			save: () => runDetached("remember that", () => this.saveSettings()),
			// The one place a search leaves the machine: only to the server agreed to.
			find: async (url) => {
				const { mapSearchUrl, mapSearchConsent } = this.settings;
				if (!mapSearchConsent || searchHost(mapSearchUrl) !== mapSearchConsent || new URL(url).host !== mapSearchConsent) {
					throw new Error("That search server was not agreed to.");
				}
				const answer = await requestUrl({ url, headers: { Accept: "application/json" } });
				return answer.json as unknown;
			},
		};
	}

	/** Show the databases sidebar, opening it in the right pane if needed. */
	async revealSidebar(activate = true): Promise<void> {
		const existing = this.app.workspace.getLeavesOfType(SIDEBAR_VIEW_TYPE);
		if (existing.length > 0) {
			if (activate) await this.app.workspace.revealLeaf(existing[0]);
			return;
		}
		const leaf = this.app.workspace.getRightLeaf(false);
		if (!leaf) return;
		await leaf.setViewState({ type: SIDEBAR_VIEW_TYPE, active: activate });
		if (activate) await this.app.workspace.revealLeaf(leaf);
	}

	/** Open the property editor for a database, used by the settings tab. */
	openPropertyEditor(schema: DatabaseSchema): void {
		new PropertyModal(this.app, this.store, schema, null, () => this.store.invalidate()).open();
	}

	private pickDatabase(onPick: (schema: DatabaseSchema) => void): void {
		const databases = this.store.all();
		if (databases.length === 0) {
			new Notice("No databases yet. Create one first.");
			return;
		}
		if (databases.length === 1) {
			onPick(databases[0]);
			return;
		}
		new DatabasePickerModal(this.app, this.store, onPick).open();
	}

	private runSlashAction(
		action: NonNullable<SlashCommand["action"]>,
		editor: Editor,
		viewType?: ViewType
	): void {
		switch (action) {
			case "new-database":
				new NewDatabaseModal(
					this.app,
					this.store,
					this.settings.defaultDatabaseFolder,
					(_schema, block) => insertAtCursor(editor, block)
				).open();
				break;
			case "insert-view":
			case "link-database":
				new InsertViewModal(
					this.app,
					this.store,
					(block) => insertAtCursor(editor, block),
					undefined,
					viewType
				).open();
				break;
			case "insert-chart":
				new InsertChartModal(this.app, this.store, (block) => insertAtCursor(editor, block)).open();
				break;
			case "page-style": {
				const file = this.app.workspace.getActiveFile();
				if (file) new PageStyleModal(this.app, file).open();
				else new Notice("Open a note first.");
				break;
			}
			case "synced-block":
				runDetached("make a synced block", () => this.synced.turnInto(editor));
				break;
			case "synced-copy":
				this.synced.insertCopy(editor, this.app.workspace.getActiveFile()?.path ?? "");
				break;
			case "new-row":
				this.pickDatabase((schema) => {
					new NewRowModal(this.app, this.store, schema, (file: TFile) => {
						insertAtCursor(editor, `[[${file.basename}]]`);
					}).open();
				});
				break;
		}
	}

	// --- plumbing ----------------------------------------------------------

	private registerVaultListeners(): void {
		// Any of these can change what a view should display, so the row cache
		// is dropped and open blocks re-render (debounced inside the store).
		this.registerEvent(this.app.metadataCache.on("changed", (file) => this.store.reread(file)));
		this.registerEvent(this.app.vault.on("create", () => this.store.invalidate()));
		this.registerEvent(this.app.vault.on("delete", () => this.store.invalidate()));
		// A rename is not just a cache change: relations and sub-item links hold
		// a note's title, so the row that moved has to be repointed to before
		// anything re-reads it. Covers renames from the file explorer too.
		this.registerEvent(
			this.app.vault.on("rename", (file, oldPath) => {
				if (file instanceof TFile && file.extension === "md") {
					void this.store.relinkRenamed(oldPath, file.path).catch((error: unknown) => {
						console.error("Notion Suite: could not repoint links after a rename", error);
						new Notice("Some links to the renamed row could not be updated.");
					});
					return;
				}
				this.store.invalidate();
			})
		);
	}

	applyBodyClasses(): void {
		document.body.toggleClass("nfo-typography", this.settings.notionTypography);
		document.body.toggleClass("nfo-compact", this.settings.compactRows);
		document.body.toggleClass("nfo-no-db-icons", !this.settings.showDatabaseIcons);
		document.body.toggleClass("nfo-no-view-names", !this.settings.showViewNames);
	}

	async loadSettings(): Promise<void> {
		const stored = (await this.loadData()) as Partial<NotionSettings> | null;
		this.settings = Object.assign({}, DEFAULT_SETTINGS, stored ?? {});
	}

	async saveSettings(): Promise<void> {
		this.settings.databases = this.store ? this.store.serialize() : this.settings.databases;
		await this.saveData(this.settings);
	}
}

/**
 * Keeps one rendered block in sync with the store.
 *
 * Obsidian owns the lifetime of a code block: `onload` fires when it becomes
 * visible and `onunload` when it scrolls away or the note closes, which is
 * exactly when the store subscription should start and stop.
 */
class BlockRenderChild extends MarkdownRenderChild {
	private handler = () => this.rerender();

	constructor(
		containerEl: HTMLElement,
		private store: DatabaseStore,
		private draw: () => void
	) {
		super(containerEl);
	}

	onload(): void {
		this.store.on("changed", this.handler);
		this.draw();
	}

	onunload(): void {
		this.store.off("changed", this.handler);
	}

	rerender(): void {
		this.draw();
	}
}

function insertAtCursor(editor: Editor, text: string): void {
	const cursor = editor.getCursor();
	const line = editor.getLine(cursor.line);
	// Blocks need their own line; nudge onto a fresh one if the caret is mid-text.
	const prefix = line.slice(0, cursor.ch).trim().length > 0 ? "\n" : "";
	editor.replaceRange(prefix + text, cursor);
	editor.focus();
}
