import { Notice } from "obsidian";
import { DatabaseRow, PropertyDef } from "../types";
import { ButtonAction, buttonValue, reachesPast, safeLink } from "../db/button";
import { DERIVED_TYPES } from "../db/store";
import { findProperty } from "../db/query";
import { keepTime } from "../db/reminder";
import { coerce } from "../db/value";
import { indexLinks, linkFor } from "../db/relations";
import { confirm } from "../ui/confirmModal";
import { runDetached } from "../utils/async";
import { asList } from "../utils/text";
import { openRow, ViewContext } from "./context";

/** Buttons at work, by row and property, so a double click runs one once. */
const running = new Set<string>();

export function renderButtonCell(
	cell: HTMLElement,
	ctx: ViewContext,
	row: DatabaseRow,
	prop: PropertyDef
): void {
	const button = cell.createEl("button", {
		cls: "nfo-button-cell",
		text: prop.button?.label || prop.name,
	});
	button.addEventListener("click", (evt) => {
		evt.stopPropagation();
		runDetached(`run ${prop.name}`, () => runButton(ctx, row, prop));
	});
}

async function runButton(ctx: ViewContext, row: DatabaseRow, prop: PropertyDef): Promise<void> {
	const key = `${row.path}\n${prop.id}`;
	if (running.has(key)) return;
	const actions = prop.button?.actions ?? [];
	const label = prop.button?.label || prop.name;
	if (actions.length === 0) {
		new Notice(`“${label}” has no actions yet. Edit the property to add some.`);
		return;
	}
	running.add(key);
	try {
		if (prop.button?.confirm && actions.some((action) => reachesPast(ctx.schema, action))) {
			const yes = await confirm(ctx.app, {
				title: `Run “${label}”?`,
				body: "This changes more than this row.",
				detail: actions.map((action, i) => `${i + 1}. ${describe(ctx, action)}`).join("  "),
				confirmText: "Run",
			});
			if (!yes) return;
		}
		const done: string[] = [];
		for (const [i, action] of actions.entries()) {
			try {
				await runAction(ctx, row, action);
				done.push(describe(ctx, action));
			} catch (error) {
				console.error("Notion Suite: a button action failed", error);
				new Notice(
					`“${label}” stopped at step ${i + 1} of ${actions.length} (${describe(ctx, action)}): ` +
						`${(error as Error).message} ` +
						(done.length ? `Already done: ${done.join("; ")}.` : "Nothing was done.")
				);
				return;
			}
		}
	} finally {
		running.delete(key);
		ctx.refresh();
	}
}

function describe(ctx: ViewContext, action: ButtonAction): string {
	switch (action.type) {
		case "set":
			return `Set ${findProperty(ctx.schema, action.property)?.name ?? action.property}`;
		case "create": {
			const target = action.database ? ctx.store.get(action.database) : ctx.schema;
			return `Create a row in ${target?.name ?? "a missing database"}`;
		}
		case "open":
			return "Open the row";
		default:
			return `Open ${action.url}`;
	}
}

async function runAction(ctx: ViewContext, row: DatabaseRow, action: ButtonAction): Promise<void> {
	const { store, schema } = ctx;
	switch (action.type) {
		case "set": {
			const prop = findProperty(schema, action.property);
			if (!prop) throw new Error(`There is no property called ${action.property}.`);
			if (DERIVED_TYPES.includes(prop.type) || prop.type === "uniqueid") {
				throw new Error(`${prop.name} cannot be set.`);
			}
			if (!store.getFile(row.path)) throw new Error("This row's note is gone.");
			let before: unknown;
			const value = await store.changeValue(schema, row.path, prop.id, (previous) => {
				before = previous;
				const next = buttonValue(prop, action, previous);
				return prop.type === "date" ? keepTime(previous, next) : next;
			});
			if (prop.type === "select" || prop.type === "multiselect") {
				for (const name of asList(value)) await store.ensureOption(schema.id, prop.id, name);
			}
			// A row that was already ticked off has had its next one.
			if (value !== coerce(prop, before)) await store.repeatIfDue(schema, row.path, prop.id, value);
			return;
		}
		case "create": {
			const target = action.database ? store.get(action.database) : schema;
			if (!target) throw new Error("That database no longer exists.");
			const values: Record<string, unknown> = {};
			if (action.linkProperty) {
				const link = target.properties.find(
					(p) => p.id === action.linkProperty && p.type === "relation"
				);
				if (!link) throw new Error("The relation to link back through no longer exists.");
				const notes = indexLinks(store.rows(schema), (each) => each.name);
				values[link.id] = [linkFor(notes, row, row.name)];
			}
			if (!(await store.createRow(target, action.name || "Untitled", values))) {
				throw new Error("The row could not be created.");
			}
			return;
		}
		case "open":
			openRow(ctx, row.path);
			return;
		default: {
			const url = safeLink(action.url);
			if (!url) throw new Error("Only https, http, obsidian and mailto links can be opened.");
			window.open(url);
		}
	}
}
