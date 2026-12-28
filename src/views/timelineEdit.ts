/** Moving and resizing timeline bars, and the "Blocked by" links between them. */
import { setIcon } from "obsidian";
import { DatabaseRow, PropertyDef, ViewConfig } from "../types";
import { runWrite, ViewContext } from "./context";
import { findProperty } from "../db/query";
import { makeId } from "../db/store";
import {
	blockerGraph,
	conflicts,
	endsAt,
	moveSpan,
	planShift,
	readStamp,
	shiftValue,
	Span,
} from "../db/dependencies";
import { DragPoint, enableTouchDrag } from "../utils/drag";
import { Choice, choiceButton, saveViewSetting } from "./viewSetting";
import { SurfaceState } from "./viewState";

export interface Dates {
	start: PropertyDef;
	end: PropertyDef | undefined;
}

/** A date the plugin works out for itself cannot be dragged. */
export function writable(prop: PropertyDef): boolean {
	return !["created", "updated", "formula", "rollup"].includes(prop.type);
}

/** The value as written in the note, so a time of day survives a move. */
function rawDate(ctx: ViewContext, row: DatabaseRow, prop: PropertyDef): unknown {
	if (!writable(prop)) return row.values[prop.id];
	return ctx.store.rawValue(row.path, prop.id) ?? row.values[prop.id];
}

function spanOf(ctx: ViewContext, row: DatabaseRow, dates: Dates): Span | null {
	const start = readStamp(rawDate(ctx, row, dates.start));
	if (!start) return null;
	const end = dates.end ? readStamp(rawDate(ctx, row, dates.end)) : null;
	return { start, end: end && end.day >= start.day ? end : start };
}

/** The property the view reads blockers from, when it is one that can be. */
function blockerProperty(ctx: ViewContext, view: ViewConfig): PropertyDef | undefined {
	const prop = view.blockedBy ? findProperty(ctx.schema, view.blockedBy) : undefined;
	return prop && isSelfRelation(ctx, prop) ? prop : undefined;
}

function isSelfRelation(ctx: ViewContext, prop: PropertyDef): boolean {
	return prop.type === "relation" && prop.relationDatabaseId === ctx.schema.id;
}

export interface Link {
	from: string;
	to: string;
	blocker: string;
	conflict: boolean;
}

/** Every blocker and the row it blocks, across the whole database. */
export function dependencyLinks(ctx: ViewContext, view: ViewConfig, dates: Dates): Link[] {
	const prop = blockerProperty(ctx, view);
	if (!prop) return [];
	const rows = ctx.store.rows(ctx.schema);
	const byPath = new Map(rows.map((row) => [row.path, row]));
	const links: Link[] = [];
	for (const [from, dependents] of blockerGraph(rows, prop.id)) {
		const blocker = byPath.get(from)!;
		const ends = spanOf(ctx, blocker, dates);
		for (const to of dependents) {
			const own = spanOf(ctx, byPath.get(to)!, dates);
			links.push({ from, to, blocker: blocker.name, conflict: !!ends && !!own && conflicts(own, ends) });
		}
	}
	return links;
}

/**
 * Move a row's start and end by whole days, and, when the view asks for it,
 * push back whatever a later end now overlaps. Writes go through `setValue`.
 */
function moveRow(
	ctx: ViewContext,
	view: ViewConfig,
	row: DatabaseRow,
	dates: Dates,
	startDays: number,
	endDays: number
): void {
	const span = spanOf(ctx, row, dates);
	if (!span || (!startDays && !endDays)) return;

	const writes: Array<[string, string, string]> = [];
	const add = (target: DatabaseRow, prop: PropertyDef | undefined, days: number) => {
		if (!prop || !days || !writable(prop)) return;
		if (writes.some(([path, id]) => path === target.path && id === prop.id)) return;
		const value = shiftValue(rawDate(ctx, target, prop), days);
		if (value !== null) writes.push([target.path, prop.id, value]);
	};
	add(row, dates.start, startDays);
	add(row, dates.end, endDays);

	const blocked = view.shiftDependents ? blockerProperty(ctx, view) : undefined;
	const after = moveSpan(span, startDays, dates.end ? endDays : startDays);
	if (blocked && endsAt(after) > endsAt(span)) {
		const rows = ctx.store.rows(ctx.schema);
		const byPath = new Map(rows.map((each) => [each.path, each]));
		const plan = planShift(
			blockerGraph(rows, blocked.id),
			(path) => spanOf(ctx, byPath.get(path)!, dates),
			row.path,
			after
		);
		for (const [path, days] of plan) {
			const target = byPath.get(path)!;
			add(target, dates.start, days);
			add(target, dates.end, days);
		}
	}

	runWrite(
		ctx,
		"move that bar",
		(async () => {
			for (const [path, id, value] of writes) await ctx.store.setValue(ctx.schema, path, id, value);
		})()
	);
}

