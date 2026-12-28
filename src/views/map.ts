import { Menu } from "obsidian";
import { ColorRule, DatabaseRow, PropertyDef, ViewConfig } from "../types";
import { openRow, rowContextMenu, runWrite, ViewContext } from "./context";
import { findProperty } from "../db/query";
import { asText } from "../utils/text";
import { Camera, firstPlace, fitCamera, MAX_ZOOM, MIN_ZOOM, parseCoordinates, Point, project, searchHost, searchUrl, TILE_SIZE, unproject } from "../utils/geo";
import type { NotionSettings } from "../settings";
import { choiceButton, renderScope, saveViewSetting } from "./viewSetting";
import { conditionText } from "./config";
import { colorItem, paint, rowColors } from "./ruleColors";
import { SurfaceState } from "./viewState";

export interface MapAccess {
	/** The live settings, so withdrawing consent stops requests at once. */
	prefs: Pick<
		NotionSettings,
		"mapTileUrl" | "mapAttribution" | "mapConsent" | "mapDeclined" | "mapSearchUrl" | "mapSearchConsent"
	>;
	save: () => void;
	/** Fetch a place search's answer as JSON. Only called once the user agreed to that server. */
	find?: (url: string) => Promise<unknown>;
}

/** Property types that can hold a place. */
const PLACE_TYPES = ["text", "url", "multiselect", "person", "formula", "rollup"];

/** Pins closer than this on screen are drawn as one. */
const MERGE_PX = 28;

/** Fill in a tile address. `{s}` is the subdomain some servers ask for. */
function tileUrl(template: string, z: number, x: number, y: number): string {
	const parts: Record<string, string> = { s: "a", z: String(z), x: String(x), y: String(y) };
	return template.replace(/\{([szxy])\}/g, (_whole, part: string) => parts[part]);
}

/** The server a tile address contacts, or null when it may not be used. */
export function tileHost(template: string): string | null {
	if (!["{z}", "{x}", "{y}"].every((part) => template.includes(part))) return null;
	try {
		const url = new URL(tileUrl(template, 1, 2, 3));
		// An address that changes with the tile would reach servers nobody agreed to.
		const same = url.host === new URL(tileUrl(template, 4, 5, 6)).host;
		return url.protocol === "https:" && same ? url.host : null;
	} catch {
		return null;
	}
}

interface Pin {
	row: DatabaseRow;
	at: Point;
	rule?: ColorRule;
}

