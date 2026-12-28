import { Modal, Setting } from "obsidian";
import type NotionForObsidian from "../main";
import { NotionSettings, NotionSettingTab } from "../settings";
import { runDetached } from "../utils/async";
import { databaseTemplates } from "./templates";
import {
	PAGE_PARTS,
	PagePart,
	STARTER_NOTE,
	SetupPlan,
	groupProperty,
	listOf,
	quickSetup,
	runSetup,
	setupTarget,
	starterNote,
} from "./starter";

/** The settings a newcomer has an opinion about, in the order they are asked. */
const LOOK_KEYS = [
	"notionTypography",
	"compactRows",
	"showDatabaseIcons",
	"showViewNames",
	"sidePeek",
	"showPropertyPanel",
	"showBanners",
	"openSidebarOnStart",
] as const;

const PART_WORDS: Record<PagePart, { name: string; desc: string; inList: string }> = {
	counts: { name: "Counts", desc: "How many rows there are, and how many are done.", inList: "counts" },
	board: {
		name: "Board",
		desc: "Cards in columns you can drag between. Needs a property to group by, such as a status.",
		inList: "a board",
	},
	table: { name: "Table", desc: "Every row, with cells you can edit in place.", inList: "a table" },
	chart: {
		name: "Chart",
		desc: "A ring showing how the rows are split. Needs a property to group by too.",
		inList: "a chart",
	},
};

const STEPS = ["Databases", "Look and behaviour", "Start page", "Review"];

function cleanFolder(folder: string): string {
	return folder.trim().replace(/^\/+|\/+$/g, "");
}

/**
 * The first-run setup.
 *
 * Every choice is held here until the last button, so closing the window at any
 * point leaves the vault and the settings as they were.
 */
export class SetupModal extends Modal {
	/** 0 is the first screen; 1 to 4 are STEPS. */
	private step = 0;
	private templates = databaseTemplates();
	private picked = new Set<string>();
	private folder: string;
	private examples = true;
	private looks: Pick<NotionSettings, (typeof LOOK_KEYS)[number]>;
	private pageOn = true;
	private parts = new Set<PagePart>(PAGE_PARTS);
	/** Name and description of each setting, by key, from the settings tab itself. */
	private wording: Map<string, { name: string; desc?: string | DocumentFragment }>;

	constructor(
		private plugin: NotionForObsidian,
		private onDone?: () => void
	) {
		super(plugin.app);
		this.folder = plugin.settings.defaultDatabaseFolder;
		this.looks = { ...plugin.settings };
		this.wording = new Map(
			new NotionSettingTab(plugin.app, plugin)
				.getSettingDefinitions()
				.flatMap((group) => ("items" in group ? group.items ?? [] : []))
				.flatMap((item) => ("control" in item && item.control ? [[item.control.key, item]] : []))
		);
		const tasks = quickSetup(plugin).templates[0];
		if (!setupTarget(plugin, tasks, this.folder).taken) this.picked.add(tasks.id);
	}

	onOpen(): void {
		this.contentEl.addClass("nfo-modal", "nfo-setup");
		this.show(0);
	}

	private show(step: number): void {
		this.step = step;
		const { contentEl } = this;
		contentEl.empty();

		const heading = contentEl.createEl("h2", { attr: { tabindex: "-1" } });
		if (step > 0) {
			heading.createSpan({ cls: "nfo-setup-step", text: `Step ${step} of ${STEPS.length} ` });
		}
		heading.createSpan({ text: step > 0 ? STEPS[step - 1] : "Welcome to Notion Suite" });

		[
			() => this.drawWelcome(),
			() => this.drawDatabases(),
			() => this.drawLooks(),
			() => this.drawPage(),
			() => this.drawReview(),
		][step]();

		// A keyboard or a screen reader would otherwise be left on a button that is gone.
		heading.focus();
	}

	private drawWelcome(): void {
		const { contentEl } = this;
		this.hint("A database here is a folder of ordinary notes. How would you like to start?");

		const plan = quickSetup(this.plugin);
		const quick = new Setting(contentEl.createDiv({ cls: "nfo-setup-choice" }))
			.setName("Quick setup (recommended)")
			.setDesc("Something to look at straight away. This will:")
			.addButton((button) =>
				button.setButtonText("Quick setup").setCta().onClick(() => this.finish(plan))
			);
		this.list(quick.infoEl, this.describe(plan));

		new Setting(contentEl.createDiv({ cls: "nfo-setup-choice" }))
			.setName("Full setup")
			.setDesc("Choose your databases, how things look and what goes on the start page. Four short steps.")
			.addButton((button) => button.setButtonText("Full setup").onClick(() => this.show(1)));

		this.hint(
			"Nothing is made until you press “Quick setup”, or “Set it up” at the end of the full setup. " +
				"You can open this again from the command palette or the settings."
		);
		new Setting(contentEl).addButton((button) =>
			button.setButtonText("Not now").onClick(() => this.close())
		);
	}

