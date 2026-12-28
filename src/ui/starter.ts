import { Notice, TFile, TFolder, normalizePath } from "obsidian";
import type NotionForObsidian from "../main";
import type { NotionSettings } from "../settings";
import { DatabaseSchema, PropertyDef } from "../types";
import { DatabaseTemplate, databaseTemplates } from "./templates";
import { fence } from "../views/blockEdit";
import { openDatabaseTab } from "../views/databaseView";

/**
 * Something to land on.
 *
 * A new install showed an empty sidebar. Everything this plugin can do was
 * behind a slash command nobody had any reason to type yet, and the README is
 * not in the app. People installed eighteen features and saw nothing, which is
 * the most likely reason an install stops being a user.
 *
 * So: one command that builds a real, working page -- a task database with
 * rows in it, a board, counts that count something, a chart with bars. It is
 * deliberately made of the ordinary pieces rather than anything special, so
 * everything on it can be clicked, changed and copied.
 */
export const STARTER_NOTE = "Notion Suite — start here";

export const PAGE_PARTS = ["counts", "board", "table", "chart"] as const;
export type PagePart = (typeof PAGE_PARTS)[number];

/** Everything a setup will do, decided before any of it is done. */
export interface SetupPlan {
	templates: DatabaseTemplate[];
	folder: string;
	examples: boolean;
	/** Only the settings that change. */
	settings: Partial<NotionSettings>;
	/** What goes on the start page, or null for no page. */
	page: PagePart[] | null;
}

export function quickSetup(plugin: NotionForObsidian): SetupPlan {
	return {
		templates: databaseTemplates().filter((template) => template.id === "tasks"),
		folder: plugin.settings.defaultDatabaseFolder,
		examples: true,
		settings: {},
		page: [...PAGE_PARTS],
	};
}

export interface SetupTarget {
	name: string;
	folder: string;
	/** Something already has this name or folder, so it must be left alone. */
	taken: boolean;
	/** The database that has it, if it is one. */
	database?: DatabaseSchema;
}

/** Where a template's database would go, and what is there now. */
export function setupTarget(
	plugin: NotionForObsidian,
	template: DatabaseTemplate,
	base: string
): SetupTarget {
	const name = template.id === "tasks" ? "Tasks" : template.name;
	// "People / CRM" would otherwise be a folder inside a folder.
	const folder = normalizePath(`${base}/${name.replace(/\s*\/\s*/g, " ")}`);
	const database = plugin.store.get(name) ?? plugin.store.get(folder);
	// Compared in lower case: most disks treat "tasks" and "Tasks" as one folder.
	const taken =
		database !== undefined ||
		plugin.app.vault
			.getAllLoadedFiles()
			.some((file) => file.path.toLowerCase() === folder.toLowerCase());
	return { name, folder, taken, database };
}

export function starterNote(plugin: NotionForObsidian): TFile | null {
	const file = plugin.app.vault.getAbstractFileByPath(`${STARTER_NOTE}.md`);
	return file instanceof TFile ? file : null;
}

/** What a board or a chart of these properties is grouped by, if anything. */
export function groupProperty(properties: PropertyDef[]): PropertyDef | undefined {
	return properties.find((prop) => prop.type === "select");
}

export async function createStarterWorkspace(plugin: NotionForObsidian): Promise<void> {
	const existing = starterNote(plugin);
	if (existing) {
		// Running it twice should take you back, not make a second one.
		await plugin.app.workspace.getLeaf(false).openFile(existing);
		return;
	}
	await runSetup(plugin, quickSetup(plugin));
}

