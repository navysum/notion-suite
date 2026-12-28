import { DatabaseRow, PropertyDef } from "../types";
import { formatValue } from "./value";
import { joinList, parseNumber } from "./csvParse";
import { linkEntries } from "./relations";
import { asList, asText, linkTarget } from "../utils/text";

/**
 * Turn rows into CSV.
 *
 * A database that cannot leave is a database you are locked into, which is the
 * thing this whole plugin exists to avoid. The notes are already plain markdown,
 * but "open every note and read its frontmatter" is not an export -- a
 * spreadsheet is.
 *
 * Values are written as they are displayed rather than as they are stored, so a
 * rollup exports its number and a date exports the day you see. That is what
 * makes the file useful in a spreadsheet; the notes remain the source of truth.
 * Where the display would not import back to the same value, the value wins.
 */

/**
 * Quote a field the way RFC 4180 asks.
 *
 * Only fields that need it are quoted, and a quote inside one is doubled. The
 * leading-character guard is for spreadsheets rather than for the format: a
 * value beginning `=`, `+`, `-` or `@` is treated as a formula by Excel and
 * Sheets, so a task called "=SUM(A1:A9)" would execute on open. Prefixing a
 * tab keeps the text intact and stops it being read as a formula.
 */
export function csvField(value: string): string {
	const dangerous = /^[=+\-@\t\r]/.test(value);
	const text = dangerous ? `\t${value}` : value;
	if (!/[",\n\r]/.test(text) && !dangerous) return text;
	return `"${text.replace(/"/g, '""')}"`;
}

function cellText(prop: PropertyDef, value: unknown, held: unknown): string {
	const shown = formatValue(prop, value);
	switch (prop.type) {
		case "number": {
			// Display rounds to two places.
			const read = parseNumber(shown);
			const percent = prop.numberFormat === "percent" && shown.endsWith("%");
			const same = read !== null && (percent ? read / 100 : read) === Number(value);
			return same ? shown : asText(value);
		}
		case "date":
			// The display has no time of day, and nothing at all for what is no date.
			return asText(held) || shown;
		case "multiselect":
		case "person":
		case "files":
			return joinList(asList(value));
		case "relation":
			return joinList(linkEntries(value).map(linkTarget));
		default:
			return shown;
	}
}

/** `held` reads a value as the note holds it, which a row no longer knows. */
export function rowsToCsv(
	rows: DatabaseRow[],
	properties: PropertyDef[],
	held: (rowPath: string, key: string) => unknown = () => undefined
): string {
	// A button holds no value, so it has no column.
	properties = properties.filter((prop) => prop.type !== "button");
	const header = ["Name", ...properties.map((prop) => prop.name)];
	const lines = [header.map(csvField).join(",")];

	for (const row of rows) {
		const cells = [row.name, ...properties.map((prop) => cellText(prop, row.values[prop.id], held(row.path, prop.id)))];
		lines.push(cells.map(csvField).join(","));
	}

	// A trailing newline: every tool copes with one, and several complain
	// about its absence.
	return `${lines.join("\n")}\n`;
}

/** A file name that will not collide with the note it came from. */
export function csvFileName(databaseName: string, when = new Date()): string {
	const stamp = [
		when.getFullYear(),
		String(when.getMonth() + 1).padStart(2, "0"),
		String(when.getDate()).padStart(2, "0"),
	].join("-");
	const safe = databaseName.replace(/[\\/:*?"<>|#^[\]]/g, "").trim() || "database";
	return `${safe} ${stamp}.csv`;
}