export interface EditableBar {
	bar: HTMLElement;
	row: DatabaseRow;
	dates: Dates;
	/** Whole days the bar covers beyond its first, or null when it has no end. */
	length: number | null;
	pxPerDay: number;
	/** Whether each end is inside the window, and so has a handle. */
	handles: { start: boolean; end: boolean };
}

/**
 * Let a bar be dragged, resized from either end, or moved with the arrow keys
 * (Shift and an arrow moves only the end). Returns whether the last press on it
 * turned into a drag, so the click that follows does not also open the row.
 */
export function makeEditable(
	ctx: ViewContext,
	view: ViewConfig,
	state: SurfaceState,
	{ bar, row, dates, length, pxPerDay, handles }: EditableBar
): () => boolean {
	let dragged = false;
	const resizable = length !== null && !!dates.end && writable(dates.end);
	const bounded = (days: number, mode: "move" | "start" | "end") =>
		mode === "start" ? Math.min(days, length ?? 0) : mode === "end" ? Math.max(days, -(length ?? 0)) : days;
	const commit = (days: number, mode: "move" | "start" | "end") => {
		const by = bounded(days, mode);
		moveRow(ctx, view, row, dates, mode === "end" ? 0 : by, mode === "start" ? 0 : by);
	};

	const attach = (element: HTMLElement, mode: "move" | "start" | "end") => {
		let origin: DragPoint = { x: 0, y: 0 };
		const left = parseFloat(bar.style.left);
		const width = parseFloat(bar.style.width);
		const days = (at: DragPoint) => bounded(Math.round((at.x - origin.x) / pxPerDay), mode);
		const preview = (by: number) => {
			const px = by * pxPerDay;
			bar.style.left = `${left + (mode === "end" ? 0 : px)}px`;
			bar.style.width = `${Math.max(8, width + (mode === "end" ? px : mode === "start" ? -px : 0))}px`;
		};
		element.addEventListener("pointerdown", (evt) => {
			dragged = false;
			// A handle's drag is its own, not also a move of the whole bar.
			if (mode !== "move") evt.stopPropagation();
		});
		enableTouchDrag(
			element,
			{
				onStart: (at) => {
					origin = at;
					dragged = true;
				},
				onMove: (_over, at) => preview(days(at)),
				onDrop: (_over, at) => commit(days(at), mode),
				onEnd: () => preview(0),
			},
			{ mouse: true }
		);
	};

	attach(bar, "move");
	if (resizable) {
		if (handles.start) attach(bar.createSpan({ cls: "nfo-timeline-resize-start" }), "start");
		if (handles.end) attach(bar.createSpan({ cls: "nfo-timeline-resize-end" }), "end");
	}

	bar.addClass("nfo-timeline-editable");
	bar.addEventListener("keydown", (evt) => {
		const step = evt.key === "ArrowLeft" ? -1 : evt.key === "ArrowRight" ? 1 : 0;
		if (!step || (evt.shiftKey && !resizable)) return;
		evt.preventDefault();
		state.focusBar = row.path;
		commit(step, evt.shiftKey ? "end" : "move");
	});
	return () => dragged;
}

const SVG = "http://www.w3.org/2000/svg";

export interface BarBox {
	left: number;
	right: number;
	index: number;
}

