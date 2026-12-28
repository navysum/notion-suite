import { Menu, Notice, setIcon } from "obsidian";
import { DatabaseRow, PropertyDef, ViewConfig } from "../types";
import { ViewContext, openRow, rowContextMenu } from "./context";
import { findProperty, groupRows, RowGroup } from "../db/query";
import { calculateColumn, calculationLabel, formatCalculation } from "../db/calculate";
import { formatValue, isEmpty } from "../db/value";
import { autoColor, pill, rowIcon } from "../utils/dom";
import { asText, asList } from "../utils/text";
import { createInlineRow, renderTemplatePicker } from "./table";
import { DEFAULT_ORDER_PROPERTY, positionFor, seedPositions, sortByOrder } from "../db/order";
import { confirm } from "../ui/confirmModal";
import { closestMatch, enableTouchDrag } from "../utils/drag";
import { colorItem, markProp } from "./ruleColors";

/**
 * Databases whose owner declined to set up manual ordering this session.
 * Kept in memory rather than saved: a refusal now should not be permanent.
 */
const declinedOrdering = new Set<string>();

/**
 * Kanban board. Cards are dragged between columns; dropping writes the new
 * group value straight into the note's frontmatter, so the board and the
 * markdown never disagree.
 */
export function renderBoard(
	container: HTMLElement,
	ctx: ViewContext,
	view: ViewConfig,
	rows: DatabaseRow[],
	properties: PropertyDef[]
): void {
	const groupKey = view.groupBy ?? firstGroupableProperty(ctx, properties);
	if (!groupKey) {
		container.createDiv({
			cls: "nfo-callout-error",
			text: "Board view needs a `group` property (a select, multi-select or checkbox).",
		});
		return;
	}

	const groupProp = findProperty(ctx.schema, groupKey);
	const groups = groupRows(ctx.schema, rows, groupKey, { dateBuckets: view.dateBuckets });
	const board = container.createDiv({ cls: "nfo-board" });
	const cardProperties = properties.filter((p) => p.id !== groupProp?.id);
	const collapsed = new Set(view.collapsedGroups ?? []);
	const limits = view.limits ?? {};

	for (const group of groups) {
		const column = board.createDiv({ cls: "nfo-board-column" });
		// The touch drag resolves its target from the DOM, since a finger has
		// no dataTransfer to carry the destination in.
		column.setAttribute("data-group-key", group.key);
		const isCollapsed = collapsed.has(group.key);
		if (isCollapsed) column.addClass("nfo-board-collapsed");

		const header = column.createDiv({ cls: "nfo-board-header" });

		const twisty = header.createSpan({ cls: "nfo-board-twisty" });
		setIcon(twisty, isCollapsed ? "chevron-right" : "chevron-down");
		twisty.setAttribute("aria-label", isCollapsed ? "Expand column" : "Collapse column");
		twisty.addEventListener("click", () => toggleCollapsed(ctx, view, group.key));

		if (group.key === "") {
			header.createSpan({ cls: "nfo-pill nfo-color-default", text: group.label });
		} else {
			const option = groupProp ? ctx.store.optionFor(groupProp, group.key) : undefined;
			pill(header, group.label, option?.color ?? autoColor(group.key));
		}

		// A limit is a signal, not a rule: it colours the count, never blocks a drop.
		const limit = limits[group.key];
		const count = header.createSpan({ cls: "nfo-board-count" });
		count.setText(limit ? `${group.rows.length} / ${limit}` : String(group.rows.length));
		if (limit && group.rows.length > limit) count.addClass("nfo-board-over");

		const more = header.createSpan({ cls: "nfo-board-more" });
		setIcon(more, "more-horizontal");
		more.addEventListener("click", (evt) => columnMenu(evt, ctx, view, group, limit));

		if (isCollapsed) continue;

		// The totals a table shows under its columns, shown under a board's
		// instead. A count tells you how many cards; "32 hours" tells you
		// whether the column is actually deliverable.
		for (const [propertyId, how] of Object.entries(view.calculate ?? {})) {
			const prop = findProperty(ctx.schema, propertyId);
			if (!prop) continue;
			const total = calculateColumn(group.rows, prop, how);
			column.createDiv({
				cls: "nfo-board-calc",
				text: `${prop.name} ${calculationLabel(how).toLowerCase()}: ${formatCalculation(how, total, prop)}`,
			});
		}

		const list = column.createDiv({ cls: "nfo-board-cards" });

		// Drop target: the whole column body, so a card can land in empty space.
		list.addEventListener("dragover", (evt) => {
			evt.preventDefault();
			list.addClass("nfo-drop-active");
		});
		list.addEventListener("dragleave", () => list.removeClass("nfo-drop-active"));
		list.addEventListener("drop", (evt) => {
			evt.preventDefault();
			list.removeClass("nfo-drop-active");
			const path = evt.dataTransfer?.getData("text/nfo-row");
			if (!path || !groupProp) return;
			const from = evt.dataTransfer?.getData("text/nfo-group") ?? "";
			// Dropping on the column body, past the cards, means "last".
			runMove(
				moveCard(ctx, path, groupProp, from, group.key, group.rows, group.rows.length, view, rows)
			);
		});

		const subKey = view.subGroupBy;
		if (subKey) {
			// Sub-grouping splits each column, so a Status board can read
			// Priority-first inside every column.
			const subProp = findProperty(ctx.schema, subKey);
			for (const sub of groupRows(ctx.schema, group.rows, subKey)) {
				const band = list.createDiv({ cls: "nfo-board-subgroup" });
				const bandHead = band.createDiv({ cls: "nfo-board-subhead" });
				const option = subProp ? ctx.store.optionFor(subProp, sub.key) : undefined;
				pill(bandHead, sub.label, option?.color ?? autoColor(sub.key));
				bandHead.createSpan({ cls: "nfo-board-count", text: String(sub.rows.length) });
				for (const row of sub.rows) {
					renderCard(band, ctx, row, cardProperties, view, group.key, [], 0, groupProp, rows, groups);
				}
			}
		} else {
			// Manual order only applies inside a column, which is where dragging
			// to reorder happens.
			const columnRows = sortByOrder(ctx.schema, group.rows);
			columnRows.forEach((row, position) => {
				renderCard(
					list,
					ctx,
					row,
					cardProperties,
					view,
					group.key,
					columnRows,
					position,
					groupProp,
					rows,
					groups
				);
			});
		}

		const add = column.createDiv({ cls: "nfo-board-add" });
		setIcon(add.createSpan(), "plus");
		add.createSpan({ text: "New" });
		const seed: Record<string, unknown> = {};
		if (groupProp) {
			// The "No value" column seeds an explicit nothing, so that a template
			// cannot put the card in some other column.
			seed[groupProp.id] =
				group.key === ""
					? null
					: groupProp.type === "multiselect" || groupProp.type === "relation"
						? [group.key]
						: groupProp.type === "checkbox"
							? group.key === "Checked"
							: group.key;
		}
		renderTemplatePicker(add, ctx, view, seed);
		add.addEventListener("click", () => void createInlineRow(ctx, view, seed));
	}
}

