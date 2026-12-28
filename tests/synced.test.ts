/**
 * Synced blocks: one note holds the text, and every copy is an ordinary embed
 * of it that can be edited where it stands. What matters most is that no path
 * through this loses what somebody typed.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { click, installDom, settle, texts, type } from "./dom";

installDom();

import { Notice } from "./obsidian-stub";
import { TFile } from "obsidian";
import { blockAround, findEmbeds, noteName, spliceEmbed, splitNote } from "../src/db/synced";
import { SyncedBlocks } from "../src/ui/synced";
import { DatabaseStore } from "../src/db/store";

/* ---------------------------------------------------------------------- text */

test("a note's frontmatter is kept apart from its text", () => {
	assert.deepEqual(splitNote("---\na: 1\n---\nBody\n"), { head: "---\na: 1\n---\n", body: "Body\n" });
	assert.deepEqual(splitNote("---\r\na: 1\r\n---\r\nBody"), { head: "---\r\na: 1\r\n---\r\n", body: "Body" });
	assert.deepEqual(splitNote("No frontmatter\n---\nx"), { head: "", body: "No frontmatter\n---\nx" });
});

test("unsyncing keeps a quote or a list intact", () => {
	const unsync = (text: string) => spliceEmbed(text, findEmbeds(text)[0], "one\ntwo");
	assert.equal(unsync("a\n![[x]]\nb"), "a\none\ntwo\nb");
	assert.equal(unsync("> ![[x|alias]]"), "> one\n> two");
	assert.equal(unsync("  - ![[x]]"), "  - one\n    two");
	assert.equal(unsync("$& ![[x]]"), "$& one\ntwo");
});

test("the block around the cursor is a paragraph, a list or a whole code fence", () => {
	const lines = ["---", "a: 1", "---", "# Title", "one", "two", "", "```", "a", "", "b", "```", ""];
	assert.deepEqual(blockAround(lines, 5), { from: 4, to: 5 });
	assert.deepEqual(blockAround(lines, 3), { from: 3, to: 3 });
	assert.deepEqual(blockAround(lines, 10), { from: 7, to: 11 });
	assert.equal(blockAround(lines, 6), null);
	assert.equal(blockAround(lines, 1), null);
});

test("a synced note is named after its first words", () => {
	assert.equal(noteName("## Opening hours: [[Shop|our shop]]?\nMore"), "Opening hours our shop");
	assert.equal(noteName("- [ ] Buy milk"), "Buy milk");
	assert.equal(noteName("```\n```"), "Synced block");
	assert.ok(noteName("word ".repeat(30)).length <= 40);
});

/* --------------------------------------------------------------------- vault */

const HEAD = "---\nnotion-synced: true\n---\n";
const ORIGINAL = "Synced blocks/Hours.md";

function vault(initial: Record<string, string>) {
	const contents = new Map(Object.entries(initial));
	const handles = new Map<string, TFile>();
	const opened: string[] = [];
	const handle = (path: string): TFile => {
		let file = handles.get(path);
		if (!file) {
			const basename = path.split("/").pop()!.replace(/\.md$/, "");
			file = Object.assign(new TFile(), { path, basename, extension: "md" });
			handles.set(path, file);
		}
		return file;
	};
	const views: { containerEl: HTMLElement; file: TFile }[] = [];
	const app = {
		vault: {
			getAbstractFileByPath: (path: string) =>
				contents.has(path) ? handle(path) : path === "Synced blocks" ? { path } : null,
			read: async (file: TFile) => contents.get(file.path)!,
			process: async (file: TFile, change: (data: string) => string) => {
				contents.set(file.path, change(contents.get(file.path)!));
			},
			create: async (path: string, data: string) => {
				contents.set(path, data);
				return handle(path);
			},
			createFolder: async () => undefined,
			getMarkdownFiles: () => [...contents.keys()].map(handle),
		},
		metadataCache: {
			getFirstLinkpathDest: (link: string) => (contents.has(`${link}.md`) ? handle(`${link}.md`) : null),
			getFileCache: (file: TFile) => ({
				frontmatter: contents.get(file.path)?.startsWith(HEAD.trimEnd()) ? { "notion-synced": true } : undefined,
			}),
		},
		workspace: {
			openLinkText: async (link: string) => void opened.push(link),
			getLeavesOfType: () => views.map((view) => ({ view })),
		},
	};
	const store = new DatabaseStore(app as never, async () => undefined);
	const synced = new SyncedBlocks(app as never, store);
	/** A copy as Obsidian draws it, inside a note's view. */
	const copy = (source: string, src = "Synced blocks/Hours") => {
		const containerEl = document.createElement("div");
		document.body.appendChild(containerEl);
		views.push({ containerEl, file: handle(source) });
		const embed = containerEl.createDiv({ cls: "internal-embed markdown-embed", attr: { src } });
		embed.createDiv({ cls: "markdown-embed-content", text: "rendered by Obsidian" });
		return embed;
	};
	return { app, synced, contents, copy, opened, handle };
}

