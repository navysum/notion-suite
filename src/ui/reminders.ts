import { App, Modal, Notice, Plugin, Setting } from "obsidian";
import { DatabaseStore } from "../db/store";
import {
	collectReminders,
	emptyState,
	formatReminder,
	parseMoment,
	parseReminder,
	Reminder,
	ReminderState,
	ReminderUnit,
	reminderClash,
	reminderKeyFor,
	renameReminders,
	takeDue,
	upcoming,
} from "../db/reminder";
import { DatabaseSchema, PropertyDef } from "../types";
import { formatDate, toISODate } from "../utils/dates";
import { runDetached } from "../utils/async";
import { choose } from "./confirmModal";

/**
 * Showing reminders while Obsidian is open.
 *
 * What has been shown is kept in this device's local storage, not in the
 * plugin's data.json: that file holds every database definition, may be synced,
 * and saving it from a timer would overwrite another device's changes.
 */

const STORAGE_KEY = "notion-suite-reminders";
/** How many rows a grouped notice names before it only counts them. */
const LISTED = 8;

export interface ReminderSettings {
	reminderTime: string;
	systemNotifications: boolean;
}

function when(reminder: Reminder): string {
	const day = formatDate(toISODate(reminder.due));
	if (!reminder.hasTime) return day;
	return `${day} ${String(reminder.due.getHours()).padStart(2, "0")}:${String(reminder.due.getMinutes()).padStart(2, "0")}`;
}

const describe = (reminder: Reminder): string =>
	`${reminder.propertyName}: ${when(reminder)} · ${reminder.databaseName}`;

export class Reminders {
	constructor(
		private app: App,
		private store: DatabaseStore,
		private settings: () => ReminderSettings,
		private clock: () => Date = () => new Date()
	) {}

	/** Show whatever has come due since the last look. Cheap when nothing has. */
	check(): void {
		const now = this.clock();
		const { due, state, changed } = takeDue(this.collect(), this.load(), now);
		if (changed) this.save(state);
		if (due.length > 0) this.show(due);
	}

	rename(from: string, to: string): void {
		const state = this.load();
		if (renameReminders(state, from, to)) this.save(state);
	}

	showUpcoming(): void {
		new UpcomingModal(this.app, upcoming(this.collect(), this.clock())).open();
	}

	private collect(): Reminder[] {
		return collectReminders(this.app, this.store, this.settings().reminderTime);
	}

	private load(): ReminderState {
		const stored = this.app.loadLocalStorage(STORAGE_KEY) as Partial<ReminderState> | null;
		return { ...emptyState(), ...stored };
	}

	private save(state: ReminderState): void {
		this.app.saveLocalStorage(STORAGE_KEY, state);
	}

	private show(due: Reminder[]): void {
		const single = due.length === 1;
		const title = single ? due[0].rowName : `${due.length} reminders`;
		// Stays until clicked: a reminder that fades while you are away is no reminder.
		const notice = new Notice("", 0);
		const box = notice.messageEl.createDiv({ cls: "nfo-reminder" });
		box.createDiv({ cls: "nfo-reminder-title", text: title });

		if (single) {
			box.createDiv({ text: describe(due[0]) });
		} else {
			for (const reminder of due.slice(0, LISTED)) {
				const line = box.createEl("button", {
					cls: "nfo-reminder-line",
					text: `${reminder.rowName} · ${when(reminder)}`,
				});
				line.addEventListener("click", () => openRow(this.app, reminder.path));
			}
			if (due.length > LISTED) box.createDiv({ text: `and ${due.length - LISTED} more` });
		}

		const actions = box.createDiv({ cls: "nfo-reminder-actions" });
		const open = actions.createEl("button", { text: single ? "Open" : "Show upcoming" });
		open.addEventListener("click", () => {
			if (single) openRow(this.app, due[0].path);
			else this.showUpcoming();
		});
		const snooze = actions.createEl("button", { text: single ? "Snooze" : "Snooze all" });
		snooze.addEventListener("click", () => {
			runDetached("snooze that reminder", () => this.snooze(due, title));
		});

		this.notifySystem(title, single ? describe(due[0]) : due.map((r) => r.rowName).join(", "), due);
	}

