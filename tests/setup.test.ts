/** The first-run setup, driven by its buttons against a vault held in memory. */
import assert from "node:assert/strict";
import test from "node:test";

import { all, installDom, settle, texts, tick } from "./dom";
import { TFile, TFolder, currentModal, dismissModal, flip, notices, openModals, pressButton, typeInto } from "obsidian";

installDom();

import NotionForObsidian from "../src/main";
import { DEFAULT_SETTINGS, NotionSettings } from "../src/settings";
import { DatabaseStore } from "../src/db/store";
import { STARTER_NOTE, createStarterWorkspace } from "../src/ui/starter";
import { SetupModal } from "../src/ui/setupModal";
import { parseChartBlock, parseViewBlock } from "../src/views/config";
import { parseWidgetBlock } from "../src/widgets/widget";

const PAGE = `${STARTER_NOTE}.md`;

/** A plugin on an empty vault. `writes` counts every save, new note and new folder. */
function fresh(options: { files?: Record<string, string>; folders?: string[]; failOn?: string } = {}) {
	const files = new Map(Object.entries(options.files ?? {}));
	const folders = new Set(options.folders ?? []);
	const opened: string[] = [];
	const log = { writes: 0 };

	const entry = (kind: typeof TFile | typeof TFolder, path: string) =>
		Object.assign(new (kind as new () => object)(), {
			path,
			basename: path.split("/").pop()?.replace(/\.md$/, ""),
			extension: "md",
			children: [],
		});
	const write = (path: string) => {
		log.writes++;
		if (options.failOn && path.includes(options.failOn)) throw new Error("the disk is full");
	};
	const leaf = {
		openFile: async (file: { path: string }) => void opened.push(file.path),
		setViewState: async (state: { state: { databaseId: string } }) =>
			void opened.push(`database:${plugin.store.get(state.state.databaseId)?.name}`),
	};

	const plugin = Object.create(NotionForObsidian.prototype) as NotionForObsidian;
	Object.assign(plugin, {
		app: {
			vault: {
				getAbstractFileByPath: (path: string) =>
					files.has(path) ? entry(TFile, path) : folders.has(path) ? entry(TFolder, path) : null,
				getAllLoadedFiles: () => [
					...[...files.keys()].map((path) => entry(TFile, path)),
					...[...folders].map((path) => entry(TFolder, path)),
				],
				createFolder: async (path: string) => {
					write(path);
					folders.add(path);
				},
				create: async (path: string, body: string) => {
					write(path);
					if (files.has(path)) throw new Error("File already exists.");
					files.set(path, body);
					return entry(TFile, path);
				},
			},
			workspace: {
				getLeaf: () => leaf,
				getLeavesOfType: () => [],
				revealLeaf: async () => undefined,
			},
		},
		settings: { ...DEFAULT_SETTINGS, databases: [] },
		saveData: async () => void log.writes++,
	});
	plugin.store = new DatabaseStore(plugin.app, () => plugin.saveSettings());
	plugin.store.load(plugin.settings.databases);
	notices.length = 0;
	return { plugin, files, folders, opened, log };
}

function open(plugin: NotionForObsidian): HTMLElement {
	openModals.length = 0;
	new SetupModal(plugin).open();
	const { contentEl } = currentModal();
	document.body.appendChild(contentEl);
	return contentEl;
}

const heading = (el: HTMLElement) => el.querySelector("h2")?.textContent;
const names = (plugin: NotionForObsidian) => plugin.store.all().map((schema) => schema.name);

function card(el: HTMLElement, name: string): HTMLInputElement {
	const found = all(el, ".nfo-template-card").find(
		(each) => each.querySelector(".nfo-template-name")?.textContent === name
	);
	return found?.querySelector("input") as HTMLInputElement;
}

function press(...labels: string[]): void {
	for (const label of labels) pressButton(label);
}

/** Every block on a page, read by the parser that will draw it. */
function checkBlocks(body: string): string[] {
	return [...body.matchAll(/```(notion-\w+)\n([\s\S]*?)\n```/g)].map(([, kind, source]) => {
		if (kind === "notion-widget") return kind; // nested lists are beyond the YAML stub
		const { config, error } = kind === "notion-db" ? parseViewBlock(source) : parseChartBlock(source);
		assert.ok(config, `${kind}: ${error}`);
		return kind;
	});
}