const button = (root: HTMLElement, label: string) =>
	[...root.querySelectorAll("button")].find((b) => b.textContent === label);

const lastNotice = () => Notice.shown[Notice.shown.length - 1]?.message ?? "";

async function edit(embed: HTMLElement, text: string): Promise<HTMLTextAreaElement> {
	click(button(embed, "Edit"));
	await settle(5);
	const area = embed.querySelector("textarea")!;
	type(area, text);
	return area;
}

/* ------------------------------------------------------------------- copies */

test("a copy says it is synced, where the original is, and jumps there", () => {
	const v = vault({ [ORIGINAL]: `${HEAD}9 to 5\n`, "A.md": "![[Synced blocks/Hours]]" });
	const embed = v.copy("A.md");
	v.synced.decorate(embed);
	v.synced.decorate(embed);
	assert.equal(embed.querySelectorAll(".nfo-synced").length, 1);
	assert.match(embed.querySelector(".nfo-synced")!.textContent ?? "", /Synced block/);
	click(button(embed, "Synced blocks/Hours"));
	assert.deepEqual(v.opened, [ORIGINAL]);
	assert.equal(embed.querySelector(".markdown-embed-content")?.textContent, "rendered by Obsidian");
});

test("an ordinary embed is left alone", () => {
	const v = vault({ "Note.md": "text", "A.md": "![[Note]]" });
	const embed = v.copy("A.md", "Note");
	v.synced.decorate(embed);
	assert.equal(embed.querySelector(".nfo-synced"), null);
});

test("editing a copy writes the original and keeps its frontmatter", async () => {
	const v = vault({ [ORIGINAL]: `${HEAD}\n9 to 5\n`, "A.md": "![[Synced blocks/Hours]]" });
	const embed = v.copy("A.md");
	v.synced.decorate(embed);
	const area = await edit(embed, "10 to 6\nSaturdays too");
	click(button(embed, "Save"));
	await settle(5);
	assert.equal(v.contents.get(ORIGINAL), `${HEAD}\n10 to 6\nSaturdays too\n`);
	assert.ok(!area.isConnected, "the editor closed");
});

test("two copies edited at once lose nothing", async () => {
	const v = vault({ [ORIGINAL]: `${HEAD}9 to 5\n`, "A.md": "", "B.md": "" });
	const first = v.copy("A.md");
	const second = v.copy("B.md");
	v.synced.decorate(first);
	v.synced.decorate(second);
	await edit(first, "from the first");
	const area = await edit(second, "from the second");

	click(button(first, "Save"));
	await settle(5);
	click(button(second, "Save"));
	await settle(5);

	assert.equal(v.contents.get(ORIGINAL), `${HEAD}from the first\n`, "not written over");
	assert.equal(area.value, "from the second", "their text is kept");
	assert.match(lastNotice(), /changed while you were editing/);
	assert.match(second.textContent ?? "", /from the first/);

	// Having seen the other version, they may choose theirs.
	click(button(second, "Save over it"));
	await settle(5);
	assert.equal(v.contents.get(ORIGINAL), `${HEAD}from the second\n`);
});

test("a redraw brings the unsaved text back, and two copies in one note cannot clobber each other", async () => {
	const v = vault({ [ORIGINAL]: `${HEAD}9 to 5\n`, "A.md": "" });
	const embed = v.copy("A.md");
	v.synced.decorate(embed);
	await edit(embed, "half typed");

	const other = v.copy("A.md");
	v.synced.decorate(other);
	click(button(other, "Edit"));
	await settle(5);
	assert.equal(other.querySelector("textarea"), null);
	assert.match(lastNotice(), /already open/);

	other.remove();
	embed.empty();
	v.synced.decorate(embed);
	assert.equal(embed.querySelector("textarea")?.value, "half typed");
	click(button(embed, "Cancel"));
	embed.empty();
	v.synced.decorate(embed);
	assert.equal(embed.querySelector("textarea"), null, "cancelled is gone");
});