	private async snooze(due: Reminder[], title: string): Promise<void> {
		const choice = await choose(this.app, {
			title: "Snooze until",
			body: title,
			choices: [
				{ id: "10", label: "10 minutes" },
				{ id: "60", label: "1 hour" },
				{ id: "tomorrow", label: "Tomorrow", cta: true },
			],
		});
		if (!choice) return;
		const until = this.clock();
		if (choice === "tomorrow") {
			const [hours, minutes] = this.settings().reminderTime.split(":").map(Number);
			until.setDate(until.getDate() + 1);
			until.setHours(Number.isFinite(hours) ? hours : 9, minutes || 0, 0, 0);
		} else {
			until.setTime(until.getTime() + Number(choice) * 60e3);
		}
		const state = this.load();
		for (const reminder of due) state.snoozed[reminder.key] = until.getTime();
		this.save(state);
	}

	private notifySystem(title: string, body: string, due: Reminder[]): void {
		if (!this.settings().systemNotifications) return;
		if (typeof Notification === "undefined" || Notification.permission !== "granted") return;
		try {
			const notification = new Notification(title, { body });
			notification.onclick = () => {
				window.focus();
				if (due.length === 1) openRow(this.app, due[0].path);
				else this.showUpcoming();
			};
		} catch (error) {
			// Android refuses the constructor; the in-app notice is already up.
			console.warn("Notion Suite: no system notification", error);
		}
	}
}

function openRow(app: App, path: string): void {
	void app.workspace.openLinkText(path, "");
}

class UpcomingModal extends Modal {
	constructor(
		app: App,
		private groups: { overdue: Reminder[]; soon: Reminder[] }
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass("nfo-modal");
		contentEl.createEl("h2", { text: "Upcoming reminders" });
		const { overdue, soon } = this.groups;
		if (overdue.length === 0 && soon.length === 0) {
			contentEl.createEl("p", { text: "Nothing overdue, and nothing due in the next seven days." });
		}
		this.section("Overdue", overdue);
		this.section("Next 7 days", soon);
	}

	private section(title: string, reminders: Reminder[]): void {
		if (reminders.length === 0) return;
		this.contentEl.createEl("h3", { text: title });
		for (const reminder of reminders) {
			const item = this.contentEl.createEl("button", { cls: "nfo-upcoming-item" });
			item.createSpan({ cls: "nfo-upcoming-name", text: reminder.rowName });
			item.createSpan({ cls: "nfo-upcoming-when", text: describe(reminder) });
			item.addEventListener("click", () => {
				this.close();
				openRow(this.app, reminder.path);
			});
		}
	}
}

/**
 * The control for a reminder rule, reporting the same words that are stored.
 * `none` names the empty choice; a property has no use for a separate "off".
 */
export function reminderFields(
	parent: HTMLElement,
	value: string,
	onChange: (value: string) => void,
	none: string,
	withOff = true
): void {
	const rule = parseReminder(value);
	const field = parent.createDiv({ cls: "nfo-reminder-field" });
	field.createSpan({ text: "Reminder" });
	const amount = field.createEl("input", { type: "number", attr: { min: "1", "aria-label": "How long before" } });
	const kind = field.createEl("select", { cls: "dropdown nfo-reminder-kind", attr: { "aria-label": "Reminder" } });

	const choices: [string, string][] = [
		["", none],
		...(withOff ? ([["off", "Off"]] as [string, string][]) : []),
		["at", "At the time"],
		["minutes", "Minutes before"],
		["hours", "Hours before"],
		["days", "Days before"],
	];
	for (const [id, label] of choices) kind.createEl("option", { text: label, attr: { value: id } });

	kind.value = !rule ? "" : rule === "off" ? "off" : rule.amount === 0 ? "at" : rule.unit;
	amount.value = String(rule && rule !== "off" && rule.amount > 0 ? rule.amount : 1);
	const counted = () => ["minutes", "hours", "days"].includes(kind.value);
	const report = () => {
		amount.toggleClass("nfo-hidden", !counted());
		if (!counted()) return onChange(kind.value === "at" ? "at time" : kind.value);
		const count = Math.min(9999, Math.max(1, Math.round(Number(amount.value)) || 1));
		onChange(formatReminder({ amount: count, unit: kind.value as ReminderUnit }));
	};
	amount.toggleClass("nfo-hidden", !counted());
	kind.addEventListener("change", report);
	amount.addEventListener("input", report);
}

