import { DatabaseStore, DERIVED_TYPES } from "../db/store";
import { DatabaseSchema, PropertyDef } from "../types";
import { ButtonAction } from "../db/button";

type SetAction = Extract<ButtonAction, { type: "set" }>;

/** A dropdown with a name a screen reader can say. */
function choice(
	parent: HTMLElement,
	cls: string,
	label: string,
	options: [string, string][],
	value: string,
	onChange: (value: string) => void
): void {
	const select = parent.createEl("select", { cls: `dropdown ${cls}`, attr: { "aria-label": label } });
	for (const [id, text] of options) select.createEl("option", { text, attr: { value: id } });
	select.value = value;
	select.addEventListener("change", () => onChange(select.value));
}

function field(
	parent: HTMLElement,
	cls: string,
	label: string,
	value: string,
	onInput: (value: string) => void
): void {
	const input = parent.createEl("input", {
		cls,
		type: "text",
		attr: { "aria-label": label, placeholder: label },
	});
	input.value = value;
	input.addEventListener("input", () => onInput(input.value));
}

/** The part of the property dialog that sets a button up. */
export function renderButtonEditor(
	parent: HTMLElement,
	store: DatabaseStore,
	schema: DatabaseSchema,
	draft: PropertyDef
): void {
	const config = (draft.button ??= { label: "", actions: [], confirm: false });
	const editable = schema.properties.filter(
		(p) => !DERIVED_TYPES.includes(p.type) && p.type !== "uniqueid" && p.id !== draft.id
	);
	const box = parent.createDiv({ cls: "nfo-button-editor" });

	const draw = () => {
		box.empty();
		field(box, "nfo-button-label", "Button label", config.label, (v) => (config.label = v));
		const ask = box.createEl("label", { cls: "nfo-button-confirm" });
		const tick = ask.createEl("input", { type: "checkbox" });
		tick.checked = !!config.confirm;
		tick.addEventListener("change", () => (config.confirm = tick.checked));
		ask.createSpan({ text: "Ask before changing more than this row" });

		const list = box.createDiv({ cls: "nfo-actions" });
		config.actions.forEach((action, i) => drawAction(list.createDiv({ cls: "nfo-action" }), action, i));

		const add = box.createEl("button", { cls: "nfo-button-add", text: "Add an action" });
		add.addEventListener("click", () => {
			config.actions.push(blank("set"));
			draw();
		});
	};

	const blank = (type: string): ButtonAction => {
		if (type === "create") return { type, database: "" };
		if (type === "open") return { type };
		if (type === "link") return { type, url: "" };
		return { type: "set", property: editable[0]?.id ?? "", mode: "value", value: "" };
	};

	const drawAction = (line: HTMLElement, action: ButtonAction, i: number) => {
		choice(
			line,
			"nfo-action-type",
			"Action",
			[
				["set", "Set a property"],
				["create", "Create a row"],
				["open", "Open the row"],
				["link", "Open a link"],
			],
			action.type,
			(type) => {
				config.actions[i] = blank(type);
				draw();
			}
		);
		if (action.type === "set") drawSet(line, action);
		else if (action.type === "create") drawCreate(line, action);
		else if (action.type === "link") {
			field(line, "nfo-action-url", "https://…", action.url, (v) => (action.url = v));
		}

		const tool = (text: string, label: string, run: () => void) => {
			const button = line.createEl("button", { text, attr: { "aria-label": label } });
			button.addEventListener("click", () => {
				run();
				draw();
			});
		};
		if (i > 0) {
			tool("↑", "Move this action up", () => {
				config.actions.splice(i - 1, 0, ...config.actions.splice(i, 1));
			});
		}
		tool("×", "Remove this action", () => config.actions.splice(i, 1));
	};

	const drawSet = (line: HTMLElement, action: SetAction) => {
		choice(
			line,
			"nfo-action-property",
			"Property",
			editable.map((p) => [p.id, p.name]),
			action.property,
			(id) => {
				action.property = id;
				action.mode = "value";
				action.value = "";
				draw();
			}
		);
		const type = editable.find((p) => p.id === action.property)?.type;
		const modes: [string, string][] = [["value", "to the value"]];
		if (type === "date" || type === "text") modes.push(["today", "to today"], ["now", "to now"]);
		if (type === "checkbox") modes.push(["toggle", "the other way"]);
		if (type === "number") modes.push(["add", "add"]);
		choice(line, "nfo-action-mode", "How", modes, action.mode, (mode) => {
			action.mode = mode as SetAction["mode"];
			if (mode === "value" || mode === "add") action.value = "";
			else delete action.value;
			draw();
		});
		if (action.mode === "value" || action.mode === "add") {
			field(line, "nfo-action-value", "Value", action.value ?? "", (v) => (action.value = v));
		}
	};

	const drawCreate = (line: HTMLElement, action: Extract<ButtonAction, { type: "create" }>) => {
		const others = store.all().filter((s) => s.id !== schema.id);
		choice(
			line,
			"nfo-action-database",
			"In database",
			[["", "This database"], ...others.map((s): [string, string] => [s.id, s.name])],
			action.database,
			(id) => {
				action.database = id;
				delete action.linkProperty;
				draw();
			}
		);
		field(line, "nfo-action-name", "Name of the new row", action.name ?? "", (v) => {
			action.name = v || undefined;
		});
		const target = action.database ? store.get(action.database) : schema;
		const back = (target?.properties ?? []).filter(
			(p) => p.type === "relation" && p.relationDatabaseId === schema.id
		);
		if (back.length === 0) return;
		choice(
			line,
			"nfo-action-link",
			"Link back through",
			[["", "Do not link back"], ...back.map((p): [string, string] => [p.id, `Link back as ${p.name}`])],
			action.linkProperty ?? "",
			(id) => (action.linkProperty = id || undefined)
		);
	};

	draw();
}