/** Fold a column away, remembering it in the block. */
function toggleCollapsed(ctx: ViewContext, view: ViewConfig, key: string): void {
	const next = new Set(view.collapsedGroups ?? []);
	if (next.has(key)) next.delete(key);
	else next.add(key);
	view.collapsedGroups = [...next];
	if (ctx.persistKey) ctx.persistKey("collapsed", `[${[...next].join(", ")}]`);
	else ctx.refresh();
}

/** Per-column actions: the limit, and collapsing. */
function columnMenu(
	evt: MouseEvent,
	ctx: ViewContext,
	view: ViewConfig,
	group: RowGroup,
	limit: number | undefined
): void {
	const menu = new Menu();
	menu.addItem((item) =>
		item
			.setTitle(view.collapsedGroups?.includes(group.key) ? "Expand" : "Collapse")
			.setIcon("chevrons-down-up")
			.onClick(() => toggleCollapsed(ctx, view, group.key))
	);
	menu.addSeparator();
	for (const option of [3, 5, 8, 10, 15]) {
		menu.addItem((item) =>
			item
				.setTitle(`Limit ${option}`)
				.setChecked(limit === option)
				.onClick(() => setLimit(ctx, view, group.key, option))
		);
	}
	if (limit) {
		menu.addItem((item) =>
			item
				.setTitle("No limit")
				.setIcon("x")
				.onClick(() => setLimit(ctx, view, group.key, null))
		);
	}

	menu.addSeparator();
	const mode = view.limitMode ?? "soft";
	const modes: Array<[NonNullable<ViewConfig["limitMode"]>, string]> = [
		["soft", "Limits just colour the count"],
		["ask", "Limits ask before going over"],
		["strict", "Limits hold the line"],
	];
	for (const [value, label] of modes) {
		menu.addItem((item) =>
			item
				.setTitle(label)
				.setChecked(mode === value)
				.onClick(() => {
					view.limitMode = value;
					if (ctx.persistKey) ctx.persistKey("limit_mode", value);
					else ctx.refresh();
				})
		);
	}
	menu.showAtMouseEvent(evt);
}

