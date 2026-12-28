/**
 * The feed view: rows as a column of posts, each with its note's body.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { all, click, host, installDom, settle, texts } from "./dom";
import { clickMenuItem, Component, markdownHook, markdownRenders } from "./obsidian-stub";

installDom();

import { renderDatabaseView } from "../src/views/renderer";
import { ViewContext } from "../src/views/context";
import { parseViewBlock } from "../src/views/config";
import { InsertViewModal } from "../src/ui/modals";
import { DatabaseStore } from "../src/db/store";
import { DatabaseRow, DatabaseSchema, ViewConfig } from "../src/types";

const schema: DatabaseSchema = {
	id: "db-feed",
	name: "Journal",
	folder: "Journal",
	createdAt: 0,
	views: [],
	properties: [
		{ id: "mood", name: "Mood", type: "select", options: [] },
		{ id: "when", name: "When", type: "date" },
	],
};

const day = (n: number) => new Date(2026, 0, n).getTime();

function row(name: string, ctime: number, values: Record<string, unknown> = {}): DatabaseRow {
	return { path: `Journal/${name}.md`, name, values, ctime, mtime: ctime, icon: undefined };
}

function mount(
	view: Partial<ViewConfig>,
	rows: DatabaseRow[],
	bodies: Record<string, string> = {},
	container = host()
) {
	const reads: string[] = [];
	const parent = new Component();
	parent.load();
	const config = { id: "v", name: "", type: "feed", databaseId: schema.id, ...view } as ViewConfig;
	const ctx = {
		app: {
			workspace: {},
			vault: {
				cachedRead: (file: { path: string }) => {
					reads.push(file.path);
					return Promise.resolve(bodies[file.path] ?? `---\nmood: ok\n---\nBody of ${file.path}`);
				},
			},
		},
		store: {
			rows: () => rows,
			getFile: (path: string) => ({ path }),
			optionFor: () => undefined,
		} as unknown as DatabaseStore,
		schema,
		component: parent,
		sourcePath: "Note.md",
		refresh: () => renderDatabaseView(container, ctx, config),
	} as unknown as ViewContext;
	renderDatabaseView(container, ctx, config);
	return { container, reads, ctx, config, parent };
}

const titles = (el: HTMLElement) => texts(el, ".nfo-feed-title");

test("posts are newest first, and the view's sort overrides that", () => {
	const rows = [row("old", day(1)), row("new", day(3)), row("mid", day(2))];
	assert.deepEqual(titles(mount({}, rows).container), ["new", "mid", "old"]);
	assert.deepEqual(
		titles(mount({ sorts: [{ property: "Name", direction: "asc" }] }, rows).container),
		["mid", "new", "old"]
	);
	// The limit is applied after ordering, so it keeps the newest.
	assert.deepEqual(titles(mount({ pageSize: 1 }, rows).container), ["new"]);
});

test("a date property, when chosen, is what orders and dates the posts", () => {
	const rows = [row("a", day(9), { when: "2026-03-01" }), row("b", day(1), { when: "2026-04-01" })];
	const { container } = mount({ dateProperty: "when" }, rows);
	assert.deepEqual(titles(container), ["b", "a"]);
	assert.equal(texts(container, ".nfo-feed-date")[0], "Apr 1, 2026");
});

test("a post shows its properties and the body without frontmatter", async () => {
	markdownRenders.length = 0;
	const { container } = mount({}, [row("one", day(1), { mood: "Happy" })]);
	await settle(20);
	assert.match(container.querySelector(".nfo-feed-props")?.textContent ?? "", /Happy/);
	assert.equal(markdownRenders[0].markdown, "Body of Journal/one.md");
	assert.equal(markdownRenders[0].sourcePath, "Journal/one.md");
});

test("bodies are read only for the posts on screen", async () => {
	const rows = Array.from({ length: 130 }, (_, i) => row(`r${i}`, i));
	const { reads } = mount({}, rows);
	await settle(20);
	assert.equal(reads.length, 100);
});

test("the markdown component is unloaded on redraw and with the view", async () => {
	markdownRenders.length = 0;
	const { ctx, parent } = mount({}, [row("one", day(1))]);
	await settle(20);
	const first = markdownRenders[0].component as unknown as Component;
	assert.equal(first.loaded, true);
	ctx.refresh();
	assert.equal(first.loaded, false, "redraw left the old component loaded");
	await settle(20);
	const second = markdownRenders[1].component as unknown as Component;
	assert.equal(second.loaded, true);
	parent.unload();
	assert.equal(second.loaded, false, "closing the view left the component loaded");
});

test("switching to another view type unloads the feed's component", async () => {
	markdownRenders.length = 0;
	const { config, ctx } = mount({}, [row("one", day(1))]);
	await settle(20);
	config.type = "list";
	ctx.refresh();
	assert.equal((markdownRenders[0].component as unknown as Component).loaded, false);
});

test("a long body is cut, and Show more shows the rest across redraws", async () => {
	const long = Array.from({ length: 60 }, (_, i) => `line ${i}`).join("\n\n");
	const { container, ctx } = mount({}, [row("one", day(1))], { "Journal/one.md": long });
	await settle(20);
	const body = () => container.querySelector(".nfo-feed-body")?.textContent ?? "";
	assert.doesNotMatch(body(), /line 59/);
	click(container.querySelector(".nfo-feed-more"));
	await settle(20);
	assert.match(body(), /line 59/);
	ctx.refresh();
	await settle(20);
	assert.match(body(), /line 59/);
});

test("a cut never leaves a code fence open", async () => {
	const fenced = "intro\n\n```js\n" + "x();\n".repeat(80) + "```\n";
	const { container } = mount({}, [row("one", day(1))], { "Journal/one.md": fenced });
	await settle(20);
	const shown = container.querySelector(".nfo-feed-body > div")?.textContent ?? "";
	assert.equal((shown.match(/```/g)?.length ?? 0) % 2, 0, shown);
});

test("a note holding its own database's feed block does not recurse", async () => {
	markdownRenders.length = 0;
	const body = "before\n\n```notion-db\ndatabase: Journal\nview: feed\n```\n\nafter";
	mount({}, [row("one", day(1))], { "Journal/one.md": body });
	await settle(20);
	assert.doesNotMatch(markdownRenders[0].markdown, /```notion-db/);
	assert.match(markdownRenders[0].markdown, /before[\s\S]*after/);
});

/** An embed brings the block in from another note, where no text check can see it. */
test("a feed drawn inside a feed body shows titles but renders no bodies", async () => {
	markdownRenders.length = 0;
	const rows = [row("one", day(1))];
	let nested = 0;
	markdownHook.run = ({ el }) => {
		if (++nested > 5) return;
		const embed = el.createDiv();
		mount({}, rows, {}, embed);
	};
	try {
		const { container } = mount({}, rows);
		await settle(60);
		assert.equal(nested, 1, "the inner feed rendered a body of its own");
		assert.equal(all(container, ".nfo-feed").length, 2);
	} finally {
		markdownHook.run = undefined;
	}
});

