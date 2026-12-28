import { App, Events, Notice, TFile, TFolder, normalizePath, stringifyYaml } from "obsidian";
import {
	DatabaseRow,
	DatabaseSchema,
	RowTemplate,
	PropertyDef,
	PropertyType,
	SelectOption,
	ViewConfig,
} from "../types";
import { coerce } from "./value";
import { keepTime, reminderClash, reminderKeyFor } from "./reminder";
import { RowResolver } from "./resolve";
import { csvFileName, rowsToCsv } from "./csv";
import { nextDateFor, parseRecurrence } from "./recur";
import { indexLinks, linkChange, linkEntries, linkFor, linkNames, linkTitles, mirrored, pathLink, resolveLink } from "./relations";
import { actionsOf, firedBy, resolveValue } from "./automation";
import { autoColor } from "../utils/dom";
import { asText, linkTarget } from "../utils/text";

/** Property types never stored in a note: computed on read, or holding nothing at all. */
export const DERIVED_TYPES: PropertyType[] = ["formula", "rollup", "created", "updated", "button"];

/**
 * Format a unique ID. The prefix is cosmetic; the number is what is stored,
 * so renaming the prefix later renumbers nothing.
 */
/**
 * The largest unique id any row already carries.
 *
 * Folded rather than spread into Math.max: a spread of one argument per row
 * throws RangeError on a large database.
 */
export function highestUsedId(schema: DatabaseSchema, rows: DatabaseRow[]): number {
	const idProps = schema.properties.filter((p) => p.type === "uniqueid");
	let highest = 0;
	for (const row of rows) {
		for (const prop of idProps) {
			const n = Number(row.values[prop.id]);
			if (Number.isFinite(n) && n > highest) highest = n;
		}
	}
	return highest;
}

export function formatUniqueId(prop: PropertyDef, value: unknown): string {
	// Number(null) and Number("") are both 0, which is finite -- an unset id
	// would render as a real-looking "TASK-0" without this guard.
	if (value === null || value === undefined || value === "") return "";
	const n = Number(value);
	if (!Number.isFinite(n)) return "";
	const prefix = (prop.idPrefix ?? "").trim();
	return prefix ? `${prefix}-${n}` : String(n);
}

/** The row template "New" starts from, if one is marked and still exists. */
export function defaultRowTemplate(schema: DatabaseSchema): RowTemplate | undefined {
	return schema.rowTemplates?.find((t) => t.id === schema.defaultRowTemplate);
}

/**
 * The frontmatter a newly created row starts with.
 *
 * Seeds arrive from a view's filters and from board and calendar "new" buttons,
 * and those can legitimately name a derived property -- a board grouped by a
 * rollup, say. Derived values are computed on read, so writing one into the note
 * would plant a key that looks like data, is stale the moment it lands, and
 * becomes wrong live data if the property's type ever changes.
 */
export function seedFrontmatter(
	schema: DatabaseSchema,
	seed: Record<string, unknown>
): Record<string, unknown> {
	const frontmatter: Record<string, unknown> = { ...(schema.defaultTemplate ?? {}) };
	const derived = new Set(
		schema.properties.filter((p) => DERIVED_TYPES.includes(p.type)).map((p) => p.id)
	);

	for (const [key, value] of Object.entries(seed)) {
		if (derived.has(key)) continue;
		if (value !== undefined && value !== null && value !== "") frontmatter[key] = value;
	}
	// Give the editable properties an explicit starting value so the new row
	// renders with real controls rather than a line of empty cells.
	for (const prop of schema.properties) {
		if (DERIVED_TYPES.includes(prop.type)) continue;
		if (frontmatter[prop.id] !== undefined) continue;
		if (prop.type === "checkbox") frontmatter[prop.id] = false;
		else if (prop.type === "multiselect") frontmatter[prop.id] = [];
	}
	return frontmatter;
}

export function slugify(input: string): string {
	return (
		input
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 48) || "database"
	);
}

