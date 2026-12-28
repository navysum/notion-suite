import { DatabaseSchema, PropertyDef, PropertyType } from "../types";
import { DatabaseStore, DERIVED_TYPES, highestUsedId, sanitizeFileName } from "./store";
import { findProperty } from "./query";
import { autoColor } from "../utils/dom";
import { CsvTable, parseImportDate, parseNumber, splitList, splitRange, usesDecimalComma } from "./csvParse";
import { propertyKey } from "../ui/propertyModal";
import { reminderKeyFor } from "./reminder";

/**
 * Turning a table of text into rows: what each column should become, and the
 * writing of it.
 */

export interface ColumnPlan {
	column: number;
	/** The column's header, and the name of the property it would make. */
	name: string;
	/** "" skips the column, "new" makes a property, otherwise a property id. */
	target: string;
	/** The type a new property gets. */
	type: PropertyType;
	relationDatabaseId?: string;
	currency?: string;
	percent?: boolean;
	idPrefix?: string;
	/** Whether 03/04 is the third of April. */
	dayFirst: boolean;
	/** Whether 1,250 is one and a quarter. */
	decimalComma: boolean;
	/** Where the far end of a date range goes. */
	end?: { name: string; target: string };
}

export interface ImportPlan {
	titleColumn: number;
	/** Every column but the title. */
	columns: ColumnPlan[];
}

const SYMBOLS: Record<string, string> = { "£": "GBP", $: "USD", "€": "EUR", "¥": "JPY", "₹": "INR" };

/** The titles in a Notion relation cell: `Name (https://www.notion.so/…), …`. */
function notionLinks(value: string): string[] | null {
	const pattern = /\s*(.+?)\s\(https?:\/\/(?:www\.)?notion\.(?:so|site)\/[^\s)]*\)\s*(?:,|$)/y;
	const names: string[] = [];
	for (let at = 0; at < value.length; at = pattern.lastIndex) {
		pattern.lastIndex = at;
		const match = pattern.exec(value);
		if (!match) return null;
		names.push(match[1]);
	}
	return names.length > 0 ? names : null;
}

/** 03/04 reads either way; go by the column's other dates, then by the reader's locale. */
function dayComesFirst(values: string[]): boolean {
	for (const value of values) {
		const match = value.match(/^(\d\d?)\/(\d\d?)\/\d{4}/);
		if (match && Number(match[1]) > 12) return true;
		if (match && Number(match[2]) > 12) return false;
	}
	const order = new Intl.DateTimeFormat().formatToParts(new Date(2000, 11, 31)).map((p) => p.type);
	return order.indexOf("day") < order.indexOf("month");
}

type Guess = Pick<ColumnPlan, "type" | "relationDatabaseId" | "currency" | "percent" | "idPrefix"> & {
	range?: boolean;
};

