import { App, Modal, Notice, Setting } from "obsidian";
import { DatabaseSchema, isFilterGroup, ROLLUP_FUNCTION_LABELS, ROLLUP_FUNCTIONS } from "../types";
import { filterToText, parseFilterLines, ruleToText } from "../views/config";
import { buildWidgetConfig, WIDGET_KINDS, WidgetKind } from "../widgets/widget";
import { FilterBuilder, SortBuilder } from "./filterBuilder";
import { asText } from "../utils/text";

/**
 * The controls for a dashboard's widget panel. It edits the same keys a
 * `notion-widget` block takes, and keeps any it has no control for.
 */
export class WidgetPanelModal extends Modal {
	private kind: WidgetKind;
	private values: Record<string, unknown>;
	private filterText = "";
	private sortText = "";

	constructor(
		app: App,
		private schema: DatabaseSchema,
		private initial: Record<string, unknown> | undefined,
		private onSave: (widget: Record<string, unknown>) => void
	) {
		super(app);
		this.values = { ...initial };
		const kind = asText(initial?.widget) as WidgetKind;
		this.kind = WIDGET_KINDS.includes(kind) ? kind : "metric";

		const parsed = initial && buildWidgetConfig({ database: schema.name, ...initial }).config;
		const widget = parsed?.widgets[0];
		if (widget && "filter" in widget) this.filterText = filterToText(widget.filter);
		if (widget?.kind === "list") {
			this.sortText = (widget.sorts ?? []).map((s) => `${s.property} ${s.direction}`).join("\n");
		}
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass("nfo-modal");
		contentEl.createEl("h2", { text: "Widget panel" });
		new Setting(contentEl.createDiv()).setName("Widget").addDropdown((dropdown) => {
			for (const kind of WIDGET_KINDS) {
				dropdown.addOption(kind, kind.charAt(0).toUpperCase() + kind.slice(1));
			}
			dropdown.setValue(this.kind).onChange((value) => {
				this.kind = value as WidgetKind;
				body.empty();
				this.renderFields(body);
			});
		});
		const body = contentEl.createDiv();
		this.renderFields(body);

		const footer = new Setting(contentEl);
		footer.addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()));
		footer.addButton((b) =>
			b
				.setButtonText(this.initial ? "Save" : "Add")
				.setCta()
				.onClick(() => this.save())
		);
	}

	private renderFields(parent: HTMLElement): void {
		const text = (name: string, key: string, placeholder = "") => {
			new Setting(parent).setName(name).addText((field) =>
				field
					.setPlaceholder(placeholder)
					.setValue(asText(this.values[key]))
					.onChange((value) => (this.values[key] = value))
			);
		};
		const choose = (name: string, key: string, options: Array<[string, string]>) => {
			new Setting(parent).setName(name).addDropdown((dropdown) => {
				for (const [value, label] of options) dropdown.addOption(value, label);
				dropdown
					.setValue(asText(this.values[key]))
					.onChange((value) => (this.values[key] = value));
			});
		};
		const properties = this.schema.properties.map((p): [string, string] => [p.id, p.name]);

		text("Label", "label");
		if (this.kind === "button") {
			text("New row title", "name");
			return;
		}
		if (this.kind === "metric") {
			choose("Calculate", "aggregate", ROLLUP_FUNCTIONS.map((f) => [f, ROLLUP_FUNCTION_LABELS[f]]));
			choose("Of property", "value", [["", "The rows"], ...properties]);
		}
		if (this.kind === "countdown") {
			choose("Count down to", "date_property", [["", "A fixed date"], ...properties]);
			text("Fixed date", "date", "YYYY-MM-DD");
		}
		if (this.kind === "list") {
			choose("Show beside each row", "show", [["", "Nothing"], ...properties]);
			text("How many rows", "limit", "5");
		}

		new Setting(parent)
			.setName(this.kind === "progress" ? "Counts as done when" : "Filter")
			.setHeading();
		new FilterBuilder(parent.createDiv(), this.schema, this.filterText, (value) => {
			this.filterText = value;
		});
		if (this.kind === "list") {
			new Setting(parent).setName("Sort").setHeading();
			new SortBuilder(parent.createDiv(), this.schema, this.sortText, (value) => {
				this.sortText = value;
			});
		}
	}

	private save(): void {
		const widget: Record<string, unknown> = { ...this.values, widget: this.kind };
		if (this.kind === "metric") widget.aggregate = widget.aggregate || "count_all";
		if (this.kind !== "countdown") {
			delete widget.date;
			delete widget.date_property;
		}

		const filter = parseFilterLines(this.filterText);
		if (filter?.rules.some(isFilterGroup)) {
			new Notice("A widget takes one list of conditions, without nested groups.");
			return;
		}
		delete widget.filter;
		if (filter) {
			const rules = filter.rules.map((rule) => (isFilterGroup(rule) ? "" : ruleToText(rule)));
			widget.filter = filter.conjunction === "or" ? { any: rules } : rules;
		}
		const sorts = this.sortText.split("\n").filter(Boolean);
		if (this.kind === "list") widget.sort = sorts.length > 0 ? sorts : undefined;
		for (const [key, value] of Object.entries(widget)) {
			if (value === "" || value === undefined) delete widget[key];
		}

		const checked = buildWidgetConfig(
			widget.date === undefined ? { database: this.schema.name, ...widget } : widget
		);
		if (!checked.config) {
			new Notice(checked.error ?? "That widget is not complete yet.");
			return;
		}
		this.onSave(widget);
		this.close();
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