test("a copy whose original is gone says so and blanks nothing", async () => {
	const note = "before\n![[Synced blocks/Hours]]\nafter";
	const v = vault({ "A.md": note });
	const embed = v.copy("A.md");
	v.synced.decorate(embed);
	assert.match(embed.textContent ?? "", /original of this synced block is gone/);
	assert.match(embed.textContent ?? "", /rendered by Obsidian/);
	assert.deepEqual(texts(embed, "button"), []);
	assert.equal(v.contents.get("A.md"), note);
});

test("saving after the original was deleted keeps the text", async () => {
	const v = vault({ [ORIGINAL]: `${HEAD}9 to 5\n`, "A.md": "" });
	const embed = v.copy("A.md");
	v.synced.decorate(embed);
	const area = await edit(embed, "precious");
	v.contents.delete(ORIGINAL);
	click(button(embed, "Save"));
	await settle(5);
	assert.equal(area.value, "precious");
	assert.ok(area.isConnected);
	assert.match(lastNotice(), /gone/);
});

test("a block that contains itself is not edited or followed", () => {
	const v = vault({ [ORIGINAL]: `${HEAD}![[Synced blocks/Hours]]\n`, "A.md": "![[Synced blocks/Hours]]" });
	const outer = v.copy("A.md");
	const inner = outer.querySelector<HTMLElement>(".markdown-embed-content")!.createDiv({
		cls: "internal-embed",
		attr: { src: "Synced blocks/Hours" },
	});
	v.synced.decorate(outer);
	v.synced.decorate(inner);
	assert.match(inner.textContent ?? "", /contains itself/);
	assert.ok(inner.hasClass("nfo-synced-loop"));
	assert.deepEqual(texts(inner, "button"), []);

	const own = v.copy(ORIGINAL);
	v.synced.decorate(own);
	assert.match(own.textContent ?? "", /contains itself/);
});

/* ------------------------------------------------------------------ unsync */

test("unsyncing turns one copy into ordinary text and leaves the original", async () => {
	const v = vault({ [ORIGINAL]: `${HEAD}9 to 5\n`, "A.md": "open\n![[Synced blocks/Hours]]\nshut" });
	const embed = v.copy("A.md");
	v.synced.decorate(embed);
	click(button(embed, "Unsync"));
	await settle(5);
	assert.equal(v.contents.get("A.md"), "open\n9 to 5\nshut");
	assert.equal(v.contents.get(ORIGINAL), `${HEAD}9 to 5\n`);
});

test("with two copies in a note, unsync will not guess", async () => {
	const note = "![[Synced blocks/Hours]]\n\n![[Synced blocks/Hours]]";
	const v = vault({ [ORIGINAL]: `${HEAD}9 to 5\n`, "A.md": note });
	const embed = v.copy("A.md");
	v.synced.decorate(embed);
	click(button(embed, "Unsync"));
	await settle(5);
	assert.equal(v.contents.get("A.md"), note);
	assert.match(lastNotice(), /several copies/);
});

/* --------------------------------------------------------------- the editor */

interface Pos {
	line: number;
	ch: number;
}

function editorFor(text: string, from: Pos, to: Pos = from) {
	const state = { text };
	const offset = (pos: Pos) =>
		state.text.split("\n").slice(0, pos.line).reduce((n, line) => n + line.length + 1, 0) + pos.ch;
	const editor = {
		getCursor: (side?: string) => (side === "to" ? to : from),
		getLine: (line: number) => state.text.split("\n")[line],
		lineCount: () => state.text.split("\n").length,
		getValue: () => state.text,
		getRange: (a: Pos, b: Pos) => state.text.slice(offset(a), offset(b)),
		replaceRange: (insert: string, a: Pos, b: Pos = a) => {
			state.text = state.text.slice(0, offset(a)) + insert + state.text.slice(offset(b));
		},
		focus: () => undefined,
	};
	return { editor: editor as never, state };
}

test("turning a selection into a synced block stores the text once", async () => {
	const v = vault({});
	const { editor, state } = editorFor("keep\nMon to Fri\n\n9 to 5\nafter", { line: 1, ch: 0 }, { line: 3, ch: 6 });
	await v.synced.turnInto(editor);
	assert.equal(state.text, "keep\n![[Synced blocks/Mon to Fri]]\nafter");
	assert.equal(v.contents.get("Synced blocks/Mon to Fri.md"), `${HEAD}Mon to Fri\n\n9 to 5\n`);
});