test("quick setup makes what the first screen says", async () => {
	const { plugin, files, opened } = fresh();
	const el = open(plugin);
	assert.deepEqual(texts(el, ".nfo-setup-list li"), [
		"Make the Tasks database in “Databases/Tasks”, with 3 example rows",
		`Make a start page, “${STARTER_NOTE}”, with counts, a board, a table and a chart`,
	]);
	const before = { ...plugin.settings, databases: null };
	press("Quick setup");
	await settle(20);

	assert.deepEqual(names(plugin), ["Tasks"]);
	assert.equal([...files.keys()].filter((path) => path.startsWith("Databases/Tasks/")).length, 3);
	assert.deepEqual(checkBlocks(files.get(PAGE) ?? ""), ["notion-widget", "notion-db", "notion-db", "notion-chart"]);
	assert.deepEqual({ ...plugin.settings, databases: null }, before);
	assert.deepEqual(opened, [PAGE]);
	assert.deepEqual(notices, ["All set: Tasks and a start page."]);
	assert.equal(openModals.length, 0);
});

test("the countdown on the start page names a date property, not a date", async () => {
	const { plugin, files } = fresh();
	await createStarterWorkspace(plugin);
	assert.match(files.get(PAGE) ?? "", /widget: countdown\n {4}database: Tasks\n {4}date_property: due/);
	assert.ok(parseWidgetBlock("widget: countdown\ndatabase: Tasks\ndate_property: due").config);
});

test("full setup makes only what was ticked and changes only what was flipped", async () => {
	const { plugin, files, opened } = fresh();
	const el = open(plugin);
	press("Full setup");
	tick(card(el, "Task tracker"), false);
	tick(card(el, "Expenses"));
	tick(card(el, "People / CRM"));
	typeInto("Work/", "Databases");
	press("Next");
	flip("Compact rows", true);
	press("Next");
	flip("Board", false);
	flip("Chart", false);
	press("Next");
	assert.equal(heading(el), "Step 4 of 4 Review");
	assert.deepEqual(texts(el, ".nfo-setup-list li"), [
		"Make the People / CRM database in “Work/People CRM”, empty",
		"Make the Expenses database in “Work/Expenses”, empty",
		"Set “Default folder” to “Work”",
		"Turn on “Compact rows”",
		`Make a start page, “${STARTER_NOTE}”, with counts and a table`,
	]);
	press("Set it up");
	await settle(20);

	assert.deepEqual(plugin.store.all().map((s) => s.folder), ["Work/Expenses", "Work/People CRM"]);
	assert.equal(plugin.settings.compactRows, true);
	assert.equal(plugin.settings.defaultDatabaseFolder, "Work");
	assert.equal(document.body.classList.contains("nfo-compact"), true);
	assert.deepEqual(checkBlocks(files.get(PAGE) ?? ""), ["notion-widget", "notion-db", "notion-db"]);
	assert.deepEqual(opened, [PAGE]);
});

test("without a start page, the first database is opened", async () => {
	const { plugin, files, opened } = fresh();
	open(plugin);
	press("Full setup", "Next", "Next");
	flip("Make a start page", false);
	press("Next", "Set it up");
	await settle(20);
	assert.equal(files.has(PAGE), false);
	assert.deepEqual(opened, ["database:Tasks"]);
});

test("closing at any screen writes nothing", async () => {
	for (let steps = 0; steps <= 4; steps++) {
		const { plugin, files, folders, log } = fresh();
		const before = structuredClone(plugin.settings) as NotionSettings;
		const el = open(plugin);
		if (steps > 0) press("Full setup");
		if (steps === 1) tick(card(el, "Projects"));
		if (steps > 1) press("Next");
		if (steps > 1) flip("Compact rows", true);
		for (let i = 2; i < steps; i++) press("Next");
		if (steps === 0) press("Not now");
		else dismissModal();
		await settle(20);
		assert.equal(log.writes, 0, `something was written after closing at step ${steps}`);
		assert.deepEqual(plugin.settings, before);
		assert.equal(files.size + folders.size, 0);
	}
});

test("a database, a folder and a start page that exist are left alone", async () => {
	const mine = { [PAGE]: "my own words", "databases/projects/Mine.md": "mine" };
	const { plugin, files, folders, opened } = fresh({ files: mine, folders: ["databases/projects"] });
	await plugin.store.createDatabase({ name: "tasks", folder: "Elsewhere", properties: [] });
	const el = open(plugin);
	press("Full setup");
	assert.equal(card(el, "Task tracker").disabled, true);
	assert.equal(card(el, "Projects").disabled, true, "a folder differing only in capitals was missed");
	assert.match(el.textContent ?? "", /Already there\. It will be left alone\./);
	tick(card(el, "Goals"));
	press("Next", "Next", "Next", "Set it up");
	await settle(20);

	assert.equal(files.get(PAGE), "my own words");
	assert.deepEqual(names(plugin), ["Goals", "tasks"]);
	assert.equal(folders.has("Databases/Projects"), false);
	assert.deepEqual(opened, [PAGE]);
});

