import { App, Editor, EditorPosition, FuzzySuggestModal, Notice, Plugin, TFile } from "obsidian";
import { DatabaseStore } from "../db/store";
import {
	blockAround,
	findEmbeds,
	LINE_PREFIX,
	noteName,
	spliceEmbed,
	splitNote,
	tidy,
	Embed,
} from "../db/synced";
import { runDetached } from "../utils/async";

/**
 * Synced blocks on screen and in the editor.
 *
 * Obsidian draws a copy -- an embed of the original's note -- and this adds a
 * bar to it that says so and edits the original in place. Nothing is stored
 * anywhere but the notes.
 */

const FOLDER = "Synced blocks";
const MARK = "notion-synced";

interface Draft {
	/** The original's body as it was when the editor opened. */
	base: string;
	text: string;
	area?: HTMLTextAreaElement;
	/** The newer body, once a save has run into one. */
	theirs?: string;
}

export class SyncedBlocks {
	/** Unsaved text, by note and original, so a redraw cannot take it away. */
	private drafts = new Map<string, Draft>();
	/** Copies that already open for typing when double-clicked, so a redraw adds no second listener. */
	private typable = new WeakSet<HTMLElement>();

	constructor(
		private app: App,
		private store: DatabaseStore
	) {}

	/** Decorate copies as they appear in a window, until the returned stop is called. */
	observe(doc: Document): () => void {
		const view = doc.defaultView;
		if (!view) return () => undefined;
		const within = (root: Element): void => {
			if (root.matches(".internal-embed")) this.decorate(root as HTMLElement);
			root.querySelectorAll<HTMLElement>(".internal-embed").forEach((embed) => this.decorate(embed));
		};
		const observer = new view.MutationObserver((records) => {
			for (const record of records) {
				// Obsidian fills, and later refills, an embed it has already placed.
				const embed = (record.target as Element).closest?.<HTMLElement>(".internal-embed");
				if (embed) this.decorate(embed);
				record.addedNodes.forEach((node) => {
					if (node.nodeType === 1) within(node as Element);
				});
			}
		});
		observer.observe(doc.body, { childList: true, subtree: true });
		within(doc.body);
		return () => observer.disconnect();
	}

	decorate(embed: HTMLElement): void {
		if (Array.from(embed.children).some((child) => child.classList.contains("nfo-synced"))) return;
		const src = embed.getAttribute("src");
		if (!src || src.includes("#")) return;
		const source = this.sourceOf(embed);
		const original = this.find(src, source);
		if (original ? !this.isOriginal(original) : !src.startsWith(`${FOLDER}/`)) return;

		const bar = embed.createDiv({ cls: "nfo-synced", prepend: true });
		// Otherwise a click or a key moves Obsidian's cursor into the embed.
		for (const type of ["click", "mousedown", "keydown"]) {
			bar.addEventListener(type, (evt) => evt.stopPropagation());
		}

		if (!original) {
			bar.createSpan({
				text: `The original of this synced block is gone (${src}). Nothing here was changed.`,
			});
			const draft = this.drafts.get(`${source}\n${src}.md`);
			if (draft) bar.createEl("textarea", { attr: { "aria-label": "Unsaved text" } }).value = draft.text;
			return;
		}
		if (this.containsItself(embed, original, source)) {
			embed.addClass("nfo-synced-loop");
			bar.createSpan({ text: "This synced block contains itself." });
			return;
		}

		bar.createSpan({ cls: "nfo-synced-label", text: "Synced block" });
		this.button(bar, original.path.replace(/\.md$/, ""), () => {
			void this.app.workspace.openLinkText(original.path, source);
		});
		this.button(bar, "Edit", () => {
			runDetached("open that synced block", () => this.edit(embed, original, source));
		});
		// A copy inside another embed belongs to that note, not to this one.
		if (source && !embed.parentElement?.closest(".internal-embed")) {
			this.button(bar, "Unsync", () => {
				runDetached("unsync that copy", () => this.unsync(original, source));
			});
		}

		this.openOnDoubleClick(embed);

		const draft = this.drafts.get(`${source}\n${original.path}`);
		if (draft && !draft.area?.isConnected) this.showEditor(bar, original.path, source, draft);
	}