test("with nothing selected it takes the paragraph, and part of a line gets its own", async () => {
	const v = vault({});
	const whole = editorFor("one\ntwo\n\nthree", { line: 1, ch: 0 });
	await v.synced.turnInto(whole.editor);
	assert.equal(whole.state.text, "![[Synced blocks/one]]\n\nthree");

	const part = editorFor("say hello now", { line: 0, ch: 4 }, { line: 0, ch: 9 });
	await v.synced.turnInto(part.editor);
	assert.equal(part.state.text, "say \n![[Synced blocks/hello]]\n now");
});

test("a second block with the same words gets its own note", async () => {
	const v = vault({ "Synced blocks/one.md": `${HEAD}first\n` });
	const { editor, state } = editorFor("one", { line: 0, ch: 0 });
	await v.synced.turnInto(editor);
	assert.equal(state.text, "![[Synced blocks/one 2]]");
	assert.equal(v.contents.get("Synced blocks/one.md"), `${HEAD}first\n`);
});

test("pasting a copy, and unsyncing the one on the cursor's line", async () => {
	const v = vault({ [ORIGINAL]: `${HEAD}9 to 5\n` });
	const { editor, state } = editorFor("hi\n", { line: 1, ch: 0 });
	v.synced.pasteCopy(editor, v.handle(ORIGINAL), "A.md");
	assert.equal(state.text, "hi\n![[Synced blocks/Hours]]");

	await v.synced.unsyncAtCursor(editor, "A.md");
	assert.equal(state.text, "hi\n9 to 5");

	const self = editorFor("", { line: 0, ch: 0 });
	v.synced.pasteCopy(self.editor, v.handle(ORIGINAL), ORIGINAL);
	assert.equal(self.state.text, "");
	assert.match(lastNotice(), /contain itself/);
});

test("unsyncing on the cursor's line leaves a copy with no original alone", async () => {
	const v = vault({});
	const { editor, state } = editorFor("![[Synced blocks/Hours]]", { line: 0, ch: 0 });
	await v.synced.unsyncAtCursor(editor, "A.md");
	assert.equal(state.text, "![[Synced blocks/Hours]]");
	assert.match(lastNotice(), /gone/);
});

/* ---------------------------------------------------------------- watching */

test("copies that appear later are decorated, and again after Obsidian redraws one", async () => {
	const v = vault({ [ORIGINAL]: `${HEAD}9 to 5\n` });
	const stop = v.synced.observe(document);
	const embed = v.copy("A.md");
	await settle(5);
	assert.ok(embed.querySelector(".nfo-synced"));
	embed.empty();
	embed.createDiv({ text: "redrawn" });
	await settle(5);
	assert.ok(embed.querySelector(".nfo-synced"));
	stop();
});

test("an original that is only frontmatter gets its text on a new line", async () => {
	const v = vault({ [ORIGINAL]: HEAD.trimEnd(), "A.md": "![[Synced blocks/Hours]]" });
	const embed = v.copy("A.md");
	v.synced.decorate(embed);
	await edit(embed, "hello");
	click(button(embed, "Save"));
	await settle(5);
	assert.equal(v.contents.get(ORIGINAL), `${HEAD}hello\n`);
});

test("a new original steps round a name that differs only in case", async () => {
	const v = vault({ "Synced blocks/hours.md": "theirs" });
	const make = v.app.vault.create;
	v.app.vault.create = async (path: string, data: string) => {
		if ([...v.contents.keys()].some((each) => each.toLowerCase() === path.toLowerCase())) {
			throw new Error("File already exists.");
		}
		return make(path, data);
	};
	const file = await (v.synced as unknown as { create(text: string): Promise<TFile> }).create("Hours");
	assert.equal(file.path, "Synced blocks/Hours 2.md");
	assert.equal(v.contents.get("Synced blocks/hours.md"), "theirs");
});

/* ------------------------------------------------------------- typing in place */

const dblclick = (el: Element) => el.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
const press = (el: Element, key: string, mods: { ctrlKey?: boolean; metaKey?: boolean } = {}) =>
	el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mods }));