export function renderMap(
	container: HTMLElement,
	ctx: ViewContext,
	view: ViewConfig,
	rows: DatabaseRow[],
	state: SurfaceState
): void {
	const prop = view.locationProperty ? findProperty(ctx.schema, view.locationProperty) : undefined;
	if (!prop) {
		renderChooser(container, ctx, view);
		return;
	}

	const pins: Pin[] = [];
	const missing: DatabaseRow[] = [];
	for (const row of rows) {
		const at = parseCoordinates(row.values[prop.id]);
		if (at) pins.push({ row, at, rule: rowColors(ctx.schema, view, row).row });
		else missing.push(row);
	}

	const scope = renderScope(ctx, state);
	const drawn = (state.mapDrawn = {});
	const bar = container.createDiv({ cls: "nfo-map-bar" });
	choiceButton(
		bar,
		`Location: ${prop.name}`,
		placeProperties(ctx).map((other) => ({
			title: other.name,
			checked: other.id === prop.id,
			pick: () => saveViewSetting(ctx, view, "location", other.id, { locationProperty: other.id }),
		}))
	);
	const tool = (label: string, text: string, run: () => void) => {
		const button = bar.createEl("button", { text, attr: { "aria-label": label, title: label } });
		button.addEventListener("click", run);
	};
	tool("Zoom in", "+", () => zoomBy(1));
	tool("Zoom out", "−", () => zoomBy(-1));
	tool("Fit all pins", "Fit", () => {
		state.camera = undefined;
		draw();
	});

	const consent = container.createDiv();
	const finder = ctx.map?.find ? container.createDiv({ cls: "nfo-map-finder" }) : null;
	const map = container.createDiv({
		cls: "nfo-map",
		attr: {
			tabindex: "0",
			role: "application",
			"aria-label": "Map. Arrow keys move it, plus and minus zoom, 0 fits every pin.",
		},
	});
	const tileLayer = map.createDiv({ cls: "nfo-map-layer" });
	const pinLayer = map.createDiv({ cls: "nfo-map-layer" });
	const credit = map.createDiv({ cls: "nfo-map-credit" });
	const tiles = new Map<string, HTMLImageElement>();

	const size = () => ({ width: map.clientWidth || 640, height: map.clientHeight || 420 });
	const camera = (): Camera => {
		const { width, height } = size();
		return state.camera ?? fitCamera(pins.map((p) => p.at), width, height);
	};

	/** Move the centre by screen pixels, optionally changing zoom about a point off-centre. */
	const moveTo = (from: Camera, dx: number, dy: number, zoom = from.zoom, ox = 0, oy = 0) => {
		const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
		const scale = 2 ** (next - from.zoom);
		const centre = project(from, from.zoom);
		const x = (centre.x + dx + ox) * scale - ox;
		const y = (centre.y + dy + oy) * scale - oy;
		state.camera = { ...unproject(x, y, next), zoom: next };
		draw();
	};
	const zoomBy = (step: number, ox = 0, oy = 0) => {
		const from = camera();
		moveTo(from, 0, 0, from.zoom + step, ox, oy);
	};

	function drawTiles(at: Camera): void {
		const access = ctx.map;
		const host = access ? tileHost(access.prefs.mapTileUrl) : null;
		const wanted = new Set<string>();
		if (access && host && access.prefs.mapConsent === host) {
			const { width, height } = size();
			const centre = project(at, at.zoom);
			const count = 2 ** at.zoom;
			const first = (from: number) => Math.floor(from / TILE_SIZE);
			for (let x = first(centre.x - width / 2); x <= first(centre.x + width / 2); x++) {
				for (let y = first(centre.y - height / 2); y <= first(centre.y + height / 2); y++) {
					if (y < 0 || y >= count) continue;
					const key = `${at.zoom}/${x}/${y}`;
					wanted.add(key);
					let img = tiles.get(key);
					if (!img) {
						img = tileLayer.createEl("img", { cls: "nfo-map-tile", attr: { alt: "" } });
						img.draggable = false;
						img.src = tileUrl(access.prefs.mapTileUrl, at.zoom, ((x % count) + count) % count, y);
						tiles.set(key, img);
					}
					img.style.left = `${Math.round(x * TILE_SIZE - centre.x)}px`;
					img.style.top = `${Math.round(y * TILE_SIZE - centre.y)}px`;
				}
			}
		}
		for (const [key, img] of tiles) {
			if (wanted.has(key)) continue;
			img.remove();
			tiles.delete(key);
		}
		credit.empty();
		if (wanted.size > 0 && access) {
			const text = access.prefs.mapAttribution;
			if (/openstreetmap/i.test(text)) {
				credit.createEl("a", { text, href: "https://www.openstreetmap.org/copyright" });
			} else {
				credit.setText(text);
			}
		}
	}

	function drawPins(at: Camera): void {
		const centre = project(at, at.zoom);
		const groups: { x: number; y: number; pins: Pin[] }[] = [];
		for (const pin of pins) {
			const world = project(pin.at, at.zoom);
			const x = world.x - centre.x;
			const y = world.y - centre.y;
			const near = groups.find((g) => Math.hypot(g.x - x, g.y - y) < MERGE_PX);
			if (near) near.pins.push(pin);
			else groups.push({ x, y, pins: [pin] });
		}

		// Redrawing drops whatever was focused; keep the keyboard on the map.
		const hadFocus = pinLayer.contains(pinLayer.ownerDocument.activeElement);
		pinLayer.empty();
		for (const group of groups) {
			const [first] = group.pins;
			const many = group.pins.length > 1;
			const names = group.pins
				.map((p) => (p.rule ? `${p.row.name} (${conditionText(p.rule.filter)})` : p.row.name))
				.join(", ");
			const label = many ? `${group.pins.length} rows: ${names}` : names;
			const button = pinLayer.createEl("button", {
				cls: many ? "nfo-map-pin nfo-map-cluster" : "nfo-map-pin",
				text: many ? String(group.pins.length) : first.row.icon ?? "",
				attr: { "aria-label": label, title: label },
			});
			if (group.pins.every((p) => p.rule === first.rule)) paint(button, first.rule);
			button.style.left = `${Math.round(group.x)}px`;
			button.style.top = `${Math.round(group.y)}px`;
			if (!many) {
				button.addEventListener("click", (evt) => openRow(ctx, first.row.path, evt));
				button.addEventListener("contextmenu", (evt) => rowContextMenu(ctx, first.row.path, evt));
				continue;
			}
			const spot = group.pins.every((p) => p.at.lat === first.at.lat && p.at.lng === first.at.lng);
			button.addEventListener("click", (evt) => {
				if (!spot && at.zoom < MAX_ZOOM) {
					moveTo(at, group.x, group.y, at.zoom + 2);
					return;
				}
				const menu = new Menu();
				for (const pin of group.pins) {
					menu.addItem((item) =>
						item.setTitle(pin.row.name).onClick(() => openRow(ctx, pin.row.path))
					);
				}
				menu.showAtMouseEvent(evt);
			});
		}
		if (hadFocus) map.focus();
	}

	function draw(): void {
		const at = camera();
		drawTiles(at);
		drawPins(at);
	}

	function drawConsent(): void {
		consent.empty();
		const access = ctx.map;
		if (!access) return;
		const host = tileHost(access.prefs.mapTileUrl);
		if (!host) {
			consent.createDiv({
				cls: "nfo-map-note",
				text: "The map tile address in settings is not a usable https address, so only the grid is shown.",
			});
			return;
		}
		if (access.prefs.mapConsent === host) return;
		const answer = (agreed: boolean) => {
			access.prefs.mapConsent = agreed ? host : "";
			access.prefs.mapDeclined = !agreed;
			access.save();
			drawConsent();
			draw();
		};
		if (access.prefs.mapDeclined) {
			const again = consent.createEl("button", { cls: "nfo-view-choice", text: "Map pictures…" });
			again.addEventListener("click", () => {
				access.prefs.mapDeclined = false;
				access.save();
				drawConsent();
			});
			return;
		}
		const box = consent.createDiv({ cls: "nfo-map-consent" });
		box.createSpan({
			text: `Showing map pictures contacts ${host}, which will learn your IP address and which area you look at.`,
		});
		const yes = box.createEl("button", { cls: "mod-cta", text: "Show map pictures" });
		yes.addEventListener("click", () => answer(true));
		const no = box.createEl("button", { text: "Not now" });
		no.addEventListener("click", () => answer(false));
	}

	// --- finding a place ---
	if (finder) {
		const input = finder.createEl("input", {
			cls: "nfo-map-search",
			attr: { type: "search", placeholder: "Find a place", "aria-label": "Find a place" },
		});
		const go = finder.createEl("button", { text: "Find", attr: { "aria-label": "Find place", title: "Find place" } });
		const note = finder.createDiv();
		const say = (text: string) => {
			state.searchNote = text;
			// This box is gone if the map was drawn again; the one on screen shows it.
			if (state.mapDrawn !== drawn) return ctx.refresh();
			note.empty();
			note.createDiv({ cls: "nfo-map-note nfo-map-search-note", text });
		};
		const clear = () => {
			state.searchNote = undefined;
			note.empty();
		};
		if (state.searchNote) say(state.searchNote);
		const lookUp = async (query: string) => {
			const access = ctx.map;
			if (!access?.find) return;
			// Whatever the question on screen said, only the server agreed to is asked.
			if (!access.prefs.mapSearchConsent || searchHost(access.prefs.mapSearchUrl) !== access.prefs.mapSearchConsent) {
				return say("The search address changed, so press Find again.");
			}
			// Answers can arrive out of order, or after a redraw; only the newest counts.
			const turn = (state.searchTurn = (state.searchTurn ?? 0) + 1);
			try {
				const answer = await access.find(searchUrl(access.prefs.mapSearchUrl, query));
				if (turn !== state.searchTurn) return;
				const place = firstPlace(answer);
				if (!place) return say(`No place found for “${query}”.`);
				clear();
				state.camera = { ...place, zoom: Math.min(14, MAX_ZOOM) };
				// A map drawn again since is the one on screen, and has to be drawn again.
				if (state.mapDrawn === drawn) draw();
				else ctx.refresh();
			} catch {
				if (turn === state.searchTurn) say("The search could not be reached.");
			}
		};
		const submit = () => {
			const access = ctx.map;
			const query = input.value.trim();
			clear();
			if (!access?.find || !query) return;
			const host = searchHost(access.prefs.mapSearchUrl);
			if (!host) return say("The place search address in settings is not a usable https address, so search is off.");
			if (access.prefs.mapSearchConsent === host) {
				void lookUp(query);
				return;
			}
			const box = note.createDiv({ cls: "nfo-map-search-consent" });
			box.createSpan({
				text: `Searching sends what you type to ${host}, which will learn your IP address and what you looked for.`,
			});
			box.createEl("button", { cls: "mod-cta", text: "Search" }).addEventListener("click", () => {
				access.prefs.mapSearchConsent = host;
				access.save();
				// The address may have changed while the question was open: ask again if so.
				submit();
			});
			box.createEl("button", { text: "Not now" }).addEventListener("click", clear);
		};
		go.addEventListener("click", submit);
		input.addEventListener("keydown", (evt) => {
			if (evt.key !== "Enter") return;
			evt.preventDefault();
			submit();
		});
	}

	// --- moving about ---
	let drag: { id: number; x: number; y: number; from: Camera } | null = null;
	const doc = map.ownerDocument;
	const onMove = (evt: PointerEvent) => {
		if (drag?.id === evt.pointerId) moveTo(drag.from, drag.x - evt.clientX, drag.y - evt.clientY);
	};
	const stop = () => {
		drag = null;
		doc.removeEventListener("pointermove", onMove);
		doc.removeEventListener("pointerup", onUp);
		doc.removeEventListener("pointercancel", onUp);
	};
	const onUp = (evt: PointerEvent) => {
		if (drag?.id === evt.pointerId) stop();
	};
	scope.register(stop);
	map.addEventListener("pointerdown", (evt) => {
		// One finger moves the map; a second must not pull it somewhere else.
		if (evt.button > 0 || (drag && drag.id !== evt.pointerId) || (evt.target as Element).closest("button, a")) return;
		evt.preventDefault();
		map.focus();
		drag = { id: evt.pointerId, x: evt.clientX, y: evt.clientY, from: camera() };
		doc.addEventListener("pointermove", onMove);
		doc.addEventListener("pointerup", onUp);
		doc.addEventListener("pointercancel", onUp);
	});

	// Trackpads send many small wheel events; add them up to one notch per step.
	let wheel = 0;
	map.addEventListener("wheel", (evt) => {
		evt.preventDefault();
		wheel += evt.deltaY;
		if (Math.abs(wheel) < 50) return;
		const box = map.getBoundingClientRect();
		const { width, height } = size();
		zoomBy(wheel > 0 ? -1 : 1, (evt.clientX || box.left + width / 2) - box.left - width / 2,
			(evt.clientY || box.top + height / 2) - box.top - height / 2);
		wheel = 0;
	});

	map.addEventListener("keydown", (evt) => {
		const pan: Record<string, [number, number]> = {
			ArrowLeft: [-100, 0],
			ArrowRight: [100, 0],
			ArrowUp: [0, -100],
			ArrowDown: [0, 100],
		};
		if (pan[evt.key]) moveTo(camera(), ...pan[evt.key]);
		else if (evt.key === "+" || evt.key === "=") zoomBy(1);
		else if (evt.key === "-") zoomBy(-1);
		else if (evt.key === "0") {
			state.camera = undefined;
			draw();
		} else return;
		evt.preventDefault();
	});

	drawConsent();
	draw();
	// A block is often drawn before it is in the page, when its size is unknown.
	const Observer = window.ResizeObserver;
	if (Observer) {
		const observer = new Observer(() => draw());
		observer.observe(map);
		scope.register(() => observer.disconnect());
	}

	if (missing.length > 0) {
		const section = container.createDiv({ cls: "nfo-map-missing" });
		section.createDiv({ cls: "nfo-map-missing-title", text: `No location (${missing.length})` });
		const list = section.createDiv({ cls: "nfo-map-missing-list" });
		for (const row of missing) {
			const written = asText(row.values[prop.id]);
			const item = list.createEl("button", { cls: "nfo-map-missing-item" });
			const title = item.createSpan({
				text: written ? `${row.name} (could not read “${written}”)` : row.name,
			});
			colorItem(ctx.schema, view, row, { item, title, shown: [prop.id] });
			item.addEventListener("click", (evt) => openRow(ctx, row.path, evt));
			item.addEventListener("contextmenu", (evt) => rowContextMenu(ctx, row.path, evt));
		}
	}
}

function placeProperties(ctx: ViewContext): PropertyDef[] {
	return ctx.schema.properties.filter((p) => PLACE_TYPES.includes(p.type));
}

/** No location property yet: say what to choose, and offer to choose it. */
function renderChooser(container: HTMLElement, ctx: ViewContext, view: ViewConfig): void {
	const box = container.createDiv({ cls: "nfo-view-needs" });
	box.createDiv({
		text: "Map view needs a location property: one holding “latitude, longitude” or a map link.",
	});
	const use = (id: string) =>
		saveViewSetting(ctx, view, "location", id, { locationProperty: id });
	for (const prop of placeProperties(ctx)) {
		const button = box.createEl("button", { text: `Use ${prop.name}` });
		button.addEventListener("click", () => use(prop.id));
	}
	if (findProperty(ctx.schema, "location")) return;
	const add = box.createEl("button", { text: "Add a location property" });
	add.addEventListener("click", () => {
		runWrite(
			ctx,
			"add that property",
			ctx.store
				.addProperty(ctx.schema.id, { id: "location", name: "Location", type: "text" })
				.then(() => use("location"))
		);
	});
}