	/**
	 * Double-click the text of a copy to type in it, with no button to find first.
	 * Links, boxes, fields and the bar keep their own double-click, and a block
	 * inside another block is opened by its own copy, not by the one around it.
	 */
	private openOnDoubleClick(embed: HTMLElement): void {
		if (this.typable.has(embed)) return;
		this.typable.add(embed);
		embed.addEventListener("dblclick", (evt) => {
			const target = evt.target instanceof Element ? evt.target : null;
			const skip = ".nfo-synced, a, button, input, textarea, select, summary, [contenteditable='true']";
			if (!target || target.closest(skip) || target.closest(".internal-embed") !== embed) return;
			const src = embed.getAttribute("src");
			const source = this.sourceOf(embed);
			const original = src ? this.find(src, source) : null;
			if (!original || !this.isOriginal(original) || this.containsItself(embed, original, source)) return;
			runDetached("open that synced block", () => this.edit(embed, original, source));
		});
	}

	/** Move the selection, or the block at the cursor, into a note of its own. */
	async turnInto(editor: Editor): Promise<void> {
		let from = editor.getCursor("from");
		let to = editor.getCursor("to");
		if (!editor.getRange(from, to).trim()) {
			const lines = editor.getValue().split("\n");
			const block = blockAround(lines, from.line);
			if (block) {
				from = { line: block.from, ch: 0 };
				to = { line: block.to, ch: lines[block.to].length };
			}
		}
		if (from.line < splitNote(editor.getValue()).head.split("\n").length - 1) {
			new Notice("The properties of a note cannot be synced.");
			return;
		}
		const original = editor.getRange(from, to);
		const content = tidy(original);
		const [only, ...others] = findEmbeds(content);
		if (only && others.length === 0 && only.length === content.length) {
			const target = this.find(only.link, "");
			if (target && this.isOriginal(target)) {
				new Notice("This is already a synced block.");
				return;
			}
		}

		const file = await this.create(content);
		if (editor.getRange(from, to) !== original) {
			new Notice(`The note changed meanwhile, so the text was left there. A copy is in ${file.path}.`);
			return;
		}
		editor.replaceRange(this.onOwnLine(editor, file, from, to), from, to);
	}

	/** Choose a synced block and put a copy of it at the cursor. */
	insertCopy(editor: Editor, source: string): void {
		const originals = this.app.vault.getMarkdownFiles().filter((file) => this.isOriginal(file));
		if (originals.length === 0) {
			new Notice("No synced blocks yet. Select some text and turn it into one.");
			return;
		}
		new OriginalPicker(this.app, originals, (file) => this.pasteCopy(editor, file, source)).open();
	}

	pasteCopy(editor: Editor, original: TFile, source: string): void {
		if (original.path === source) {
			new Notice("A synced block cannot contain itself.");
			return;
		}
		const cursor = editor.getCursor();
		editor.replaceRange(this.onOwnLine(editor, original, cursor, cursor), cursor);
	}

	/** Turn the copy on the cursor's line into ordinary text. */
	async unsyncAtCursor(editor: Editor, source: string): Promise<void> {
		const { line, ch } = editor.getCursor();
		const text = editor.getLine(line);
		const copies = findEmbeds(text)
			.map((embed) => ({ embed, original: this.find(embed.link, source) }))
			.filter(({ embed, original }) =>
				original ? this.isOriginal(original) : embed.link.startsWith(`${FOLDER}/`)
			);
		const under = ({ embed }: { embed: Embed }) => ch >= embed.index && ch <= embed.index + embed.length;
		const copy = copies.find(under) ?? (copies.length === 1 ? copies[0] : undefined);
		if (!copy) {
			new Notice("Click a line that holds a synced copy first.");
			return;
		}
		if (!copy.original) {
			new Notice("The original of this synced block is gone, so the copy was left as it is.");
			return;
		}
		const content = tidy(splitNote(await this.app.vault.read(copy.original)).body);
		if (editor.getLine(line) !== text) return;
		editor.replaceRange(spliceEmbed(text, copy.embed, content), { line, ch: 0 }, { line, ch: text.length });
	}

