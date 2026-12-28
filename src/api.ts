import { DatabaseStore, DERIVED_TYPES } from "./db/store";
import { parseDate } from "./utils/dates";
import { findProperty } from "./db/query";
import { PropertyDef, PropertyType } from "./types";

export interface NotionSuiteApi {
	version: 1;
	databases(): {
		id: string;
		name: string;
		folder: string;
		properties: { id: string; name: string; type: PropertyType }[];
	}[];
	set(notePath: string, property: string, value: unknown): Promise<void>;
}

/**
 * What other plugins and scripts may call.
 *
 * Writing frontmatter directly leaves the other side of a two-way relation out
 * of step. `set` is the same write a cell makes, so links are mirrored and
 * automations run. It throws where a cell could not have been edited, because a
 * script has nobody watching to notice that nothing happened.
 */
export function createApi(store: DatabaseStore): NotionSuiteApi {
	return {
		version: 1,
		databases: () =>
			store.all().map(({ id, name, folder, properties }) => ({
				id,
				name,
				folder,
				properties: properties.map((p) => ({ id: p.id, name: p.name, type: p.type })),
			})),
		set: async (notePath, property, value) => {
			const schema = store.schemaForPath(notePath);
			if (!schema || store.getFile(notePath)?.extension !== "md") {
				throw new Error(`Notion Suite: "${notePath}" is not a note in a database.`);
			}
			const prop = findProperty(schema, property);
			if (!prop) throw new Error(`Notion Suite: "${schema.name}" has no property "${property}".`);
			if (DERIVED_TYPES.includes(prop.type)) {
				throw new Error(`Notion Suite: "${prop.name}" is computed and cannot be set.`);
			}
			if (prop.type === "uniqueid") {
				throw new Error(`Notion Suite: "${prop.name}" is a unique id and cannot be changed.`);
			}
			const wanted = value === null ? null : mismatch(prop, value);
			if (wanted) throw new Error(`Notion Suite: "${prop.name}" takes ${wanted}, or null to clear it.`);

			if (prop.type === "select" || prop.type === "multiselect") {
				for (const name of (Array.isArray(value) ? value : [value ?? ""]) as string[]) {
					if (!store.optionFor(prop, name)) await store.ensureOption(schema.id, prop.id, name);
				}
			}
			await store.setValue(schema, notePath, prop.id, value, false);
			await store.repeatIfDue(schema, notePath, prop.id, value);
		},
	};
}

/** What a property takes, if this is not it. */
function mismatch(prop: PropertyDef, value: unknown): string | null {
	switch (prop.type) {
		case "number":
			return Number.isFinite(value) ? null : "a number";
		case "checkbox":
			return typeof value === "boolean" ? null : "true or false";
		case "date":
			return typeof value === "string" && parseDate(value) ? null : "a date such as 2026-03-14";
		case "multiselect":
		case "person":
		case "files":
		case "relation":
			return Array.isArray(value) && value.every((v) => typeof v === "string") ? null : "a list of texts";
		default:
			return typeof value === "string" ? null : "text";
	}
}