test("something made while the window was open is not overwritten either", async () => {
	const { plugin, files, folders } = fresh();
	open(plugin);
	press("Full setup", "Next", "Next", "Next");
	folders.add("Databases/Tasks");
	files.set(PAGE, "my own words");
	press("Set it up");
	await settle(20);
	assert.deepEqual(names(plugin), []);
	assert.equal(files.get(PAGE), "my own words");
});

test("one database failing does not stop the rest, and the reason is shown", async () => {
	const { plugin, files } = fresh({ failOn: "Projects" });
	const el = open(plugin);
	press("Full setup");
	tick(card(el, "Projects"));
	tick(card(el, "Goals"));
	press("Next", "Next", "Next", "Set it up");
	await settle(20);
	assert.deepEqual(names(plugin), ["Goals", "Tasks"]);
	assert.doesNotMatch(files.get(PAGE) ?? "", /database: Projects/);
	assert.deepEqual(notices, [
		"All set: Tasks, Goals and a start page.",
		"Some of the setup did not work.\nProjects: the folder “Databases/Projects” could not be made.",
	]);
});

test("a row or the page failing says so and keeps what worked", async () => {
	const rows = fresh({ failOn: "Try the board" });
	await createStarterWorkspace(rows.plugin);
	assert.deepEqual(rows.opened, [PAGE]);
	assert.match(notices[1], /Example rows in Tasks: the disk is full/);

	const page = fresh({ failOn: STARTER_NOTE });
	await createStarterWorkspace(page.plugin);
	assert.deepEqual(page.opened, ["database:Tasks"]);
	assert.match(notices[1], /Start page: the disk is full/);
});

test("the setup is offered once, and never to someone with databases", async () => {
	const offer = (plugin: NotionForObsidian) =>
		(plugin as unknown as { offerStarter(): Promise<void> }).offerStarter();
	openModals.length = 0;

	const existing = fresh();
	await existing.plugin.store.createDatabase({ name: "Mine", folder: "Mine", properties: [] });
	await offer(existing.plugin);
	assert.equal(openModals.length, 0);
	assert.equal(existing.plugin.settings.starterOffered, true);

	const { plugin } = fresh();
	await offer(plugin);
	assert.equal(openModals.length, 1);
	dismissModal();
	await offer(plugin);
	assert.equal(openModals.length, 0);
});

test("Back keeps every choice, and focus follows the step", () => {
	const { plugin } = fresh();
	const el = open(plugin);
	press("Full setup");
	assert.equal(heading(el), "Step 1 of 4 Databases");
	assert.equal(document.activeElement, el.querySelector("h2"));
	tick(card(el, "Goals"));
	typeInto("Work", "Databases");
	flip("Add a few example rows", false);
	press("Next");
	flip("Notion typography", false);
	press("Next");
	flip("Chart", false);
	press("Next", "Back", "Back", "Back");

	assert.equal(card(el, "Goals").checked, true);
	press("Next", "Next", "Next");
	assert.equal(document.activeElement, el.querySelector("h2"));
	assert.deepEqual(texts(el, ".nfo-setup-list li"), [
		"Make the Tasks database in “Work/Tasks”, empty",
		"Make the Goals database in “Work/Goals”, empty",
		"Set “Default folder” to “Work”",
		"Turn off “Notion typography”",
		`Make a start page, “${STARTER_NOTE}”, with counts, a board and a table`,
	]);
	dismissModal();
});

test("every switch and tick box says what it is to a screen reader", () => {
	const { plugin } = fresh();
	const el = open(plugin);
	press("Full setup");
	assert.ok(all(el, "label.nfo-template-card input[type=checkbox]").length > 0);
	press("Next");
	const switches = all(el, "[role=switch]");
	assert.equal(switches.length, 8);
	assert.equal(switches[1].getAttribute("aria-label"), "Compact rows");
	assert.equal(switches[1].getAttribute("aria-checked"), "false");
	flip("Compact rows", true);
	assert.equal(switches[1].getAttribute("aria-checked"), "true");
	dismissModal();
});

test("a folder outside the vault is refused, and nothing ticked means nothing to do", () => {
	const { plugin } = fresh();
	const el = open(plugin);
	press("Full setup");
	typeInto("../Elsewhere", "Databases");
	press("Next");
	assert.equal(heading(el), "Step 1 of 4 Databases");
	assert.equal(texts(el, ".setting-item-error").length, 1);

	typeInto("Databases", "Databases");
	tick(card(el, "Task tracker"), false);
	press("Next", "Next", "Next");
	assert.throws(() => press("Set it up"), /no button/);
	dismissModal();
});
