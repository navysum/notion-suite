import { App, Modal, Notice, Setting } from "obsidian";
import { DatabaseSchema, FormQuestion } from "../types";
import { canAsk } from "../views/form";

export interface FormSettings {
	title: string;
	description: string;
	questions: FormQuestion[];
}

interface Item {
	property: string;
	name: string;
	asked: boolean;
	label: string;
	help: string;
	required: boolean;
}

/** Choose what a form asks, in what order and in what words. */
export class FormEditorModal extends Modal {
	private title: string;
	private description: string;
	private items: Item[];

	constructor(
		app: App,
		private schema: DatabaseSchema,
		initial: FormSettings,
		private onSave: (settings: FormSettings) => void
	) {
		super(app);
		this.title = initial.title;
		this.description = initial.description;

		const names = new Map([
			["name", "Name (the row's title)"],
			...schema.properties.filter(canAsk).map((p): [string, string] => [p.id, p.name]),
		]);
		const item = (property: string, question?: FormQuestion): Item => ({
			property,
			name: names.get(property) ?? property,
			asked: !!question,
			label: question?.label ?? "",
			help: question?.help ?? "",
			required: !!question?.required,
		});
		const asked = initial.questions.map((q) => item(q.property, q));
		const rest = [...names.keys()].filter((id) => !asked.some((i) => i.property === id));
		this.items = [...asked, ...rest.map((id) => item(id))];
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass("nfo-modal");
		contentEl.createEl("h2", { text: "Edit form" });

		const title = contentEl.createEl("input", {
			cls: "nfo-form-title-input",
			type: "text",
			attr: { "aria-label": "Title", placeholder: this.schema.name },
		});
		title.value = this.title;
		title.addEventListener("input", () => (this.title = title.value));

		const description = contentEl.createEl("textarea", {
			cls: "nfo-form-desc-input",
			attr: { "aria-label": "Description", placeholder: "Description (optional)" },
		});
		description.value = this.description;
		description.addEventListener("input", () => (this.description = description.value));

		const list = contentEl.createDiv({ cls: "nfo-form-questions" });
		const draw = () => {
			list.empty();
			this.items.forEach((item, i) => this.drawItem(list, item, i, draw));
		};
		draw();

		new Setting(contentEl)
			.addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((b) =>
				b
					.setButtonText("Save")
					.setCta()
					.onClick(() => this.save())
			);
	}

	private drawItem(list: HTMLElement, item: Item, i: number, draw: () => void): void {
		const line = list.createDiv({ cls: "nfo-form-q", attr: { "data-property": item.property } });
		const top = line.createDiv({ cls: "nfo-form-q-head" });

		const tickbox = (cls: string, text: string, checked: boolean, set: (on: boolean) => void) => {
			const wrap = top.createEl("label");
			const box = wrap.createEl("input", { cls, type: "checkbox" });
			box.checked = checked;
			box.addEventListener("change", () => set(box.checked));
			wrap.createSpan({ text });
		};
		tickbox("nfo-form-include", item.name, item.asked, (on) => (item.asked = on));
		tickbox("nfo-form-required", "Required", item.required, (on) => (item.required = on));

		for (const [text, label, step] of [["↑", "Move up", -1], ["↓", "Move down", 1]] as const) {
			const button = top.createEl("button", { text, attr: { "aria-label": label } });
			button.disabled = !this.items[i + step];
			button.addEventListener("click", () => {
				this.items.splice(i, 1);
				this.items.splice(i + step, 0, item);
				draw();
			});
		}

		const label = line.createEl("input", {
			cls: "nfo-form-label",
			type: "text",
			attr: { "aria-label": `Question for ${item.name}`, placeholder: "Question (optional)" },
		});
		label.value = item.label;
		label.addEventListener("input", () => (item.label = label.value));

		const help = line.createEl("textarea", {
			cls: "nfo-form-help",
			attr: { "aria-label": `Help text for ${item.name}`, placeholder: "Help text (optional)" },
		});
		help.value = item.help;
		help.addEventListener("input", () => (item.help = help.value));
	}

	private save(): void {
		const questions = this.items
			.filter((item) => item.asked)
			.map(({ property, label, help, required }): FormQuestion => ({
				property,
				...(label.trim() ? { label: label.trim() } : {}),
				...(help.trim() ? { help: help.trim() } : {}),
				...(required ? { required } : {}),
			}));
		if (questions.length === 0) {
			new Notice("A form needs at least one question.");
			return;
		}
		this.onSave({ title: this.title.trim(), description: this.description.trim(), questions });
		this.close();
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
