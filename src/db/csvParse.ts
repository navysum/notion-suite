/**
 * Reading spreadsheet files: RFC 4180, and the ways other programs write values.
 *
 * Nothing here touches the vault, so the exporter can check against the same
 * readers the importer uses.
 */

/** Which of comma, semicolon and tab separates the first record. */
function delimiterOf(text: string): string {
	const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0 };
	let quoted = false;
	for (const char of text) {
		if (char === '"') quoted = !quoted;
		else if (!quoted && (char === "\n" || char === "\r")) break;
		else if (!quoted && char in counts) counts[char]++;
	}
	return Object.keys(counts).reduce((best, each) => (counts[each] > counts[best] ? each : best), ",");
}

/**
 * A file's text. Spreadsheets still save in the old Windows code page or in
 * UTF-16, and reading those as UTF-8 swaps every accent for a question mark.
 */
export function decodeText(bytes: ArrayBuffer): string {
	const [a, b] = new Uint8Array(bytes);
	if (a === 0xff && b === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
	if (a === 0xfe && b === 0xff) return new TextDecoder("utf-16be").decode(bytes);
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		return new TextDecoder("windows-1252").decode(bytes);
	}
}

export function parseCsv(source: string): string[][] {
	const text = source.replace(/^\uFEFF/, "");
	const delimiter = delimiterOf(text);
	const rows: string[][] = [];
	let row: string[] = [];
	let field = "";
	let quoted = false;

	for (let i = 0; i < text.length; i++) {
		const char = text[i];
		if (quoted) {
			if (char !== '"') field += char;
			else if (text[i + 1] === '"') field += text[++i];
			else quoted = false;
		} else if (char === '"' && field === "") {
			quoted = true;
		} else if (char === delimiter) {
			row.push(field);
			field = "";
		} else if (char === "\n" || char === "\r") {
			if (char === "\r" && text[i + 1] === "\n") i++;
			rows.push([...row, field]);
			row = [];
			field = "";
		} else {
			field += char;
		}
	}
	// Reading on would fold the rest of the file into one cell.
	if (quoted) throw new Error("A quoted value is never closed, so the file cannot be read.");
	if (field !== "" || row.length > 0) rows.push([...row, field]);
	return rows.filter((each) => each.length > 1 || each[0] !== "");
}

export interface CsvTable {
	headers: string[];
	/** Every record, each exactly as wide as the header. */
	records: string[][];
	/** Records that had more cells than the header names. */
	ragged: number;
}

export function readTable(source: string): CsvTable {
	// The exporter puts a tab in front of anything a spreadsheet would run.
	const rows = parseCsv(source).map((row) =>
		row.map((cell) => (/^\t[=+\-@\t\r]/.test(cell) ? cell.slice(1) : cell))
	);
	if (rows.length === 0) throw new Error("The file is empty.");
	const [head, ...rest] = rows;
	// Spreadsheets pad a sheet with rows that are nothing but commas.
	const body = rest.filter((row) => row.some((cell) => cell.trim() !== ""));
	const headers = head.map((name, i) => name.trim() || `Column ${i + 1}`);
	return {
		headers,
		records: body.map((row) => headers.map((_, i) => row[i] ?? "")),
		ragged: body.filter((row) => row.slice(headers.length).some((cell) => cell !== "")).length,
	};
}

/** A currency mark, which counts only at the front or the back of an amount. */
const MONEY = "[A-Z]{0,3}[£$€¥₹₩₪₺₽₴₱฿]|CHF|zł|kr";
const LEADING_MONEY = new RegExp(`^(-?)(?:${MONEY})`);
const TRAILING_UNIT = new RegExp(`(?:%|${MONEY})$`);

/** Whole digits in groups, as in 1.234.567. An address or a version number is not that. */
const isGrouped = (s: string): boolean => /^-?[1-9]\d{0,2}(?:(?:\.\d{3})+|(?:,\d{3})+)$/.test(s);

const bareAmount = (text: string): string =>
	text.replace(/\s/g, "").replace(LEADING_MONEY, "$1").replace(TRAILING_UNIT, "");

/**
 * Whether a column writes its decimals with a comma. 1,250 and 1.250 read either
 * way, so the cells that can only be read one way decide for the rest.
 */
export function usesDecimalComma(values: string[]): boolean {
	const amounts = values.map(bareAmount);
	const comma = /^-?(0,\d+|\d+,(\d{1,2}|\d{4,})|\d{4,},\d+|\d{1,3}(\.\d{3})+,\d*|\d{1,3}(\.\d{3}){2,})$/;
	const dot = /^-?(\d*\.(\d{1,2}|\d{4,})|0?\.\d+|\d{4,}\.\d+|[\d,]+,\d+\.\d*|\d{1,3}(,\d{3}){2,})$/;
	return amounts.some((s) => comma.test(s)) && !amounts.some((s) => dot.test(s));
}

