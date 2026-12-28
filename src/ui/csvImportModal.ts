import { App, Modal, Notice, Setting, normalizePath } from "obsidian";
import { DatabaseStore, DERIVED_TYPES, folderProblem } from "../db/store";
import { DatabaseSchema, PROPERTY_TYPES, PROPERTY_TYPE_LABELS, PropertyType } from "../types";
import { CsvTable, decodeText, parseNumber, readTable } from "../db/csvParse";
import { ColumnPlan, ImportPlan, planImport, runImport } from "../db/csvImport";
import { runDetached } from "../utils/async";

const PREVIEW_ROWS = 5;

/** Choose a file, say what each column is, and import it. */
export class CsvImportModal extends Modal {
	private table: CsvTable | null = null;
	private plan: ImportPlan | null = null;
	private name = "";
	private folder = "";
	private running = false;
	/** Decimal marks the reader chose, by column, which a new plan must not undo. */
	private marks = new Map<number, boolean>();
	private stopped = false;
	private bodyEl!: HTMLElement;
	private errorEl!: HTMLElement;
	private progressEl!: HTMLElement;

	/** `destination` is a database id; empty means a new database. */
	constructor(
		app: App,
		private store: DatabaseStore,
		private destination = ""
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass("nfo-modal");
		contentEl.createEl("h2", { text: "Import a CSV file" });

		const file = contentEl.createEl("input", {
			type: "file",
			attr: { accept: ".csv,.tsv,text/csv", "aria-label": "CSV file" },
		});
		file.addEventListener("change", () => {
			const chosen = file.files?.[0];
			if (chosen && !this.running) runDetached("read that file", () => this.read(chosen));
		});

		this.bodyEl = contentEl.createDiv();
		this.errorEl = contentEl.createDiv({ cls: "nfo-csv-error", attr: { role: "alert" } });
		this.progressEl = contentEl.createDiv({ cls: "nfo-csv-progress", attr: { role: "status" } });

		new Setting(contentEl)
			.addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((b) => b.setButtonText("Stop").onClick(() => (this.stopped = true)))
			.addButton((b) =>
				b
					.setButtonText("Import")
					.setCta()
					.onClick(() => runDetached("import that file", () => this.run()))
			);
	}

	onClose(): void {
		// Without the dialog there is no Stop button, so closing it stops.
		this.stopped = true;
		this.contentEl.empty();
	}

	private async read(file: File): Promise<void> {
		this.errorEl.setText("");
		this.table = null;
		try {
			const table = readTable(decodeText(await file.arrayBuffer()));
			if (table.records.length === 0) throw new Error("The file has a header and no rows.");
			this.table = table;
			this.marks.clear();
			// Notion adds a long id to the names of the files it exports.
			this.name = file.name.replace(/\.(csv|tsv|txt)$/i, "").replace(/\s+[0-9a-f]{32}(_all)?$/i, "");
			this.folder = this.name;
			this.replan();
		} catch (error) {
			this.errorEl.setText((error as Error).message);
		}
		this.draw();
	}

	private schema(): DatabaseSchema | null {
		return this.destination ? (this.store.get(this.destination) ?? null) : null;
	}

	private replan(titleColumn?: number): void {
		if (!this.table) return;
		this.plan = planImport(this.store, this.table, this.schema(), titleColumn);
		for (const column of this.plan.columns) column.decimalComma = this.marks.get(column.column) ?? column.decimalComma;
	}

