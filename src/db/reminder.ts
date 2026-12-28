import { App } from "obsidian";
import { DatabaseSchema, PropertyDef } from "../types";
import { DatabaseStore } from "./store";
import { coerce } from "./value";
import { calendarDate, parseDate, toISODate } from "../utils/dates";
import { asText } from "../utils/text";

/**
 * Reminders on date properties.
 *
 * Everything here takes the time as an argument and reads no clock, so it can
 * be tested for any day. All wall-clock arithmetic is local.
 *
 * A rule is written as words -- `at time`, `30 minutes before`, `2 days before`
 * or `off` -- both as a property's default and, per row, in the note itself
 * under `<property>_reminder`.
 */

export type ReminderUnit = "minutes" | "hours" | "days";

export interface ReminderRule {
	amount: number;
	unit: ReminderUnit;
}

/** A date value: the moment it names, and whether a time was written down. */
export interface Moment {
	date: Date;
	hasTime: boolean;
	/** The same however the value was formatted, so reformatting does not re-arm. */
	key: string;
}

export interface Reminder {
	/** Row, property and date: what "already shown" is recorded against. */
	key: string;
	path: string;
	rowName: string;
	databaseName: string;
	propertyName: string;
	due: Date;
	hasTime: boolean;
	fireAt: Date;
}

export interface ReminderState {
	/** When each reminder was shown, epoch ms. */
	shown: Record<string, number>;
	/** When each snoozed reminder should come back, epoch ms. */
	snoozed: Record<string, number>;
}

/** Older than this is no longer popped up, which is also what bounds the record. */
const MISSED_WINDOW = 30 * 24 * 3600e3;

export const reminderKeyFor = (propertyId: string): string => `${propertyId}_reminder`;

/** Why a row's own reminder cannot be kept, when a property has the key it needs. */
export function reminderClash(schema: DatabaseSchema | undefined, propertyId: string): string | null {
	const key = reminderKeyFor(propertyId);
	const prop = schema?.properties.find((p) => p.id === key);
	return prop
		? `This row's reminder would be written over “${prop.name}”, which uses the key “${key}”.`
		: null;
}

export function emptyState(): ReminderState {
	return { shown: {}, snoozed: {} };
}

export function parseReminder(value: unknown): ReminderRule | "off" | null {
	if (value === false) return "off";
	if (typeof value !== "string") return null;
	const text = value.trim().toLowerCase().replace(/\s+/g, " ");
	if (text === "off") return "off";
	if (text === "at time" || text === "at the time") return { amount: 0, unit: "minutes" };
	const match = text.match(/^(\d{1,4}) (minute|hour|day)s? before$/);
	if (!match) return null;
	return { amount: Number(match[1]), unit: `${match[2]}s` as ReminderUnit };
}

export function formatReminder(rule: ReminderRule | "off"): string {
	if (rule === "off") return "off";
	if (rule.amount === 0) return "at time";
	const unit = rule.amount === 1 ? rule.unit.slice(0, -1) : rule.unit;
	return `${rule.amount} ${unit} before`;
}

