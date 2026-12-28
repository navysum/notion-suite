import { setIcon } from "obsidian";
import { DatabaseRow, PropertyDef, ViewConfig } from "../types";
import { ViewContext, openRow, rowContextMenu } from "./context";
import { addMonths, calendarGrid, monthTitle, parseDate, sameDay, toISODate, WEEKDAY_LABELS } from "../utils/dates";
import { findProperty } from "../db/query";
import { autoColor } from "../utils/dom";
import { asText } from "../utils/text";
import { SurfaceState } from "./viewState";
import { runDetached } from "../utils/async";
import { colorItem } from "./ruleColors";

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
	// The month lives on the surface state, which the renderer resolves once
	// against an element that outlives the render. Keying it on anything drawn
	// here would throw it away on the very refresh it has to survive.
	const current = state.calendarMonth ?? new Date();
	state.calendarMonth = current;

	const nav = host.createDiv({ cls: "nfo-calendar-nav" });
	const prev = nav.createDiv({ cls: "nfo-calendar-nav-btn" });
	setIcon(prev, "chevron-left");
	nav.createDiv({ cls: "nfo-calendar-title", text: monthTitle(current) });
	const next = nav.createDiv({ cls: "nfo-calendar-nav-btn" });
	setIcon(next, "chevron-right");
	const todayBtn = nav.createDiv({ cls: "nfo-calendar-today", text: "Today" });

	prev.addEventListener("click", () => {
		state.calendarMonth = addMonths(current, -1);
		ctx.refresh();
	});
	next.addEventListener("click", () => {
		state.calendarMonth = addMonths(current, 1);
		ctx.refresh();
	});
	todayBtn.addEventListener("click", () => {
		state.calendarMonth = new Date();
		ctx.refresh();
	});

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

	for (const day of calendarGrid(current)) {
		const cell = grid.createDiv({ cls: "nfo-calendar-cell" });
		if (day.getMonth() !== current.getMonth()) cell.addClass("nfo-calendar-outside");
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

		for (const row of byDay.get(toISODate(day)) ?? []) {
			const chip = cell.createDiv({ cls: "nfo-calendar-event", text: row.name });
			if (colorProp) {
				const value = row.values[colorProp.id];
				if (value) {
					const option = ctx.store.optionFor(colorProp, asText(value));
					chip.addClass(`nfo-color-${option?.color ?? autoColor(asText(value))}`);
				}
			}
			colorItem(ctx.schema, view, row, { item: chip, title: chip, shown: [dateProp.id] });
			chip.addEventListener("click", (evt) => openRow(ctx, row.path, evt));
			chip.addEventListener("contextmenu", (evt) => rowContextMenu(ctx, row.path, evt));
		}
	}
}