test("double-clicking a copy opens it for typing, with the cursor at the end", async () => {
	const v = vault({ [ORIGINAL]: `${HEAD}9 to 5\n`, "A.md": "" });
	const embed = v.copy("A.md");
	v.synced.decorate(embed);
	dblclick(embed.querySelector(".markdown-embed-content")!);
	await settle(5);
	const area = embed.querySelector("textarea")!;
	assert.ok(area, "the editor is there, without pressing Edit");
	assert.equal(area.value, "9 to 5");
	assert.equal(document.activeElement, area, "and ready to type");
	assert.equal(area.selectionStart, area.value.length);
	assert.equal(area.selectionEnd, area.value.length);
});

test("double-clicking a copy again does not open a second editor", async () => {
	const v = vault({ [ORIGINAL]: `${HEAD}9 to 5\n`, "A.md": "" });
	const embed = v.copy("A.md");
	v.synced.decorate(embed);
	const content = embed.querySelector(".markdown-embed-content")!;
	dblclick(content);
	await settle(5);
	type(embed.querySelector("textarea"), "half typed");
	dblclick(content);
	await settle(5);
	assert.equal(embed.querySelectorAll("textarea").length, 1);
	assert.equal(embed.querySelector("textarea")!.value, "half typed", "nothing typed is lost");
});

test("a double-click on the bar, a link, a button, a box or a field does not open it", async () => {
	const v = vault({ [ORIGINAL]: `${HEAD}9 to 5\n`, "A.md": "" });
	const embed = v.copy("A.md");
	const content = embed.querySelector(".markdown-embed-content")!;
	const link = content.createEl("a", { text: "a link", attr: { href: "x" } });
	const inLink = link.createEl("span", { text: "inside it" });
	const task = content.createEl("input", { attr: { type: "checkbox" } });
	const field = content.createEl("input", { attr: { type: "text" } });
	const control = content.createEl("button", { text: "a button" });
	v.synced.decorate(embed);
	for (const target of [embed.querySelector(".nfo-synced")!, link, inLink, task, field, control]) {
		dblclick(target);
		await settle(5);
		assert.equal(embed.querySelector("textarea"), null, target.outerHTML.slice(0, 40));
	}
});

test("a copy that has lost its original, or contains itself, is not opened by double-clicking", async () => {
	const lost = vault({ "A.md": "" });
	const missing = lost.copy("A.md", "Synced blocks/Gone");
	lost.synced.decorate(missing);
	dblclick(missing.querySelector(".markdown-embed-content")!);
	await settle(5);
	assert.equal(missing.querySelector("textarea"), null);

	const loop = vault({ [ORIGINAL]: `${HEAD}9 to 5\n` });
	const self = loop.copy(ORIGINAL);
	loop.synced.decorate(self);
	dblclick(self.querySelector(".markdown-embed-content")!);
	await settle(5);
	assert.equal(self.querySelector("textarea"), null);
});

test("Ctrl+Enter, or Cmd+Enter, saves what was typed and closes the editor", async () => {
	for (const mods of [{ ctrlKey: true }, { metaKey: true }]) {
		const v = vault({ [ORIGINAL]: `${HEAD}9 to 5\n`, "A.md": "" });
		const embed = v.copy("A.md");
		v.synced.decorate(embed);
		dblclick(embed.querySelector(".markdown-embed-content")!);
		await settle(5);
		const area = embed.querySelector("textarea")!;
		type(area, "10 to 6");
		assert.equal(press(area, "Enter", mods), false, "the key is taken, so no new line is typed");
		await settle(5);
		assert.equal(v.contents.get(ORIGINAL), `${HEAD}10 to 6\n`);
		assert.ok(!area.isConnected, "closed");
	}
});

test("a plain Enter is only a new line", async () => {
	const v = vault({ [ORIGINAL]: `${HEAD}9 to 5\n`, "A.md": "" });
	const embed = v.copy("A.md");
	v.synced.decorate(embed);
	dblclick(embed.querySelector(".markdown-embed-content")!);
	await settle(5);
	const area = embed.querySelector("textarea")!;
	type(area, "one");
	assert.equal(press(area, "Enter"), true, "left to the field");
	await settle(5);
	assert.equal(v.contents.get(ORIGINAL), `${HEAD}9 to 5\n`, "nothing saved");
	assert.ok(area.isConnected);
});

test("Escape closes an editor nothing was typed in, and never one that has text in it", async () => {
	const v = vault({ [ORIGINAL]: `${HEAD}9 to 5\n`, "A.md": "" });
	const embed = v.copy("A.md");
	v.synced.decorate(embed);
	dblclick(embed.querySelector(".markdown-embed-content")!);
	await settle(5);
	const area = embed.querySelector("textarea")!;
	type(area, "half typed");
	press(area, "Escape");
	await settle(5);
	assert.ok(area.isConnected, "typed text stays");
	assert.equal(area.value, "half typed");

	type(area, "9 to 5");
	press(area, "Escape");
	await settle(5);
	assert.ok(!area.isConnected, "back to what it was, so it closes");
	assert.equal(v.contents.get(ORIGINAL), `${HEAD}9 to 5\n`);
});