const DATE_TIME = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[T ](\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i;

export function parseMoment(raw: unknown): Moment | null {
	let date: Date | null;
	let hasTime = false;
	const match = typeof raw === "string" ? raw.trim().match(DATE_TIME) : null;
	if (match) {
		const [, y, m, d, h, min, zone] = match;
		hasTime = true;
		date = zone
			? new Date((raw as string).trim().replace(" ", "T").replace(/\//g, "-"))
			: new Date(Number(y), Number(m) - 1, Number(d), Number(h), Number(min));
	} else {
		date = parseDate(raw);
		// A YAML date arrives as a Date; only a real instant has a time on it.
		hasTime = raw instanceof Date && calendarDate(raw) === raw;
	}
	if (!date || isNaN(date.getTime())) return null;
	const clock = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
	return { date, hasTime, key: hasTime ? `${toISODate(date)}T${clock}` : toISODate(date) };
}

/** A date picked without a time keeps the time the old value had. */
export function keepTime(previous: unknown, next: unknown): unknown {
	if (typeof next !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(next)) return next;
	const clock = typeof previous === "string" ? previous.trim().match(DATE_TIME) : null;
	return clock ? `${next}${(previous as string).trim().slice((previous as string).trim().search(/[T ]/))}` : next;
}

export function fireTime(moment: Moment, rule: ReminderRule, defaultTime: string): Date {
	const fire = new Date(moment.date);
	if (!moment.hasTime) {
		const match = defaultTime.match(/^([01]?\d|2[0-3]):([0-5]\d)$/);
		fire.setHours(match ? Number(match[1]) : 9, match ? Number(match[2]) : 0, 0, 0);
	}
	// Days move on the calendar, so 09:00 stays 09:00 across a clock change.
	// Hours and minutes are real elapsed time.
	if (rule.unit === "days") fire.setDate(fire.getDate() - rule.amount);
	else fire.setTime(fire.getTime() - rule.amount * (rule.unit === "hours" ? 3600e3 : 60e3));
	return fire;
}

function isDone(schema: DatabaseSchema, frontmatter: Record<string, unknown>): boolean {
	const trigger = schema.recurrence?.trigger;
	return schema.properties.some((prop: PropertyDef) => {
		if (prop.type === "status") return prop.statusStages?.[asText(frontmatter[prop.id])] === "done";
		return prop.id === trigger && coerce(prop, frontmatter[prop.id]) === true;
	});
}

/** Every reminder in the vault that could still matter: not off, not done. */
export function collectReminders(app: App, store: DatabaseStore, defaultTime: string): Reminder[] {
	const found: Reminder[] = [];
	for (const schema of store.all()) {
		const dates = schema.properties
			.filter((prop) => prop.type === "date")
			.map((prop) => ({ prop, fallback: parseReminder(prop.reminder), key: reminderKeyFor(prop.id) }));
		if (dates.length === 0) continue;

		for (const file of store.folderFiles(schema.folder)) {
			const frontmatter: Record<string, unknown> | undefined =
				app.metadataCache.getFileCache(file)?.frontmatter;
			if (!frontmatter) continue;
			for (const { prop, fallback, key } of dates) {
				const rule = parseReminder(frontmatter[key]) ?? fallback;
				if (!rule || rule === "off") continue;
				const moment = parseMoment(frontmatter[prop.id]);
				if (!moment) continue;
				// A nested database owns its rows; the outer one skips them.
				if (store.schemaForPath(file.path)?.folder !== schema.folder) continue;
				if (isDone(schema, frontmatter)) continue;
				found.push({
					key: `${file.path}|${prop.id}|${moment.key}`,
					path: file.path,
					rowName: file.basename,
					databaseName: schema.name,
					propertyName: prop.name,
					due: moment.date,
					hasTime: moment.hasTime,
					fireAt: fireTime(moment, rule, defaultTime),
				});
			}
		}
	}
	return found;
}

/**
 * Which reminders to show now, and the record to keep afterwards.
 *
 * `changed` is false on an idle scan, so nothing is written for it.
 */
export function takeDue(
	reminders: Reminder[],
	state: ReminderState,
	now: Date
): { due: Reminder[]; state: ReminderState; changed: boolean } {
	const time = now.getTime();
	const next: ReminderState = { shown: { ...state.shown }, snoozed: { ...state.snoozed } };
	let changed = false;
	for (const record of [next.shown, next.snoozed]) {
		for (const [key, when] of Object.entries(record)) {
			if (when >= time - MISSED_WINDOW) continue;
			delete record[key];
			changed = true;
		}
	}

	const due: Reminder[] = [];
	for (const reminder of reminders) {
		const until = next.snoozed[reminder.key];
		if (until !== undefined) {
			if (until > time) continue;
			delete next.snoozed[reminder.key];
		} else {
			const fire = reminder.fireAt.getTime();
			if (fire > time || fire < time - MISSED_WINDOW || reminder.key in next.shown) continue;
		}
		next.shown[reminder.key] = time;
		due.push(reminder);
		changed = true;
	}
	return { due, state: next, changed };
}

/** Follow a renamed row, so its reminders are not taken for new ones. */
export function renameReminders(state: ReminderState, from: string, to: string): boolean {
	let changed = false;
	for (const record of [state.shown, state.snoozed]) {
		for (const key of Object.keys(record)) {
			if (!key.startsWith(`${from}|`)) continue;
			record[`${to}${key.slice(from.length)}`] = record[key];
			delete record[key];
			changed = true;
		}
	}
	return changed;
}

/** What has passed, and what is due or reminds within the next seven days. */
export function upcoming(reminders: Reminder[], now: Date): { overdue: Reminder[]; soon: Reminder[] } {
	const horizon = new Date(now);
	horizon.setDate(horizon.getDate() + 7);
	const overdue: Reminder[] = [];
	const soon: Reminder[] = [];
	for (const reminder of [...reminders].sort((a, b) => a.due.getTime() - b.due.getTime())) {
		// A day without a time is not overdue until the day is over.
		const end = new Date(reminder.due);
		if (!reminder.hasTime) end.setDate(end.getDate() + 1);
		if (end.getTime() <= now.getTime()) overdue.push(reminder);
		else if (reminder.fireAt.getTime() <= horizon.getTime()) soon.push(reminder);
	}
	return { overdue, soon };
}
