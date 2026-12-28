/**
 * Dragging that also works with a finger.
 *
 * The boards used HTML5 drag-and-drop, which never fires on touch: on a phone,
 * dragging a card did nothing at all -- no movement, no error, no hint that the
 * gesture was unsupported. The manifest said `isDesktopOnly: false` the whole
 * time, so every mobile user was told this worked.
 *
 * Pointer events cover mouse, pen and touch in one API, so the drag is
 * implemented once here and the native one is kept alongside it: Obsidian's
 * desktop drag affordances (the cursor, the drag image) come free with the
 * native one, and there is no reason to lose them to support touch.
 *
 * A touch drag has to begin deliberately. A finger that moves is usually
 * scrolling, so this waits for a long press before claiming the gesture, and
 * lets go the moment the finger moves first.
 */

/** How long a finger must rest on a card before it becomes a drag. */
export const LONG_PRESS_MS = 350;

/** How far a finger may stray during that press and still count as still. */
const SLOP_PX = 10;

export interface DragSource {
	/** What is being dragged, for the drop target to read. */
	payload: Record<string, string>;
	/** The element the user grabbed. */
	element: HTMLElement;
}

/** How far a mouse moves before a press is a drag rather than a click. */
const MOUSE_SLOP_PX = 3;

export interface DragPoint {
	x: number;
	y: number;
}

export interface TouchDragHandlers {
	/** Called once the gesture is definitely a drag, with where it was pressed. */
	onStart?: (origin: DragPoint) => void;
	/** Called as the pointer moves, with whatever is under it. */
	onMove?: (over: Element | null, at: DragPoint) => void;
	/** Called on release, with whatever is under the pointer. */
	onDrop: (over: Element | null, at: DragPoint) => void;
	/** Called on cancel, or when the drag ends either way. */
	onEnd?: () => void;
}

/**
 * Make an element draggable by finger as well as by mouse.
 *
 * With `mouse`, a mouse or pen is handled here too, for drags that have no
 * native equivalent. It begins as soon as the pointer moves.
 *
 * Returns nothing: the listeners on the document last only for the gesture, so
 * there is nothing to clean up once a drag finishes or is abandoned.
 */
export function enableTouchDrag(
	element: HTMLElement,
	handlers: TouchDragHandlers,
	options: { mouse?: boolean } = {}
): void {
	let timer: number | null = null;
	let startX = 0;
	let startY = 0;
	let dragging = false;
	let byFinger = true;
	let pointerId: number | undefined;
	/** The page the gesture is on, which in a popout window is not `document`. */
	let doc: Document | null = null;

	const pointOf = (evt: PointerEvent): DragPoint => ({ x: evt.clientX, y: evt.clientY });
	const elementUnder = (evt: PointerEvent): Element | null =>
		element.ownerDocument.elementFromPoint(evt.clientX, evt.clientY);
	const begin = (): void => {
		dragging = true;
		element.addClass("nfo-card-dragging");
		handlers.onStart?.({ x: startX, y: startY });
	};

	const cancelPress = (): void => {
		if (timer !== null) {
			window.clearTimeout(timer);
			timer = null;
		}
	};

	const release = (): void => {
		cancelPress();
		doc?.removeEventListener("pointermove", onMove);
		doc?.removeEventListener("pointerup", onUp);
		doc?.removeEventListener("pointercancel", onCancel);
		doc = null;
	};

	const finish = (over: Element | null, at: DragPoint | null): void => {
		release();
		if (dragging) {
			dragging = false;
			element.removeClass("nfo-card-dragging");
			if (at) handlers.onDrop(over, at);
			handlers.onEnd?.();
		}
	};

	const onMove = (evt: PointerEvent): void => {
		if (evt.pointerId !== pointerId) return;
		if (!dragging) {
			// Still deciding. A finger that travels is scrolling, not dragging;
			// a mouse that travels is dragging.
			const slop = byFinger ? SLOP_PX : MOUSE_SLOP_PX;
			if (Math.abs(evt.clientX - startX) <= slop && Math.abs(evt.clientY - startY) <= slop) return;
			if (byFinger) {
				release();
				return;
			}
			begin();
		}
		handlers.onMove?.(elementUnder(evt), pointOf(evt));
	};

	const onUp = (evt: PointerEvent): void => {
		if (evt.pointerId === pointerId) finish(elementUnder(evt), pointOf(evt));
	};
	const onCancel = (evt: PointerEvent): void => {
		if (evt.pointerId === pointerId) finish(null, null);
	};

	// Cancelling pointermove does not stop a scroll; only cancelling touchmove does.
	element.addEventListener("touchmove", (evt) => dragging && evt.preventDefault(), { passive: false });

	element.addEventListener("pointerdown", (evt) => {
		// A second finger is not a second drag.
		if (doc && evt.pointerId !== pointerId) return;
		finish(null, null);
		byFinger = evt.pointerType === "touch";
		// Mouse and pen already have the native drag, unless asked for here.
		if (!byFinger && !(options.mouse && evt.button === 0)) return;
		// Otherwise the mouse starts selecting text as it moves.
		if (!byFinger) evt.preventDefault();
		startX = evt.clientX;
		startY = evt.clientY;
		pointerId = evt.pointerId;
		doc = element.ownerDocument;
		doc.addEventListener("pointermove", onMove);
		doc.addEventListener("pointerup", onUp);
		doc.addEventListener("pointercancel", onCancel);
		if (!byFinger) return;
		timer = window.setTimeout(() => {
			timer = null;
			begin();
		}, LONG_PRESS_MS);
	});
}

/** The nearest ancestor matching a selector, including the element itself. */
export function closestMatch(start: Element | null, selector: string): HTMLElement | null {
	if (!start) return null;
	return start.closest(selector);
}
