import { App, Modal, Setting, setIcon } from "obsidian";
import { DatabaseStore, makeId } from "../db/store";
import { Action, Automation, Condition } from "../db/automation";
import { DatabaseSchema, PropertyDef } from "../types";
import { DERIVED_TYPES } from "../db/store";

/**
 * The rules that write one property when another changes.
 *
 * Each rule reads as a sentence, because that is what it is: *when* Status
 * *becomes* Done, *set* Completed *to* today. Four controls in that order, so
 * there is nothing to learn and nothing to remember. A rule may go on to say
 * *and* Priority *is* High, and *also set* Archived *to* checked, one line each.
 */
/** What a condition says, kept as data the way the filter editor keeps its operators. */
const CONDITION_WORDS = { is: "is", not: "is not", empty: "empty" };

export class AutomationModal extends Modal {
	private rules: Automation[];
	private listEl: HTMLElement | null = null;

	constructor(
		app: App,
		private store: DatabaseStore,
		private schema: DatabaseSchema,
		private onSave: () => void
	) {
		super(app);
		// A copy, so closing without saving really does change nothing.
		this.rules = structuredClone(schema.automations ?? []);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass("nfo-modal", "nfo-automations");
		contentEl.createEl("h2", { text: "When this changes, do that" });
		contentEl.createEl("p", {
			cls: "nfo-modal-hint",
			text:
				"A rule watches one property and writes others. It fires on a change, so " +
				"re-picking a value it already had does nothing — a completion date is " +
				"stamped once, not every time somebody opens the menu. Add a condition to " +
				"make it wait for something else to be true, and an action to make it do more.",
		});

		this.listEl = contentEl.createDiv({ cls: "nfo-automation-list" });
		this.draw();

		const add = contentEl.createDiv({ cls: "nfo-filter-add" });
		setIcon(add.createSpan(), "plus");
		add.createSpan({ text: "Add a rule" });
		add.addEventListener("click", () => {
			const watchable = this.watchable()[0];
			const settable = this.settable()[0];
			if (!watchable || !settable) return;
			this.rules.push({
				id: makeId("rule"),
				when: watchable.id,
				becomes: "",
				set: settable.id,
				to: this.defaultTo(settable.id),
			});
			this.draw();
		});

		new Setting(contentEl)
			.addButton((button) => button.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((button) =>
				button
					.setButtonText("Save")
					.setCta()
					.onClick(() => void this.save())
			);
	}

	onClose(): void {
		this.contentEl.empty();
	}

	/** Anything whose change can be noticed: not a computed value. */
	private watchable(): PropertyDef[] {
		return this.schema.properties.filter((p) => !DERIVED_TYPES.includes(p.type));
	}

	/** Anything a rule may write. A computed property would be overwritten. */
	private settable(): PropertyDef[] {
		return this.schema.properties.filter(
			(p) => !DERIVED_TYPES.includes(p.type) && p.type !== "uniqueid"
		);
	}

	private draw(): void {
		const host = this.listEl;
		if (!host) return;
		host.empty();

		if (this.watchable().length === 0 || this.settable().length === 0) {
			host.createDiv({
				cls: "nfo-callout-error",
				text: "This database needs at least two editable properties before a rule can do anything.",
			});
			return;
		}

		if (this.rules.length === 0) {
			host.createDiv({ cls: "nfo-filter-empty", text: "No rules — nothing happens on its own." });
			return;
		}

		this.rules.forEach((rule, index) => this.drawRule(host, rule, index));
	}

	private drawRule(host: HTMLElement, rule: Automation, index: number): void {
		const line = host.createDiv({ cls: "nfo-automation-row" });
		line.createSpan({ cls: "nfo-automation-word", text: "When" });

		const when = line.createEl("select", { cls: "nfo-filter-prop" });
		for (const prop of this.watchable()) {
			when.createEl("option", { text: prop.name }).value = prop.id;
		}
		when.value = rule.when;
		when.addEventListener("change", () => {
			rule.when = when.value;
			this.draw();
		});

		line.createSpan({ cls: "nfo-automation-word", text: "becomes" });

		const watched = this.schema.properties.find((p) => p.id === rule.when);
		// A select's values are known, so offer them rather than ask for typing.
		if (watched?.options?.length) {
			const becomes = line.createEl("select", { cls: "nfo-filter-value" });
			becomes.createEl("option", { text: "anything" }).value = "";
			for (const option of watched.options) {
				becomes.createEl("option", { text: option.name }).value = option.name;
			}
			becomes.value = rule.becomes ?? "";
			becomes.addEventListener("change", () => (rule.becomes = becomes.value));
		} else if (watched?.type === "checkbox") {
			const becomes = line.createEl("select", { cls: "nfo-filter-value" });
			becomes.createEl("option", { text: "anything" }).value = "";
			becomes.createEl("option", { text: "checked" }).value = "true";
			becomes.createEl("option", { text: "unchecked" }).value = "false";
			becomes.value = rule.becomes ?? "";
			becomes.addEventListener("change", () => (rule.becomes = becomes.value));
		} else {
			const becomes = line.createEl("input", { cls: "nfo-filter-value" });
			becomes.type = "text";
			becomes.placeholder = "anything";
			becomes.value = rule.becomes ?? "";
			becomes.addEventListener("input", () => (rule.becomes = becomes.value));
		}

		line.createSpan({ cls: "nfo-automation-word", text: "set" });

		const set = line.createEl("select", { cls: "nfo-filter-prop" });
		for (const prop of this.settable()) {
			set.createEl("option", { text: prop.name }).value = prop.id;
		}
		set.value = rule.set;
		set.addEventListener("change", () => {
			rule.set = set.value;
			rule.to = this.defaultTo(set.value);
			this.draw();
		});

		line.createSpan({ cls: "nfo-automation-word", text: "to" });

		this.toControl(line, rule.set, () => rule.to, (to) => (rule.to = to));

		const remove = line.createSpan({ cls: "nfo-filter-remove" });
		setIcon(remove, "x");
		remove.setAttribute("aria-label", "Remove this rule");
		remove.addEventListener("click", () => {
			this.rules.splice(index, 1);
			this.draw();
		});

		(rule.only ?? []).forEach((condition, at) => this.drawCondition(host, rule, condition, at));
		(rule.also ?? []).forEach((action, at) => this.drawAction(host, rule, action, at));

		const more = host.createDiv({ cls: "nfo-automation-more" });
		const link = (text: string, run: () => void) => {
			const el = more.createSpan({ cls: "nfo-automation-add", text });
			el.setAttribute("role", "button");
			el.tabIndex = 0;
			el.addEventListener("click", run);
			el.addEventListener("keydown", (evt) => {
				if (evt.key === "Enter" || evt.key === " ") {
					evt.preventDefault();
					run();
				}
			});
		};
		link("+ Only if…", () => {
			const first = this.watchable()[0];
			if (!first) return;
			rule.only = [...(rule.only ?? []), { property: first.id, is: this.blankIs(first.id) }];
			this.draw();
		});
		link("+ Also set…", () => {
			const first = this.settable()[0];
			if (!first) return;
			rule.also = [...(rule.also ?? []), { set: first.id, to: this.defaultTo(first.id) }];
			this.draw();
		});
	}

	/** "and Priority is High": one more thing that has to be true. */
	private drawCondition(host: HTMLElement, rule: Automation, condition: Condition, at: number): void {
		const line = host.createDiv({ cls: "nfo-automation-row nfo-automation-sub" });
		line.createSpan({ cls: "nfo-automation-word", text: "only if" });

		const property = line.createEl("select", { cls: "nfo-filter-prop" });
		for (const prop of this.watchable()) property.createEl("option", { text: prop.name }).value = prop.id;
		property.value = condition.property;
		property.addEventListener("change", () => {
			condition.property = property.value;
			condition.is = this.blankIs(property.value);
			this.draw();
		});

		const negate = line.createEl("select", { cls: "nfo-filter-op" });
		negate.createEl("option", { text: CONDITION_WORDS.is }).value = "is";
		negate.createEl("option", { text: CONDITION_WORDS.not }).value = "not";
		negate.value = condition.not ? "not" : "is";
		negate.addEventListener("change", () => (condition.not = negate.value === "not" ? true : undefined));

		const prop = this.schema.properties.find((p) => p.id === condition.property);
		if (prop?.options?.length || prop?.type === "checkbox") {
			const is = line.createEl("select", { cls: "nfo-filter-value" });
			// A box is ticked or not: it is never empty, so there is no such choice.
			if (prop.type !== "checkbox") is.createEl("option", { text: CONDITION_WORDS.empty }).value = "";
			else if (condition.is === "") condition.is = "false";
			const choices = prop.type === "checkbox" ? ["true", "false"] : prop.options?.map((o) => o.name) ?? [];
			for (const choice of choices) {
				is.createEl("option", { text: prop.type === "checkbox" ? (choice === "true" ? "checked" : "unchecked") : choice }).value = choice;
			}
			is.value = condition.is;
			is.addEventListener("change", () => (condition.is = is.value));
		} else {
			const is = line.createEl("input", { cls: "nfo-filter-value" });
			is.type = "text";
			is.placeholder = CONDITION_WORDS.empty;
			is.value = condition.is;
			is.addEventListener("input", () => (condition.is = is.value));
		}

		this.removeButton(line, "Remove this condition", () => {
			rule.only = (rule.only ?? []).filter((_, i) => i !== at);
			if (rule.only.length === 0) delete rule.only;
			this.draw();
		});
	}

	/** "also set Archived to checked": one more property to write. */
	private drawAction(host: HTMLElement, rule: Automation, action: Action, at: number): void {
		const line = host.createDiv({ cls: "nfo-automation-row nfo-automation-sub" });
		line.createSpan({ cls: "nfo-automation-word", text: "also set" });

		const set = line.createEl("select", { cls: "nfo-filter-prop" });
		for (const prop of this.settable()) set.createEl("option", { text: prop.name }).value = prop.id;
		set.value = action.set;
		set.addEventListener("change", () => {
			action.set = set.value;
			action.to = this.defaultTo(set.value);
			this.draw();
		});

		line.createSpan({ cls: "nfo-automation-word", text: "to" });
		this.toControl(line, action.set, () => action.to, (to) => (action.to = to));

		this.removeButton(line, "Remove this action", () => {
			rule.also = (rule.also ?? []).filter((_, i) => i !== at);
			if (rule.also.length === 0) delete rule.also;
			this.draw();
		});
	}

	/** What a rule writes into a property until it is told otherwise, so the control shows what is stored. */
	/** What a new condition on this property starts as: "empty", which for a box is unticked. */
	private blankIs(propertyId: string): string {
		return this.schema.properties.find((p) => p.id === propertyId)?.type === "checkbox" ? "false" : "";
	}

	private defaultTo(propertyId: string): string {
		const target = this.schema.properties.find((p) => p.id === propertyId);
		if (target?.type === "date") return "today";
		if (target?.type === "checkbox") return "true";
		return target?.options?.[0]?.name ?? "";
	}

	private removeButton(line: HTMLElement, label: string, run: () => void): void {
		const remove = line.createSpan({ cls: "nfo-filter-remove" });
		setIcon(remove, "x");
		remove.setAttribute("aria-label", label);
		remove.addEventListener("click", run);
	}

	/** The control for what is written into a property, shaped by what the property is. */
	private toControl(line: HTMLElement, propertyId: string, get: () => string, put: (to: string) => void): void {
		const target = this.schema.properties.find((p) => p.id === propertyId);
		if (target?.type === "date") {
			const to = line.createEl("select", { cls: "nfo-filter-value" });
			to.createEl("option", { text: "today" }).value = "today";
			to.createEl("option", { text: "clear it" }).value = "";
			to.value = get() === "" ? "" : "today";
			to.addEventListener("change", () => put(to.value));
		} else if (target?.type === "checkbox") {
			const to = line.createEl("select", { cls: "nfo-filter-value" });
			to.createEl("option", { text: "checked" }).value = "true";
			to.createEl("option", { text: "unchecked" }).value = "false";
			to.value = get() === "false" ? "false" : "true";
			to.addEventListener("change", () => put(to.value));
		} else if (target?.options?.length) {
			const to = line.createEl("select", { cls: "nfo-filter-value" });
			for (const option of target.options) {
				to.createEl("option", { text: option.name }).value = option.name;
			}
			to.createEl("option", { text: "clear it" }).value = "";
			to.value = get();
			to.addEventListener("change", () => put(to.value));
		} else {
			const to = line.createEl("input", { cls: "nfo-filter-value" });
			to.type = "text";
			to.value = get();
			to.addEventListener("input", () => put(to.value));
		}
	}

	private async save(): Promise<void> {
		await this.store.updateDatabase(this.schema.id, (schema) => {
			if (this.rules.length === 0) delete schema.automations;
			else schema.automations = this.rules;
		});
		this.onSave();
		this.close();
	}
}