/** The narrowest type every filled cell of a column fits. */
function guessType(store: DatabaseStore, header: string, values: string[]): Guess {
	if (values.length === 0) return { type: "text" };
	const every = (test: (value: string) => boolean) => values.every(test);

	if (every((v) => /^(yes|no|true|false)$/i.test(v))) return { type: "checkbox" };

	const ranges = values.map(splitRange);
	if (ranges.every((r) => r.length <= 2 && r.every((d) => parseImportDate(d) !== null))) {
		// A date property shows the day only, so times stay as text.
		if (values.some((v) => /\d:\d\d/.test(v))) return { type: "text" };
		return { type: "date", range: ranges.some((r) => r.length === 2) };
	}

	// Guess a number only where nothing would be lost: no letters, no leading
	// zero, and no run of digits too long to hold exactly.
	const amount = (v: string) =>
		/^[-\d.,\s%£$€¥₹]+$/.test(v) &&
		parseNumber(v) !== null &&
		!/^-?0\d/.test(v) &&
		v.replace(/\D/g, "").length <= 15;
	if (every(amount)) {
		const symbol = Object.keys(SYMBOLS).find((s) => every((v) => v.includes(s)));
		return {
			type: "number",
			percent: every((v) => v.endsWith("%")),
			currency: symbol ? SYMBOLS[symbol] : undefined,
		};
	}
	if (every((v) => /^https?:\/\/\S+$/i.test(v))) return { type: "url" };
	if (every((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))) return { type: "email" };

	if (every((v) => notionLinks(v) !== null)) {
		const names = new Set(values.flatMap((v) => notionLinks(v)!).map((n) => n.toLowerCase()));
		let best: { id: string; score: number } | null = null;
		for (const schema of store.all()) {
			const found = store.rows(schema).filter((row) => names.has(row.name.toLowerCase())).length;
			const named = schema.name.toLowerCase().startsWith(header.toLowerCase()) ? 0.5 : 0;
			const score = found + named;
			if (score > 0 && (!best || score > best.score)) best = { id: schema.id, score };
		}
		return best ? { type: "relation", relationDatabaseId: best.id } : { type: "multiselect" };
	}

	const prefix = values[0].match(/^([A-Za-z][A-Za-z0-9]*)-\d+$/)?.[1];
	if (prefix && /\bid\b/i.test(header) && every((v) => new RegExp(`^${prefix}-\\d+$`).test(v))) {
		return { type: "uniqueid", idPrefix: prefix };
	}

	const items = values.flatMap(splitList);
	if (
		values.some((v) => v.includes(",")) &&
		items.every((item) => item.length <= 40) &&
		new Set(items).size < items.length
	) {
		return { type: "multiselect" };
	}
	const distinct = new Set(values).size;
	if (distinct < values.length && distinct <= 30 && every((v) => v.length <= 60 && !/[\n,]/.test(v))) {
		return { type: "select" };
	}
	return { type: "text" };
}

export function planImport(
	store: DatabaseStore,
	table: CsvTable,
	schema: DatabaseSchema | null,
	titleColumn?: number
): ImportPlan {
	const title =
		titleColumn ?? Math.max(0, table.headers.findIndex((h) => /^(name|title)$/i.test(h)));
	// Two columns can share a name. The first takes the property, so that a blank
	// in the second cannot wipe what the first one held.
	const claimed = new Set<string>();
	const claim = (prop: PropertyDef | undefined): string => {
		if (!prop || claimed.has(prop.id)) return "new";
		if (DERIVED_TYPES.includes(prop.type)) return "";
		claimed.add(prop.id);
		return prop.id;
	};
	const columns = table.headers.flatMap((name, column): ColumnPlan[] => {
		if (column === title) return [];
		const values = table.records.map((record) => record[column].trim()).filter(Boolean);
		const { range, ...guess } = guessType(store, name, values);
		const plan: ColumnPlan = {
			...guess,
			column,
			name,
			target: claim(schema ? findProperty(schema, name) : undefined),
			dayFirst: dayComesFirst(values),
			decimalComma: usesDecimalComma(values),
		};
		if (range) {
			const end = `${name} end`;
			plan.end = { name: end, target: claim(schema ? findProperty(schema, end) : undefined) };
		}
		return [plan];
	});
	return { titleColumn: title, columns };
}

interface Writer {
	plan: ColumnPlan;
	column: number;
	prop: PropertyDef;
	end?: PropertyDef;
}

/** What one cell becomes. `kept` marks text that did not fit its column's type. */
function convert(prop: PropertyDef, cell: string, plan: ColumnPlan): { value: unknown; kept?: boolean } {
	const text = cell.trim();
	if (!text) return { value: undefined };
	const asWritten = { value: cell, kept: true };
	switch (prop.type) {
		case "number": {
			const n = parseNumber(text, plan.decimalComma);
			if (n === null) return asWritten;
			return { value: prop.numberFormat === "percent" && text.endsWith("%") ? n / 100 : n };
		}
		case "checkbox":
			if (/^(yes|true|x|1)$/i.test(text)) return { value: true };
			return /^(no|false|0)$/i.test(text) ? { value: false } : asWritten;
		case "date": {
			const date = parseImportDate(text, plan.dayFirst);
			return date ? { value: date } : asWritten;
		}
		case "multiselect":
		case "person":
			return { value: splitList(cell) };
		case "files": {
			const files = splitList(cell);
			return { value: files.length === 1 ? files[0] : files };
		}
		case "relation": {
			const names = notionLinks(text)?.map(sanitizeFileName) ?? splitList(cell);
			// A title written with its folders has to stay a link to resolve.
			return {
				value: names.map((n) => (n.includes("/") && !n.startsWith("[[") ? `[[${n}]]` : n)),
			};
		}
		case "select":
		case "status":
			return { value: text };
		default:
			return { value: cell };
	}
}