export function makeId(prefix: string): string {
	return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/** Why a folder cannot hold a database, if it cannot. */
export function folderProblem(folder: string): string | null {
	// A dot folder is hidden from Obsidian, ".." is outside the vault, and
	// the rest cannot be in a file name.
	return /(^|\/)\s*\.|[\\:*?"<>|]/.test(folder)
		? 'A folder cannot start with a dot or contain any of \\ : * ? " < > |'
		: null;
}

/** A title made safe to name a note with. */
export function sanitizeFileName(name: string): string {
	const clean = name
		.replace(/[\\/:*?"<>|#^[\]]/g, "") // what Obsidian refuses
		.replace(/\p{Cc}+/gu, " ") // line breaks and other controls
		.replace(/^[.\s]+/, ""); // a leading dot hides the file
	// Disks limit a name to 255 bytes; leave room for a number and ".md".
	const chars = Array.from(clean).slice(0, 200);
	while (new TextEncoder().encode(chars.join("")).length > 200) chars.pop();
	return chars.join("").trim() || "Untitled";
}

export interface RenameSucceeded {
	ok: true;
	path: string;
}

export interface RenameRefused {
	ok: false;
	reason: string;
}

export type RenameResult = RenameSucceeded | RenameRefused;

/** Is this note inside the folder, at any depth? */
function isInside(folder: string, path: string): boolean {
	const root = folder.replace(/^\/+|\/+$/g, "");
	return root === "" || path.startsWith(`${root}/`);
}

/** The title a path has. */
function basename(path: string): string {
	return path.split("/").pop()?.replace(/\.md$/, "") ?? "";
}

/** How a link names its note: a bare title or a path, lower case, without `.md`. */
function linkName(link: unknown): string {
	return linkTarget(link).replace(/\.md$/i, "").toLowerCase();
}

/** The path a link spells out, or "" for a bare title. */
function linkPath(link: unknown): string {
	const name = linkName(link);
	return name.includes("/") ? name.replace(/^\/+/, "") : "";
}

/**
 * Point one link at a new target, preserving how it was written.
 *
 * A value stored as `[[Old|alias]]` comes back as `[[New|alias]]`; a bare `Old`
 * comes back as a bare `New`, unless `to` is a path, which needs the brackets.
 * Rewriting the shape as well as the name would quietly change whether Obsidian
 * sees a link there.
 */
function repoint(link: unknown, to: string): string {
	const target = linkTarget(to);
	const wiki = asText(link).match(/^(!?\[\[)([^\]|#]+)(.*)$/);
	return wiki ? `${wiki[1]}${target}${wiki[3]}` : to;
}

/**
 * Owns every database schema and turns folders of notes into rows.
 *
 * Emits `changed` whenever schemas or the underlying notes move, so that open
 * views can re-render without each of them registering its own vault listeners.
 */
export class DatabaseStore extends Events {
	private schemas: DatabaseSchema[] = [];
	private notifyTimer: number | null = null;
	/** Notes renamed or moved since links were last repointed: old name to new path. */
	private moved = new Map<string, string>();
	/** The last edit or repointing; the next one waits for it, so an undo cannot overtake. */
	private turn: Promise<void> = Promise.resolve();
	/**
	 * What was written to a note since its cache was read. Kept by note and not by
	 * cache object: Obsidian gives notes with the same text one and the same object.
	 */
	private written = new WeakMap<TFile, Record<string, unknown>>();
	/** Each note's frontmatter as last indexed. */
	private indexed = new WeakMap<TFile, Record<string, unknown> | undefined>();
	/** Fills in rollups and formulas, and keeps cross-database cycles finite. */
	private resolver = new RowResolver({
		schema: (id) => this.get(id),
		baseRows: (schema) => this.baseRows(schema),
	});

	constructor(private app: App, private persist: () => Promise<void>) {
		super();
	}

	load(schemas: DatabaseSchema[]): void {
		this.schemas = schemas ?? [];
		this.resolver.clear();
	}

	all(): DatabaseSchema[] {
		return [...this.schemas].sort((a, b) => a.name.localeCompare(b.name));
	}

	get(idOrName: string): DatabaseSchema | undefined {
		if (!idOrName) return undefined;
		const needle = idOrName.trim().toLowerCase();
		return (
			this.schemas.find((s) => s.id.toLowerCase() === needle) ??
			this.schemas.find((s) => s.name.toLowerCase() === needle) ??
			this.schemas.find((s) => s.folder.toLowerCase() === needle)
		);
	}

	/**
	 * Which database, if any, a note belongs to.
	 *
	 * A database is a folder, so a note is a row of the most specific database
	 * whose folder contains it. Most specific matters: with both `Work` and
	 * `Work/Tasks` defined, a note in `Work/Tasks` is a task, not a work item.
	 */
	schemaForPath(path: string): DatabaseSchema | undefined {
		let best: DatabaseSchema | undefined;
		for (const schema of this.schemas) {
			const folder = schema.folder.replace(/\/+$/, "");
			if (path === folder || path.startsWith(`${folder}/`)) {
				if (!best || folder.length > best.folder.length) best = schema;
			}
		}
		return best;
	}

	/** Invalidate caches and let views know they should redraw. */
	invalidate(): void {
		this.resolver.clear();
		// Vault events arrive in bursts (a rename touches many files); coalesce them.
		if (this.notifyTimer !== null) window.clearTimeout(this.notifyTimer);
		this.notifyTimer = window.setTimeout(() => {
			this.notifyTimer = null;
			this.trigger("changed");
		}, 80);
	}

	async save(): Promise<void> {
		await this.persist();
		this.invalidate();
	}

	serialize(): DatabaseSchema[] {
		return this.schemas;
	}

	// --- schema mutations -------------------------------------------------

	async createDatabase(options: {
		name: string;
		folder: string;
		icon?: string;
		description?: string;
		properties: PropertyDef[];
		views?: ViewConfig[];
	}): Promise<DatabaseSchema> {
		const folder = normalizePath(options.folder);
		await this.ensureFolder(folder);

		const schema: DatabaseSchema = {
			id: makeId("db"),
			name: options.name,
			folder,
			icon: options.icon,
			description: options.description,
			properties: options.properties,
			views: options.views ?? [],
			createdAt: Date.now(),
		};
		if (schema.views.length === 0) {
			schema.views.push({
				id: makeId("view"),
				name: "Table",
				type: "table",
				databaseId: schema.id,
			});
		}
		this.schemas.push(schema);
		await this.save();
		return schema;
	}

	async deleteDatabase(id: string): Promise<void> {
		this.schemas = this.schemas.filter((s) => s.id !== id);
		await this.save();
	}

	async updateDatabase(id: string, mutate: (schema: DatabaseSchema) => void): Promise<void> {
		const schema = this.schemas.find((s) => s.id === id);
		if (!schema) return;
		mutate(schema);
		await this.save();
	}

	async addProperty(databaseId: string, prop: PropertyDef): Promise<void> {
		await this.updateDatabase(databaseId, (schema) => {
			if (!schema.properties.some((p) => p.id === prop.id)) schema.properties.push(prop);
		});
	}

	/**
	 * Register a select option discovered while editing, so newly typed values
	 * become first-class options with a stable colour instead of one-offs.
	 */
	async ensureOption(databaseId: string, propertyId: string, name: string): Promise<void> {
		if (!name) return;
		await this.updateDatabase(databaseId, (schema) => {
			const prop = schema.properties.find((p) => p.id === propertyId);
			if (!prop) return;
			if (prop.type !== "select" && prop.type !== "multiselect") return;
			prop.options = prop.options ?? [];
			if (!prop.options.some((o) => o.name === name)) {
				prop.options.push({ name, color: autoColor(name) });
			}
		});
	}

	optionFor(prop: PropertyDef, value: string): SelectOption | undefined {
		return prop.options?.find((o) => o.name === value);
	}

	// --- row reading ------------------------------------------------------

	folderFiles(folder: string): TFile[] {
		const node = this.app.vault.getAbstractFileByPath(normalizePath(folder));
		if (!(node instanceof TFolder)) return [];
		const files: TFile[] = [];
		const walk = (dir: TFolder) => {
			for (const child of dir.children) {
				if (child instanceof TFile && child.extension === "md") files.push(child);
				else if (child instanceof TFolder) walk(child);
			}
		};
		walk(node);
		return files;
	}

	/**
	 * Decode every note in the database folder, without any derived value.
	 * The resolver layers rollups and formulas on top of this.
	 */
	private baseRows(schema: DatabaseSchema): DatabaseRow[] {
		return this.folderFiles(schema.folder).map((file) => {
			const frontmatter = this.latest(file) ?? {};
			const values: Record<string, unknown> = {};
			for (const prop of schema.properties) {
				if (prop.type === "created") {
					values[prop.id] = new Date(file.stat.ctime).toISOString().slice(0, 10);
				} else if (prop.type === "updated") {
					values[prop.id] = new Date(file.stat.mtime).toISOString().slice(0, 10);
				} else if (DERIVED_TYPES.includes(prop.type)) {
					values[prop.id] = null; // the resolver fills in the derived ones
				} else {
					values[prop.id] = coerce(prop, frontmatter[prop.id]);
				}
			}
			const rawIcon = frontmatter.icon;
			const row: DatabaseRow = {
				path: file.path,
				name: file.basename,
				icon: typeof rawIcon === "string" ? rawIcon.trim() || undefined : undefined,
				values,
				ctime: file.stat.ctime,
				mtime: file.stat.mtime,
			};
			return row;
		});
	}

	/** Every row of a database, with rollups and formulas resolved. */
	rows(schema: DatabaseSchema): DatabaseRow[] {
		return this.resolver.rows(schema);
	}

	getFile(path: string): TFile | null {
		const file = this.app.vault.getAbstractFileByPath(path);
		return file instanceof TFile ? file : null;
	}

	/** One frontmatter value as written in the note, before any coercion. */
	rawValue(rowPath: string, key: string): unknown {
		const file = this.getFile(rowPath);
		return file ? this.readRaw(file, key) : undefined;
	}

	// --- row writing ------------------------------------------------------

	private inTurn(job: () => Promise<void>): Promise<void> {
		const run = this.turn.then(job);
		this.turn = run.catch(() => undefined);
		return run;
	}

	/** Write one property back to a note's frontmatter. */
	setValue(
		schema: DatabaseSchema,
		rowPath: string,
		propertyId: string,
		value: unknown,
		keepClock = true
	): Promise<void> {
		return this.inTurn(() => 
			this.write(schema, rowPath, propertyId, (previous) => {
				// The date pickers know nothing of times; picking a day must not drop one.
				const isDate = schema.properties.find((p) => p.id === propertyId)?.type === "date";
				return keepClock && isDate ? keepTime(previous, value) : value;
			})
);
	}

	/** Give one row its own reminder for a date property, or "" to follow the property. */
	setReminder(rowPath: string, propertyId: string, reminder: string): Promise<void> {
		return this.inTurn(async () => {
			const file = this.getFile(rowPath);
			if (!file) return;
			const clash = reminderClash(this.schemaForPath(rowPath), propertyId);
			if (clash) throw new Error(clash);
			const key = reminderKeyFor(propertyId);
			await this.app.fileManager.processFrontMatter(file, (frontmatter: Record<string, unknown>) => {
				if (reminder) frontmatter[key] = reminder;
				else delete frontmatter[key];
			});
			this.remember(file, key, reminder || undefined);
			this.invalidate();
		});
	}

	/**
	 * Write a property worked out from what the note holds at that moment, which
	 * the cache may not yet know. Resolves to what was written.
	 */
	async changeValue(
		schema: DatabaseSchema,
		rowPath: string,
		propertyId: string,
		change: (previous: unknown) => unknown,
		/** False for an undo, which puts a value back and must not set rules off. */
		runRules = true
	): Promise<unknown> {
		let written: unknown;
		await this.inTurn(() =>
			this.write(schema, rowPath, propertyId, (previous) => (written = change(previous)), runRules)
		);
		return written;
	}

	private async write(
		schema: DatabaseSchema,
		rowPath: string,
		propertyId: string,
		change: (previous: unknown) => unknown,
		runRules = true
	): Promise<void> {
		const file = this.getFile(rowPath);
		if (!file) return;
		// What the row holds now, for a rule or a repeat that asks once it has changed.
		this.latest(file);
		const prop = schema.properties.find((p) => p.id === propertyId);
		// Computed properties are derived on read; there is nothing to persist.
		if (prop && DERIVED_TYPES.includes(prop.type)) return;

		// Read the old value before overwriting it: mirroring needs to know what
		// was unlinked, and a rule fires on the change rather than on the state.
		// From the note and not the cache, which lags behind an edit just made.
		let previous: unknown;
		let value: unknown;
		await this.app.fileManager.processFrontMatter(file, (frontmatter: Record<string, unknown>) => {
			previous = frontmatter[propertyId];
			value = change(previous);
			if (value === null || value === undefined || value === "") delete frontmatter[propertyId];
			else frontmatter[propertyId] = value;
		});
		this.remember(file, propertyId, value);

		if (prop?.type === "relation" && prop.reverseProperty) {
			await this.mirrorRelation(schema, prop, file, previous, value);
		}
		if (runRules) await this.runAutomations(schema, file, propertyId, previous, value);
		this.invalidate();
	}

	/**
	 * Apply any rule that this edit sets off.
	 *
	 * The writes go straight to frontmatter rather than back through
	 * `setValue`, so a rule cannot trigger a rule. Two rules watching the same
	 * property both fire, which is predictable; a chain is not, and the loop it
	 * can form is not worth the power it buys.
	 */
	private async runAutomations(
		schema: DatabaseSchema,
		file: TFile,
		propertyId: string,
		before: unknown,
		after: unknown
	): Promise<void> {
		const edited = schema.properties.find((p) => p.id === propertyId);
		const relation = edited?.type === "relation";
		const reads = relation ? linkTitles(after) : after;
		// A condition sees the row as the edit leaves it, as the table shows it:
		// no key is an unticked box, "a, b" is two tags, a link is its title.
		const read = (id: string): unknown => {
			const value = id === propertyId ? after : this.readRaw(file, id);
			const prop = schema.properties.find((p) => p.id === id);
			if (!prop) return undefined;
			const shown = coerce(prop, value);
			return prop.type === "relation" ? linkNames(shown as unknown[]) : shown;
		};
		// A computed property is not stored, so what is read for it is a guess.
		const known = (id: string) =>
			schema.properties.some((p) => p.id === id && !DERIVED_TYPES.includes(p.type));
		// A relation's title may be typed into a rule as a link or a path, as it may be held.
		const relations = new Set(schema.properties.filter((p) => p.type === "relation").map((p) => p.id));
		const named = (schema.automations ?? []).map((rule) =>
			!Array.isArray(rule.only)
				? rule
				: {
						...rule,
						only: (rule.only as unknown[]).map((condition) => {
							const c = condition as { property?: unknown; is?: unknown };
							return typeof c?.property === "string" && relations.has(c.property) && typeof c.is === "string"
								? { ...c, is: linkNames([c.is])[0] ?? c.is }
								: condition;
						}) as typeof rule.only,
					}
		);
		const rules = firedBy(named, propertyId, before, after, reads, read, known);
		if (rules.length === 0) return;

		await this.app.fileManager.processFrontMatter(
			file,
			(frontmatter: Record<string, unknown>) => {
				for (const action of rules.flatMap(actionsOf)) {
					const target = schema.properties.find((p) => p.id === action.set);
					// A rule must not write a computed property: the value would
					// be overwritten on the next read, leaving a key that looks
					// like data and is not.
					if (target && (DERIVED_TYPES.includes(target.type) || target.type === "uniqueid")) continue;
					const value = resolveValue(action, target);
					if (value === null || value === "") delete frontmatter[action.set];
					else frontmatter[action.set] = value;
					this.remember(file, action.set, value);
				}
			}
		);
	}

	/** One frontmatter value from the metadata cache, or what was written since it was read. */
	private readRaw(file: TFile, key: string): unknown {
		return this.latest(file)?.[key];
	}

	/** A note's cached frontmatter with what was written since on top, if it has any. */
	private latest(file: TFile): Record<string, unknown> | undefined {
		const cache = this.app.metadataCache.getFileCache(file);
		// Obsidian has no cache at all for a note while it reads a change to it. The
		// row would lose every value for that moment, and a bar or card would vanish.
		if (cache) this.indexed.set(file, cache.frontmatter);
		const cached = this.indexed.get(file);
		const written = this.written.get(file);
		// A note with no properties yet has no cached ones, and what was just written is all it holds.
		return cached || written ? { ...cached, ...written } : undefined;
	}

	private remember(file: TFile, key: string, value: unknown): void {
		this.written.set(file, { ...this.written.get(file), [key]: value });
	}

	/** Obsidian has read a note again, so the cache can be believed. */
	reread(file: TFile): void {
		this.written.delete(file);
		this.invalidate();
	}

	/**
	 * Keep the other side of a two-way relation in step.
	 *
	 * Writes go straight to frontmatter rather than back through `setValue`,
	 * which is what stops the two sides mirroring each other forever: the
	 * reverse property is itself usually a relation pointing back here, so
	 * routing this through the normal write path would bounce.
	 *
	 * A note that already says the right thing is not touched. That matters
	 * beyond tidiness -- every write wakes the metadata cache and redraws every
	 * open view, so a no-op write is a visible flicker.
	 */
	private async mirrorRelation(
		schema: DatabaseSchema,
		prop: PropertyDef,
		file: TFile,
		before: unknown,
		after: unknown
	): Promise<void> {
		const other = prop.relationDatabaseId ? this.get(prop.relationDatabaseId) : undefined;
		const reverse = prop.reverseProperty;
		if (!other || !reverse) return;

		const targets = indexLinks(this.folderFiles(other.folder), (note) => note.basename);
		const { added, removed } = linkChange(targets, before, after);
		if (added.length === 0 && removed.length === 0) return;

		// The other side's links are read in the database they point at, which can
		// be a wider folder than the one this edit was made in.
		const back = this.get(other.properties.find((p) => p.id === reverse)?.relationDatabaseId ?? "");
		const home = back && isInside(back.folder, file.path) ? back.folder : schema.folder;
		const sources = indexLinks(this.folderFiles(home), (note) => note.basename);
		const namesakes = (sources.get(file.basename.toLowerCase()) ?? []).filter(
			(note) => note.path !== file.path
		);

		for (const [notes, linked] of [
			[added, true],
			[removed, false],
		] as const) {
			for (const target of notes) {
				const alsoHere = namesakes.filter((note) =>
					linkEntries(this.readRaw(note, prop.id)).some((entry) =>
						resolveLink(targets, entry).some((each) => each.path === target.path)
					)
				);
				const next = (current: unknown): unknown[] =>
					mirrored(current, sources, file, alsoHere, file.basename, linked);

				const current = linkEntries(this.readRaw(target, reverse));
				const wanted = next(current);
				if (
					// Without cached frontmatter there is no telling what a note holds by now.
					this.app.metadataCache.getFileCache(target)?.frontmatter &&
					wanted.length === current.length &&
					wanted.every((entry, i) => entry === current[i])
				) {
					continue;
				}
				await this.app.fileManager.processFrontMatter(
					target,
					(frontmatter: Record<string, unknown>) => {
						const links = next(frontmatter[reverse]);
						if (links.length === 0) delete frontmatter[reverse];
						else frontmatter[reverse] = links;
						this.remember(target, reverse, links);
					}
				);
			}
		}
	}

	/**
	 * Copy a row: its values and body, under a free name and with its own id.
	 */
	async duplicateRow(schema: DatabaseSchema, rowPath: string): Promise<TFile | null> {
		const source = this.getFile(rowPath);
		if (!source) return null;
		const folder = rowPath.slice(0, Math.max(0, rowPath.lastIndexOf("/")));
		const content = await this.app.vault.read(source);
		const copy = await this.createFree(folder, source.basename, content);

		const ids: [string, number][] = [];
		for (const prop of schema.properties) {
			if (prop.type === "uniqueid") ids.push([prop.id, await this.nextUniqueId(schema)]);
		}
		let values: Record<string, unknown> = {};
		await this.app.fileManager.processFrontMatter(copy, (frontmatter: Record<string, unknown>) => {
			for (const [key, id] of ids) frontmatter[key] = id;
			// A sub-item has one parent, so the children stay with the original.
			for (const prop of schema.properties) {
				const mirrorsParent =
					prop.relationDatabaseId === schema.id && prop.reverseProperty === schema.parentProperty;
				if (mirrorsParent && schema.parentProperty) delete frontmatter[prop.id];
			}
			values = { ...frontmatter };
		});
		await this.linkNewRow(schema, copy, values);
		this.invalidate();
		return copy;
	}

	/**
	 * Rename a row, saying what happened.
	 *
	 * This used to return silently when the new name was taken, so the title
	 * snapped back with no explanation and no way to tell a refusal from a
	 * failure. Callers now get a reason they can show.
	 */
	/**
	 * If ticking this row off should create its next occurrence, create it.
	 *
	 * The trigger is completion rather than a timer, which is both simpler and
	 * closer to how a task list is used: nothing appears until you have finished
	 * the last one, so a fortnight away does not leave fourteen identical rows
	 * waiting for you.
	 *
	 * Returns the new row's date when one was made, so the caller can say so.
	 */
	async repeatIfDue(
		schema: DatabaseSchema,
		rowPath: string,
		propertyId: string,
		value: unknown
	): Promise<string | null> {
		const config = schema.recurrence;
		if (!config || config.trigger !== propertyId || value !== true) return null;

		const row = this.rows(schema).find((candidate) => candidate.path === rowPath);
		if (!row) return null;

		const rule = parseRecurrence(row.values[config.rule]);
		if (!rule) return null;

		const nextDate = nextDateFor(rule, row.values[config.date]);

		// The new row starts as a copy of this one, minus the tick that created
		// it and with the date moved on. Copying rather than starting blank is
		// the point: the whole row is the template.
		const seed: Record<string, unknown> = {};
		// Times of day and a row's own reminders live only in the note.
		const file = this.app.vault ? this.getFile(rowPath) : null;
		const raw = (key: string): unknown => (file ? this.readRaw(file, key) : undefined);
		for (const prop of schema.properties) {
			if (prop.type === "date") seed[reminderKeyFor(prop.id)] = raw(reminderKeyFor(prop.id));
			if (DERIVED_TYPES.includes(prop.type) || prop.type === "uniqueid") continue;
			if (prop.id === config.trigger) continue;
			if (prop.id === config.date) continue;
			const current = row.values[prop.id];
			if (current !== null && current !== undefined && current !== "") {
				seed[prop.id] = prop.type === "date" ? keepTime(raw(prop.id), current) : current;
			}
		}
		seed[config.date] = keepTime(raw(config.date), nextDate);
		seed[config.trigger] = false;

		await this.createRow(schema, row.name, seed, null);
		return nextDate;
	}

	async renameRow(rowPath: string, newName: string): Promise<RenameResult> {
		const file = this.getFile(rowPath);
		if (!file) return { ok: false, reason: "That note no longer exists." };

		const asked = newName.trim();
		if (!asked) return { ok: false, reason: "A row needs a name." };

		// `sanitizeFileName` falls back to "Untitled" so that creating a row
		// always succeeds. Renaming is not creating: silently turning someone's
		// typing into "Untitled" is worse than telling them it cannot be used.
		const stripped = asked.replace(/[\\/:*?"<>|#^[\]]/g, "").trim();
		if (!stripped) {
			return { ok: false, reason: `“${asked}” is not a usable file name.` };
		}

		const clean = sanitizeFileName(stripped);
		if (clean === file.basename) return { ok: true, path: file.path };

		const target = normalizePath(`${file.parent?.path ?? ""}/${clean}.md`).replace(/^\/+/, "");
		if (this.app.vault.getAbstractFileByPath(target)) {
			return { ok: false, reason: `A row called “${clean}” already exists here.` };
		}

		await this.app.fileManager.renameFile(file, target);
		this.invalidate();
		return { ok: true, path: target };
	}

	/**
	 * The properties of a schema whose titles refer to a folder `refersTo` accepts.
	 *
	 * A relation refers to the database it is set up with, and a sub-item link
	 * to its own. A relation whose database is gone refers to nothing.
	 */
	private referenceKeys(
		schema: DatabaseSchema,
		refersTo: (folder: string | undefined) => boolean
	): string[] {
		const keys = schema.properties
			.filter((p) => p.type === "relation" && p.relationDatabaseId)
			.filter((p) => refersTo(this.get(p.relationDatabaseId ?? "")?.folder))
			.map((p) => p.id);
		const parent = schema.parentProperty;
		if (parent && !keys.includes(parent) && refersTo(schema.folder)) keys.push(parent);
		return keys;
	}

	/**
	 * Repoint every relation and parent link at a row that has just been renamed.
	 *
	 * Relations and sub-item links hold a note's **title**, because a title is
	 * what survives a vault sync and what a human would type. The cost is that
	 * renaming a row breaks every link into it: Obsidian rewrites `[[wikilinks]]`
	 * on rename, but a bare title is just a string it has no reason to touch. The
	 * link did not error -- it stopped matching, silently, and the sub-items
	 * quietly became top-level rows.
	 *
	 * This runs off the vault's own rename event, so it covers renames made in
	 * the file explorer or by another plugin, not only the ones we perform.
	 */
	async relinkRenamed(oldPath: string, newPath: string): Promise<void> {
		const from = basename(oldPath);
		const to = basename(newPath);
		if (!from || !to || oldPath === newPath) return;

		// Moving a folder reports every note in it at once. Whichever call gets here
		// first takes them all, so the vault is read once and not once per note.
		for (const [name, path] of this.moved) if (path === oldPath) this.moved.set(name, newPath);
		this.moved.set(oldPath.replace(/\.md$/, "").toLowerCase(), newPath);
		await new Promise((resolve) => window.setTimeout(resolve, 0));
		return this.inTurn(() => this.relink(oldPath, newPath));
	}

	private async relink(oldPath: string, newPath: string): Promise<void> {
		const from = basename(oldPath);
		const to = basename(newPath);
		const moved = this.moved;
		this.moved = new Map();
		if (moved.size === 0 && from === to) return;

		const needle = from.toLowerCase();

		// A title only means something inside the database it refers to. Matching
		// on the title alone rewrote relations whenever an unrelated note with the
		// same name was renamed anywhere in the vault.
		const refersTo = (folder: string | undefined): boolean =>
			folder !== undefined &&
			isInside(folder, oldPath) &&
			// Another note there still has the old title, so the link still names a
			// real note and nothing says which of the two was meant.
			!this.folderFiles(folder).some(
				(file) =>
					file.path !== oldPath &&
					file.path !== newPath &&
					file.basename.toLowerCase() === needle
			);

		const failed: unknown[] = [];
		for (const schema of this.schemas) {
			// What a bare title becomes, per property. The new title may be one that
			// another note there already has, and then it needs its path.
			const titles = new Map<string, string>();
			for (const key of from === to ? [] : this.referenceKeys(schema, refersTo)) {
				const relation = schema.properties.find((p) => p.id === key)?.relationDatabaseId;
				const folder = (relation ? this.get(relation) : schema)?.folder ?? schema.folder;
				const notes = indexLinks<{ path: string }>(this.folderFiles(folder), (note) =>
					basename(note.path)
				);
				titles.set(key, linkFor(notes, { path: newPath }, to));
			}
			const all = this.referenceKeys(schema, () => true);
			if (all.length === 0) continue;

			const relink = (key: string, link: unknown): unknown => {
				// A link that spells out the path means this note whoever else has its
				// title. It stays a path: shortening it could make two links the same.
				const path = moved.get(linkPath(link));
				if (path) return repoint(link, pathLink(path) ?? basename(path));
				const title = titles.get(key);
				return title && linkName(link) === needle ? repoint(link, title) : link;
			};

			for (const file of this.folderFiles(schema.folder)) {
				const frontmatter = this.latest(file);
				if (!frontmatter) continue;
				// Check the in-memory cache before touching the disk: on a large
				// vault most notes reference nothing that was renamed.
				const keys = all.filter((key) =>
					linkEntries(frontmatter[key]).some((link) => relink(key, link) !== link)
				);
				if (keys.length === 0) continue;

				try {
					await this.app.fileManager.processFrontMatter(
						file,
						(target: Record<string, unknown>) => {
							for (const key of keys) {
								const value = target[key];
								target[key] = Array.isArray(value)
									? (value as unknown[]).map((link) => relink(key, link))
									: relink(key, value);
								this.remember(file, key, target[key]);
							}
						}
					);
				} catch (error) {
					// One note that cannot be written must not leave the rest behind.
					failed.push(error);
				}
			}
		}
		this.invalidate();
		if (failed.length > 0) throw failed[0];
	}

	async deleteRow(rowPath: string): Promise<void> {
		const file = this.getFile(rowPath);
		if (!file) return;
		await this.app.fileManager.trashFile(file);
		this.invalidate();
	}

	/**
	 * Claim the next unique id for a database, bumping the stored counter.
	 *
	 * The counter is seeded past whatever the rows already use, so a database
	 * that gained the property after rows existed cannot hand out a duplicate.
	 */
	private async nextUniqueId(schema: DatabaseSchema): Promise<number> {
		const highest = highestUsedId(schema, this.rows(schema));
		const next = Math.max(schema.nextId ?? 1, highest + 1);
		await this.updateDatabase(schema.id, (target) => {
			target.nextId = next + 1;
		});
		return next;
	}

	/** Give every row that lacks one a unique id, oldest row first. */
	async backfillUniqueIds(schema: DatabaseSchema): Promise<number> {
		const idProps = schema.properties.filter((p) => p.type === "uniqueid");
		if (idProps.length === 0) return 0;

		const rows = this.rows(schema);
		const missing = rows
			.filter((row) => idProps.some((p) => !Number.isFinite(Number(row.values[p.id]))))
			.sort((a, b) => a.ctime - b.ctime);
		if (missing.length === 0) return 0;

		// Work out the starting point once and count up in memory. Claiming
		// each id individually would re-resolve every row and save the plugin's
		// data to disk once per row, which on a large database reads as a hang.
		let next = Math.max(schema.nextId ?? 1, highestUsedId(schema, rows) + 1);

		for (const row of missing) {
			const file = this.getFile(row.path);
			if (!file) continue;
			const assign = idProps.filter((p) => !Number.isFinite(Number(row.values[p.id])));
			if (assign.length === 0) continue;
			const ids = assign.map(() => next++);
			await this.app.fileManager.processFrontMatter(
				file,
				(frontmatter: Record<string, unknown>) => {
					assign.forEach((prop, i) => {
						frontmatter[prop.id] = ids[i];
					});
				}
			);
		}

		// One save at the end, not one per row.
		await this.updateDatabase(schema.id, (target) => {
			target.nextId = next;
		});
		return missing.length;
	}

	/**
	 * Write rows to a CSV file in the vault, and return where it landed.
	 *
	 * It goes beside the note that asked for it, so the file turns up where the
	 * person was working rather than in some export folder they have to go
	 * looking for. A name that is taken gains a number rather than overwriting
	 * an export someone may still want.
	 */
	async writeCsv(
		schema: DatabaseSchema,
		rows: DatabaseRow[],
		properties: PropertyDef[],
		nearPath: string
	): Promise<string> {
		const folder = nearPath.includes("/") ? nearPath.slice(0, nearPath.lastIndexOf("/")) : "";
		const base = csvFileName(schema.name);
		let path = normalizePath(folder ? `${folder}/${base}` : base);
		let counter = 2;
		while (this.app.vault.getAbstractFileByPath(path)) {
			const numbered = base.replace(/\.csv$/, ` ${counter++}.csv`);
			path = normalizePath(folder ? `${folder}/${numbered}` : numbered);
		}
		const held = (rowPath: string, key: string) => this.rawValue(rowPath, key);
		await this.app.vault.create(path, rowsToCsv(rows, properties, held));
		return path;
	}

	/**
	 * What a new row starts with: its frontmatter and body.
	 *
	 * `template` left out means the database's default template; `null` means
	 * blank. The seed is what the place implies (a board column, a calendar day)
	 * and wins over the template.
	 */
	async newRow(
		schema: DatabaseSchema,
		seed: Record<string, unknown> = {},
		template?: RowTemplate | null
	): Promise<{ frontmatter: Record<string, unknown>; body: string }> {
		const chosen = template === undefined ? defaultRowTemplate(schema) : template;
		const values = { ...chosen?.values };
		// Unique ids are assigned here rather than derived on read: the whole
		// point is that a row keeps the same id for its lifetime. A template
		// holding one would hand the same id to every row made from it.
		const ids = schema.properties.filter((p) => p.type === "uniqueid");
		for (const prop of ids) delete values[prop.id];
		const merged: Record<string, unknown> = { ...values, ...seed };
		for (const prop of ids) {
			if (merged[prop.id] !== undefined) continue;
			merged[prop.id] = await this.nextUniqueId(schema);
		}
		return {
			frontmatter: seedFrontmatter(schema, merged),
			body: chosen?.body ? `${chosen.body}\n` : "",
		};
	}

	/** Create a new note in the database folder, seeded with default values. */
	async createRow(
		schema: DatabaseSchema,
		name: string,
		seed: Record<string, unknown> = {},
		template?: RowTemplate | null
	): Promise<TFile | null> {
		await this.ensureFolder(schema.folder);
		const { frontmatter, body } = await this.newRow(schema, seed, template);
		// An empty object is written as `{}`, which would sit at the top of the note.
		const head = Object.keys(frontmatter).length > 0 ? `---\n${stringifyYaml(frontmatter)}---\n\n` : "";
		const file = await this.createFree(schema.folder, sanitizeFileName(name || "Untitled"), head + body);
		await this.linkNewRow(schema, file, frontmatter);
		this.invalidate();
		return file;
	}

	/** Create a note under the first free name. Never writes over one that is there. */
	async createFree(folder: string, base: string, content: string): Promise<TFile> {
		let path = normalizePath(`${folder}/${base}.md`);
		let counter = 2;
		for (;;) {
			if (!this.app.vault.getAbstractFileByPath(path)) {
				try {
					return await this.app.vault.create(path, content);
				} catch (error) {
					// The disk may ignore case where the vault's index does not.
					if (!/already exists/i.test(String(error))) throw error;
				}
			}
			path = normalizePath(`${folder}/${base} ${counter++}.md`);
		}
	}

	/**
	 * Tell the other side of a new row's two-way relations about it.
	 *
	 * The row exists by now, so a failure is reported rather than thrown: a
	 * caller that saw a throw would try again and make the row twice.
	 */
	linkNewRow(
		schema: DatabaseSchema,
		file: TFile,
		frontmatter: Record<string, unknown>
	): Promise<void> {
		const linked = schema.properties.filter(
			(p) => p.type === "relation" && p.reverseProperty && linkEntries(frontmatter[p.id]).length > 0
		);
		if (linked.length === 0) return Promise.resolve();
		return this.inTurn(async () => {
			try {
				for (const prop of linked) {
					await this.mirrorRelation(schema, prop, file, undefined, frontmatter[prop.id]);
				}
			} catch (error) {
				console.error("Notion Suite: could not update linked rows", error);
				new Notice(`Created “${file.basename}”, but a linked row could not be updated.`);
			}
		});
	}

	async ensureFolder(folder: string): Promise<void> {
		const path = normalizePath(folder);
		if (!path || path === "/") return;
		if (this.app.vault.getAbstractFileByPath(path)) return;
		// Create each missing ancestor; `createFolder` does not do this itself.
		const segments = path.split("/");
		let current = "";
		for (const segment of segments) {
			current = current ? `${current}/${segment}` : segment;
			if (!this.app.vault.getAbstractFileByPath(current)) {
				await this.app.vault.createFolder(current).catch(() => undefined);
			}
		}
	}

	/**
	 * Infer a schema from notes already in a folder -- the path for people who
	 * exported a Notion database and just want it to work.
	 */
	inferProperties(folder: string): PropertyDef[] {
		const seen = new Map<string, { types: Map<PropertyType, number>; values: Set<string> }>();
		for (const file of this.folderFiles(folder)) {
			const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
			if (!frontmatter) continue;
			for (const [key, raw] of Object.entries(frontmatter)) {
				if (key === "position") continue;
				const entry = seen.get(key) ?? { types: new Map(), values: new Set() };
				const guessed = guessType(raw);
				entry.types.set(guessed, (entry.types.get(guessed) ?? 0) + 1);
				if (guessed === "select") entry.values.add(String(raw));
				if (Array.isArray(raw)) for (const v of raw) entry.values.add(String(v));
				seen.set(key, entry);
			}
		}

		const properties: PropertyDef[] = [];
		for (const [key, entry] of seen) {
			let best: PropertyType = "text";
			let bestCount = -1;
			for (const [type, count] of entry.types) {
				if (count > bestCount) {
					best = type;
					bestCount = count;
				}
			}
			const prop: PropertyDef = { id: key, name: titleCase(key), type: best };
			if (best === "select" || best === "multiselect") {
				prop.options = [...entry.values]
					.filter((v) => v.length > 0)
					.slice(0, 40)
					.map((name) => ({ name, color: autoColor(name) }));
			}
			properties.push(prop);
		}
		return properties;
	}
}

function titleCase(input: string): string {
	return input
		.replace(/[-_]+/g, " ")
		.replace(/\b\w/g, (c) => c.toUpperCase())
		.trim();
}

function guessType(raw: unknown): PropertyType {
	if (typeof raw === "boolean") return "checkbox";
	if (typeof raw === "number") return "number";
	if (Array.isArray(raw)) return "multiselect";
	if (raw instanceof Date) return "date";
	if (typeof raw === "string") {
		const value = raw.trim();
		if (/^\d{4}-\d{2}-\d{2}/.test(value)) return "date";
		if (/^https?:\/\//.test(value)) return "url";
		if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) return "email";
		if (value.length > 0 && value.length <= 32 && !value.includes(" ")) return "select";
		return "text";
	}
	return "text";
}