/** Elbow arrows from the end of each blocker to the start of what it blocks. */
export function drawArrows(
	body: HTMLElement,
	links: Link[],
	boxes: Map<string, BarBox>,
	width: number,
	rowHeight: number
): void {
	const shown = links.filter((link) => boxes.has(link.from) && boxes.has(link.to));
	if (shown.length === 0) return;
	const doc = body.ownerDocument;
	const svg = doc.createElementNS(SVG, "svg");
	svg.setAttribute("class", "nfo-dep-layer");
	svg.setAttribute("width", String(width));
	svg.setAttribute("height", String(rowHeight * body.querySelectorAll(".nfo-timeline-track").length));
	svg.setAttribute("aria-hidden", "true");
	for (const link of shown) {
		const from = boxes.get(link.from)!;
		const to = boxes.get(link.to)!;
		const [x1, x2] = [from.right, to.left];
		const [y1, y2] = [from, to].map((box) => box.index * rowHeight + rowHeight / 2);
		// Between the two rows, so a backwards arrow does not run through a bar.
		const between = y1 + (y2 > y1 ? rowHeight : -rowHeight) / 2;
		const line =
			x2 - x1 >= 12
				? `M ${x1} ${y1} H ${x1 + 6} V ${y2} H ${x2}`
				: `M ${x1} ${y1} H ${x1 + 6} V ${between} H ${x2 - 6} V ${y2} H ${x2}`;
		const path = doc.createElementNS(SVG, "path");
		path.setAttribute("class", link.conflict ? "nfo-dep-arrow nfo-dep-conflict" : "nfo-dep-arrow");
		path.setAttribute("d", `${line} m -5 -4 l 5 4 l -5 4`);
		path.setAttribute("data-from", link.from);
		path.setAttribute("data-to", link.to);
		svg.appendChild(path);
	}
	body.appendChild(svg);
}

/** The toolbar control for the dependency settings. */
export function dependencyControls(nav: HTMLElement, ctx: ViewContext, view: ViewConfig): void {
	const current = blockerProperty(ctx, view);
	const use = (id: string | undefined) =>
		saveViewSetting(ctx, view, "blocked_by", id ?? "", { blockedBy: id });
	const relations = ctx.schema.properties.filter((p) => isSelfRelation(ctx, p));
	const choices: Choice[] = [
		{ title: "No dependencies", checked: !view.blockedBy, pick: () => use(undefined) },
		...relations.map((prop) => ({
			title: prop.name,
			checked: prop.id === current?.id,
			pick: () => use(prop.id),
		})),
		{ title: "Add a blocker property", pick: () => addBlockedBy(ctx, use) },
		{
			title: "Shift dependents when a blocker moves later",
			checked: !!view.shiftDependents,
			pick: () => {
				const on = !view.shiftDependents;
				saveViewSetting(ctx, view, "shift", String(on), { shiftDependents: on || undefined });
			},
		},
	];
	const button = choiceButton(nav, "Dependencies", choices);
	button.addClass("nfo-timeline-deps");
	setIcon(button.createSpan(), "git-branch");
}

/** Says what to choose when the setting names something that cannot be a blocker. */
export function dependencyProblem(host: HTMLElement, ctx: ViewContext, view: ViewConfig): void {
	if (!view.blockedBy || blockerProperty(ctx, view)) return;
	const box = host.createDiv({ cls: "nfo-view-needs" });
	box.createDiv({
		text: `“${view.blockedBy}” cannot be used for dependencies. Choose a relation property that points at this database.`,
	});
	const use = (id: string) => saveViewSetting(ctx, view, "blocked_by", id, { blockedBy: id });
	for (const prop of ctx.schema.properties.filter((p) => isSelfRelation(ctx, p))) {
		box.createEl("button", { text: `Use ${prop.name}` }).addEventListener("click", () => use(prop.id));
	}
	box
		.createEl("button", { text: "Add a blocker property" })
		.addEventListener("click", () => addBlockedBy(ctx, use));
}

function addBlockedBy(ctx: ViewContext, use: (id: string) => void): void {
	const taken = ctx.schema.properties.some((p) => p.id === "blocked_by");
	const id = taken ? makeId("blocked_by") : "blocked_by";
	runWrite(
		ctx,
		"add that property",
		ctx.store
			.addProperty(ctx.schema.id, {
				id,
				name: "Blocked by",
				type: "relation",
				relationDatabaseId: ctx.schema.id,
			})
			.then(() => use(id))
	);
}
