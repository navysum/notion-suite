import {
	App,
	Notice,
	PluginSettingTab,
	Setting,
	SettingDefinitionItem,
} from "obsidian";
import type NotionForObsidian from "./main";
import { DatabaseSchema } from "./types";
import { ImportFolderModal } from "./ui/modals";
import { runDetached } from "./utils/async";
import { openBugReport } from "./ui/report";
import { searchHost } from "./utils/geo";
import { tileHost } from "./views/map";

export interface NotionSettings {
	enableSlashMenu: boolean;
	slashTrigger: string;
	defaultDatabaseFolder: string;
	notionTypography: boolean;
	sidePeek: boolean;
	openSidebarOnStart: boolean;
	/** Set once the setup has been offered, so it is offered only once. */
	starterOffered: boolean;
	showBanners: boolean;
	/** Show a row's properties at the top of its own note. */
	showPropertyPanel: boolean;
	/** Allow covers, and pictures in feed posts, to be fetched from the web. Off by default. */
	allowRemoteCovers: boolean;
	bannerHeight: number;
	compactRows: boolean;
	showRowNumbers: boolean;
	showDatabaseIcons: boolean;
	showViewNames: boolean;
	/** `HH:mm`: when a date without a time reminds. */
	reminderTime: string;
	systemNotifications: boolean;
	/** Where map pictures come from. Only https addresses are used. */
	mapTileUrl: string;
	mapAttribution: string;
	/** The server the user agreed a map may contact. Empty means none. */
	mapConsent: string;
	/** The user said no on a map, so it stops asking. */
	mapDeclined: boolean;
	/** Where a place search is sent: an https address with {q} for what was typed. */
	mapSearchUrl: string;
	/** The server the user agreed a place search may contact. Empty means none. */
	mapSearchConsent: string;
	databases: DatabaseSchema[];
}

export const DEFAULT_SETTINGS: NotionSettings = {
	enableSlashMenu: true,
	slashTrigger: "/",
	defaultDatabaseFolder: "Databases",
	notionTypography: true,
	sidePeek: true,
	openSidebarOnStart: true,
	starterOffered: false,
	showBanners: true,
	showPropertyPanel: true,
	allowRemoteCovers: false,
	bannerHeight: 180,
	compactRows: false,
	showRowNumbers: false,
	showDatabaseIcons: true,
	showViewNames: true,
	reminderTime: "09:00",
	systemNotifications: false,
	mapTileUrl: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
	mapAttribution: "© OpenStreetMap contributors",
	mapConsent: "",
	mapDeclined: false,
	mapSearchUrl: "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q={q}",
	mapSearchConsent: "",
	databases: [],
};

/** Setting keys the declarative controls bind to. */
type SettingKey = keyof Omit<NotionSettings, "databases" | "showRowNumbers">;

/**
 * The settings tab, declared rather than drawn.
 *
 * `display()` is deliberately not overridden. Obsidian calls
 * `getSettingDefinitions()` from its own `display()`, and again when the tab is
 * registered so the settings can be indexed — which is what puts them in the
 * settings search. Drawing the tab by hand would mean maintaining the same UI
 * twice and keeping the two in step.
 */
export class NotionSettingTab extends PluginSettingTab {
	constructor(app: App, private plugin: NotionForObsidian) {
		super(app, plugin);
	}

