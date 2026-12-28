import { DatabaseRow, DatabaseSchema, FormQuestion, PropertyDef, PropertyType, ViewConfig } from "../types";
import { DERIVED_TYPES } from "../db/store";
import { findProperty } from "../db/query";
import { isEmpty } from "../db/value";
import { FormEditorModal, FormSettings } from "../ui/formEditorModal";
import { runDetached } from "../utils/async";
import { asText } from "../utils/text";
import { addEditButton } from "./blockEdit";
import { renderCell } from "./cells";
import { runWrite, ViewContext } from "./context";
import { FormDraft, SurfaceState } from "./viewState";

/** The properties typed straight into a form, and the kind of box each gets. */
const TYPED: Partial<Record<PropertyType, string>> = {
	text: "text",
	number: "number",
	date: "date",
	url: "url",
	email: "email",
	phone: "tel",
	files: "text",
};

/** What a form may ask about: anything a person can fill in. */
export function canAsk(prop: PropertyDef): boolean {
	return !DERIVED_TYPES.includes(prop.type) && prop.type !== "uniqueid";
}

/**
 * The questions a form asks, in order, with anything unanswerable left out.
 * `name` stands for the row's title.
 */
export function formQuestions(schema: DatabaseSchema, chosen?: FormQuestion[]): FormQuestion[] {
	const wanted = chosen ?? [
		{ property: "name" },
		...schema.properties.filter((p) => !p.hidden && canAsk(p)).map((p) => ({ property: p.id })),
	];
	return wanted.flatMap((question) => {
		if (question.property.toLowerCase() === "name") return [{ ...question, property: "name" }];
		const prop = findProperty(schema, question.property);
		return prop && canAsk(prop) ? [{ ...question, property: prop.id }] : [];
	});
}

const blank = (key: string): FormDraft => ({ key, values: {}, name: "", busy: false });