/** One row's date, its time of day, and whether it has a reminder of its own. */
export class ReminderModal extends Modal {
	constructor(
		app: App,
		private store: DatabaseStore,
		private schema: DatabaseSchema,
		private path: string,
		private propertyId: string,
		private onDone: () => void
	) {
		super(app);
	}

	onOpen(): void {
		this.draw();
	}

	private draw(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass("nfo-modal");
		contentEl.createEl("h2", { text: "Reminder for this row" });

		const dates = this.schema.properties.filter((p: PropertyDef) => p.type === "date");
		const prop = dates.find((p) => p.id === this.propertyId) ?? dates[0];
		const file = this.store.getFile(this.path);
		if (!prop || !file) {
			contentEl.createEl("p", { text: "This needs a row with a date property." });
			return;
		}

		if (dates.length > 1) {
			const pick = contentEl.createEl("select", { cls: "dropdown", attr: { "aria-label": "Date property" } });
			for (const each of dates) pick.createEl("option", { text: each.name, attr: { value: each.id } });
			pick.value = prop.id;
			pick.addEventListener("change", () => {
				this.propertyId = pick.value;
				this.draw();
			});
		}

		const frontmatter = (this.app.metadataCache.getFileCache(file)?.frontmatter ?? {}) as Record<
			string,
			unknown
		>;
		const moment = parseMoment(frontmatter[prop.id]);
		const line = contentEl.createDiv({ cls: "nfo-reminder-field" });
		line.createSpan({ text: prop.name });
		const date = line.createEl("input", { type: "date", attr: { "aria-label": "Date" } });
		const time = line.createEl("input", { type: "time", attr: { "aria-label": "Time of day, optional" } });
		date.value = moment ? toISODate(moment.date) : "";
		time.value = moment?.hasTime ? moment.key.slice(11) : "";
		const before = `${date.value} ${time.value}`;

		const own = parseReminder(frontmatter[reminderKeyFor(prop.id)]);
		let reminder = own ? formatReminder(own) : "";
		const fallback = parseReminder(prop.reminder);
		reminderFields(
			contentEl,
			reminder,
			(value) => (reminder = value),
			`Same as the property (${fallback ? formatReminder(fallback) : "none"})`
		);

		new Setting(contentEl)
			.addButton((button) => button.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((button) =>
				button
					.setButtonText("Save")
					.setCta()
					.onClick(() => {
						if (time.value && !date.value) {
							new Notice("Pick a date for that time.");
							return;
						}
						const clash = reminderClash(this.schema, prop.id);
						if (clash && reminder !== (own ? formatReminder(own) : "")) {
							new Notice(clash);
							return;
						}
						runDetached("save that reminder", async () => {
							// Only what was touched is rewritten, so a zoned time survives.
							if (`${date.value} ${time.value}` !== before) {
								const next = time.value ? `${date.value}T${time.value}` : date.value || null;
								await this.store.setValue(this.schema, this.path, prop.id, next, false);
							}
							if (reminder !== (own ? formatReminder(own) : "")) {
								await this.store.setReminder(this.path, prop.id, reminder);
							}
							this.close();
							this.onDone();
						});
					})
			);
	}
}

/** The commands, the timer and the listeners, all cleaned up with the plugin. */
export function registerReminders(
	plugin: Plugin,
	store: DatabaseStore,
	settings: () => ReminderSettings
): void {
	const app = plugin.app;
	const reminders = new Reminders(app, store, settings);
	app.workspace.onLayoutReady(() => reminders.check());
	plugin.registerInterval(window.setInterval(() => reminders.check(), 30_000));
	plugin.registerEvent(app.vault.on("rename", (file, oldPath) => reminders.rename(oldPath, file.path)));

	plugin.addCommand({
		id: "upcoming-reminders",
		name: "Show upcoming reminders",
		callback: () => reminders.showUpcoming(),
	});
	plugin.addCommand({
		id: "row-reminder",
		name: "Set a reminder for this row",
		checkCallback: (checking) => {
			const file = app.workspace.getActiveFile();
			const schema = file && store.schemaForPath(file.path);
			const prop = schema?.properties.find((p) => p.type === "date");
			if (!file || !schema || !prop) return false;
			if (!checking) {
				new ReminderModal(app, store, schema, file.path, prop.id, () => undefined).open();
			}
			return true;
		},
	});
}
