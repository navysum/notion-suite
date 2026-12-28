import { setIcon } from "obsidian";
import { DatabaseRow, PropertyDef, ViewConfig } from "../types";
import { ViewContext, openRow, rowContextMenu, runWrite } from "./context";
import {
	addDays,
	addMonths,
	calendarGrid,
	monthTitle,
	parseDate,
	sameDay,
	toISODate,
	weekDays,
	weekTitle,
	WEEKDAY_LABELS,
} from "../utils/dates";
import { findProperty } from "../db/query";
import { readStamp, shiftValue } from "../db/dependencies";
import { autoColor, pressable } from "../utils/dom";
import { closestMatch, enableTouchDrag } from "../utils/drag";
import { asText } from "../utils/text";
import { SurfaceState } from "./viewState";
import { runDetached } from "../utils/async";
import { colorItem } from "./ruleColors";
import { rawDate, writable } from "./timelineEdit";

const CELL = ".nfo-calendar-cell";

/** `09:30` for a date written with a time of day, else nothing. */
function timeOf(value: unknown): { minute: number; text: string } | null {
	const minute = readStamp(value)?.minute;
	if (minute === null || minute === undefined) return null;
	const two = (n: number) => String(n).padStart(2, "0");
	return { minute, text: `${two(Math.floor(minute / 60))}:${two(minute % 60)}` };
}

/**
 * Move a row's date to the given day, keeping its time of day. Worked out from
 * what the note holds now, so two quick moves each land where they were sent.
 */
function moveToDay(ctx: ViewContext, row: DatabaseRow, dateProp: PropertyDef, day: string): Promise<unknown> {
	const target = readStamp(day);
	if (!target) return Promise.resolve();
	return ctx.store.changeValue(ctx.schema, row.path, dateProp.id, (held) => {
		const now = readStamp(held);
		return now ? (shiftValue(held, target.day - now.day) ?? held) : held;
	});
}

