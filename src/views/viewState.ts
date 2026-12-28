import { ViewConfig, ViewType } from "../types";
import type { Camera } from "../utils/geo";

/**
 * Per-surface UI state that has to survive a re-render but is never persisted:
 * the search box's contents, which sub-items are folded away, which rows are
 * ticked, the month a calendar is showing.
 *
 * ## Why this module exists
 *
 * This state used to live in a `WeakMap<HTMLElement, ...>` inside whichever
 * module needed it, keyed on whatever element that module had been handed. Three
 * separate bugs came out of that, all the same shape: the element the state was
 * keyed on was one the render path rebuilds, so the state was thrown away by the
 * very re-render it was supposed to survive. Calendar navigation never advanced
 * a month; the full-page database cleared its own search box as you typed.
 *
 * The fix is structural rather than careful. There is exactly one element-keyed
 * map in the plugin and it lives here. `surfaceState` is resolved **once**, at
 * the top of a render, against the surface's stable host, and handed down the
 * render tree on the `ViewContext`. Everything below that point reads
 * `ctx.state` and has no element to key anything on, so it has nothing to get
 * wrong. `tests/guards.test.ts` fails the build if a second element-keyed map
 * appears anywhere else in `src/`.
 *
 * ## What counts as a stable host
 *
 * The element that outlives a refresh. For an inline `notion-db` block that is
 * the code block's own element, which Obsidian hands to the post-processor and
 * which the renderer empties but never replaces. For a full-page database view
 * it is the body element the view creates once in `onOpen` and reuses. Anything
 * a render path calls `createDiv` on is **not** a stable host.
 */
export interface SurfaceState {
	/** Contents of the view's search box. */
	search: string;
	/** View type the user switched to, overriding the block's own. */
	viewType?: ViewType;
	/** Row whose title should open for editing on the next render. */
	focusRow?: string;
	/** Sub-item rows the user has collapsed, by path. */
	collapsed: Set<string>;
	/** Rows ticked for a bulk edit, by path. */
	selected: Set<string>;
	/** The day a calendar view is showing: its month, or its week. */
	calendarMonth?: Date;
	/** Whether the calendar shows one week; unset follows the view's `scale`. */
	calendarWeek?: boolean;
	/** The first bucket a timeline view is scrolled to. */
	timelineAnchor?: Date;
	/**
	 * How many rows this surface is currently drawing.
	 *
	 * A view with no `limit:` used to render every row it had. An imported
	 * Notion workspace is routinely thousands of rows, and each one costs a
	 * table row's worth of elements and listeners, so opening the view locked
	 * Obsidian up for seconds and every keystroke in the search box paid for it
	 * again. Views now draw a page at a time and offer the rest.
	 */
	shown?: number;
	/** The search term `shown` was last reset for. */
	shownFor?: string;
	/** Unloads whatever the last render started. Run before the next one. */
	cleanup?: () => void;
	/** Where a map has been moved to. Unset while it is fitting its pins. */
	camera?: Camera;
	/** Which place search is the newest, so an older answer cannot move the map. */
	searchTurn?: number;
	/** What the last place search said, kept so a map drawn again still says it. */
	searchNote?: string;
	/** The map drawn last, so a search can tell whether the one it started from is still on screen. */
	mapDrawn?: object;
	/** A dashboard's panels, kept so their own state survives a redraw. */
	panelHosts?: Map<string, PanelHost>;
	/** What had the focus in a panel when its dashboard redrew. */
	focused?: Element;
	/** Feed posts the user has asked to see in full, by path. */
	expanded: Set<string>;
	/** What has been typed into a form and not yet sent. */
	form?: FormDraft;
}

export interface PanelHost {
	host: HTMLElement;
	/** The view it shows, with whatever has been folded, sorted or totalled in it. */
	view?: ViewConfig;
	/** The stored view that was copied from, to notice when that changes. */
	source?: string;
}

export interface FormDraft {
	/** Which database's form this is, so another never inherits the answers. */
	key: string;
	values: Record<string, unknown>;
	name: string;
	/** A send is under way. */
	busy: boolean;
	/** The name of the row just made. */
	added?: string;
	error?: string;
}

function blank(): SurfaceState {
	return {
		search: "",
		collapsed: new Set<string>(),
		selected: new Set<string>(),
		expanded: new Set<string>(),
	};
}

/**
 * The plugin's only element-keyed state map. See the note above before adding
 * another one -- and then don't: add a field here instead.
 */
const states = new WeakMap<HTMLElement, SurfaceState>();

/** Read (creating on first use) the state belonging to a surface's stable host. */
export function surfaceState(host: HTMLElement): SurfaceState {
	const existing = states.get(host);
	if (existing) return existing;
	const fresh = blank();
	states.set(host, fresh);
	return fresh;
}
