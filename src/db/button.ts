import type { DatabaseSchema, PropertyDef } from "../types";
import { today } from "../utils/dates";
import { findProperty } from "./query";
import { coerce } from "./value";
import { resolveValue } from "./automation";

/**
 * Button properties: a label and a list of things to do to one row.
 *
 * The list is data and nothing else. There is no script and no command by name,
 * so a button can only ever do what is written out here.
 */

export type ButtonAction =
	| {
			type: "set";
			property: string;
			mode: "value" | "today" | "now" | "toggle" | "add";
			/** The fixed value, or the amount to add. */
			value?: string;
	  }
	| {
			type: "create";
			/** A database id; empty means this one. */
			database: string;
			name?: string;
			/** A relation on the new row to point back at this one. */
			linkProperty?: string;
	  }
	| { type: "open" }
	| { type: "link"; url: string };

export interface ButtonConfig {
	label: string;
	actions: ButtonAction[];
	/** Ask before running anything that reaches past the row it is on. */
	confirm?: boolean;
}

/** A link a button may open, or null. */
export function safeLink(url: string): string | null {
	try {
		const parsed = new URL(url.trim());
		return ["https:", "http:", "obsidian:", "mailto:"].includes(parsed.protocol) ? url.trim() : null;
	} catch {
		return null;
	}
}

/**
 * Whether opening a cell's link would run code. Cells hold app links such as
 * `zotero:` too, so this names the dangerous schemes rather than the safe ones.
 */
export function linkRunsCode(url: string): boolean {
	try {
		return ["javascript:", "data:", "vbscript:", "blob:"].includes(new URL(url).protocol);
	} catch {
		return false;
	}
}

/** Why a button cannot be saved, if it cannot. */
export function buttonProblem(config: ButtonConfig): string | null {
	for (const action of config.actions) {
		if (action.type === "link" && !safeLink(action.url)) {
			return "A button can only open https, http, obsidian and mailto links.";
		}
		if (action.type === "set" && action.mode === "add" && !Number.isFinite(Number(action.value))) {
			return "The amount to add has to be a number.";
		}
	}
	return null;
}

/** Whether an action writes to any note but the row it is on. */
export function reachesPast(schema: DatabaseSchema, action: ButtonAction): boolean {
	if (action.type === "create") return true;
	if (action.type !== "set") return false;
	const prop = findProperty(schema, action.property);
	const mirrored = prop?.type === "relation" && !!prop.reverseProperty;
	// Ticking a repeating row off makes the next one.
	return mirrored || schema.recurrence?.trigger === prop?.id;
}

/** What a "set" action writes over `previous`. Throws rather than destroy a value. */
export function buttonValue(
	prop: PropertyDef,
	action: Extract<ButtonAction, { type: "set" }>,
	previous: unknown
): unknown {
	switch (action.mode) {
		case "today":
			return today();
		case "now": {
			const now = new Date();
			const two = (n: number) => String(n).padStart(2, "0");
			return `${today()}T${two(now.getHours())}:${two(now.getMinutes())}`;
		}
		case "toggle":
			if (prop.type !== "checkbox") throw new Error(`${prop.name} is not a checkbox.`);
			return !coerce(prop, previous);
		case "add": {
			const blank = previous === undefined || previous === null || previous === "";
			const current = blank ? 0 : coerce(prop, previous);
			const amount = Number(action.value);
			if (prop.type !== "number" || typeof current !== "number" || !Number.isFinite(amount)) {
				throw new Error(`${prop.name} does not hold a number to add to.`);
			}
			return current + amount;
		}
		default: {
			const raw = (action.value ?? "").trim();
			if (raw === "") return null;
			if (prop.type === "relation" || prop.type === "files") {
				return raw.split(",").map((part) => part.trim()).filter(Boolean);
			}
			const value = resolveValue({ id: "", when: "", set: prop.id, to: raw }, prop);
			if (value === null) throw new Error(`“${raw}” is not a value ${prop.name} can hold.`);
			return value;
		}
	}
}