/** Do what the plan says. One thing failing never stops the rest. */
export async function runSetup(plugin: NotionForObsidian, plan: SetupPlan): Promise<void> {
	const { app, store } = plugin;
	const made: string[] = [];
	const failed: string[] = [];
	const attempt = async (what: string, work: () => Promise<void>): Promise<void> => {
		try {
			await work();
		} catch (error) {
			console.error(`Notion Suite: setup could not finish “${what}”`, error);
			failed.push(`${what}: ${error instanceof Error ? error.message : String(error)}`);
		}
	};

	if (Object.keys(plan.settings).length > 0) {
		await attempt("Settings", async () => {
			Object.assign(plugin.settings, plan.settings);
			plugin.applyBodyClasses();
			await plugin.saveSettings();
			made.push("your settings");
		});
	}

	const databases: DatabaseSchema[] = [];
	for (const template of plan.templates) {
		const { name, folder, taken, database } = setupTarget(plugin, template, plan.folder);
		if (database) databases.push(database);
		if (taken) continue;

		await attempt(name, async () => {
			// `ensureFolder` does not report a failure, and a database without its
			// folder would be left behind looking real.
			await store.ensureFolder(folder);
			if (!(app.vault.getAbstractFileByPath(folder) instanceof TFolder)) {
				throw new Error(`the folder “${folder}” could not be made.`);
			}
			const schema = await store.createDatabase({
				name,
				folder,
				icon: template.icon,
				description: template.description,
				properties: template.properties,
			});
			databases.push(schema);
			made.push(name);
			if (!plan.examples) return;
			await attempt(`Example rows in ${name}`, async () => {
				for (const row of template.sampleRows ?? []) {
					await store.createRow(schema, row.name, row.values);
				}
			});
		});
	}

	let page = plan.page && starterNote(plugin);
	if (plan.page && !page && databases.length > 0) {
		const body = starterBody(databases, plan.page);
		await attempt("Start page", async () => {
			page = await app.vault.create(`${STARTER_NOTE}.md`, body);
			made.push("a start page");
		});
	}

	await attempt("Opening it", async () => {
		if (page) await app.workspace.getLeaf(false).openFile(page);
		else if (databases.length > 0) await openDatabaseTab(plugin, databases[0]);
	});

	if (made.length > 0) new Notice(`All set: ${listOf(made)}.`);
	else if (failed.length === 0) new Notice("Nothing new was needed.");
	// Stays until it is dismissed: this is the only place the reason is given.
	if (failed.length > 0) new Notice(`Some of the setup did not work.\n${failed.join("\n")}`, 0);
}

export function listOf(items: string[]): string {
	return new Intl.ListFormat("en-GB").format(items);
}

/**
 * The page itself.
 *
 * Every block here is one a person could have typed, because the point is to be
 * read and copied rather than admired. Nothing is generated that `/` could not
 * generate.
 */
function starterBody(databases: DatabaseSchema[], parts: PagePart[]): string {
	const lines = [
		"---",
		"icon: 🚀",
		"---",
		"",
		"Everything below is made of ordinary blocks — type `/` anywhere to add more.",
		"Change anything you like; this is your note now.",
		"",
	];
	if (parts.includes("counts")) {
		const widgets = ["widgets:", ...databases.flatMap(countWidgets)].join("\n");
		lines.push("## How it is going", "", fence("notion-widget", widgets), "");
	}

	const tips = [
		"- Type `/` and pick **Database — new** to make another one.",
		"- Right-click a database in the sidebar for **When this changes, do that…** and **Repeating rows…**.",
		"- Click a row: its properties are editable at the top of its own note.",
	];
	for (const schema of databases) {
		const group = groupProperty(schema.properties);
		const database = `database: ${schema.name}`;
		const blocks: string[] = [];
		if (parts.includes("board") && group) {
			blocks.push("### Board", "", fence("notion-db", [database, "view: board", `group: ${group.id}`].join("\n")), "");
		}
		if (parts.includes("table")) {
			const sort = schema.properties.some((prop) => prop.id === "due") ? ["sort: due asc"] : [];
			blocks.push("### Table", "", fence("notion-db", [database, "view: table", ...sort].join("\n")), "");
		}
		if (parts.includes("chart") && group) {
			const title = `title: ${schema.name} by ${group.name.toLowerCase()}`;
			blocks.push(
				"### Chart",
				"",
				fence("notion-chart", [database, "chart: donut", `group: ${group.id}`, "aggregate: count", title].join("\n")),
				""
			);
		}
		if (blocks.length > 0) lines.push(`## ${schema.icon ?? ""} ${schema.name}`.replace(/ +/g, " "), "", ...blocks);
	}

	if (parts.includes("table")) {
		tips.unshift("- Click any cell in a table to edit it, or a column heading to sort, group or total it.");
	}
	if (parts.includes("board")) {
		tips.unshift("- Drag a card between columns and the note behind it changes. That is the whole trick.");
	}
	return [...lines, "## What to try next", "", ...tips, ""].join("\n");
}

function countWidgets(schema: DatabaseSchema): string[] {
	const widget = (kind: string, ...rest: string[]): string[] => [
		`  - widget: ${kind}`,
		`    database: ${schema.name}`,
		...rest.map((line) => `    ${line}`),
	];
	const status = schema.properties.find((prop) => prop.id === "status");
	if (!status?.options?.some((option) => option.name === "Done")) {
		return widget("metric", "aggregate: count_all", `label: ${schema.name}`);
	}
	return [
		...widget("metric", "aggregate: count_all", "filter: [Status is not Done]", "label: Still open"),
		...widget("progress", "filter: [Status is Done]", "label: Done so far"),
		...(schema.properties.some((prop) => prop.id === "due")
			? widget("countdown", "date_property: due", "label: Next due")
			: []),
	];
}