	private draw(): void {
		const body = this.bodyEl;
		body.empty();
		const { table, plan } = this;
		if (!table || !plan) return;
		const schema = this.schema();

		const databases = this.store.all().map((s): [string, string] => [s.id, s.name]);
		this.choice(
			this.labelled(body, "Import into"),
			"nfo-csv-destination",
			"Import into",
			[["", "A new database"], ...databases],
			this.destination,
			(id) => {
				this.destination = id;
				this.replan(plan.titleColumn);
				this.draw();
			}
		);
		if (!this.destination) {
			const line = this.labelled(body, "Name and folder");
			const name = this.field(line, "nfo-csv-name", "Database name", this.name);
			const folder = this.field(line, "nfo-csv-folder", "Folder", this.folder);
			name.addEventListener("input", () => {
				// The folder follows the name until it is given one of its own.
				if (this.folder === this.name) folder.value = this.folder = name.value;
				this.name = name.value;
			});
			folder.addEventListener("input", () => (this.folder = folder.value));
		}
		this.choice(
			this.labelled(body, "Title column"),
			"nfo-csv-title-column",
			"Title column",
			table.headers.map((header, i): [string, string] => [String(i), header]),
			String(plan.titleColumn),
			(i) => {
				this.replan(Number(i));
				this.draw();
			}
		);

		for (const column of plan.columns) this.drawColumn(body, column, schema);

		body.createDiv({
			cls: "nfo-csv-count",
			text:
				`${table.records.length.toLocaleString()} rows` +
				(table.ragged ? `. ${table.ragged} have extra cells, which will be left out.` : ""),
		});
		const preview = body.createDiv({ cls: "nfo-csv-preview" }).createEl("table");
		const head = preview.createEl("thead").createEl("tr");
		for (const header of table.headers) head.createEl("th", { text: header });
		const rows = preview.createEl("tbody");
		for (const record of table.records.slice(0, PREVIEW_ROWS)) {
			const tr = rows.createEl("tr");
			for (const cell of record) tr.createEl("td", { text: cell });
		}
	}

	private drawColumn(body: HTMLElement, column: ColumnPlan, schema: DatabaseSchema | null): void {
		const line = this.labelled(body, column.name);
		const open = (schema?.properties ?? []).filter((p) => !DERIVED_TYPES.includes(p.type));
		const properties = open.map((p): [string, string] => [p.id, p.name]);
		this.choice(
			line,
			"nfo-csv-target",
			`Where ${column.name} goes`,
			[["", "Skip"], ["new", "New property"], ...properties],
			column.target,
			(target) => {
				column.target = target;
				this.draw();
			}
		);
		if (!column.target) return;

		const existing = open.find((p) => p.id === column.target);
		if (column.target === "new") {
			const types = PROPERTY_TYPES.filter((t) => !DERIVED_TYPES.includes(t));
			this.choice(
				line,
				"nfo-csv-type",
				`Type of ${column.name}`,
				types.map((t): [string, string] => [t, PROPERTY_TYPE_LABELS[t]]),
				column.type,
				(type) => {
					column.type = type as PropertyType;
					if (type === "relation") column.relationDatabaseId ??= this.store.all()[0]?.id;
					this.draw();
				}
			);
			if (column.type === "relation") {
				this.choice(
					line,
					"nfo-csv-relation",
					`Database ${column.name} links to`,
					this.store.all().map((s): [string, string] => [s.id, s.name]),
					column.relationDatabaseId ?? "",
					(id) => (column.relationDatabaseId = id)
				);
			}
		}
		if ((column.target === "new" ? column.type : existing?.type) === "number") this.drawDecimal(line, column);
		if (column.end && (existing?.type ?? column.type) === "date") {
			const end = column.end;
			this.choice(
				line,
				"nfo-csv-end",
				`Where the end of ${column.name} goes`,
				[["", "Skip the end date"], ["new", `New “${end.name}”`], ...properties],
				end.target,
				(target) => (end.target = target)
			);
		}
	}

	/**
	 * Which mark a number column writes its decimals with. 1,250 can be either, so
	 * the guess is shown with the first cell it changes, for the reader to overrule.
	 */
	private drawDecimal(line: HTMLElement, column: ColumnPlan): void {
		this.choice(
			line,
			"nfo-csv-decimal",
			`Decimal mark of ${column.name}`,
			[[".", "Decimal point (1,250.5)"], [",", "Decimal comma (1.250,5)"]],
			column.decimalComma ? "," : ".",
			(mark) => {
				// Rows already read cannot be read again, so a change now would mix two readings.
				if (!this.running) this.marks.set(column.column, (column.decimalComma = mark === ","));
				this.draw();
			}
		);
		const cells = (this.table?.records ?? []).map((record) => record[column.column].trim());
		const unclear = cells.find((cell) => parseNumber(cell, true) !== parseNumber(cell, false));
		if (unclear === undefined) return;
		const read = parseNumber(unclear, column.decimalComma);
		line.createSpan({ cls: "nfo-csv-decimal-note", text: `“${unclear}” is read as ${read ?? "text"}` });
	}

