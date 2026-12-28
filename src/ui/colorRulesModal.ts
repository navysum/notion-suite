import { App, Modal, Setting, setIcon } from "obsidian";
import { ColorRule, DatabaseSchema, OPTION_COLORS, OptionColor, PropertyDef } from "../types";
import { findProperty } from "../db/query";
import { filterToText, parseFilterLines } from "../views/config";
import { FilterBuilder } from "./filterBuilder";

/** Edit a view's colour rules. Nothing changes unless Save is pressed. */
export class ColorRulesModal extends Modal {
	private rules: ColorRule[];
	private listEl: HTMLElement | null = null;

	constructor(
		app: App,
		private schema: DatabaseSchema,
		initial: ColorRule[],
		private onSave: (rules: ColorRule[]) => void
	) {
		super(app);
		this.rules = initial.filter((rule) => rule?.filter?.rules).map((rule) => ({ ...rule }));
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass("nfo-modal");
		contentEl.createEl("h2", { text: "Colour rules" });
		contentEl.createEl("p", {
			cls: "nfo-modal-hint",
			text: "The first rule that matches wins. A rule with no condition is dropped.",
		});

		this.listEl = contentEl.createDiv();
		this.draw();

		const add = contentEl.createEl("button", { cls: "nfo-rules-add", text: "Add a rule" });
		add.addEventListener("click", () => {
			const first = this.properties()[0];
			const test = first?.type === "checkbox" ? "is true" : "is not empty";
			const filter = parseFilterLines(`${first?.name ?? "Name"} ${test}`);
			if (!filter) return;
			this.rules.push({ color: "red", filter });
			this.draw();
		});

		new Setting(contentEl)
			.addButton((button) => button.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((button) =>
				button
					.setButtonText("Save")
					.setCta()
					.onClick(() => {
						this.onSave(this.rules.filter((rule) => rule.filter.rules.length > 0));
						this.close();
					})
			);
	}

	onClose(): void {
		this.contentEl.empty();
	}

	private properties(): PropertyDef[] {
		return this.schema.properties.filter((prop) => !prop.hidden);
	}

	private draw(): void {
		const list = this.listEl;
		if (!list) return;
		list.empty();

		this.rules.forEach((rule, index) => {
			const item = list.createDiv({ cls: "nfo-rules-item" });
			const bar = item.createDiv({ cls: "nfo-rules-bar" });

			const color = bar.createEl("select", { cls: "nfo-rules-color" });
			color.setAttribute("aria-label", "Colour");
			for (const name of OPTION_COLORS) {
				const option = color.createEl("option", {
					text: name.charAt(0).toUpperCase() + name.slice(1),
				});
				option.value = name;
			}
			color.value = rule.color;
			color.addEventListener("change", () => (rule.color = color.value as OptionColor));

			const target = bar.createEl("select", { cls: "nfo-rules-target" });
			target.setAttribute("aria-label", "What to colour");
			const targets: [string, string][] = [
				["", "Whole row"],
				["Name", "Only the Name cell"],
				...this.properties().map((p): [string, string] => [p.name, `Only the ${p.name} cell`]),
			];
			for (const [value, label] of targets) {
				target.createEl("option", { text: label }).value = value;
			}
			const key = rule.property ?? "";
			target.value = findProperty(this.schema, key)?.name ?? (key.toLowerCase() === "name" ? "Name" : key);
			target.addEventListener("change", () => (rule.property = target.value || undefined));

			this.button(bar, "arrow-up", "Move rule up", index === 0, () => this.move(index, -1));
			this.button(bar, "arrow-down", "Move rule down", index === this.rules.length - 1, () =>
				this.move(index, 1)
			);
			this.button(bar, "x", "Remove rule", false, () => {
				this.rules.splice(index, 1);
				this.draw();
			});

			new FilterBuilder(
				item.createDiv(),
				this.schema,
				filterToText(rule.filter),
				(text) => (rule.filter = parseFilterLines(text) ?? { conjunction: "and", rules: [] }),
				"Colour when"
			);
		});
	}

	private button(
		parent: HTMLElement,
		icon: string,
		label: string,
		disabled: boolean,
		onClick: () => void
	): void {
		const button = parent.createEl("button", { cls: "nfo-rules-button" });
		setIcon(button, icon);
		button.setAttribute("aria-label", label);
		button.disabled = disabled;
		button.addEventListener("click", onClick);
	}

	private move(index: number, by: number): void {
		const [rule] = this.rules.splice(index, 1);
		this.rules.splice(index + by, 0, rule);
		this.draw();
	}
}
