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

// --- the network ------------------------------------------------------------

/** What one post hands to Obsidian to draw, without the invisible breaks. */
async function drawn(body: string, { allow = false, notes = {} as Record<string, string> } = {}) {
	markdownRenders.length = 0;
	const { ctx, parent } = mount({}, [], { "Journal/one.md": body, ...notes });
	ctx.allowRemote = allow;
	(ctx.app as unknown as Record<string, unknown>).metadataCache = {
		getFirstLinkpathDest: (link: string) => {
			const path = /\.\w+$/.test(link) ? link : `${link}.md`;
			return path in notes ? { path, extension: path.split(".").pop() } : null;
		},
	};
	ctx.store.rows = () => [row("one", day(1))];
	ctx.refresh();
	await settle(20);
	parent.unload();
	return { raw: markdownRenders[0].markdown, seen: markdownRenders[0].markdown.replace(/\u200b/g, "") };
}

test("remote pictures in a post are links until they are allowed", async () => {
	const body = [
		"![a photo](https://x.example/p.png)",
		'![](//x.example/p.png "t")',
		"[![badge](https://x.example/b.svg)](https://page.example)",
		"![by name][ref]",
		"!![twice](https://x.example/p.png)",
		"",
		"[ref]: https://x.example/r.png",
	].join("\n");
	const { raw, seen } = await drawn(body);
	assert.doesNotMatch(raw, /!\[/);
	assert.match(seen, /^\[a photo\]\(https:\/\/x\.example\/p\.png\)$/m);
	assert.match(seen, /^\[image\]\(\/\/x\.example/m);
	assert.match(seen, /^\[badge\]\(https:\/\/page\.example\)$/m);
	assert.equal((await drawn(body, { allow: true })).raw, body);
});

test("raw HTML that would load something is shown as text until it is allowed", async () => {
	for (const tag of [
		'<img src="https://x.example/p.png">',
		"<IMG\nSRC=//x.example/p.png>",
		'<img alt=">" src="https://x.example/p.png">',
		'<img src="https&#58;//x.example/p.png">',
		'<iframe src="https://x.example"></iframe>',
		'<video poster="https://x.example/p.png"></video>',
		'<source srcset="app://a.png, https://x.example/p.png 2x">',
		'<div style="background: url(https://x.example/p.png)">',
		"<style>@import 'https://x.example/a.css';</style>",
	]) {
		const { raw, seen } = await drawn(tag);
		assert.doesNotMatch(raw, /^<\w/, tag);
		assert.equal(seen, tag);
		assert.equal((await drawn(tag, { allow: true })).raw, tag);
	}
});

/** Each of these reached the web in Obsidian 1.15 with web pictures switched off. */
test("a tag whose end is hard to find is not taken for a harmless one", async () => {
	for (const tag of [
		`<div class=a" title=">" style=background:url(//x.example/p.png)>`,
		`<div class=a' title='>' style=background:url(//x.example/p.png)>`,
		'> <img\n> src="https://x.example/p.png">',
		'> <div\r\n> style="background:url(https://x.example/p.png)">',
		'> <img src="/\n> /x.example/p.png">',
		'> <img src="ht\n> tps:/\n> /x.example/p.png">',
		'<div><a:b/x=">"style="background:url(//x.example/p.png)">',
		'<img %%>%% src="https://x.example/p.png">',
	]) {
		const { raw, seen } = await drawn(tag);
		assert.doesNotMatch(raw, /<(img|div\W+(class|style)|a:b)/, tag);
		assert.equal(seen, tag);
	}
	const harmless = "> <div\n> class='a'>x</div>\n\nif a <b then `Map<string, T[]>` <https://x.example/it's>";
	assert.equal((await drawn(harmless)).raw, harmless);
});

/** Obsidian 1.16.2 keeps `%%` text inside a tag; this is only in case that changes. */
test("a tag with %% in it is shown as text whatever the rest of the note holds", async () => {
	for (const tag of [
		'<img src="/%%a%%/x.example/p.png">',
		'<img sr%%a%%c="https://x.example/p.png">',
	]) {
		const { raw, seen } = await drawn(tag);
		assert.doesNotMatch(raw, /<img/, tag);
		assert.equal(seen, tag);
	}
	const away = "a %%note%% to myself and <b>bold</b> <div class='a'>x</div>";
	assert.equal((await drawn(away)).raw, away);
});

/** Found by a security review: a picture's own data address ran on over the address after it. */
test("a picture's data address does not hide a web address after it", async () => {
	for (const tag of [
		"<img src=data:image/png;base64,AAAA srcset=//x.example/p.png>",
		"<img src=data:image/png;base64,AAAA\nsrcset=https://x.example/p.png>",
	]) {
		const { raw, seen } = await drawn(tag);
		assert.doesNotMatch(raw, /<img/, tag);
		assert.equal(seen, tag);
	}
	const embedded = '<img src="data:image/png;base64,AA//BB" alt="a"> <img src=data:image/gif;base64,R0lG>';
	assert.equal((await drawn(embedded)).raw, embedded);
});

/** Found by a security review: five more ways to load from the web that the filter let through. */
test("a note cannot load from the web through an odd picture, diagram, drawing, tag or formula", async () => {
	const cases: [string, RegExp][] = [
		// An alt text that starts with a bracket is not an embed.
		["![[1] Fig](https://x.example/p.png)", /!\[/],
		["[![[1] Fig](https://x.example/p.png)](https://page.example)", /!\[/],
		// A diagram node can hold a picture.
		['```mermaid\nflowchart TD\nA@{ img: "https://x.example/p.png", label: "x", w: 60, h: 60 }\n```', /mermaid/],
		['- ```mermaid\n  flowchart TD\n  A@{ img: "https://x.example/p.png", label: "x" }\n  ```', /mermaid/],
		// A paint attribute's address, with `url(` disguised.
		['<svg><path d="M0 0L9 9" mask="&#117;rl(https://x.example/a.svg#a)"/></svg>', /<path/],
		['<svg><path d="M0 0L9 9" marker-start="u\\72l(https://x.example/a.svg#a)"/></svg>', /<path/],
		['<svg><rect width=9 height=9 fill="url&lpar;https://x.example/a.svg#a)"/></svg>', /<rect/],
		// A tag that looks whole, until Obsidian drops the definition line that holds its closing quote.
		['<div title="\n\n[d]: u \'x">\'\n\n[t](x/style=background:url(https://x.example/p.png);a:)', /<div/],
		// A formula's cursor.
		["$\\style{cursor:url(https://x.example/c.png),auto}{x}$", /\\style/],
		// A macro can stand for it, and CSS can spell the address in escapes.
		["$\\let\\x\\style \\x{cursor:url(https://x.example/c.png),auto}{x}$", /\\style/],
		["$\\style{cursor:url(\\68 \\74 \\74 \\70 \\73 \\3a \\2f \\2f x.example/c.png),auto}{x}$", /\\style/],
		// A line of fence characters inside a diagram does not end it for Obsidian.
		['```mermaid\nflowchart TD\n~~~\nA@{ img: "https://x.example/p.png" }\n```', /mermaid/],
		['```mermaid\nflowchart TD\n````\nA@{ img: "https://x.example/p.png" }\n```', /mermaid/],
	];
	for (const [text, loads] of cases) {
		const { raw } = await drawn(text);
		assert.doesNotMatch(raw, loads, text);
	}
	// A note with no web address in it, and a diagram with no picture, are left alone.
	const calm = ["```mermaid\nflowchart TD\nA --> B\n```", "$\\style{color:red}{x}$", "<svg><path fill=red d=\"M0 0\"/></svg>"].join("\n\n");
	assert.equal((await drawn(calm)).raw, calm);
});

test("what is stored in the vault, links and code samples are left as written", async () => {
	const local = [
		'![a](Pics/a%20(1).png "t") ![b](<a b.jpg>) ![c](data:image/png;base64,AA//BB) ![[p.png]]',
		'<img src="app://local/p.png"> <img src="data:image/png;base64,AA//BB"> <b style="color: red">x</b>',
		'[link](https://x.example) <a href="https://x.example">link</a> <https://x.example>',
	].join("\n\n");
	assert.equal((await drawn(local, { notes: { "p.png": "" } })).raw, local);
	const sample = 'Write `![a](https://x.example/p.png)` or:\n\n```html\n<img src="https://x.example/p.png">\n```';
	assert.equal((await drawn(sample)).seen, sample);
});

/** Obsidian draws an embedded note itself, with whatever is in it. */
test("an embedded note is a link when it, or one inside it, holds something remote", async () => {
	const notes = {
		"Plain.md": "just words, and ![[Plain]] itself",
		"Remote.md": "![x](https://x.example/p.png)",
		"Outer.md": "![[Remote#Part]]",
		"Board.canvas": "",
	};
	const { raw } = await drawn("![[Plain]] ![[Remote]] ![[Outer|o]] ![[Board.canvas]] ![[Missing]]", { notes });
	assert.deepEqual(raw.match(/!?\[\[[^\]]+/g), ["![[Plain", "[[Remote", "[[Outer|o", "[[Board.canvas", "![[Missing"]);
});