	/** Values come from, and go back to, the plugin's own settings object. */
	getControlValue(key: string): unknown {
		return this.plugin.settings[key as SettingKey];
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		const settings = this.plugin.settings as unknown as Record<string, unknown>;
		settings[key] = value;
		await this.plugin.saveSettings();
		// Permission has to be asked for from something the person did.
		if (key === "systemNotifications" && value && typeof Notification !== "undefined") {
			const answer = await Notification.requestPermission();
			if (answer !== "granted") new Notice("System notifications are not allowed for this app.");
		}
		// Open views have to drop, or fetch, what they show.
		if (key === "allowRemoteCovers") this.plugin.store.invalidate();
		// Some of these settings are expressed as body classes, not behaviour.
		this.plugin.applyBodyClasses();
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		return [
			{
				type: "group",
				heading: "Editing",
				items: [
					{
						name: "Slash command menu",
						desc: "Type the trigger character in the editor to insert blocks, views and charts.",
						aliases: ["slash", "commands", "menu", "insert"],
						control: { type: "toggle", key: "enableSlashMenu", defaultValue: true },
					},
					{
						name: "Trigger character",
						desc: "Defaults to “/”, matching Notion. A single character.",
						aliases: ["slash", "shortcut"],
						control: {
							type: "text",
							key: "slashTrigger",
							placeholder: "/",
							defaultValue: "/",
							// An empty or multi-character trigger would fire on
							// every keystroke, so reject it rather than silently
							// rewriting what the user typed.
							validate: (value) =>
								value.trim().length === 1
									? undefined
									: "Enter exactly one character.",
						},
					},
					{
						name: "Page icons and covers",
						desc: "Show an emoji and a banner image at the top of notes that set them in frontmatter.",
						aliases: ["banner", "emoji", "header", "cover", "image"],
						control: { type: "toggle", key: "showBanners", defaultValue: true },
					},
					{
						name: "Properties on the page",
						desc:
							"Show a row's properties at the top of its own note, editable the same way " +
							"they are in a view, instead of leaving you with raw frontmatter.",
						aliases: ["panel", "page", "row", "frontmatter", "properties"],
						control: { type: "toggle", key: "showPropertyPanel", defaultValue: true },
					},
					{
						name: "Load covers from the web",
						desc:
							"Fetch page covers, board and gallery covers, and the pictures in feed posts " +
							"from the web when that is where they are. Each server then learns your IP " +
							"address and when you looked. Off by default: such covers are left out, and " +
							"feed posts show links instead. Pictures stored in your vault always work. " +
							"Map pictures are agreed to separately.",
						aliases: ["remote", "network", "internet", "url", "privacy", "image"],
						control: { type: "toggle", key: "allowRemoteCovers", defaultValue: false },
					},
					{
						name: "Cover height",
						desc: "How tall the banner image is, in pixels.",
						aliases: ["banner", "size"],
						control: {
							type: "number",
							key: "bannerHeight",
							defaultValue: 180,
							validate: (value) =>
								value >= 60 && value <= 600 ? undefined : "Choose a height between 60 and 600.",
						},
					},
					{
						name: "Notion typography",
						desc: "Apply Notion-like spacing, headings and callout styling to notes.",
						aliases: ["fonts", "headings", "callouts", "style"],
						control: { type: "toggle", key: "notionTypography", defaultValue: true },
					},
				],
			},
			{
				type: "group",
				heading: "Maps",
				items: [
					{
						name: "Map pictures",
						desc: this.plugin.settings.mapConsent
							? `On: maps load pictures from ${this.plugin.settings.mapConsent}, which learns which area you look at. Turn off to stop.`
							: "Off: nothing is requested. A map view asks before it loads any.",
						aliases: ["tiles", "network", "privacy", "openstreetmap"],
						render: (setting: Setting) => {
							setting.addToggle((toggle) =>
								toggle
									.setValue(this.plugin.settings.mapConsent !== "")
									// Agreeing happens on a map, beside what it means.
									.setDisabled(this.plugin.settings.mapConsent === "")
									.onChange((on) => {
										if (on) return;
										this.plugin.settings.mapConsent = "";
										this.plugin.settings.mapDeclined = true;
										runDetached("save that", async () => {
											await this.plugin.saveSettings();
											this.update();
										});
									})
							);
						},
					},
					{
						name: "Map tile address",
						desc: "An https address containing {z}, {x} and {y}. A map asks again before contacting a new server.",
						aliases: ["tiles", "server", "url"],
						control: {
							type: "text",
							key: "mapTileUrl",
							placeholder: DEFAULT_SETTINGS.mapTileUrl,
							defaultValue: DEFAULT_SETTINGS.mapTileUrl,
							validate: (value) =>
								tileHost(value)
									? undefined
									: "Enter an https address with {z}, {x} and {y} after the server's name.",
						},
					},
					{
						name: "Place search",
						desc: this.plugin.settings.mapSearchConsent
							? `On: a map sends what you type in its search box to ${this.plugin.settings.mapSearchConsent}, which learns your IP address and what you looked for. Turn off to stop.`
							: "Off: nothing is sent. A map asks before its first search.",
						aliases: ["geocoding", "address", "network", "privacy", "nominatim"],
						render: (setting: Setting) => {
							setting.addToggle((toggle) =>
								toggle
									.setValue(this.plugin.settings.mapSearchConsent !== "")
									// Agreeing happens on a map, beside what it means.
									.setDisabled(this.plugin.settings.mapSearchConsent === "")
									.onChange((on) => {
										if (on) return;
										this.plugin.settings.mapSearchConsent = "";
										runDetached("save that", async () => {
											await this.plugin.saveSettings();
											this.update();
										});
									})
							);
						},
					},
					{
						name: "Place search address",
						desc: "An https address containing {q}, where what you type goes. A map asks again before contacting a new server.",
						aliases: ["geocoding", "server", "url"],
						control: {
							type: "text",
							key: "mapSearchUrl",
							placeholder: DEFAULT_SETTINGS.mapSearchUrl,
							defaultValue: DEFAULT_SETTINGS.mapSearchUrl,
							validate: (value) =>
								searchHost(value) ? undefined : "Enter an https address with {q} after the server's name.",
						},
					},
					{
						name: "Map credit",
						desc: "Shown on the map. Use the wording your tile server asks for.",
						aliases: ["attribution", "copyright"],
						control: {
							type: "text",
							key: "mapAttribution",
							defaultValue: DEFAULT_SETTINGS.mapAttribution,
						},
					},
				],
			},
			{
				type: "group",
				heading: "Databases",
				items: [
					{
						name: "Default folder",
						desc: "New databases are created inside this folder.",
						aliases: ["location", "path"],
						control: {
							type: "folder",
							key: "defaultDatabaseFolder",
							placeholder: "Databases",
							defaultValue: "Databases",
						},
					},
					{
						name: "Show the databases sidebar on startup",
						desc: "Keeps every database one click away, the way Notion's sidebar does.",
						aliases: ["sidebar", "panel", "browse"],
						control: { type: "toggle", key: "openSidebarOnStart", defaultValue: true },
					},
					{
						name: "Open rows beside the view",
						desc: "Clicking a row opens its note in a side pane, so you keep the table or board you were working in.",
						aliases: ["peek", "split", "pane", "preview"],
						control: { type: "toggle", key: "sidePeek", defaultValue: true },
					},
					{
						name: "Compact rows",
						desc: "Tighter row height in table and list views.",
						aliases: ["density", "spacing"],
						control: { type: "toggle", key: "compactRows", defaultValue: false },
					},
					{
						name: "Database emoji",
						desc: "Show a database's emoji next to its name. Icons on your own notes are not affected.",
						aliases: ["icon", "emoji", "hide", "appearance"],
						control: { type: "toggle", key: "showDatabaseIcons", defaultValue: true },
					},
					{
						name: "Name above a view",
						desc: "Show the database's name and row count above a view placed in a note.",
						aliases: ["header", "title", "hide", "appearance", "count"],
						control: { type: "toggle", key: "showViewNames", defaultValue: true },
					},
					{
						name: "Set up Notion Suite…",
						desc: "Choose databases to make, how things look, and a start page.",
						aliases: ["setup", "wizard", "install", "start", "example", "template"],
						action: () => this.plugin.openSetup(() => this.update()),
					},
					{
						name: "Report a problem",
						desc:
							"Opens a bug report with your versions already filled in. Ideas are " +
							"as welcome as bugs — if something is awkward rather than broken, " +
							"that is worth knowing too.",
						aliases: ["bug", "issue", "feedback", "help", "support", "github"],
						action: () => {
							openBugReport(this.app, { pluginVersion: this.plugin.manifest.version });
						},
					},
					{
						name: "Import an existing folder",
						desc: "Turn a folder of notes (for example a Notion export) into a database.",
						aliases: ["notion", "export", "migrate"],
						action: () => {
							new ImportFolderModal(this.app, this.plugin.store, () => this.update()).open();
						},
					},
				],
			},
			{
				type: "group",
				heading: "Reminders",
				items: [
					{
						name: "Time of day",
						desc: "When a date with no time reminds you, as HH:mm on a 24-hour clock.",
						aliases: ["reminder", "due", "morning"],
						control: {
							type: "text",
							key: "reminderTime",
							placeholder: "09:00",
							defaultValue: "09:00",
							validate: (value) =>
								/^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? undefined : "Enter a time such as 09:00.",
						},
					},
					{
						name: "System notifications",
						desc: "Also tell your computer about a reminder, while Obsidian is open.",
						aliases: ["reminder", "desktop", "alert", "push"],
						control: { type: "toggle", key: "systemNotifications", defaultValue: false },
					},
				],
			},
			this.databaseList(),
		];
	}