	private async unsync(original: TFile, source: string): Promise<void> {
		const note = this.store.getFile(source);
		if (!note) return;
		if (this.drafts.has(`${source}\n${original.path}`)) {
			new Notice("Save or cancel your edit before unsyncing.");
			return;
		}
		const content = tidy(splitNote(await this.app.vault.read(original)).body);
		let found = 0;
		await this.app.vault.process(note, (data) => {
			const copies = findEmbeds(data).filter(
				(embed) => this.find(embed.link, source)?.path === original.path
			);
			found = copies.length;
			// With more than one there is no telling which was clicked.
			return found === 1 ? spliceEmbed(data, copies[0], content) : data;
		});
		if (found === 0) new Notice("Open the note that holds this copy to unsync it.");
		if (found > 1) {
			new Notice("This note has several copies. Click the line of one and run the unsync command.");
		}
	}

	private async edit(embed: HTMLElement, original: TFile, source: string): Promise<void> {
		const key = `${source}\n${original.path}`;
		let draft = this.drafts.get(key);
		if (draft?.area?.isConnected) {
			if (embed.contains(draft.area)) draft.area.focus();
			else new Notice("This block is already open for editing in this note.");
			return;
		}
		if (!draft) {
			const base = splitNote(await this.app.vault.read(original)).body;
			draft = { base, text: tidy(base) };
			this.drafts.set(key, draft);
		}
		const bar = Array.from(embed.children).find((child) => child.classList.contains("nfo-synced"));
		if (!bar) return;
		this.showEditor(bar as HTMLElement, original.path, source, draft);
		// Typing goes on after what is there, not in front of it.
		draft.area?.setSelectionRange(draft.text.length, draft.text.length);
		draft.area?.focus();
	}

	private showEditor(bar: HTMLElement, path: string, source: string, draft: Draft): void {
		const embed = bar.parentElement;
		embed?.addClass("nfo-synced-editing");
		const box = bar.createDiv({ cls: "nfo-synced-editor" });
		const area = box.createEl("textarea", { attr: { "aria-label": "Text of this synced block" } });
		area.value = draft.text;
		area.rows = Math.min(20, draft.text.split("\n").length + 1);
		area.addEventListener("input", () => (draft.text = area.value));
		draft.area = area;

		const close = () => {
			this.drafts.delete(`${source}\n${path}`);
			box.remove();
			embed?.removeClass("nfo-synced-editing");
		};
		const submit = () => {
			const sent = draft.text;
			runDetached("save that synced block", async () => {
				if (!(await this.save(path, draft, sent))) return showTheirs();
				// What was typed while it saved is not saved yet: keep the box for it.
				if (draft.text === sent) return close();
				draft.base = sent;
				// What they wrote has been written over, so it is not what is there now.
				draft.theirs = undefined;
				box.querySelector(".nfo-synced-theirs")?.remove();
				save.setText("Save");
			});
		};
		const save = this.button(box, "Save", submit);
		this.button(box, "Cancel", close);
		area.addEventListener("keydown", (evt) => {
			if (evt.key === "Enter" && (evt.ctrlKey || evt.metaKey)) {
				evt.preventDefault();
				submit();
			} else if (evt.key === "Escape" && tidy(draft.text) === tidy(draft.base)) {
				// Only when nothing was typed: Escape never throws text away.
				evt.preventDefault();
				close();
			}
		});

		const showTheirs = () => {
			if (draft.theirs === undefined) return;
			box.querySelector(".nfo-synced-theirs")?.remove();
			const theirs = box.createDiv({ cls: "nfo-synced-theirs" });
			theirs.createDiv({ text: "The original now reads:" });
			theirs.createEl("pre", { text: tidy(draft.theirs) });
			save.setText("Save over it");
		};
		showTheirs();
	}

