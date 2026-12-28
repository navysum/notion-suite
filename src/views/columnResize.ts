/**
 * Setting a table column's width by dragging its right edge, or with the arrow
 * keys. The column follows as you go; it is saved once, when you let go.
 */

export const MIN_WIDTH = 80;
/** The name cell also holds a tick box, a twisty and the open button. */
export const MIN_NAME_WIDTH = 140;
const MAX_WIDTH = 1000;
const KEY_STEP = 10;
const KEY_BIG_STEP = 50;
/** Movement under this is a shaky click, not a drag. */
const SLOP_PX = 3;

/** A stored width is hand-editable, so it is only trusted within these bounds. */
export function clampWidth(width: unknown, min: number): number | undefined {
	if (typeof width !== "number" || !Number.isFinite(width) || width <= 0) return undefined;
	return Math.round(Math.min(MAX_WIDTH, Math.max(min, width)));
}

/** Size a heading and every cell under it, or give the column back its natural width. */
export function applyWidth(th: HTMLElement, width: number | undefined): void {
	const index = Array.from(th.parentElement?.children ?? []).indexOf(th);
	const lines = th.closest("table")?.querySelectorAll("tr.nfo-tr, tr.nfo-calc-row") ?? [];
	const cells = [th, ...Array.from(lines, (tr) => tr.children[index] as HTMLElement)];
	for (const cell of cells) {
		cell.toggleClass("nfo-col-sized", width !== undefined);
		if (width === undefined) cell.style.removeProperty("--nfo-col-width");
		else cell.style.setProperty("--nfo-col-width", `${width}px`);
	}
	th.style.width = width === undefined ? "" : `${width}px`;
}

export function addResizeHandle(
	th: HTMLElement,
	column: {
		key: string;
		label: string;
		width: number | undefined;
		min: number;
		save: (width: number | undefined) => void;
	}
): void {
	const { min, save } = column;
	let width = column.width;
	/** A keyboard resize that has not been saved yet. */
	let pending: number | undefined;

	const handle = th.createDiv({ cls: "nfo-col-resize" });
	handle.setAttribute("data-nfo-resize", column.key);
	handle.setAttribute("tabindex", "0");
	handle.setAttribute("role", "separator");
	handle.setAttribute("aria-orientation", "vertical");
	handle.setAttribute("aria-label", `Resize the ${column.label} column`);
	handle.setAttribute("aria-valuemin", String(min));
	handle.setAttribute("aria-valuemax", String(MAX_WIDTH));
	if (width !== undefined) handle.setAttribute("aria-valuenow", String(width));
	handle.setAttribute("draggable", "false");

	const current = (): number =>
		pending ?? width ?? (Math.round(th.getBoundingClientRect().width) || 150);
	const show = (next: number | undefined): void => {
		applyWidth(th, next);
		if (next !== undefined) handle.setAttribute("aria-valuenow", String(next));
	};
	const commit = (next: number | undefined): void => {
		pending = undefined;
		if (next === width) return;
		width = next;
		save(next);
	};

	// Nothing that happens on the edge belongs to the heading under it.
	handle.addEventListener("click", (evt) => evt.stopPropagation());
	handle.addEventListener("dragstart", (evt) => {
		evt.preventDefault();
		evt.stopPropagation();
	});
	handle.addEventListener("dblclick", (evt) => {
		evt.stopPropagation();
		show(undefined);
		commit(undefined);
	});

	handle.addEventListener("keydown", (evt) => {
		if (evt.key !== "ArrowLeft" && evt.key !== "ArrowRight") return;
		evt.preventDefault();
		const step = (evt.shiftKey ? KEY_BIG_STEP : KEY_STEP) * (evt.key === "ArrowLeft" ? -1 : 1);
		pending = clampWidth(Math.max(1, current() + step), min);
		show(pending);
	});
	const settleKeys = (): void => {
		if (pending !== undefined) commit(pending);
	};
	handle.addEventListener("keyup", settleKeys);
	handle.addEventListener("blur", settleKeys);

	handle.addEventListener("pointerdown", (start) => {
		if (start.button !== 0) return;
		start.preventDefault();
		start.stopPropagation();
		handle.setPointerCapture?.(start.pointerId);
		const doc = handle.ownerDocument;
		const from = current();
		let next: number | undefined;
		// The heading ignores the click that a release over it would produce.
		th.addClass("nfo-resizing");

		const onMove = (evt: PointerEvent): void => {
			if (evt.pointerId !== start.pointerId) return;
			const delta = evt.clientX - start.clientX;
			if (next === undefined && Math.abs(delta) < SLOP_PX) return;
			next = clampWidth(Math.max(1, from + delta), min);
			show(next);
		};
		const finish = (evt: PointerEvent): void => {
			if (evt.pointerId !== start.pointerId) return;
			doc.removeEventListener("pointermove", onMove);
			doc.removeEventListener("pointerup", finish);
			doc.removeEventListener("pointercancel", finish);
			window.setTimeout(() => th.removeClass("nfo-resizing"), 0);
			if (next === undefined) return;
			if (evt.type === "pointercancel") show(width);
			else commit(next);
		};
		doc.addEventListener("pointermove", onMove);
		doc.addEventListener("pointerup", finish);
		doc.addEventListener("pointercancel", finish);
	});
}
