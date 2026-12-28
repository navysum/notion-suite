/**
 * The map view: rows as pins, and no network request anybody did not agree to.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { all, click, host, installDom, settle, texts, type } from "./dom";
import { clickMenuItem, menuTitles } from "./obsidian-stub";

installDom();

import { firstPlace, parseCoordinates, searchHost, searchUrl } from "../src/utils/geo";
import { renderDatabaseView } from "../src/views/renderer";
import { ViewContext } from "../src/views/context";
import { tileHost } from "../src/views/map";
import { surfaceState } from "../src/views/viewState";
import { parseViewBlock } from "../src/views/config";
import { InsertViewModal } from "../src/ui/modals";
import { DatabaseStore } from "../src/db/store";
import { DEFAULT_SETTINGS } from "../src/settings";
import { DatabaseRow, DatabaseSchema, ViewConfig } from "../src/types";

// --- coordinates -----------------------------------------------------------

const london = { lat: 51.5, lng: -0.12 };

test("coordinates are read in the usual written forms", () => {
	const forms: unknown[] = [
		"51.5, -0.12",
		"51.5,-0.12",
		"51.5 -0.12",
		"51.5; -0.12",
		"(51.5, -0.12)",
		"[51.5, -0.12]",
		[51.5, -0.12],
		["51.5", "-0.12"],
		"51.5° N, 0.12° W",
		"N 51.5, W 0.12",
		`51°30'0"N 0°7'12"W`,
		"geo:51.5,-0.12",
		"geo:51.5,-0.12;u=35",
		"https://www.google.com/maps/@51.5,-0.12,15z",
		"https://www.google.com/maps/place/X/@10,10,15z/data=!3d51.5!4d-0.12",
		"https://maps.google.com/?q=51.5,-0.12",
		"https://www.google.com/maps/search/?api=1&query=51.5%2C-0.12",
		"https://www.google.com/maps/search/51.5,+-0.12",
		"https://maps.apple.com/?ll=51.5,-0.12&q=Home",
		"https://www.openstreetmap.org/?mlat=51.5&mlon=-0.12#map=15/10/10",
		"https://www.openstreetmap.org/#map=15/51.5/-0.12",
		"https://www.bing.com/maps?cp=51.5~-0.12",
		"[Office](https://maps.google.com/?q=51.5,-0.12)",
		["https://maps.google.com/?q=51.5,-0.12"],
	];
	for (const form of forms) {
		assert.deepEqual(parseCoordinates(form), london, `not read: ${JSON.stringify(form)}`);
	}
});

test("what is not a place reads as nothing", () => {
	const bad: unknown[] = [
		"", null, undefined, 51.5, true, {}, [], [51.5], [51.5, -0.12, 3], ["a", "b"], [null, null],
		"London", "51.5", "51.5, -0.12, 7", "91, 0", "0, 181", "-90.1, 0", [200, 10],
		"NaN, NaN", "Infinity, 0", "51,5° N", "-51.5 N, 0.12 W", `51°75'N 0°W`,
		"https://example.com/", "https://maps.google.com/?q=London",
		"https://maps.google.com/?q=95,10", "http://[", "javascript:alert(1)",
	];
	for (const value of bad) {
		assert.equal(parseCoordinates(value), null, `read as a place: ${JSON.stringify(value)}`);
	}
	assert.deepEqual(parseCoordinates("90, -180"), { lat: 90, lng: -180 });
});

// --- the view --------------------------------------------------------------

const schema: DatabaseSchema = {
	id: "db-map",
	name: "Places",
	folder: "Places",
	createdAt: 0,
	views: [],
	properties: [{ id: "where", name: "Where", type: "text" }],
};

function row(name: string, where: unknown): DatabaseRow {
	return { path: `Places/${name}.md`, name, values: { where }, ctime: 0, mtime: 0 };
}

const rows = [
	row("London", "51.5, -0.12"),
	row("Sydney", "-33.87, 151.21"),
	row("Nowhere", ""),
	row("Garbled", "somewhere nice"),
];

function mount(
	view: Partial<ViewConfig> = {},
	data = rows,
	prefs: Partial<typeof DEFAULT_SETTINGS> | null = {},
	find?: (url: string) => Promise<unknown>
) {
	const container = host();
	const opened: string[] = [];
	const written: Array<[string, string]> = [];
	const state = { saves: 0 };
	const map = prefs && {
		prefs: { ...DEFAULT_SETTINGS, ...prefs },
		save: () => void state.saves++,
		find,
	};
	const config = {
		id: "v",
		name: "",
		type: "map",
		databaseId: schema.id,
		locationProperty: "where",
		...view,
	} as ViewConfig;
	const ctx = {
		app: { workspace: {} },
		store: {
			rows: () => data,
			getFile: (path: string) => {
				opened.push(path);
				return null;
			},
			optionFor: () => undefined,
		} as unknown as DatabaseStore,
		schema,
		sourcePath: "Note.md",
		map: map ?? undefined,
		persistKey: (key: string, value: string) => written.push([key, value]),
		refresh: () => renderDatabaseView(container, ctx, config),
	} as unknown as ViewContext;
	renderDatabaseView(container, ctx, config);
	const tiles = () => all(container, "img").map((img) => img.getAttribute("src") ?? "");
	return { container, ctx, config, tiles, map, opened, written, state };
}

const button = (el: HTMLElement, label: string) =>
	all(el, "button").find((b) => b.textContent === label || b.getAttribute("aria-label") === label);
const pins = (el: HTMLElement) => all(el, ".nfo-map-pin").map((p) => p.getAttribute("aria-label"));
const viewport = (el: HTMLElement) => el.querySelector<HTMLElement>(".nfo-map")!;
function fire(el: Element, type: string, init: Record<string, unknown> = {}) {
	const evt = new Event(type, { bubbles: true, cancelable: true });
	Object.assign(evt, init);
	el.dispatchEvent(evt);
}

test("no tile is requested before consent", () => {
	const { container, tiles } = mount();
	click(button(container, "Zoom in"));
	fire(viewport(container), "keydown", { key: "ArrowLeft" });
	assert.deepEqual(tiles(), []);
	const banner = container.querySelector(".nfo-map-consent")?.textContent ?? "";
	assert.match(banner, /tile\.openstreetmap\.org/);
	assert.match(banner, /area you look at/);
	// Pins do not depend on the pictures.
	assert.deepEqual(pins(container).sort(), ["London", "Sydney"]);
});

test("agreeing loads tiles, shows the credit and is remembered", () => {
	const { container, tiles, map, state } = mount();
	click(button(container, "Show map pictures"));
	assert.ok(tiles().length > 0);
	for (const src of tiles()) assert.match(src, /^https:\/\/tile\.openstreetmap\.org\/\d+\/\d+\/\d+\.png$/);
	assert.equal(map!.prefs.mapConsent, "tile.openstreetmap.org");
	assert.equal(state.saves, 1);
	assert.match(container.querySelector(".nfo-map-credit")?.textContent ?? "", /OpenStreetMap/);
	assert.equal(container.querySelector(".nfo-map-consent"), null);
});

test("turning consent off stops requests on a map already open", () => {
	const { container, tiles, map } = mount({}, rows, { mapConsent: "tile.openstreetmap.org" });
	assert.ok(tiles().length > 0);
	map!.prefs.mapConsent = "";
	click(button(container, "Zoom in"));
	assert.deepEqual(tiles(), []);
});

test("consent is for one server: a changed address asks again", () => {
	const { container, tiles } = mount({}, rows, {
		mapConsent: "tile.openstreetmap.org",
		mapTileUrl: "https://tiles.example.com/{z}/{x}/{y}.png",
	});
	assert.deepEqual(tiles(), []);
	assert.match(container.querySelector(".nfo-map-consent")?.textContent ?? "", /tiles\.example\.com/);
});

test("only https tile addresses are used, and without settings nothing is", () => {
	const plain = mount({}, rows, {
		mapConsent: "tiles.example.com",
		mapTileUrl: "http://tiles.example.com/{z}/{x}/{y}.png",
	});
	assert.deepEqual(plain.tiles(), []);
	assert.equal(button(plain.container, "Show map pictures"), undefined);
	assert.deepEqual(mount({}, rows, null).tiles(), []);
});

test("saying no is remembered too, and can be taken back", () => {
	const { container, tiles, map } = mount();
	click(button(container, "Not now"));
	assert.equal(map!.prefs.mapDeclined, true);
	assert.equal(container.querySelector(".nfo-map-consent"), null);
	click(button(container, "Map pictures…"));
	assert.ok(container.querySelector(".nfo-map-consent"));
	assert.deepEqual(tiles(), []);
});

test("rows without a usable location are listed", () => {
	const { container } = mount();
	const missing = texts(container, ".nfo-map-missing-item");
	assert.equal(missing.length, 2);
	assert.match(missing.join("|"), /Nowhere/);
	assert.match(missing.join("|"), /Garbled/);
});

test("a pin opens its row", () => {
	const { container, opened } = mount();
	click(button(container, "London"));
	assert.deepEqual(opened, ["Places/London.md"]);
});

test("rows on one spot become a single pin that offers each of them", () => {
	const same = [row("A", "1, 1"), row("B", "1, 1")];
	const { container, opened } = mount({}, same);
	const cluster = container.querySelector(".nfo-map-pin");
	assert.equal(cluster?.textContent, "2");
	click(cluster);
	assert.deepEqual(menuTitles(), ["A", "B"]);
	clickMenuItem("B");
	assert.deepEqual(opened, ["Places/B.md"]);
});

test("nearby pins separate when the cluster is opened", () => {
	// Far-off Sydney keeps the first view wide enough to merge the two.
	const near = [row("A", "51.500, -0.120"), row("B", "51.501, -0.121"), row("S", "-33.87, 151.21")];
	const { container } = mount({}, near);
	for (let i = 0; i < 12 && !pins(container).includes("A"); i++) {
		click(all(container, ".nfo-map-pin").find((p) => p.textContent === "2"));
	}
	assert.ok(pins(container).includes("A") && pins(container).includes("B"), String(pins(container)));
});

test("the map fits its pins, then keeps where you moved it", () => {
	const { container, ctx, tiles } = mount({}, [rows[0]], { mapConsent: "tile.openstreetmap.org" });
	const zoom = () => Number(tiles()[0].split("/")[3]);
	const fitted = zoom();
	assert.ok(fitted >= 10, "one pin should be shown close up");
	click(button(container, "Zoom out"));
	ctx.refresh();
	assert.equal(zoom(), fitted - 1);
	click(button(container, "Fit all pins"));
	assert.equal(zoom(), fitted);
	fire(viewport(container), "keydown", { key: "+" });
	assert.equal(zoom(), fitted + 1);
	fire(viewport(container), "wheel", { deltaY: 100 });
	assert.equal(zoom(), fitted);
});

test("dragging pans the map", () => {
	const { container, tiles } = mount({}, [rows[0]], { mapConsent: "tile.openstreetmap.org" });
	const before = tiles().join();
	fire(viewport(container), "pointerdown", { clientX: 0, clientY: 0, button: 0 });
	fire(document.body, "pointermove", { clientX: 1000, clientY: 0 });
	fire(document.body, "pointerup", {});
	assert.notEqual(tiles().join(), before);
});

test("colour rules paint the pins and the rows without a place, and say why", () => {
	const rule = (name: string) =>
		parseViewBlock(`database: Places\ncolors: [red when Name is ${name}, blue when Where is not empty]`).config!
			.colorRules!;
	const { container } = mount({ colorRules: rule("Nowhere") });
	const pin = button(container, "Sydney (Where is not empty)");
	assert.ok(pin?.classList.contains("nfo-rule-blue"), String(pins(container)));
	const [nowhere, garbled] = all(container, ".nfo-map-missing-item");
	assert.ok(nowhere.classList.contains("nfo-rule-red"));
	assert.ok(garbled.classList.contains("nfo-rule-blue"));

	// One pin for several rows is painted only when the same rule matches them all.
	const same = [row("A", "1, 1"), row("B", "1, 1")];
	const mixed = mount({ colorRules: rule("A") }, same).container.querySelector(".nfo-map-pin")!;
	assert.equal(mixed.classList.contains("nfo-rule"), false);
	assert.equal(mixed.getAttribute("aria-label"), "2 rows: A (Name is A), B (Where is not empty)");
	const alike = mount({ colorRules: rule("Z") }, same).container.querySelector(".nfo-map-pin")!;
	assert.ok(alike.classList.contains("nfo-rule-blue"));
});

test("a second finger does not make the map jump", () => {
	const { container } = mount({}, [rows[0]]);
	const at = () => surfaceState(container).camera?.lng;
	fire(viewport(container), "pointerdown", { pointerId: 1, clientX: 100, clientY: 0, button: 0 });
	fire(viewport(container), "pointerdown", { pointerId: 2, clientX: 300, clientY: 0, button: 0 });
	fire(document.body, "pointermove", { pointerId: 1, clientX: 90, clientY: 0 });
	const moved = at();
	fire(document.body, "pointermove", { pointerId: 2, clientX: 400, clientY: 0 });
	fire(document.body, "pointerup", { pointerId: 2 });
	assert.equal(at(), moved);
	fire(document.body, "pointermove", { pointerId: 1, clientX: 80, clientY: 0 });
	assert.notEqual(at(), moved, "lifting the second finger stopped the first");
	fire(document.body, "pointerup", { pointerId: 1 });
});

test("a tile address may not choose its server by tile", () => {
	for (const bad of [
		"https://t{x}.example.com/{z}/{y}/{x}.png",
		"https://{z}.example.com/{z}/{x}/{y}.png",
		"https://example.com:{y}/{z}/{x}/{y}.png",
	]) {
		assert.equal(tileHost(bad), null, bad);
	}
	assert.equal(tileHost("https://{s}.tile.example/{z}/{x}/{y}.png"), "a.tile.example");
});

test("a placeholder used twice is filled in twice", () => {
	const { tiles } = mount({}, [rows[0]], {
		mapConsent: "a.t.example",
		mapTileUrl: "https://{s}.t.example/{s}/{z}/{x}/{y}.png?z={z}&x={x}&y={y}",
	});
	assert.ok(tiles().length > 0);
	for (const src of tiles()) {
		assert.match(src, /^https:\/\/a\.t\.example\/a\/(\d+)\/(\d+)\/(\d+)\.png\?z=\1&x=\2&y=\3$/);
	}
});

test("with no location property the view says so and offers the choice", () => {
	const { container, written } = mount({ locationProperty: undefined });
	assert.match(container.textContent ?? "", /needs a location property/);
	assert.equal(container.querySelector(".nfo-map"), null);
	click(button(container, "Use Where"));
	assert.deepEqual(written, [["location", "where"]]);
	assert.ok(container.querySelector(".nfo-map"), "the map did not appear once chosen");
});

test("view: map parses, and the settings dialog writes it back", () => {
	const parsed = parseViewBlock("database: Places\nview: map\nlocation: where").config;
	assert.equal(parsed?.type, "map");
	assert.equal(parsed?.locationProperty, "where");
	const store = { get: () => schema } as unknown as DatabaseStore;
	const modal = new InsertViewModal({} as never, store, () => undefined, parsed as ViewConfig);
	const block = (modal as unknown as { buildBody(): string }).buildBody();
	const again = parseViewBlock(block.replace(/```(notion-db)?\n?/g, "")).config;
	assert.deepEqual(again, parsed);
});

// --- searching for a place ---------------------------------------------------

const search = "https://geo.example.com/search?q={q}&format=json";

test("a search address must be https and name one server whatever is typed", () => {
	assert.equal(searchHost(DEFAULT_SETTINGS.mapSearchUrl), "nominatim.openstreetmap.org");
	assert.equal(searchHost(search), "geo.example.com");
	for (const bad of [
		"https://geo.example.com/search",
		"http://geo.example.com/search?q={q}",
		"https://{q}.example.com/",
		"https://geo.example.com@{q}/",
		"https://geo.example.com:{q}/",
		"javascript:alert({q})",
		"",
	]) {
		assert.equal(searchHost(bad), null, `accepted: ${bad}`);
	}
});

test("what is typed is encoded into the address and goes nowhere else", () => {
	assert.equal(
		searchUrl(search, "Paris & co/../?x=1#"),
		"https://geo.example.com/search?q=Paris%20%26%20co%2F..%2F%3Fx%3D1%23&format=json"
	);
	assert.equal(searchHost(search), new URL(searchUrl(search, "evil.com/@x")).host);
});

test("the first answer is read from a list or from GeoJSON, and only if it is a place", () => {
	assert.deepEqual(firstPlace([{ lat: "48.85", lon: "2.35" }, { lat: "1", lon: "1" }]), { lat: 48.85, lng: 2.35 });
	assert.deepEqual(firstPlace({ features: [{ geometry: { coordinates: [2.35, 48.85] } }] }), { lat: 48.85, lng: 2.35 });
	const bad = [[], {}, null, "Paris", 5, [{ lat: "95", lon: "2" }], [{ lat: "x", lon: "y" }], { features: [{}] },
		{ features: [{ geometry: { coordinates: [2.35] } }] }, [null]];
	for (const value of bad) assert.equal(firstPlace(value), null, `read as a place: ${JSON.stringify(value)}`);
});

test("nothing is searched before the user agrees to that server", async () => {
	const asked: string[] = [];
	const { container, map, state } = mount({}, rows, {}, async (url) => (asked.push(url), [{ lat: "48.85", lon: "2.35" }]));
	type(container.querySelector(".nfo-map-search"), "Paris");
	click(button(container, "Find place"));
	await settle(5);
	assert.deepEqual(asked, []);
	const banner = container.querySelector(".nfo-map-search-consent")?.textContent ?? "";
	assert.match(banner, /nominatim\.openstreetmap\.org/);
	assert.match(banner, /what you type/);
	assert.equal(map!.prefs.mapSearchConsent, "");

	click(all(container, ".nfo-map-search-consent button").find((b) => b.textContent === "Not now"));
	await settle(5);
	assert.deepEqual(asked, []);
	assert.equal(container.querySelector(".nfo-map-search-consent"), null);

	click(button(container, "Find place"));
	click(all(container, ".nfo-map-search-consent button").find((b) => b.textContent === "Search"));
	await settle(5);
	assert.equal(asked.length, 1);
	assert.match(asked[0], /^https:\/\/nominatim\.openstreetmap\.org\/search\?.*q=Paris/);
	assert.equal(map!.prefs.mapSearchConsent, "nominatim.openstreetmap.org");
	assert.equal(state.saves, 1);
	assert.ok(Math.abs(surfaceState(container).camera!.lat - 48.85) < 1e-6);
});

test("an agreed search moves the map to the answer, and says so when there is none", async () => {
	let answer: unknown = [{ lat: "48.85", lon: "2.35" }];
	const asked: string[] = [];
	const { container } = mount({}, rows, { mapSearchConsent: "nominatim.openstreetmap.org" },
		async (url) => (asked.push(url), answer));
	const input = container.querySelector<HTMLInputElement>(".nfo-map-search")!;
	type(input, "  Paris ");
	fire(input, "keydown", { key: "Enter" });
	await settle(5);
	assert.equal(asked.length, 1);
	assert.match(asked[0], /q=Paris(&|$)/);
	const at = surfaceState(container).camera!;
	assert.ok(Math.abs(at.lat - 48.85) < 1e-6 && Math.abs(at.lng - 2.35) < 1e-6 && at.zoom >= 10);
	assert.equal(container.querySelector(".nfo-map-search-consent"), null);

	answer = [];
	type(input, "Zzzz");
	click(button(container, "Find place"));
	await settle(5);
	assert.match(container.querySelector(".nfo-map-search-note")?.textContent ?? "", /No place found for “Zzzz”/);
	assert.ok(Math.abs(surfaceState(container).camera!.lat - 48.85) < 1e-6, "a miss moved the map");

	type(input, "   ");
	click(button(container, "Find place"));
	await settle(5);
	assert.equal(asked.length, 2, "an empty search was sent");
});

test("a failed search is reported, and withdrawing consent stops the next one", async () => {
	const { container, map } = mount({}, rows, { mapSearchConsent: "nominatim.openstreetmap.org" },
		async () => { throw new Error("offline"); });
	const input = container.querySelector<HTMLInputElement>(".nfo-map-search")!;
	type(input, "Paris");
	click(button(container, "Find place"));
	await settle(5);
	assert.match(container.querySelector(".nfo-map-search-note")?.textContent ?? "", /could not be reached/);

	let calls = 0;
	map!.find = async () => (calls++, []);
	map!.prefs.mapSearchConsent = "";
	click(button(container, "Find place"));
	await settle(5);
	assert.equal(calls, 0);
	assert.ok(container.querySelector(".nfo-map-search-consent"));
});

test("a search address that changed server asks again, and a bad one is not used", async () => {
	let calls = 0;
	const find = async () => (calls++, []);
	const moved = mount({}, rows, { mapSearchConsent: "nominatim.openstreetmap.org", mapSearchUrl: search }, find);
	type(moved.container.querySelector(".nfo-map-search"), "Paris");
	click(button(moved.container, "Find place"));
	await settle(5);
	assert.equal(calls, 0);
	assert.match(moved.container.querySelector(".nfo-map-search-consent")?.textContent ?? "", /geo\.example\.com/);

	const bad = mount({}, rows, { mapSearchConsent: "geo.example.com", mapSearchUrl: "http://geo.example.com/?q={q}" }, find);
	type(bad.container.querySelector(".nfo-map-search"), "Paris");
	click(button(bad.container, "Find place"));
	await settle(5);
	assert.equal(calls, 0);
	assert.match(bad.container.querySelector(".nfo-map-search-note")?.textContent ?? "", /not a usable https address/);
});

test("an older answer does not move the map after a newer search", async () => {
	const waiting: Array<(value: unknown) => void> = [];
	const { container } = mount({}, rows, { mapSearchConsent: "nominatim.openstreetmap.org" },
		() => new Promise((resolve) => waiting.push(resolve)));
	const input = container.querySelector<HTMLInputElement>(".nfo-map-search")!;
	type(input, "Paris");
	click(button(container, "Find place"));
	type(input, "Rome");
	click(button(container, "Find place"));
	waiting[1]([{ lat: "41.9", lon: "12.5" }]);
	await settle(5);
	waiting[0]([{ lat: "48.85", lon: "2.35" }]);
	await settle(5);
	assert.ok(Math.abs(surfaceState(container).camera!.lat - 41.9) < 1e-6);
});

test("a map with no way to search shows no search box", () => {
	assert.equal(mount().container.querySelector(".nfo-map-search"), null);
});

test("a search goes only to the server that was agreed to, even if the address changed under an open box", async () => {
	const asked: string[] = [];
	const { container, map } = mount({}, rows, {}, async (url) => (asked.push(url), []));
	type(container.querySelector(".nfo-map-search"), "my home");
	click(button(container, "Find place"));
	// The setting is changed while the question is still on screen.
	map!.prefs.mapSearchUrl = "https://other.example/s?q={q}";
	click(all(container, ".nfo-map-search-consent button").find((b) => b.textContent === "Search"));
	await settle(5);
	assert.deepEqual(asked, [], "nothing went to a server that was never named");
	assert.match(container.querySelector(".nfo-map-search-consent")?.textContent ?? "", /other\.example/);
});

test("an answer that arrives after the map was drawn again still moves the map, once", async () => {
	let answer: (value: unknown) => void = () => undefined;
	const { container, ctx } = mount({}, rows, { mapSearchConsent: "nominatim.openstreetmap.org" },
		() => new Promise((resolve) => (answer = resolve)));
	type(container.querySelector(".nfo-map-search"), "Paris");
	click(button(container, "Find place"));
	ctx.refresh();
	const before = all(container, ".nfo-map-pin").map((pin) => pin.style.top).join();
	answer([{ lat: "48.85", lon: "2.35" }]);
	await settle(5);
	assert.ok(Math.abs(surfaceState(container).camera!.lat - 48.85) < 1e-6);
	assert.notEqual(all(container, ".nfo-map-pin").map((pin) => pin.style.top).join(), before, "the map on screen moved");
});

test("a miss or a failure that arrives after the map was drawn again is still said", async () => {
	for (const [settle_, expected] of [
		[(done: { resolve: (v: unknown) => void; reject: (e: Error) => void }) => done.resolve([]), /No place found for “Paris”/],
		[(done: { resolve: (v: unknown) => void; reject: (e: Error) => void }) => done.reject(new Error("offline")), /could not be reached/],
	] as const) {
		let done!: { resolve: (v: unknown) => void; reject: (e: Error) => void };
		const { container, ctx } = mount({}, rows, { mapSearchConsent: "nominatim.openstreetmap.org" },
			() => new Promise((resolve, reject) => (done = { resolve, reject })));
		type(container.querySelector(".nfo-map-search"), "Paris");
		click(button(container, "Find place"));
		ctx.refresh();
		settle_(done);
		await settle(5);
		assert.match(container.querySelector(".nfo-map-search-note")?.textContent ?? "", expected);
	}
});

test("agreeing to the question with the search box emptied closes the question", async () => {
	const asked: string[] = [];
	const { container, map } = mount({}, rows, {}, async (url) => (asked.push(url), []));
	const input = container.querySelector<HTMLInputElement>(".nfo-map-search")!;
	type(input, "Paris");
	click(button(container, "Find place"));
	type(input, "");
	click(all(container, ".nfo-map-search-consent button").find((b) => b.textContent === "Search"));
	await settle(5);
	assert.deepEqual(asked, [], "nothing to search for");
	assert.equal(container.querySelector(".nfo-map-search-consent"), null, "the question is not left open");
	assert.equal(map!.prefs.mapSearchConsent, "nominatim.openstreetmap.org", "the yes still counts");
});

test("a point with a height is still a place", () => {
	assert.deepEqual(firstPlace({ features: [{ geometry: { coordinates: [2.35, 48.85, 35] } }] }), { lat: 48.85, lng: 2.35 });
	assert.equal(firstPlace({ features: [{ geometry: { coordinates: [2.35] } }] }), null);
});

test("the address that is sent is the one that was checked", () => {
	const url = searchUrl("https://good.example\\@evil.example/?q={q}", "x");
	assert.equal(new URL(url).host, url.split("/")[2], "the text before the first slash is the host");
});