function setLimit(
	ctx: ViewContext,
	view: ViewConfig,
	key: string,
	limit: number | null
): void {
	const next = { ...(view.limits ?? {}) };
	if (limit === null) delete next[key];
	else next[key] = limit;
	view.limits = next;
	const encoded = Object.entries(next).map(([k, v]) => `${k}: ${v}`).join(", ");
	if (ctx.persistKey) ctx.persistKey("limits", `{${encoded}}`);
	else ctx.refresh();
}

/**
 * Decide whether a card may land in a column that is at its limit.
 *
 * A limit is a statement about how much work should be in progress, and what
 * to do when reality exceeds it is a judgement only the user can make: some
 * people want the board to hold the line, others want it to reflect the day
 * they are actually having. So the board does not decide -- it defaults to
 * letting the drop through and colouring the count, and the other two
 * behaviours are a per-view setting.
 */
async function allowedByLimit(
	ctx: ViewContext,
	view: ViewConfig,
	targetKey: string,
	visible: DatabaseRow[]
): Promise<boolean> {
	const mode = view.limitMode ?? "soft";
	if (mode === "soft") return true;

	const limit = view.limits?.[targetKey];
	if (!limit) return true;

	const groupKey = view.groupBy;
	if (!groupKey) return true;
	// Count what the board is showing, not every row in the database: a limit
	// on a filtered board is about the cards in front of you, and counting
	// hidden ones would make a column look full while looking empty.
	const current =
		groupRows(ctx.schema, visible, groupKey, { dateBuckets: view.dateBuckets }).find(
			(group) => group.key === targetKey
		)?.rows.length ?? 0;
	if (current < limit) return true;

	if (mode === "strict") {
		new Notice(`“${targetKey || "No value"}” is full at ${limit}. Finish something first.`);
		return false;
	}

	return confirm(ctx.app, {
		title: "Over the limit",
		body: `“${targetKey || "No value"}” already holds ${current}, and its limit is ${limit}.`,
		detail: "Limits are a reminder, not a rule. Moving it anyway is fine.",
		confirmText: "Move it anyway",
	});
}

/**
 * Run a drop's follow-up work.
 *
 * A drop handler cannot await, so the move runs detached -- which means a
 * failure would otherwise vanish as an unhandled rejection and the card would
 * simply snap back with no explanation.
 */
function runMove(work: Promise<void>): void {
	work.catch((error: unknown) => {
		console.error("Notion Suite: moving a card failed", error);
		new Notice("Could not move that card. See the developer console for details.");
	});
}