// --- text form -------------------------------------------------------------

test("view: feed parses, and the settings dialog writes it back", () => {
	const parsed = parseViewBlock("database: Journal\nview: feed\ndate: when\nlimit: 3").config;
	assert.equal(parsed?.type, "feed");
	const store = { get: () => schema } as unknown as DatabaseStore;
	const modal = new InsertViewModal({} as never, store, () => undefined, parsed as ViewConfig);
	const block = (modal as unknown as { buildBody(): string }).buildBody();
	const again = parseViewBlock(block.replace(/```(notion-db)?\n?/g, "")).config;
	assert.deepEqual(again, parsed);
});

test("a Windows line ending does not hide a feed block from the check", async () => {
	markdownRenders.length = 0;
	const body = "```notion-db\r\ndatabase: Journal\r\nview: feed\r\n```\r\n";
	mount({}, [row("one", day(1))], { "Journal/one.md": body });
	await settle(20);
	assert.doesNotMatch(markdownRenders[0].markdown, /```notion-db/);
});

test("exporting a feed writes the rows it shows", async () => {
	const rows = [row("old", day(1)), row("new", day(3)), row("mid", day(2))];
	const { container, ctx } = mount({ pageSize: 2 }, rows);
	let exported: string[] = [];
	(ctx.store as unknown as Record<string, unknown>).writeCsv = (_s: unknown, out: DatabaseRow[]) => {
		exported = out.map((each) => each.name);
		return Promise.resolve("x.csv");
	};
	click(container.querySelector('[aria-label="More"]'));
	clickMenuItem("Export to CSV");
	await settle(10);
	assert.deepEqual(exported, titles(container));
	assert.deepEqual(exported, ["new", "mid"]);
});