export function renderCalendar(
	container: HTMLElement,
	ctx: ViewContext,
	view: ViewConfig,
	rows: DatabaseRow[],
	properties: PropertyDef[],
	state: SurfaceState
): void {
	const dateKey =
		view.dateProperty ??
		view.groupBy ??
		properties.find((p) => ["date", "created", "updated"].includes(p.type))?.id;

	if (!dateKey) {
		container.createDiv({
			cls: "nfo-callout-error",
			text: "Calendar view needs a `date` property. Add one to the database, or set `date: <property>` on the view.",
		});
		return;
	}

	const dateProp = findProperty(ctx.schema, dateKey);
	if (!dateProp) {
		container.createDiv({
			cls: "nfo-callout-error",
			text: `Calendar view: no property named “${dateKey}” in this database.`,
		});
		return;
	}

	const host = container.createDiv({ cls: "nfo-calendar" });
	// The day lives on the surface state, which the renderer resolves once
	// against an element that outlives the render. Keying it on anything drawn
	// here would throw it away on the very refresh it has to survive.
	const current = state.calendarMonth ?? new Date();
	state.calendarMonth = current;
	const week = state.calendarWeek ?? view.timelineScale === "week";
	if (week) host.addClass("nfo-calendar-week");

	const nav = host.createDiv({ cls: "nfo-calendar-nav" });
	const prev = nav.createDiv({ cls: "nfo-calendar-nav-btn" });
	setIcon(prev, "chevron-left");
	prev.setAttribute("aria-label", week ? "Previous week" : "Previous month");
	nav.createDiv({ cls: "nfo-calendar-title", text: week ? weekTitle(current) : monthTitle(current) });
	const next = nav.createDiv({ cls: "nfo-calendar-nav-btn" });
	setIcon(next, "chevron-right");
	next.setAttribute("aria-label", week ? "Next week" : "Next month");
	const todayBtn = nav.createDiv({ cls: "nfo-calendar-today", text: "Today" });

	prev.addEventListener("click", () => {
		state.calendarMonth = week ? addDays(current, -7) : addMonths(current, -1);
		ctx.refresh();
	});
	next.addEventListener("click", () => {
		state.calendarMonth = week ? addDays(current, 7) : addMonths(current, 1);
		ctx.refresh();
	});
	todayBtn.addEventListener("click", () => {
		state.calendarMonth = new Date();
		ctx.refresh();
	});

	const modes = nav.createDiv({ cls: "nfo-calendar-modes", attr: { role: "group", "aria-label": "Calendar scale" } });
	for (const [label, weekly] of [["Month", false], ["Week", true]] as const) {
		const choice = modes.createDiv({ cls: "nfo-calendar-mode", text: label });
		pressable(choice);
		choice.setAttribute("aria-pressed", String(week === weekly));
		if (week === weekly) choice.addClass("is-active");
		choice.addEventListener("click", () => {
			state.calendarWeek = weekly;
			// A week of this month is the one that holds today, not the first.
			if (weekly && current.getMonth() === new Date().getMonth() && current.getFullYear() === new Date().getFullYear()) {
				state.calendarMonth = new Date();
			}
			ctx.refresh();
		});
	}

	const weekdays = host.createDiv({ cls: "nfo-calendar-weekdays" });
	for (const label of WEEKDAY_LABELS) weekdays.createDiv({ cls: "nfo-calendar-weekday", text: label });

	// Bucket rows by day once, rather than scanning all rows for each of 42 cells.
	const byDay = new Map<string, DatabaseRow[]>();
	for (const row of rows) {
		const date = parseDate(row.values[dateProp.id]);
		if (!date) continue;
		const key = toISODate(date);
		const bucket = byDay.get(key);
		if (bucket) bucket.push(row);
		else byDay.set(key, [row]);
	}

	const grid = host.createDiv({ cls: "nfo-calendar-grid" });
	const now = new Date();
	const colorProp = properties.find((p) => p.type === "select");
	const movable = writable(dateProp);

	const showDropTarget = (cell: HTMLElement | null) => {
		for (const el of Array.from(grid.querySelectorAll(".nfo-drop-active"))) el.removeClass("nfo-drop-active");
		cell?.addClass("nfo-drop-active");
	};

	for (const day of week ? weekDays(current) : calendarGrid(current)) {
		const cell = grid.createDiv({ cls: "nfo-calendar-cell" });
		cell.setAttribute("data-day", toISODate(day));
		if (!week && day.getMonth() !== current.getMonth()) cell.addClass("nfo-calendar-outside");
		if (sameDay(day, now)) cell.addClass("nfo-calendar-is-today");

		const header = cell.createDiv({ cls: "nfo-calendar-daynum", text: String(day.getDate()) });
		const addBtn = header.createSpan({ cls: "nfo-calendar-add" });
		setIcon(addBtn, "plus");
		addBtn.addEventListener("click", (evt) => {
			evt.stopPropagation();
			runDetached("add a row", async () => {
				const file = await ctx.store.createRow(ctx.schema, "Untitled", {
					[dateProp.id]: toISODate(day),
				});
				// Stay on the calendar, as everywhere else.
				if (file) await ctx.app.workspace.getLeaf(false).openFile(file);
				ctx.refresh();
			});
		});

		// Those with a time first, in order; the rest keep the order they came in.
		const entries = (byDay.get(toISODate(day)) ?? [])
			.map((row) => ({ row, time: timeOf(rawDate(ctx, row, dateProp)) }))
			.sort((a, b) => (a.time?.minute ?? Infinity) - (b.time?.minute ?? Infinity));
		for (const { row, time } of entries) {
			const chip = cell.createDiv({ cls: "nfo-calendar-event" });
			chip.setAttribute("data-path", row.path);
			if (week && time) chip.createSpan({ cls: "nfo-calendar-time", text: time.text });
			chip.createSpan({ text: row.name });
			if (colorProp) {
				const value = row.values[colorProp.id];
				if (value) {
					const option = ctx.store.optionFor(colorProp, asText(value));
					chip.addClass(`nfo-color-${option?.color ?? autoColor(asText(value))}`);
				}
			}
			colorItem(ctx.schema, view, row, { item: chip, title: chip, shown: [dateProp.id] });
			pressable(chip);
			let dragged = false;
			chip.addEventListener("pointerdown", () => (dragged = false));
			chip.addEventListener("click", (evt) => {
				// The press that ended a drag is not a click on the entry.
				if (dragged) return;
				openRow(ctx, row.path, evt);
			});
			chip.addEventListener("contextmenu", (evt) => rowContextMenu(ctx, row.path, evt));
			if (!movable) continue;

			const moveTo = (to: string, refocus = false) => {
				if (to === toISODate(parseDate(row.values[dateProp.id]) ?? day)) return;
				const work = moveToDay(ctx, row, dateProp, to);
				runWrite(ctx, "move that entry", work);
				if (!refocus) return;
				// The calendar is drawn again once the date is written; the keys carry on from there.
				void work.then(
					() => {
						for (const el of Array.from(container.querySelectorAll<HTMLElement>(".nfo-calendar-event"))) {
							if (el.getAttribute("data-path") === row.path) el.focus();
						}
					},
					() => undefined
				);
			};
			enableTouchDrag(
				chip,
				{
					onStart: () => (dragged = true),
					onMove: (over) => showDropTarget(closestMatch(over, CELL)),
					onDrop: (over) => {
						const to = closestMatch(over, CELL)?.getAttribute("data-day");
						if (to) moveTo(to);
					},
					onEnd: () => showDropTarget(null),
				},
				{ mouse: true }
			);
			chip.addEventListener("keydown", (evt) => {
				const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[evt.key];
				if (!by || evt.altKey || evt.ctrlKey || evt.metaKey || evt.shiftKey) return;
				evt.preventDefault();
				const at = parseDate(row.values[dateProp.id]);
				if (!at) return;
				moveTo(toISODate(addDays(at, by)), true);
			});
		}
	}
	if (!movable) {
		host.setAttribute("title", `${dateProp.name} is worked out by the plugin, so its entries cannot be moved.`);
	}
}