async function moveCard(
	ctx: ViewContext,
	path: string,
	groupProp: PropertyDef,
	sourceKey: string,
	targetKey: string,
	siblings: DatabaseRow[] = [],
	index = -1,
	view?: ViewConfig,
	visible: DatabaseRow[] = []
): Promise<void> {
	// A card from another database, dropped here from beside this board on a
	// dashboard, is not this database's to write a column name into.
	if (!ctx.store.rows(ctx.schema).some((row) => row.path === path)) return;
	// Reordering within one column is a position change, not a group change --
	// and it is the only case where the user was asking about order, so it is
	// the only case that may offer to set ordering up.
	if (sourceKey === targetKey) {
		if (index >= 0) await reorderWithin(ctx, path, siblings, index, true);
		return;
	}

	if (view && !(await allowedByLimit(ctx, view, targetKey, visible))) return;

	let value: unknown;
	if (groupProp.type === "multiselect") {
		// A card can sit in several columns at once, so a move swaps just the
		// column it was dragged from and leaves its other values intact.
		const row = ctx.store.rows(ctx.schema).find((r) => r.path === path);
		const existing = row?.values[groupProp.id];
		const current = Array.isArray(existing) ? (existing as unknown[]).map(asText) : [];
		const remaining = current.filter((v) => v !== sourceKey);
		value = targetKey === "" ? remaining : [...new Set([...remaining, targetKey])];
	} else if (targetKey === "") {
		value = null;
	} else if (groupProp.type === "checkbox") {
		value = targetKey === "Checked";
	} else if (groupProp.type === "relation") {
		// A list: a bare string is split at commas, and a folder may have one.
		value = [targetKey];
	} else {
		value = targetKey;
	}

	await ctx.store.setValue(ctx.schema, path, groupProp.id, value);
	// Keep the drop position when the database already records order, but never
	// interrupt a column change to ask about setting it up.
	if (index >= 0) await reorderWithin(ctx, path, siblings, index, false);
	ctx.refresh();
}

/**
 * Make sure the database can store a manual order, asking once if it cannot.
 *
 * Manual order needs somewhere durable to live, and on a folder-of-notes model
 * that is the note. Rather than making the user find that out and set it up
 * first, the first drag offers to do it: one confirmation, then dragging works
 * from then on. The property is hidden, because a position is presentation and
 * nobody wants it occupying a column.
 */
async function ensureOrderProperty(
	ctx: ViewContext,
	mayPrompt: boolean
): Promise<string | null> {
	if (ctx.schema.orderProperty) return ctx.schema.orderProperty;
	// Only offer when the user was actually trying to reorder. Dragging a card
	// between columns is about its status, and answering a question about
	// ordering afterwards would be a non sequitur.
	if (!mayPrompt) return null;
	// Taking "no" for an answer: asking again on every single drag is worse
	// than not offering at all.
	if (declinedOrdering.has(ctx.schema.id)) return null;

	const ok = await confirm(ctx.app, {
		title: "Remember this order?",
		body:
			`Dragging cards into an order needs somewhere to keep each card's position, ` +
			`so “${ctx.schema.name}” would gain a hidden Order property.`,
		detail:
			"It is an ordinary number in each note's frontmatter, so the order survives " +
			"without this plugin. It stays hidden from your views.",
		confirmText: "Add it and reorder",
	});
	if (!ok) {
		declinedOrdering.add(ctx.schema.id);
		return null;
	}

	// Do not collide with a property the user already has.
	const taken = new Set(ctx.schema.properties.map((p) => p.id));
	const prop = { ...DEFAULT_ORDER_PROPERTY };
	while (taken.has(prop.id)) prop.id = `${DEFAULT_ORDER_PROPERTY.id}_${Math.floor(Math.random() * 1000)}`;

	await ctx.store.updateDatabase(ctx.schema.id, (schema) => {
		schema.properties.push(prop);
		schema.orderProperty = prop.id;
	});

	// Give the existing rows spaced positions, so the first drop has gaps to
	// aim at instead of a column that is all zeroes.
	for (const entry of seedPositions(ctx.store.rows(ctx.schema))) {
		await ctx.store.setValue(ctx.schema, entry.row.path, prop.id, entry.value);
	}
	return prop.id;
}