	private drawDatabases(): void {
		const { contentEl } = this;
		this.hint("Tick the ones you want. You can add, change or remove any of them later.");

		const grid = contentEl.createDiv({
			cls: "nfo-template-grid nfo-setup-grid",
			attr: { role: "group", "aria-label": "Databases" },
		});
		const drawCards = () => {
			grid.empty();
			for (const template of this.templates) {
				const { taken } = setupTarget(this.plugin, template, this.folder);
				const card = grid.createEl("label", { cls: "nfo-template-card" });
				const box = card.createEl("input", { type: "checkbox" });
				card.createDiv({ cls: "nfo-template-icon", text: template.icon, attr: { "aria-hidden": "true" } });
				card.createDiv({ cls: "nfo-template-name", text: template.name });
				card.createDiv({
					cls: "nfo-template-desc",
					text: taken ? "Already there. It will be left alone." : template.description,
				});
				box.checked = !taken && this.picked.has(template.id);
				box.disabled = taken;
				card.toggleClass("is-taken", taken);
				card.toggleClass("is-selected", box.checked);
				box.addEventListener("change", () => {
					if (box.checked) this.picked.add(template.id);
					else this.picked.delete(template.id);
					card.toggleClass("is-selected", box.checked);
				});
			}
		};
		drawCards();

		let folderInput!: HTMLInputElement;
		const folder = new Setting(contentEl);
		this.words(folder, "defaultDatabaseFolder").addText((text) => {
			text.setPlaceholder("Databases").setValue(this.folder).onChange((value) => {
				this.folder = value;
				folder.setErrorMessage(null);
				drawCards();
			});
			folderInput = text.inputEl;
			folderInput.setAttribute("aria-label", "Default folder");
		});

		const withRows = this.templates.filter((t) => t.sampleRows?.length).map((t) => t.name);
		this.toggle(
			"Add a few example rows",
			`Handy for seeing the views working straight away. There are examples for: ${listOf(withRows)}.`,
			this.examples,
			(on) => (this.examples = on)
		);

		this.footer(() => {
			// A dot folder is hidden from Obsidian, ".." is outside the vault, and
			// the rest cannot be in a file name.
			if (/(^|\/)\s*\.|[\\:*?"<>|]/.test(this.folder)) {
				folder.setErrorMessage(
					'A folder cannot start with a dot or contain any of \\ : * ? " < > |'
				);
				folderInput.focus();
				return;
			}
			this.show(2);
		});
	}

	private drawLooks(): void {
		this.hint("All of these are in the settings too, so nothing here is final.");
		for (const key of LOOK_KEYS) {
			const { name, desc } = this.wording.get(key) ?? { name: key };
			this.toggle(name, desc ?? "", this.looks[key], (on) => (this.looks[key] = on));
		}
		this.footer(() => this.show(3));
	}

	private drawPage(): void {
		const { contentEl } = this;
		const { templates } = this.plan();
		if (starterNote(this.plugin)) {
			this.toggle(
				"Open the start page",
				`“${STARTER_NOTE}” is already there. It will be opened at the end, not changed.`,
				this.pageOn,
				(on) => (this.pageOn = on)
			);
		} else if (templates.length === 0) {
			this.hint("A start page shows your databases, and none is ticked. Go back to tick one, or carry on without a page.");
		} else {
			const names = templates.map((t) => setupTarget(this.plugin, t, this.folder).name);
			this.toggle(
				"Make a start page",
				`One note, “${STARTER_NOTE}”, showing ${listOf(names)}.`,
				this.pageOn,
				(on) => {
					this.pageOn = on;
					if (on) parts.show();
					else parts.hide();
				}
			);
			const parts = contentEl.createDiv({
				cls: "nfo-setup-parts",
				attr: { role: "group", "aria-label": "What goes on it" },
			});
			for (const part of PAGE_PARTS) {
				const { name, desc } = PART_WORDS[part];
				this.toggle(
					name,
					desc,
					this.parts.has(part),
					(on) => {
						if (on) this.parts.add(part);
						else this.parts.delete(part);
					},
					parts
				);
			}
			if (!this.pageOn) parts.hide();
		}
		this.footer(() => this.show(4));
	}

	private drawReview(): void {
		const plan = this.plan();
		const lines = this.describe(plan);
		if (lines.length === 0) {
			this.hint("Nothing is ticked and no setting is different, so there is nothing to do.");
		} else {
			this.hint("This is everything that will happen. Nothing has been made or changed yet.");
			this.list(this.contentEl, lines);
		}
		new Setting(this.contentEl)
			.addButton((button) => button.setButtonText("Back").onClick(() => this.show(3)))
			.addButton((button) =>
				button
					.setButtonText("Set it up")
					.setCta()
					.setDisabled(lines.length === 0)
					.onClick(() => this.finish(plan))
			);
	}

	/** The choices so far, as something `runSetup` can carry out. */
	private plan(): SetupPlan {
		const { settings } = this.plugin;
		const folder = cleanFolder(this.folder);
		const changes: Partial<NotionSettings> = {};
		if (folder !== cleanFolder(settings.defaultDatabaseFolder)) changes.defaultDatabaseFolder = folder;
		for (const key of LOOK_KEYS) {
			if (this.looks[key] !== settings[key]) changes[key] = this.looks[key];
		}
		const templates = this.templates.filter((template) => this.picked.has(template.id));
		const wantsPage = this.pageOn && (templates.length > 0 || starterNote(this.plugin) !== null);
		return {
			templates,
			folder,
			examples: this.examples,
			settings: changes,
			page: wantsPage ? PAGE_PARTS.filter((part) => this.parts.has(part)) : null,
		};
	}

	/** What a plan will do, one plain sentence each. */
	private describe(plan: SetupPlan): string[] {
		const lines: string[] = [];
		const shown = [];
		for (const template of plan.templates) {
			const { name, folder, taken, database } = setupTarget(this.plugin, template, plan.folder);
			if (!taken || database) shown.push((database ?? template).properties);
			if (taken) {
				lines.push(`Leave ${name} alone, because it is already there`);
				continue;
			}
			const rows = plan.examples ? template.sampleRows?.length ?? 0 : 0;
			lines.push(
				`Make the ${name} database in “${folder}”, ${rows > 0 ? `with ${rows} example rows` : "empty"}`
			);
		}

		for (const [key, value] of Object.entries(plan.settings)) {
			const name = this.wording.get(key)?.name ?? key;
			if (typeof value === "boolean") lines.push(`Turn ${value ? "on" : "off"} “${name}”`);
			else if (typeof value === "string") lines.push(`Set “${name}” to ${value ? `“${value}”` : "the top of your vault"}`);
		}

		if (plan.page && starterNote(this.plugin)) {
			lines.push(`Open “${STARTER_NOTE}”, which is already there, without changing it`);
		} else if (plan.page && shown.length > 0) {
			const canGroup = shown.some((properties) => groupProperty(properties));
			const parts = plan.page
				.filter((part) => canGroup || (part !== "board" && part !== "chart"))
				.map((part) => PART_WORDS[part].inList);
			lines.push(
				`Make a start page, “${STARTER_NOTE}”${parts.length > 0 ? `, with ${listOf(parts)}` : ""}`
			);
		}
		return lines;
	}

	private finish(plan: SetupPlan): void {
		this.close();
		runDetached("finish the setup", async () => {
			await runSetup(this.plugin, plan);
			this.onDone?.();
		});
	}

	// --- pieces ------------------------------------------------------------

	private hint(text: string): void {
		this.contentEl.createEl("p", { cls: "nfo-modal-hint", text });
	}

	private list(parent: HTMLElement, lines: string[]): void {
		const list = parent.createEl("ul", { cls: "nfo-setup-list" });
		for (const line of lines) list.createEl("li", { text: line });
	}

	private words(setting: Setting, key: string): Setting {
		const { name, desc } = this.wording.get(key) ?? { name: key };
		return setting.setName(name).setDesc(desc ?? "");
	}

	private toggle(
		name: string,
		desc: string | DocumentFragment,
		value: boolean,
		onChange: (on: boolean) => void,
		parent = this.contentEl
	): void {
		new Setting(parent)
			.setName(name)
			.setDesc(desc)
			.addToggle((toggle) => {
				const { toggleEl } = toggle;
				toggle.setValue(value).onChange((on) => {
					toggleEl.setAttribute("aria-checked", String(on));
					onChange(on);
				});
				// Obsidian's switch is a focusable label that says nothing to a screen reader.
				toggleEl.setAttribute("role", "switch");
				toggleEl.setAttribute("aria-label", name);
				toggleEl.setAttribute("aria-checked", String(value));
			});
	}

	private footer(next: () => void): void {
		new Setting(this.contentEl)
			.addButton((button) => button.setButtonText("Back").onClick(() => this.show(this.step - 1)))
			.addButton((button) => button.setButtonText("Next").setCta().onClick(next));
	}
}