export function renderForm(
	parent: HTMLElement,
	ctx: ViewContext,
	view: ViewConfig,
	state: SurfaceState,
	focused: string | null
): void {
	const key = `${ctx.schema.id}/${view.id}`;
	const draft = state.form?.key === key ? state.form : (state.form = blank(key));
	const questions = formQuestions(ctx.schema, view.questions);
	const form = parent.createDiv({ cls: "nfo-form" });

	const head = form.createDiv({ cls: "nfo-form-head" });
	head.createDiv({ cls: "nfo-form-title", text: view.name || ctx.schema.name });
	addEditButton(head, "Edit form", () => {
		new FormEditorModal(
			ctx.app,
			ctx.schema,
			{ title: view.name, description: view.description ?? "", questions },
			(settings) => saveForm(ctx, view, settings)
		).open();
	}).addClass("nfo-form-edit");
	if (view.description) form.createDiv({ cls: "nfo-form-description", text: view.description });

	if (draft.added !== undefined) {
		form.createDiv({ cls: "nfo-form-done", text: `Added “${draft.added}”.`, attr: { role: "status" } });
		const again = form.createEl("button", { cls: "nfo-form-again", text: "Add another" });
		again.addEventListener("click", () => {
			state.form = blank(key);
			ctx.refresh();
		});
		return;
	}

	// The pickers read and write the draft as though it were a row.
	const row: DatabaseRow = { path: "", name: draft.name, values: draft.values, ctime: 0, mtime: 0 };
	const picking: ViewContext = {
		...ctx,
		draft: (id, value) => {
			draft.values[id] = value;
			ctx.refresh();
		},
	};
	const labelOf = (question: FormQuestion) =>
		question.label || findProperty(ctx.schema, question.property)?.name || "Name";

	for (const question of questions) {
		const prop = question.property === "name" ? undefined : findProperty(ctx.schema, question.property);
		const label = labelOf(question);
		const field = form.createDiv({
			cls: "nfo-form-field",
			attr: { "data-property": question.property },
		});
		const title = field.createDiv({ cls: "nfo-form-label" });
		title.createSpan({ text: label });
		if (question.required) title.createSpan({ cls: "nfo-form-mark", text: " (required)" });
		if (question.help) field.createDiv({ cls: "nfo-form-help", text: question.help });

		const typed = prop ? TYPED[prop.type] : "text";
		let control: HTMLElement | null;
		if (typed) {
			const input = field.createEl("input", { cls: "nfo-form-input", type: typed });
			input.value = asText(prop ? draft.values[prop.id] : draft.name);
			input.addEventListener("input", () => {
				if (prop) draft.values[prop.id] = input.value;
				else draft.name = input.value;
			});
			control = input;
		} else {
			const box = field.createDiv({ cls: "nfo-form-control" });
			renderCell(box, picking, row, prop!);
			// A select cell's outer box shares the picker's class, so go one level in.
			control = box.querySelector<HTMLElement>(".nfo-cell > .nfo-cell-select, input");
			if (control?.classList.contains("nfo-cell-select")) openByKeyboard(control);
		}
		control?.setAttribute("aria-label", label);
		control?.setAttribute("data-form-key", question.property);
		if (question.required) control?.setAttribute("aria-required", "true");
		if (control && focused === question.property) control.focus();
	}

	if (draft.error) {
		form.createDiv({ cls: "nfo-form-error", text: draft.error, attr: { role: "alert" } });
	}

	const send = async () => {
		if (draft.busy) return;
		const missing = questions.filter((question) => {
			if (!question.required) return false;
			if (question.property === "name") return !draft.name.trim();
			const value = draft.values[question.property];
			return value === false || isEmpty(typeof value === "string" ? value.trim() : value);
		});
		if (missing.length > 0) {
			draft.error = `Please fill in: ${missing.map(labelOf).join(", ")}.`;
			ctx.refresh();
			return;
		}

		const answers: Record<string, unknown> = {};
		for (const { property } of questions) {
			const prop = property === "name" ? undefined : findProperty(ctx.schema, property);
			if (!prop) continue;
			const value = draft.values[property];
			// A box left unticked is an answer; anything else left blank is not,
			// so the database's default template may still fill it.
			if (prop.type === "checkbox") answers[property] = !!value;
			else if (!isEmpty(value)) answers[property] = prop.type === "number" ? Number(value) : value;
		}

		draft.busy = true;
		draft.error = undefined;
		ctx.refresh();
		try {
			const file = await ctx.store.createRow(ctx.schema, draft.name.trim() || "Untitled", answers);
			if (!file) throw new Error("the row could not be created");
			state.form = { ...blank(key), added: file.basename };
		} catch (error) {
			console.error("Notion Suite: a form could not be sent", error);
			draft.busy = false;
			draft.error = `Not sent: ${(error as Error).message}. What you typed is still here.`;
		}
		ctx.refresh();
	};

	const submit = form.createEl("button", { cls: "nfo-form-submit mod-cta", text: "Submit" });
	submit.disabled = draft.busy;
	submit.addEventListener("click", () => runDetached("send that form", send));
}

/** The pickers open on a click; let Enter and Space press it too. */
function openByKeyboard(control: HTMLElement): void {
	control.setAttribute("tabindex", "0");
	control.setAttribute("role", "button");
	control.addEventListener("keydown", (evt) => {
		if (evt.key !== "Enter" && evt.key !== " ") return;
		evt.preventDefault();
		const at = control.getBoundingClientRect();
		control.dispatchEvent(
			new MouseEvent("click", { bubbles: true, clientX: at.left, clientY: at.bottom })
		);
	});
}

/** Keep an edited form wherever it came from: a saved view, or a block in a note. */
function saveForm(ctx: ViewContext, view: ViewConfig, settings: FormSettings): void {
	const { title, description, questions } = settings;
	Object.assign(view, { name: title, description, questions });
	const saved = ctx.schema.views.some((v) => v.id === view.id);
	if (!saved && ctx.persistKeys) {
		ctx.persistKeys([
			["title", JSON.stringify(title)],
			["description", JSON.stringify(description)],
			["questions", JSON.stringify(questions)],
		]);
		ctx.refresh();
		return;
	}
	runWrite(
		ctx,
		"save that form",
		ctx.store.updateDatabase(ctx.schema.id, (schema) => {
			const next: ViewConfig = { ...view, type: "form", name: title || schema.name };
			const at = schema.views.findIndex((v) => v.id === view.id);
			if (at === -1) schema.views.push(next);
			else schema.views[at] = next;
		})
	);
}
