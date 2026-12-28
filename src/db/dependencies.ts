/**
 * Which rows block which, and how far a blocked row has to move.
 *
 * All arithmetic is on the date and time as written, counted as if in UTC, so a
 * clock change never turns a day into 23 or 25 hours.
 */
import { DatabaseRow } from "../types";
import { calendarDate, parseDate, toISODate } from "../utils/dates";
import { indexLinks, linkEntries, resolveLink } from "./relations";

/** One written date: days since 1970, and minutes past midnight if it has a time. */
export interface Stamp {
	day: number;
	minute: number | null;
}

export interface Span {
	start: Stamp;
	end: Stamp;
}

const DAY_MINUTES = 1440;
const WRITTEN = /^\s*(\d{4})[-/](\d{1,2})[-/](\d{1,2})((?:[T ](\d{1,2}):(\d{2}))?.*)$/;

/**
 * A date value as text starting with its ISO day. The parsed Date some YAML
 * readers hand over is written the way it was most likely typed; anything else
 * the views can read as a date ("10 March 2026") becomes that day.
 */
function written(value: unknown): string {
	if (typeof value === "string" && WRITTEN.test(value)) return value;
	if (!(value instanceof Date) || isNaN(value.getTime())) {
		const read = parseDate(value);
		return read ? toISODate(read) : "";
	}
	const local = calendarDate(value);
	const day = toISODate(local);
	if (local !== value) return day;
	const two = (n: number) => String(n).padStart(2, "0");
	return `${day}T${two(value.getHours())}:${two(value.getMinutes())}`;
}

/**
 * The date, and the time if one is written. A zone offset is left alone:
 * times are compared as the clock time written down.
 */
export function readStamp(value: unknown): Stamp | null {
	const match = written(value).match(WRITTEN);
	if (!match) return null;
	const [, year, month, day, , hour, minute] = match;
	return {
		day: Math.round(Date.UTC(Number(year), Number(month) - 1, Number(day)) / 86400000),
		minute: hour === undefined ? null : Number(hour) * 60 + Number(minute),
	};
}

/** The same written value some days later, keeping its time. Null if it is no date. */
export function shiftValue(value: unknown, days: number): string | null {
	const match = written(value).match(WRITTEN);
	if (!match) return null;
	const [, year, month, day, rest] = match;
	const moved = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day) + days));
	return `${moved.toISOString().slice(0, 10)}${rest}`;
}

const startsAt = (span: Span): number => span.start.day * DAY_MINUTES + (span.start.minute ?? 0);

/** An end without a time covers its whole day. */
export const endsAt = (span: Span): number =>
	span.end.minute === null
		? (span.end.day + 1) * DAY_MINUTES
		: span.end.day * DAY_MINUTES + span.end.minute;

/** Whether a row starts before what blocks it has ended. */
export function conflicts(dependent: Span, blocker: Span): boolean {
	return startsAt(dependent) < endsAt(blocker);
}

export function moveSpan(span: Span, startDays: number, endDays = startDays): Span {
	return {
		start: { ...span.start, day: span.start.day + startDays },
		end: { ...span.end, day: span.end.day + endDays },
	};
}

/** Each blocker's path, with the paths of the rows it blocks. */
export function blockerGraph(rows: DatabaseRow[], propertyId: string): Map<string, string[]> {
	const index = indexLinks(rows, (row) => row.name);
	const graph = new Map<string, string[]>();
	for (const row of rows) {
		for (const entry of linkEntries(row.values[propertyId])) {
			const found = resolveLink(index, entry);
			// A title several notes share says nothing about which one blocks.
			if (found.length !== 1 || found[0].path === row.path) continue;
			const list = graph.get(found[0].path) ?? [];
			if (!list.includes(row.path)) list.push(row.path);
			graph.set(found[0].path, list);
		}
	}
	return graph;
}

/**
 * How many days later each dependent row must start once `moved` sits at `to`.
 *
 * Rows only ever go later, by whole days. A link back to a row already on the
 * chain is a cycle and is not followed.
 *
 * shortcut: walks every chain; if a very densely linked database ever makes a
 * drag slow, process the rows in topological order instead.
 */
export function planShift(
	blocks: Map<string, string[]>,
	spanOf: (path: string) => Span | null,
	moved: string,
	to: Span
): Map<string, number> {
	const days = new Map<string, number>();
	const chain = new Set([moved]);
	const push = (blocker: string, at: Span): void => {
		for (const path of blocks.get(blocker) ?? []) {
			const own = spanOf(path);
			if (!own || chain.has(path)) continue;
			const current = moveSpan(own, days.get(path) ?? 0);
			const need = Math.ceil((endsAt(at) - startsAt(current)) / DAY_MINUTES);
			if (need <= 0) continue;
			days.set(path, (days.get(path) ?? 0) + need);
			chain.add(path);
			push(path, moveSpan(current, need));
			chain.delete(path);
		}
	};
	push(moved, to);
	return days;
}