test("saving from the keyboard still stops when the original changed meanwhile", async () => {
	const v = vault({ [ORIGINAL]: `${HEAD}9 to 5\n`, "A.md": "" });
	const embed = v.copy("A.md");
	v.synced.decorate(embed);
	dblclick(embed.querySelector(".markdown-embed-content")!);
	await settle(5);
	const area = embed.querySelector("textarea")!;
	type(area, "mine");
	v.contents.set(ORIGINAL, `${HEAD}theirs\n`);
	press(area, "Enter", { ctrlKey: true });
	await settle(5);
	assert.equal(v.contents.get(ORIGINAL), `${HEAD}theirs\n`, "not written over");
	assert.ok(area.isConnected);
	assert.equal(area.value, "mine");
});

test("text typed while a save is under way is kept, not closed over", async () => {
	const v = vault({ [ORIGINAL]: `${HEAD}9 to 5\n`, "A.md": "" });
	const embed = v.copy("A.md");
	v.synced.decorate(embed);
	dblclick(embed.querySelector(".markdown-embed-content")!);
	await settle(5);
	const area = embed.querySelector("textarea")!;
	type(area, "10 to 6");
	press(area, "Enter", { ctrlKey: true });
	type(area, "10 to 6, and then more");
	await settle(5);
	assert.equal(v.contents.get(ORIGINAL), `${HEAD}10 to 6\n`, "what was sent is saved");
	assert.ok(area.isConnected, "the box stays for what came after");
	assert.equal(area.value, "10 to 6, and then more");
	press(area, "Enter", { ctrlKey: true });
	await settle(5);
	assert.equal(v.contents.get(ORIGINAL), `${HEAD}10 to 6, and then more\n`);
	assert.ok(!area.isConnected);
});

/** Obsidian reads the file before it calls back, so there is time to type in between. */
test("text typed as a save starts is not written, nor taken for a conflict later", async () => {
	const v = vault({ [ORIGINAL]: `${HEAD}9 to 5\n`, "A.md": "" });
	const embed = v.copy("A.md");
	v.synced.decorate(embed);
	const process = v.app.vault.process;
	v.app.vault.process = async (file: TFile, change: (data: string) => string) => {
		await settle(20);
		await process(file, change);
	};
	dblclick(embed.querySelector(".markdown-embed-content")!);
	await settle(5);
	const area = embed.querySelector("textarea")!;
	type(area, "one");
	press(area, "Enter", { ctrlKey: true });
	type(area, "one two");
	await settle(60);
	assert.equal(v.contents.get(ORIGINAL), `${HEAD}one\n`, "only what was sent is written");
	assert.ok(area.isConnected, "the box stays for what came after");
	type(area, "one two three");
	press(area, "Enter", { ctrlKey: true });
	await settle(60);
	assert.equal(v.contents.get(ORIGINAL), `${HEAD}one two three\n`);
	assert.ok(!area.isConnected, "the second save was not a conflict with the first");
});

test("after Save over it, typing during the save clears the old clash message", async () => {
	const v = vault({ [ORIGINAL]: `${HEAD}9 to 5\n`, "A.md": "" });
	const embed = v.copy("A.md");
	v.synced.decorate(embed);
	dblclick(embed.querySelector(".markdown-embed-content")!);
	await settle(5);
	const area = embed.querySelector("textarea")!;
	type(area, "mine");
	v.contents.set(ORIGINAL, `${HEAD}theirs\n`);
	press(area, "Enter", { ctrlKey: true });
	await settle(5);
	assert.ok(embed.querySelector(".nfo-synced-theirs"), "the clash is shown");
	const process = v.app.vault.process;
	v.app.vault.process = async (file: TFile, change: (data: string) => string) => {
		await settle(20);
		await process(file, change);
	};
	press(area, "Enter", { ctrlKey: true });
	type(area, "mine and more");
	await settle(60);
	assert.equal(embed.querySelector(".nfo-synced-theirs"), null, "what they wrote is no longer what is there");
	assert.equal(button(embed, "Save over it"), undefined);
});