/** Write a row's new position, plus any respacing the move forced. */
async function reorderWithin(
	ctx: ViewContext,
	path: string,
	siblings: DatabaseRow[],
	index: number,
	mayPrompt: boolean
): Promise<void> {
	const orderKey = await ensureOrderProperty(ctx, mayPrompt);
	if (!orderKey) return;
	const moving = ctx.store.rows(ctx.schema).find((row) => row.path === path);
	if (!moving) return;

	const ordered = sortByOrder(ctx.schema, siblings);
	const { value, renumber } = positionFor(ctx.schema, ordered, index, moving);
	for (const entry of renumber) {
		await ctx.store.setValue(ctx.schema, entry.row.path, orderKey, entry.value);
	}
	await ctx.store.setValue(ctx.schema, path, orderKey, value);
}

function renderCard(
	parent: HTMLElement,
	ctx: ViewContext,
	row: DatabaseRow,
	properties: PropertyDef[],
	view: ViewConfig,
	groupKey: string,
	siblings: DatabaseRow[] = [],
	position = 0,
	groupProp?: PropertyDef,
	visibleRows: DatabaseRow[] = [],
	groups: RowGroup[] = []
): void {
	const card = parent.createDiv({ cls: "nfo-card" });
	card.setAttribute("draggable", "true");

	card.addEventListener("dragstart", (evt) => {
		evt.dataTransfer?.setData("text/nfo-row", row.path);
		evt.dataTransfer?.setData("text/nfo-group", groupKey);
		card.addClass("nfo-card-dragging");
	});
	card.addEventListener("dragend", () => card.removeClass("nfo-card-dragging"));

	// The same move by finger. HTML5 drag never fires on touch, so without
	// this a card on a phone simply could not be moved, with nothing to say so.
	enableTouchDrag(card, {
		onMove: (over) => {
			const list = closestMatch(over, ".nfo-board-cards");
			for (const el of Array.from(card.ownerDocument.querySelectorAll(".nfo-drop-active"))) {
				el.removeClass("nfo-drop-active");
			}
			list?.addClass("nfo-drop-active");
		},
		onEnd: () => {
			for (const el of Array.from(card.ownerDocument.querySelectorAll(".nfo-drop-active"))) {
				el.removeClass("nfo-drop-active");
			}
		},
		onDrop: (over) => {
			const list = closestMatch(over, ".nfo-board-cards");
			const column = closestMatch(list, ".nfo-board-column");
			const target = column?.getAttribute("data-group-key");
			if (!list || target === null || target === undefined || !groupProp) return;
			// Only this board's own columns: another board's column names a value
			// of another property, perhaps of another database.
			if (closestMatch(list, ".nfo-board") !== closestMatch(card, ".nfo-board")) {
				// A board drawn again under the finger leaves this card behind: say so, not nothing.
				if (!card.isConnected) new Notice("The board changed while you were dragging. Drag the card again.");
				return;
			}

			// Dropped onto a card: land beside it, so reordering works by
			// finger too. Onto the column's empty space: land at the end.
			const onCard = closestMatch(over, ".nfo-card");
			const cards = Array.from(list.querySelectorAll(".nfo-card"));
			const index = onCard ? cards.indexOf(onCard) : cards.length;
			const group = groups.find((entry: RowGroup) => entry.key === target);
			runMove(
				moveCard(
					ctx,
					row.path,
					groupProp,
					groupKey,
					target,
					group?.rows ?? [],
					index < 0 ? cards.length : index,
					view,
					visibleRows
				)
			);
		},
	});

	// Dropping onto a card inserts relative to it, which is what makes
	// reordering inside a column possible at all.
	{
		card.addEventListener("dragover", (evt) => {
			evt.preventDefault();
			evt.stopPropagation();
			const rect = card.getBoundingClientRect();
			const below = evt.clientY > rect.top + rect.height / 2;
			card.removeClass("nfo-card-drop-above", "nfo-card-drop-below");
			card.addClass(below ? "nfo-card-drop-below" : "nfo-card-drop-above");
		});
		card.addEventListener("dragleave", () =>
			card.removeClass("nfo-card-drop-above", "nfo-card-drop-below")
		);
		card.addEventListener("drop", (evt) => {
			evt.preventDefault();
			evt.stopPropagation();
			card.removeClass("nfo-card-drop-above", "nfo-card-drop-below");
			const moved = evt.dataTransfer?.getData("text/nfo-row");
			const from = evt.dataTransfer?.getData("text/nfo-group") ?? "";
			if (!moved || !groupProp) return;
			const rect = card.getBoundingClientRect();
			const below = evt.clientY > rect.top + rect.height / 2;
			runMove(
				moveCard(
					ctx,
					moved,
					groupProp,
					from,
					groupKey,
					siblings,
					position + (below ? 1 : 0),
					view,
					visibleRows
				)
			);
		});
	}

	if (view.coverProperty) {
		const cover = coverUrl(ctx, row, view.coverProperty);
		if (cover) {
			const img = card.createEl("img", { cls: "nfo-card-cover" });
			img.src = cover;
		}
	}

	const title = card.createDiv({ cls: "nfo-card-title" });
	rowIcon(title, row.icon);
	title.createSpan({ text: row.name });
	title.addEventListener("click", (evt) => openRow(ctx, row.path, evt));
	card.addEventListener("contextmenu", (evt) => rowContextMenu(ctx, row.path, evt));

	const meta = card.createDiv({ cls: "nfo-card-meta" });
	for (const prop of properties.slice(0, 4)) {
		const value = row.values[prop.id];
		if (isEmpty(value) && prop.type !== "checkbox") continue;

		if (prop.type === "select" || prop.type === "status") {
			const option = ctx.store.optionFor(prop, String(value));
			pill(meta, String(value), option?.color ?? autoColor(String(value)));
		} else if (prop.type === "multiselect") {
			for (const item of asList(value)) {
				const option = ctx.store.optionFor(prop, item);
				pill(meta, item, option?.color ?? autoColor(item));
			}
		} else if (prop.type === "checkbox") {
			const chip = meta.createSpan({ cls: "nfo-card-field" });
			setIcon(chip.createSpan(), value ? "check-square" : "square");
			chip.createSpan({ text: prop.name });
		} else {
			const chip = meta.createSpan({ cls: "nfo-card-field" });
			chip.createSpan({ cls: "nfo-card-field-name", text: `${prop.name}:` });
			chip.createSpan({ text: formatValue(prop, value) });
		}
		markProp(meta, prop.id);
	}
	colorItem(ctx.schema, view, row, { item: card, title, meta, shown: [groupProp?.id] });
}

export function coverUrl(ctx: ViewContext, row: DatabaseRow, propertyId: string): string | null {
	const raw = row.values[propertyId];
	const first = Array.isArray(raw) ? (raw as unknown[])[0] : raw;
	const text = asText(first);
	if (!text) return null;
	if (/^https?:\/\//.test(text)) return ctx.allowRemote ? text : null;

	// Otherwise treat it as a vault path or wikilink to an attachment.
	const linkText = text.replace(/^!?\[\[|\]\]$/g, "");
	const file = ctx.app.metadataCache.getFirstLinkpathDest(linkText, row.path);
	return file ? ctx.app.vault.getResourcePath(file) : null;
}

function firstGroupableProperty(ctx: ViewContext, properties: PropertyDef[]): string | null {
	const candidate = properties.find((p) =>
		["status", "select", "multiselect", "checkbox"].includes(p.type)
	);
	return candidate ? candidate.id : null;
}