	/**
	 * The databases themselves, as a list the user can delete from.
	 *
	 * Rendered through `render` rather than as bound controls: these rows are
	 * data the plugin owns, not preferences, so there is no settings key to
	 * bind and the row contents depend on the vault.
	 */
	private databaseList(): SettingDefinitionItem {
		const databases = this.plugin.store.all();
		return {
			type: "list",
			heading: `Your databases (${databases.length})`,
			emptyState: "None yet. Use the command “Notion: New database”, or type /database in a note.",
			addItem: {
				name: "New database",
				action: () => {
					this.plugin.commandNewDatabase();
				},
			},
			onDelete: (index: number) => {
				const schema = databases[index];
				if (!schema) return;
				runDetached("remove that database", async () => {
					// Only the schema is forgotten; the notes stay where they are.
					await this.plugin.store.deleteDatabase(schema.id);
					new Notice(
						`Removed the “${schema.name}” database definition. Your notes are untouched.`
					);
					this.update();
				});
			},
			items: databases.map((schema) => ({
				name: `${schema.icon ?? "🗂️"} ${schema.name}`,
				desc: `${schema.folder} · ${schema.properties.length} ${
					schema.properties.length === 1 ? "property" : "properties"
				}`,
				aliases: [schema.folder, ...schema.properties.map((p) => p.name)],
				render: (setting: Setting) => {
					setting.addExtraButton((button) =>
						button
							.setIcon("pencil")
							.setTooltip("Add a property")
							.onClick(() => {
								this.plugin.openPropertyEditor(schema);
							})
					);
				},
			})),
		};
	}
}
