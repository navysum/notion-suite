import { App, Modal, Setting } from "obsidian";
import { DatabaseRow, DatabaseSchema } from "../types";
import { indexLinks, linkFor, LinkIndex, resolveLink } from "../db/relations";
import { linkTarget } from "../utils/text";

/**
 * Pick which rows a relation points at.
 *
 * This replaces a context menu of the first fifty rows. The menu had no search,
 * no scroll worth the name, and -- worst of it -- no sign that it had stopped
 * early: on a database of three hundred tasks, the last two hundred and fifty
 * simply could not be linked to, and nothing said so.
 *
 * Closing keeps what you ticked. There is no Cancel, because the list is a set
 * of toggles rather than a form: every change is visible as you make it, and a
 * dialog that discards visible changes on Escape is its own kind of trap.
 */
export class RelationPickerModal extends Modal {
	/** Row path to the link as it is, or will be, written. A link to no row is kept under its own text. */
	private chosen = new Map<string, string>();
	private index: LinkIndex<DatabaseRow>;
	private search = "";
	private listEl: HTMLElement | null = null;

	constructor(
		app: App,
		private related: DatabaseSchema,
		private rows: DatabaseRow[],
		current: string[],
		private onDone: (names: string[]) => void
	) {
		super(app);
		this.index = indexLinks(rows, (row) => row.name);
		const found = current.map((link) => resolveLink(this.index, link));
		const exact = new Set(found.filter((n) => n.length === 1).map(([only]) => only.path));
		for (const [i, link] of current.entries()) {
			const title = linkTarget(link);
			if (!title) continue;
			// A shared title ticks the first note with it that has no link of its own.
			const row = found[i].length === 1 ? found[i][0] : found[i].find((n) => !exact.has(n.path));
			const key = row?.path ?? title;
			if (!this.chosen.has(key)) this.chosen.set(key, link);
		}
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass("nfo-modal", "nfo-relation-modal");
		contentEl.createEl("h2", { text: `Link to ${this.related.name}` });

		new Setting(contentEl).addText((text) => {
			text.setPlaceholder("Search…").onChange((value) => {
				this.search = value.trim().toLowerCase();
				this.drawList();
			});
			text.inputEl.focus();
		});

		this.listEl = contentEl.createDiv({ cls: "nfo-relation-list" });
		this.drawList();

		new Setting(contentEl).addButton((button) =>
			button
				.setButtonText("Done")
				.setCta()
				.onClick(() => this.close())
		);
	}

	onClose(): void {
		this.onDone([...this.chosen.values()]);
		this.contentEl.empty();
	}

	private drawList(): void {
		const list = this.listEl;
		if (!list) return;
		list.empty();

		const matches = this.rows.filter((row) =>
			this.search ? row.name.toLowerCase().includes(this.search) : true
		);

		if (matches.length === 0) {
			list.createDiv({
				cls: "nfo-relation-empty",
				text: this.rows.length === 0 ? "This database has no rows yet." : "Nothing matches.",
			});
			return;
		}

		// Ticked rows first, so what you have chosen stays in front of you while
		// you search for the next one.
		const ordered = [...matches].sort((a, b) => {
			const on = Number(this.chosen.has(b.path)) - Number(this.chosen.has(a.path));
			return on !== 0 ? on : a.name.localeCompare(b.name);
		});

		for (const row of ordered) {
			const item = list.createDiv({ cls: "nfo-relation-item" });
			const box = item.createEl("input", { type: "checkbox" });
			box.checked = this.chosen.has(row.path);
			item.createSpan({ cls: "nfo-relation-name", text: row.name });
			const link = linkFor(this.index, row, row.name);
			// Two rows with one title look the same without their folders.
			if (link !== row.name) {
				const folder = row.path.split("/").slice(0, -1).join("/") || "/";
				item.createSpan({ cls: "nfo-relation-folder", text: folder });
			}

			const toggle = (): void => {
				// Once edited, a shared title is saved as the note it is shown ticked on.
				for (const [key, chosen] of this.chosen) {
					const shared = resolveLink(this.index, chosen);
					const shown = shared.length > 1 && shared.find((note) => note.path === key);
					if (shown) this.chosen.set(key, linkFor(this.index, shown, shown.name));
				}
				if (this.chosen.has(row.path)) this.chosen.delete(row.path);
				else this.chosen.set(row.path, link);
				box.checked = this.chosen.has(row.path);
				item.toggleClass("nfo-relation-on", box.checked);
			};
			item.toggleClass("nfo-relation-on", box.checked);
			box.addEventListener("click", (evt) => evt.stopPropagation());
			box.addEventListener("change", toggle);
			item.addEventListener("click", toggle);
		}

		const count = this.chosen.size;
		list.createDiv({
			cls: "nfo-relation-count",
			text: `${count} linked · ${matches.length.toLocaleString()} of ${this.rows.length.toLocaleString()} shown`,
		});
	}
}