	/** Write a draft to its original. False when nothing was written. */
	private async save(path: string, draft: Draft, sent: string): Promise<boolean> {
		const file = this.store.getFile(path);
		if (!file) {
			new Notice("The original of this synced block is gone. Your text is still here.");
			return false;
		}
		let written = true;
		await this.app.vault.process(file, (data) => {
			const { head, body } = splitNote(data);
			const text = tidy(sent);
			// Blank lines around the text are not an edit worth stopping for.
			written = tidy(body) === tidy(draft.base) || tidy(body) === text;
			if (!written) {
				draft.base = draft.theirs = body;
				return data;
			}
			const lead = body.match(/^\s*\n/)?.[0] ?? "";
			const eol = data.includes("\r\n") ? "\r\n" : "\n";
			const gap = head && !head.endsWith("\n") ? eol : "";
			return head + gap + lead + (text ? text.replace(/\n/g, eol) + eol : "");
		});
		if (!written) {
			new Notice("The original changed while you were editing. Nothing was written over it.");
		}
		return written;
	}

	private async create(content: string): Promise<TFile> {
		await this.store.ensureFolder(FOLDER);
		const text = `---\n${MARK}: true\n---\n${content ? `${content}\n` : ""}`;
		return this.store.createFree(FOLDER, noteName(content), text);
	}

	private onOwnLine(editor: Editor, original: TFile, from: EditorPosition, to: EditorPosition): string {
		const before = editor.getLine(from.line).slice(0, from.ch);
		const after = editor.getLine(to.line).slice(to.ch);
		const link = `![[${original.path.replace(/\.md$/, "")}]]`;
		return `${LINE_PREFIX.test(before) ? "" : "\n"}${link}${after.trim() ? "\n" : ""}`;
	}

	private find(link: string, source: string): TFile | null {
		return this.app.metadataCache.getFirstLinkpathDest(link, source);
	}

	private isOriginal(file: TFile): boolean {
		const cache = this.app.metadataCache.getFileCache(file);
		// A note made a moment ago may not have been read yet.
		if (!cache) return file.path.startsWith(`${FOLDER}/`);
		return cache.frontmatter?.[MARK] === true;
	}

	/** The note whose view an element sits in, or "" outside any note. */
	private sourceOf(element: HTMLElement): string {
		for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
			const view = leaf.view as unknown as { containerEl: HTMLElement; file?: TFile | null };
			if (view.containerEl.contains(element)) return view.file?.path ?? "";
		}
		return "";
	}

	private containsItself(embed: HTMLElement, original: TFile, source: string): boolean {
		if (source === original.path) return true;
		let outer = embed.parentElement?.closest(".internal-embed");
		while (outer) {
			if (this.find(outer.getAttribute("src") ?? "", source)?.path === original.path) return true;
			outer = outer.parentElement?.closest(".internal-embed");
		}
		return false;
	}

	private button(parent: HTMLElement, text: string, onClick: () => void): HTMLElement {
		const button = parent.createEl("button", { text });
		button.addEventListener("click", onClick);
		return button;
	}
}

class OriginalPicker extends FuzzySuggestModal<TFile> {
	constructor(
		app: App,
		private originals: TFile[],
		private onPick: (file: TFile) => void
	) {
		super(app);
		this.setPlaceholder("Choose a synced block…");
	}

	getItems(): TFile[] {
		return this.originals;
	}

	getItemText(file: TFile): string {
		return file.basename;
	}

	onChooseItem(file: TFile): void {
		this.onPick(file);
	}
}

export function registerSynced(plugin: Plugin, store: DatabaseStore): SyncedBlocks {
	const app = plugin.app;
	const synced = new SyncedBlocks(app, store);
	app.workspace.onLayoutReady(() => {
		plugin.register(synced.observe(app.workspace.containerEl.ownerDocument));
	});
	plugin.registerEvent(
		app.workspace.on("window-open", (_, win) => plugin.register(synced.observe(win.document)))
	);

	plugin.addCommand({
		id: "synced-block",
		name: "Turn selection into a synced block",
		editorCallback: (editor) => {
			runDetached("make a synced block", () => synced.turnInto(editor));
		},
	});
	plugin.addCommand({
		id: "synced-copy",
		name: "Insert a synced copy",
		editorCallback: (editor, ctx) => synced.insertCopy(editor, ctx.file?.path ?? ""),
	});
	plugin.addCommand({
		id: "synced-unsync",
		name: "Unsync the synced block on this line",
		editorCallback: (editor, ctx) => {
			runDetached("unsync that copy", () => synced.unsyncAtCursor(editor, ctx.file?.path ?? ""));
		},
	});
	return synced;
}