export function parseNumber(text: string, decimalComma = false): number | null {
	let s = bareAmount(text);
	if (decimalComma && /^-?([1-9]\d{0,2}(\.\d{3})+|\d+)(,\d*)?$/.test(s)) {
		return Number(s.replace(/\./g, "").replace(",", "."));
	}
	const dot = s.lastIndexOf(".");
	const comma = s.lastIndexOf(",");
	if (dot >= 0 && comma >= 0) {
		// Whichever comes last is the decimal point.
		const point = Math.max(dot, comma);
		const whole = s.slice(0, point);
		// Indian amounts group by two: 12,34,567.00.
		if (!isGrouped(whole) && !/^-?[1-9]\d?(,\d\d)+,\d{3}$/.test(whole)) return null;
		s = `${whole.replace(/[.,]/g, "")}.${s.slice(point + 1)}`;
	} else if (comma >= 0) {
		s = isGrouped(s) ? s.replace(/,/g, "") : s.replace(",", ".");
	} else if (s.indexOf(".") !== dot) {
		if (!isGrouped(s)) return null;
		s = s.replace(/\./g, "");
	}
	return /^-?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i.test(s) ? Number(s) : null;
}

const MONTHS = [
	"january", "february", "march", "april", "may", "june",
	"july", "august", "september", "october", "november", "december",
];

const two = (n: number) => String(n).padStart(2, "0");

/** `YYYY-MM-DD` for a day that exists, else null. */
function calendarDay(year: number, month: number, day: number): string | null {
	const date = new Date(year, month - 1, day);
	if (date.getMonth() !== month - 1 || date.getDate() !== day) return null;
	return `${year}-${two(month)}-${two(day)}`;
}

/**
 * A date as Notion, spreadsheets and people write one, as `YYYY-MM-DD` with
 * `THH:mm` when a time is given. A time zone is dropped. Anything else is null:
 * `new Date()` will make a date out of almost any text.
 */
export function parseImportDate(text: string, dayFirst = false): string | null {
	// No date is this long, and prose need not be searched for one.
	if (text.length > 80) return null;
	let s = text.trim().replace(/\s*\([^)]*\)$/, "");
	const iso = s.match(/^(\d{4})-(\d\d)-(\d\d)([T ]\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)?)?$/);
	if (iso) return calendarDay(Number(iso[1]), Number(iso[2]), Number(iso[3])) ? s : null;
	const slashed = s.match(/^(\d{4})\/(\d\d?)\/(\d\d?)$/);
	if (slashed) return calendarDay(Number(slashed[1]), Number(slashed[2]), Number(slashed[3]));

	let time = "";
	const clock = s.match(/^(.*?),?\s+(\d\d?):(\d\d)\s*([AP]M)?$/i);
	if (clock) {
		const half = clock[4]?.toUpperCase();
		const hour = half ? (Number(clock[2]) % 12) + (half === "PM" ? 12 : 0) : Number(clock[2]);
		if (hour > 23 || Number(clock[3]) > 59) return null;
		s = clock[1];
		time = `T${two(hour)}:${clock[3]}`;
	}

	const month = (name: string) => MONTHS.findIndex((full) => full.startsWith(name.toLowerCase())) + 1;
	let day: string | null = null;
	const monthLed = s.match(/^([a-z]{3,9})\.?\s+(\d\d?),?\s+(\d{4})$/i);
	const dayLed = s.match(/^(\d\d?)\s+([a-z]{3,9})\.?,?\s+(\d{4})$/i);
	const numeric = s.match(/^(\d\d?)\/(\d\d?)\/(\d{4})$/);
	const dotted = s.match(/^(\d\d?)\.(\d\d?)\.(\d{4})$/);
	if (monthLed) {
		day = calendarDay(Number(monthLed[3]), month(monthLed[1]), Number(monthLed[2]));
	} else if (dayLed) {
		day = calendarDay(Number(dayLed[3]), month(dayLed[2]), Number(dayLed[1]));
	} else if (dotted) {
		day = calendarDay(Number(dotted[3]), Number(dotted[2]), Number(dotted[1]));
	} else if (numeric) {
		const [a, b, year] = numeric.slice(1).map(Number);
		const first = a > 12 || (b <= 12 && dayFirst);
		day = first ? calendarDay(year, b, a) : calendarDay(year, a, b);
	}
	return day ? day + time : null;
}

/** The two ends of a Notion date range, or the one date. */
export function splitRange(text: string): string[] {
	return text.split("→").map((part) => part.trim());
}

/** Split a list cell on commas, keeping a quoted item whole. */
export function splitList(cell: string): string[] {
	const pattern = /\s*(?:"((?:[^"]|"")*)"\s*(?=,|$)|([^,]*))(,|$)/g;
	const items: string[] = [];
	for (let match = pattern.exec(cell); match; match = pattern.exec(cell)) {
		const item = match[1] !== undefined ? match[1].replace(/""/g, '"') : match[2].trim();
		if (item) items.push(item);
		if (!match[3]) break;
	}
	return items;
}

/** The inverse of `splitList`: only an item that would split is quoted. */
export function joinList(items: string[]): string {
	return items
		.map((item) => (/,|^"/.test(item) ? `"${item.replace(/"/g, '""')}"` : item))
		.join(", ");
}
