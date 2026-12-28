/** Reading coordinates, and the Web Mercator arithmetic the map is drawn with. */

export interface Point {
	lat: number;
	lng: number;
}

function inRange(lat: number, lng: number): Point | null {
	return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

const SIGNED = String.raw`([+-]?\d+(?:\.\d+)?)`;
const DECIMALS = new RegExp(String.raw`^${SIGNED}\s*°?(?:\s*[,;]\s*|\s+)${SIGNED}\s*°?$`);
const ANGLE = String.raw`${SIGNED}\s*°?\s*(?:(\d+(?:\.\d+)?)\s*['′]\s*)?(?:(\d+(?:\.\d+)?)\s*(?:"|″|'')\s*)?`;
/** `51.5° N, 0.12° W` and `N 51.5, W 0.12`, with minutes and seconds if given. */
const LETTER_AFTER = new RegExp(String.raw`^${ANGLE}([NS])(?:\s*[,;])?\s*${ANGLE}([EW])$`, "i");
const LETTER_BEFORE = new RegExp(String.raw`^([NS])\s*${ANGLE}[,;]?\s*([EW])\s*${ANGLE}$`, "i");

/** One angle of a lettered pair; NaN when it contradicts itself. */
function angle(degrees: string, minutes: string | undefined, seconds: string | undefined, letter: string): number {
	const m = Number(minutes ?? 0);
	const s = Number(seconds ?? 0);
	if (/^[+-]/.test(degrees) || m >= 60 || s >= 60) return NaN;
	const value = Number(degrees) + m / 60 + s / 3600;
	return /[SW]/i.test(letter) ? -value : value;
}

function fromText(text: string): Point | null {
	const bare = text.replace(/^[([]\s*/, "").replace(/\s*[)\]]$/, "");
	const plain = bare.match(DECIMALS);
	if (plain) return inRange(Number(plain[1]), Number(plain[2]));
	const after = bare.match(LETTER_AFTER);
	if (after) {
		const [, d1, m1, s1, ns, d2, m2, s2, ew] = after;
		return inRange(angle(d1, m1, s1, ns), angle(d2, m2, s2, ew));
	}
	const before = bare.match(LETTER_BEFORE);
	if (before) {
		const [, ns, d1, m1, s1, ew, d2, m2, s2] = before;
		return inRange(angle(d1, m1, s1, ns), angle(d2, m2, s2, ew));
	}
	return null;
}

/** A `geo:` address or a pasted map link with the coordinates written in it. */
function fromLink(link: string): Point | null {
	let url: URL;
	let whole: string;
	try {
		url = new URL(link);
		whole = decodeURIComponent(link);
	} catch {
		return null;
	}
	if (url.protocol === "geo:") return fromText(url.pathname.split(";")[0]);
	if (url.protocol !== "https:" && url.protocol !== "http:") return null;

	const pair = (a: string, b: string): Point | null => fromText(`${a}, ${b}`);
	// Google's `!3d…!4d…` is the pin; its `@…` is only where the view was centred.
	const pin = whole.match(/!3d(-?[\d.]+)!4d(-?[\d.]+)/);
	if (pin) return pair(pin[1], pin[2]);

	const query = url.searchParams;
	const marker = query.get("mlat");
	if (marker !== null) return pair(marker, query.get("mlon") ?? "");

	for (const key of ["q", "query", "ll", "coordinate", "destination", "daddr", "center", "sll"]) {
		const found = fromText((query.get(key) ?? "").replace(/^loc:/, ""));
		if (found) return found;
	}
	const written =
		whole.match(/\/@(-?[\d.]+),(-?[\d.]+)/) ??
		whole.match(/#map=[\d.]+\/(-?[\d.]+)\/(-?[\d.]+)/) ??
		whole.match(/[?&]cp=(-?[\d.]+)~(-?[\d.]+)/) ??
		whole.match(/\/maps\/(?:search|place)\/(-?[\d.]+),[+\s]*(-?[\d.]+)/);
	return written ? pair(written[1], written[2]) : null;
}

/**
 * Where a property says a row is: `lat, lng` in the usual written forms, a
 * two-item list, or a map link. Null for anything else, including out of range.
 */
export function parseCoordinates(value: unknown): Point | null {
	if (Array.isArray(value)) {
		const items = value as unknown[];
		if (items.length === 1) return parseCoordinates(items[0]);
		if (items.length !== 2) return null;
		const [lat, lng] = items.map((item) =>
			typeof item === "number" || (typeof item === "string" && item.trim()) ? Number(item) : NaN
		);
		return inRange(lat, lng);
	}
	if (typeof value !== "string") return null;
	const text = value.trim();
	const markdown = text.match(/^\[[^\]]*\]\((.+)\)$/);
	const link = markdown ? markdown[1] : text;
	return /^(https?:|geo:)/i.test(link) ? fromLink(link) : fromText(link);
}

// --- searching for a place ----------------------------------------------------

/** Fill a search address with what was typed. */
export function searchUrl(template: string, query: string): string {
	// The address as it was read, so the host that was checked is the host asked.
	return new URL(template.replace(/\{q\}/g, encodeURIComponent(query))).href;
}

/** The server a search address contacts, or null when it may not be used. */
export function searchHost(template: string): string | null {
	if (!template.includes("{q}")) return null;
	try {
		const url = new URL(searchUrl(template, "a"));
		// What is typed must never decide which server is reached.
		const same = url.host === new URL(searchUrl(template, "b.c/@d:1")).host;
		return url.protocol === "https:" && same ? url.host : null;
	} catch {
		return null;
	}
}

/** The first place in a geocoder's answer: a list with lat and lon, or GeoJSON. */
export function firstPlace(answer: unknown): Point | null {
	const object = (value: unknown) =>
		value && typeof value === "object" ? (value as Record<string, unknown>) : null;
	const features = object(answer)?.features;
	const first = object(Array.isArray(answer) ? answer[0] : Array.isArray(features) ? features[0] : null);
	const coordinates = object(first?.geometry)?.coordinates;
	// GeoJSON writes longitude first.
	if (Array.isArray(coordinates)) return coordinates.length >= 2 ? parseCoordinates([coordinates[1], coordinates[0]]) : null;
	return first ? parseCoordinates([first.lat, first.lon]) : null;
}

// --- projection -------------------------------------------------------------

export const TILE_SIZE = 256;
export const MIN_ZOOM = 1;
export const MAX_ZOOM = 19;

export interface Camera extends Point {
	zoom: number;
}

export function project(point: Point, zoom: number): { x: number; y: number } {
	const size = TILE_SIZE * 2 ** zoom;
	const lat = (Math.max(-85.0511, Math.min(85.0511, point.lat)) * Math.PI) / 180;
	return {
		x: ((point.lng + 180) / 360) * size,
		y: ((1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2) * size,
	};
}

export function unproject(x: number, y: number, zoom: number): Point {
	const size = TILE_SIZE * 2 ** zoom;
	const clamped = Math.max(0, Math.min(size, y));
	return {
		lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * clamped) / size))) * 180) / Math.PI,
		lng: (((((x / size) * 360) % 360) + 360) % 360) - 180,
	};
}

/**
 * The closest view holding every point.
 *
 * shortcut: points either side of the date line are fitted the long way round;
 * wrap the longitudes first if that ever matters.
 */
export function fitCamera(points: Point[], width: number, height: number): Camera {
	if (points.length === 0) return { lat: 20, lng: 0, zoom: MIN_ZOOM };
	const flat = points.map((p) => project(p, 0));
	const xs = flat.map((p) => p.x);
	const ys = flat.map((p) => p.y);
	const [left, right] = [Math.min(...xs), Math.max(...xs)];
	const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
	const scale = Math.min(
		Math.max(1, width - 80) / Math.max(1e-9, right - left),
		Math.max(1, height - 80) / Math.max(1e-9, bottom - top)
	);
	// A single spot would fit at any zoom; a street is a sensible place to stop.
	const spot = right - left < 1e-9 && bottom - top < 1e-9;
	const zoom = spot ? 14 : Math.max(MIN_ZOOM, Math.min(16, Math.floor(Math.log2(scale))));
	return { ...unproject((left + right) / 2, (top + bottom) / 2, 0), zoom };
}