	private labelled(parent: HTMLElement, text: string): HTMLElement {
		const line = parent.createDiv({ cls: "nfo-csv-column" });
		line.createSpan({ cls: "nfo-csv-label", text });
		return line;
	}

	private choice(
		parent: HTMLElement,
		cls: string,
		label: string,
		options: [string, string][],
		value: string,
		onChange: (value: string) => void
	): void {
		const select = parent.createEl("select", {
			cls: `dropdown ${cls}`,
			attr: { "aria-label": label },
		});
		for (const [id, text] of options) select.createEl("option", { text, attr: { value: id } });
		select.value = value;
		select.addEventListener("change", () => onChange(select.value));
	}

	private field(parent: HTMLElement, cls: string, label: string, value: string): HTMLInputElement {
		const input = parent.createEl("input", { cls, type: "text", attr: { "aria-label": label } });
		input.value = value;
		return input;
	}

	/** The database to fill, making it first if asked for a new one. */
	private async target(): Promise<DatabaseSchema> {
		if (this.destination) {
			const found = this.schema();
			if (!found) throw new Error("That database no longer exists.");
			return found;
		}
		const name = this.name.trim();
		if (!name) throw new Error("Give the new database a name.");
		const folder = normalizePath(this.folder.trim() || name);
		const problem = folderProblem(folder);
		if (problem) throw new Error(problem);
		const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
		const clash = this.store.all().find((s) => same(s.name, name) || same(s.folder, folder));
		if (clash) throw new Error(`“${clash.name}” already uses that name or folder.`);
		// In lower case: most disks treat "tasks" and "Tasks" as one folder.
		const root = folder === "/" ? "" : `${folder.toLowerCase()}/`;
		if (this.app.vault.getMarkdownFiles().some((file) => file.path.toLowerCase().startsWith(root))) {
			throw new Error(`“${folder}” already holds notes, which would become rows too. Choose another folder.`);
		}
		try {
			return await this.store.createDatabase({ name, folder, properties: [] });
		} finally {
			// Whatever fails from here on, trying again carries on in this database.
			this.destination = this.store.all().find((s) => s.folder === folder)?.id ?? "";
		}
	}

	private async run(): Promise<void> {
		const { table, plan } = this;
		if (this.running || !table || !plan) return;
		this.running = true;
		this.stopped = false;
		this.errorEl.setText("");
		try {
			const schema = await this.target();
			const result = await runImport(this.store, schema, table, plan, {
				onProgress: (done, total) =>
					this.progressEl.setText(`Imported ${done.toLocaleString()} of ${total.toLocaleString()}…`),
				shouldStop: () => this.stopped,
			});
			const report = [`Imported ${result.created} rows into ${schema.name}.`];
			if (result.stopped) report.push("Stopped early; the rows already made are kept.");
			if (result.renamed) report.push(`${result.renamed} got a different file name.`);
			if (result.renumbered) report.push(`${result.renumbered} ids were taken or not a number, and got a new one.`);
			if (result.kept) report.push(`${result.kept} values did not fit their column and were kept as text.`);
			if (result.failed.length) {
				console.error("Notion Suite: rows that were not imported", result.failed);
				report.push(`${result.failed.length} rows failed. ${result.failed[0]}`);
			}
			new Notice(report.join(" "), 10000);
			this.close();
		} catch (error) {
			console.error("Notion Suite: import failed", error);
			this.errorEl.setText((error as Error).message);
			this.running = false;
			this.draw();
		}
	}
}
