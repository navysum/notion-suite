import type { DatabaseStore } from "./store";

/**
 * Undo for what is edited in a view: a cell, a title, or one value set on
 * several rows. It lives in memory, so it ends with the session.
 *
 * Undoing puts a value back only if it still holds what the edit wrote. If it
 * was changed since, in the note or by another edit, that one is left alone and
 * counted, so an undo never overwrites something newer. Whatever an automation
 * did in answer to the edit is not taken back, nor is a repeat's new row.
 */

export type Edit =
	/** `before` and `after` are what the note held, so an empty one is undefined. */
	| { kind: "value"; path: string; property: string; before: unknown; after: unknown }
	/** `path` is where the row is now, `before` its name until then. */
	| { kind: "title"; path: string; before: string };

export interface UndoEntry {
	/** The database it was made in. */
	schema: string;
	label: string;
	edits: Edit[];
}

export interface UndoResult {
	label: string;
	undone: number;
	/** Edits left alone because what they wrote has changed since, or the row has gone. */
	skipped: number;
}

/** The most that is kept. Beyond it the oldest are forgotten. */
export const UNDO_LIMIT = 50;

const log: UndoEntry[] = [];
/** One undo at a time, so a second press waits for the first and takes the edit before it. */
let turn: Promise<unknown> = Promise.resolve();

const isEmpty = (value: unknown): boolean => value === undefined || value === null || value === "";

/** Whether two values are the same as far as a note is concerned: empty is empty. */
export function sameValue(a: unknown, b: unknown): boolean {
	return (isEmpty(a) && isEmpty(b)) || JSON.stringify(a) === JSON.stringify(b);
}

/** Remember an edit that changed something. An edit that changed nothing is not one. */
export function recordEdit(entry: UndoEntry): void {
	const edits = entry.edits.filter(
		(edit) => edit.kind === "title" || !sameValue(edit.before, edit.after)
	);
	if (edits.length === 0) return;
	log.push({ ...entry, edits });
	if (log.length > UNDO_LIMIT) log.splice(0, log.length - UNDO_LIMIT);
}

function lastIndex(schema?: string): number {
	for (let i = log.length - 1; i >= 0; i--) if (schema === undefined || log[i].schema === schema) return i;
	return -1;
}

/** Whether there is something to undo, in one database or in any. */
export function canUndo(schema?: string): boolean {
	return lastIndex(schema) !== -1;
}

/** What the next undo would take back, for a tooltip. */
export function nextUndoLabel(schema?: string): string | null {
	const at = lastIndex(schema);
	return at === -1 ? null : log[at].label;
}

export function clearUndo(): void {
	log.length = 0;
}

async function apply(store: DatabaseStore, entry: UndoEntry): Promise<UndoResult> {
	const schema = store.get(entry.schema);
	const result: UndoResult = { label: entry.label, undone: 0, skipped: 0 };
	for (const edit of [...entry.edits].reverse()) {
		try {
			if (!schema || !store.getFile(edit.path)) {
				result.skipped++;
			} else if (edit.kind === "title") {
				const renamed = await store.renameRow(edit.path, edit.before);
				result[renamed.ok ? "undone" : "skipped"]++;
			} else {
				let applied = false;
				await store.changeValue(schema, edit.path, edit.property, (held) => {
					if (sameValue(held, edit.before)) {
						applied = true;
						return held;
					}
					if (!sameValue(held, edit.after)) return held;
					applied = true;
					return edit.before;
				}, false);
				result[applied ? "undone" : "skipped"]++;
			}
		} catch (error) {
			console.error("Notion Suite: undoing an edit failed", error);
			result.skipped++;
		}
	}
	return result;
}

/**
 * Take back the latest edit, in one database or in any. Null if there is none.
 * The edit is taken off the list first, so it is tried once however it ends.
 */
export function undoLast(store: DatabaseStore, schema?: string): Promise<UndoResult | null> {
	const run = turn.then(async () => {
		const at = lastIndex(schema);
		if (at === -1) return null;
		const [entry] = log.splice(at, 1);
		return apply(store, entry);
	});
	turn = run.catch(() => undefined);
	return run;
}

/** The sentence to tell the user. */
export function undoMessage(result: UndoResult | null): string {
	if (!result) return "Nothing to undo.";
	if (result.skipped === 0) return `Undid: ${result.label}.`;
	if (result.undone === 0) return `Could not undo: ${result.label}. It has changed since.`;
	return `Undid ${result.undone} of ${result.undone + result.skipped}: ${result.label}. The rest have changed since.`;
}