/** Make the properties the plan asks for and register new select options. */
async function prepare(
	store: DatabaseStore,
	schema: DatabaseSchema,
	table: CsvTable,
	plan: ImportPlan
): Promise<Writer[]> {
	const dates = [
		...schema.properties.filter((p) => p.type === "date").map((p) => p.id),
		...plan.columns
			.filter((c) => c.type === "date")
			.flatMap((c) => [c.name, ...(c.end ? [c.end.name] : [])])
			.map(propertyKey),
	];
	const ids = new Set(["name", ...schema.properties.map((p) => p.id), ...dates.map(reminderKeyFor)]);
	const names = new Set(["name", ...schema.properties.map((p) => p.name.toLowerCase())]);
	const added: PropertyDef[] = [];
	const make = (wanted: string, type: PropertyType, extra: Partial<PropertyDef> = {}) => {
		const free = (taken: Set<string>, base: string, gap: string) => {
			let candidate = base;
			for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${base}${gap}${n}`;
			taken.add(candidate.toLowerCase());
			return candidate;
		};
		const prop: PropertyDef = {
			id: free(ids, propertyKey(wanted), "_"),
			name: free(names, wanted, " "),
			type,
			...extra,
		};
		added.push(prop);
		return prop;
	};
	const existing = (id: string) =>
		schema.properties.find((p) => p.id === id && !DERIVED_TYPES.includes(p.type));

	const writers: Writer[] = [];
	for (const column of plan.columns) {
		if (!column.target) continue;
		const extra: Partial<PropertyDef> = {};
		if (column.type === "relation") extra.relationDatabaseId = column.relationDatabaseId;
		if (column.type === "uniqueid") extra.idPrefix = column.idPrefix;
		if (column.type === "number" && column.percent) extra.numberFormat = "percent";
		if (column.type === "number" && column.currency) {
			extra.numberFormat = "currency";
			extra.currency = column.currency;
		}
		const prop =
			column.target === "new" ? make(column.name, column.type, extra) : existing(column.target);
		if (!prop) continue;
		let end: PropertyDef | undefined;
		if (prop.type === "date" && column.end?.target) {
			end =
				column.end.target === "new"
					? make(column.end.name, "date")
					: existing(column.end.target);
		}
		writers.push({ plan: column, column: column.column, prop, end });
	}
	const filled = new Set<PropertyDef>();
	for (const prop of writers.flatMap((w) => (w.end ? [w.prop, w.end] : [w.prop]))) {
		if (filled.has(prop)) {
			throw new Error(`Two columns go into “${prop.name}”. Choose another property for one, or skip it.`);
		}
		filled.add(prop);
	}

	await store.updateDatabase(schema.id, (target) => {
		target.properties.push(...added);
		// If the import fails after this, trying again fills these and makes no more.
		for (const { plan: column, prop, end } of writers) {
			column.target = prop.id;
			if (column.end && end) column.end.target = end.id;
		}
		for (const { plan: read, column, prop } of writers) {
			if (!["select", "status", "multiselect"].includes(prop.type)) continue;
			const options = (prop.options ??= []);
			const known = new Set(options.map((o) => o.name));
			for (const record of table.records) {
				const { value } = convert(prop, record[column], read);
				for (const name of Array.isArray(value) ? (value as string[]) : [value as string]) {
					if (!name || known.has(name)) continue;
					known.add(name);
					options.push({ name, color: autoColor(name) });
				}
			}
		}
	});
	return writers;
}

/** The number a unique id cell asks for, if it is one that can be counted on from. */
function writtenId(cell: string): number | null {
	const id = Number(cell.trim().match(/(?:^|-)(\d+)$/)?.[1] ?? NaN);
	return Number.isSafeInteger(id) ? id : null;
}

/**
 * Decide every row's unique ids before writing any: a free id from the file is
 * kept, the rest are numbered above both the file and the database.
 */
async function reserveIds(
	store: DatabaseStore,
	schema: DatabaseSchema,
	table: CsvTable,
	writers: Writer[]
): Promise<Record<string, unknown>[]> {
	const props = schema.properties.filter((p) => p.type === "uniqueid");
	const reserved: Record<string, unknown>[] = table.records.map(() => ({}));
	if (props.length === 0) return reserved;

	const rows = store.rows(schema);
	const taken = new Set(rows.flatMap((row) => props.map((p) => Number(row.values[p.id]))));
	const wanted = (record: string[], prop: PropertyDef) => {
		const writer = writers.find((w) => w.prop.id === prop.id);
		return writer ? writtenId(record[writer.column]) : null;
	};
	let next = Math.max(schema.nextId ?? 1, highestUsedId(schema, rows) + 1);
	for (const record of table.records) {
		for (const prop of props) next = Math.max(next, (wanted(record, prop) ?? 0) + 1);
	}
	table.records.forEach((record, i) => {
		for (const prop of props) {
			const from = wanted(record, prop);
			const id = from !== null && !taken.has(from) ? from : next++;
			taken.add(id);
			reserved[i][prop.id] = id;
		}
	});
	await store.updateDatabase(schema.id, (target) => {
		target.nextId = next;
	});
	return reserved;
}

export interface ImportResult {
	created: number;
	failed: string[];
	/** Cells that did not fit their column and were written as text. */
	kept: number;
	/** Rows whose note could not be named exactly as the file had it. */
	renamed: number;
	/** Unique ids in the file that were taken or not a number, and so were replaced. */
	renumbered: number;
	stopped: boolean;
}

/** How many rows go in between letting the window draw. */
const BATCH = 20;

export async function runImport(
	store: DatabaseStore,
	schema: DatabaseSchema,
	table: CsvTable,
	plan: ImportPlan,
	hooks: { onProgress?: (done: number, total: number) => void; shouldStop?: () => boolean } = {}
): Promise<ImportResult> {
	const writers = await prepare(store, schema, table, plan);
	const reserved = await reserveIds(store, schema, table, writers);
	// An imported blank is blank: the values a new row starts with stay out of it.
	const target = { ...schema, defaultTemplate: undefined };
	const result: ImportResult = { created: 0, failed: [], kept: 0, renamed: 0, renumbered: 0, stopped: false };
	const total = table.records.length;

	// shortcut: each row with a two-way relation re-reads the other database, so
	// that case slows with size; batch the mirroring if imports like it get big.
	for (let i = 0; i < total; i++) {
		if (i % BATCH === 0 && i > 0) {
			hooks.onProgress?.(i, total);
			await new Promise((resolve) => window.setTimeout(resolve, 0));
		}
		if (hooks.shouldStop?.()) {
			result.stopped = true;
			return result;
		}
		const record = table.records[i];
		const values: Record<string, unknown> = {};
		let kept = 0;
		let renumbered = 0;
		for (const { plan: read, column, prop, end } of writers) {
			if (prop.type === "uniqueid") {
				if (record[column].trim() && writtenId(record[column]) !== reserved[i][prop.id]) renumbered++;
				continue;
			}
			let cell = record[column];
			if (end) {
				const [from, to] = splitRange(cell);
				if (to && parseImportDate(from, read.dayFirst) && parseImportDate(to, read.dayFirst)) {
					cell = from;
					values[end.id] = parseImportDate(to, read.dayFirst);
				}
			}
			const converted = convert(prop, cell, read);
			values[prop.id] = converted.value;
			if (converted.kept) kept++;
		}
		const title = record[plan.titleColumn] ?? "";
		try {
			const file = await store.createRow(target, title, { ...values, ...reserved[i] }, null);
			result.created++;
			result.kept += kept;
			result.renumbered += renumbered;
			if (title && file?.basename !== title) result.renamed++;
		} catch (error) {
			result.failed.push(`Line ${i + 2}: ${(error as Error).message}`);
		}
	}
	hooks.onProgress?.(total, total);
	return result;
}
