/**
 * Conditional colouring, shared by every view.
 *
 * Which rows a rule matches is decided by the same filter evaluation a view's
 * `filter:` uses, so the two can never disagree about what a condition means.
 */
import { ColorRule, DatabaseRow, DatabaseSchema, FilterNode, OPTION_COLORS, ViewConfig, isFilterGroup } from "../types";
import { applyFilter, findProperty } from "../db/query";
import { conditionText } from "./config";

/** The key a rule aimed at the name column is filed under. */
const NAME = "name";

export interface RowColors {
	row?: ColorRule;
	/** By property id, or `name`. */
	cell: Map<string, ColorRule>;
}

/** A property's id, `name` for the title, or undefined for one that does not exist. */
function resolve(schema: DatabaseSchema, key: string): string | undefined {
	return key.trim().toLowerCase() === NAME ? NAME : findProperty(schema, key)?.id;
}

function conditionProps(node: FilterNode): string[] {
	return isFilterGroup(node) ? node.rules.flatMap(conditionProps) : [node.property];
}

/** The first matching rule wins: one for the row, and one for each cell. */
export function rowColors(schema: DatabaseSchema, view: ViewConfig, row: DatabaseRow): RowColors {
	const out: RowColors = { cell: new Map() };
	for (const rule of view.colorRules ?? []) {
		// Saved views are plain JSON, so nothing about their shape is promised.
		if (!rule?.filter?.rules?.length || !OPTION_COLORS.includes(rule.color)) continue;
		// A filter lets an unknown property through, which here would colour every row.
		if (conditionProps(rule.filter).some((key) => !resolve(schema, key))) continue;
		const target = rule.property ? resolve(schema, rule.property) : "";
		if (target === undefined || (target ? out.cell.has(target) : out.row)) continue;
		if (applyFilter(schema, [row], rule.filter).length === 0) continue;
		if (target) out.cell.set(target, rule);
		else out.row = rule;
	}
	return out;
}

export function paint(el: HTMLElement, rule: ColorRule | undefined): void {
	if (!rule) return;
	el.removeClass(...OPTION_COLORS.map((color) => `nfo-rule-${color}`));
	el.addClass("nfo-rule", `nfo-rule-${rule.color}`);
}

/**
 * Say in words why something is coloured, when the values the rule reads are
 * not on screen. Colour must never be the only way to learn it.
 */
export function ruleNote(
	host: HTMLElement,
	schema: DatabaseSchema,
	applied: (ColorRule | undefined)[],
	shown: Set<string>
): void {
	const notes = new Set<string>();
	for (const rule of applied) {
		if (!rule) continue;
		const hidden = conditionProps(rule.filter).some((key) => {
			const id = resolve(schema, key);
			return id !== NAME && !shown.has(id as string);
		});
		if (hidden) notes.add(conditionText(rule.filter));
	}
	for (const text of notes) {
		host.createSpan({ cls: "nfo-rule-note", text }).setAttribute("title", text);
	}
}

/** Record which property the elements just added to `meta` are showing. */
export function markProp(meta: HTMLElement, propertyId: string): void {
	for (const el of Array.from(meta.children)) {
		if (!el.hasAttribute("data-nfo-prop")) el.setAttribute("data-nfo-prop", propertyId);
	}
}

export interface ColoredParts {
	/** Takes the row colour. */
	item: HTMLElement;
	/** Takes a rule aimed at the name. */
	title: HTMLElement;
	/** Holds property values tagged by `markProp`; the note goes here. */
	meta?: HTMLElement;
	/** Properties visible some other way, such as a board column or a date's place. */
	shown?: (string | undefined)[];
}

/** Colour one card, list line, calendar chip or timeline entry. */
export function colorItem(
	schema: DatabaseSchema,
	view: ViewConfig,
	row: DatabaseRow,
	{ item, title, meta, shown = [] }: ColoredParts
): RowColors {
	const colors = rowColors(schema, view, row);
	const visible = new Set(shown.filter((id): id is string => !!id));
	const applied = [colors.row, colors.cell.get(NAME)];
	paint(item, colors.row);
	paint(title, colors.cell.get(NAME));
	for (const el of Array.from(meta?.children ?? [])) {
		const id = el.getAttribute("data-nfo-prop");
		if (!id) continue;
		visible.add(id);
		const rule = colors.cell.get(id);
		paint(el as HTMLElement, rule);
		applied.push(rule);
	}
	ruleNote(meta ?? item, schema, applied, visible);
	return colors;
}
