import { linkTarget } from "../utils/text";

/**
 * Relations: which note a link means, and what its other side should say.
 *
 * A relation stores the titles of the notes it points at, which makes it
 * readable and portable. A title stops being enough when two notes in the same
 * database share it, so such a link is stored with its folder instead,
 * `[[Projects/B/Launch]]`. That is Obsidian's own notation: it still opens the
 * right note in a vault without this plugin.
 *
 * A two-way relation names a property on the other database to mirror into. The
 * mirror is an ordinary list of links in ordinary frontmatter -- nothing here
 * invents a hidden link table.
 *
 * Everything in this file is pure. Deciding what should change is separable
 * from writing it, and it is the deciding that gets subtly wrong.
 */

interface Note {
	path: string;
}

/** Notes by every name a link may use for them, shortest to longest. */
export type LinkIndex<T extends Note> = Map<string, T[]>;

const withoutExtension = (path: string): string => path.replace(/\.md$/i, "");

/**
 * Index notes by title and by each longer form of their path.
 *
 * `Projects/B/Launch.md` answers to `launch`, `b/launch`, `projects/b/launch`
 * and `/projects/b/launch`; the last one names exactly one note.
 */
export function indexLinks<T extends Note>(notes: T[], title: (note: T) => string): LinkIndex<T> {
	const index: LinkIndex<T> = new Map();
	for (const note of notes) {
		let key = title(note).toLowerCase();
		const keys = [key];
		for (const folder of note.path.toLowerCase().split("/").slice(0, -1).reverse()) {
			key = `${folder}/${key}`;
			keys.push(key);
		}
		keys.push(`/${key}`);
		for (const each of keys) {
			const bucket = index.get(each);
			if (bucket) bucket.push(note);
			else index.set(each, [note]);
		}
	}
	return index;
}

/**
 * The notes a link could mean. More than one when it is a bare title that
 * several notes share, and then nothing says which of them was meant.
 */
export function resolveLink<T extends Note>(index: LinkIndex<T>, link: unknown): T[] {
	// Obsidian can be set to write `../B/Launch`; the part after the dots still finds it.
	const target = withoutExtension(linkTarget(link)).toLowerCase().replace(/^(\.{1,2}\/)+/, "");
	if (!target) return [];
	// A full path wins over a deeper folder that happens to end the same way.
	const exact = target.includes("/") ? index.get(`/${target.replace(/^\/+/, "")}`) : undefined;
	return exact ?? index.get(target) ?? [];
}

/** A link that spells out a note's path, or null if no link can: these characters end one early. */
export function pathLink(notePath: string): string | null {
	const path = withoutExtension(notePath);
	if (/[#|^[\]]/.test(path)) return null;
	// A note at the top of the vault has no folder to tell it apart by.
	return `[[${path.includes("/") ? path : `/${path}`}]]`;
}

/** How to write a link to a note: its title, or its path when the title is shared. */
export function linkFor<T extends Note>(index: LinkIndex<T>, note: T, title: string): string {
	const namesakes = index.get(title.toLowerCase()) ?? [];
	if (!namesakes.some((other) => other.path !== note.path)) return title;
	return pathLink(note.path) ?? title;
}

/** Read a relation cell as a list, whatever shape it was written in. */
export function linkEntries(value: unknown): unknown[] {
	return Array.isArray(value) ? (value as unknown[]) : value ? [value] : [];
}

/**
 * A relation cell for formulas, sorting and rules, which compare titles: a link
 * that spells out a path reads as its title, anything else as it was written.
 */
export function linkTitles(value: unknown): unknown {
	const one = (link: unknown): unknown => {
		const target = linkTarget(link);
		return target.includes("/") ? withoutExtension(target).split("/").pop() : link;
	};
	return Array.isArray(value) ? (value as unknown[]).map(one) : one(value);
}

/**
 * The notes a relation cell names, each by its bare title, for a rule's
 * condition: `[[Alpha]]`, `[[Projects/Alpha|a]]` and `Alpha` all read Alpha.
 */
export function linkNames(list: unknown[]): string[] {
	return list.map((link) => withoutExtension(linkTarget(link)).split("/").pop() ?? "").filter((name) => name !== "");
}

export interface LinkChange<T> {
	/** Notes linked by this edit that were not linked before. */
	added: T[];
	/** Notes that were linked before and are not any more. */
	removed: T[];
}

/**
 * What changed between two states of a relation cell.
 *
 * A link that could mean several notes adds nothing: telling the first of them
 * would be a guess. Taking such a link out clears it from all of them, because
 * older versions did guess.
 */
export function linkChange<T extends Note>(
	index: LinkIndex<T>,
	before: unknown,
	after: unknown
): LinkChange<T> {
	const read = (value: unknown, certain: boolean): Map<string, T> => {
		const notes = new Map<string, T>();
		for (const entry of linkEntries(value)) {
			const found = resolveLink(index, entry);
			if (certain && found.length !== 1) continue;
			for (const note of found) notes.set(note.path, note);
		}
		return notes;
	};
	const had = read(before, true);
	const has = read(after, false);
	return {
		added: [...read(after, true).values()].filter((note) => !had.has(note.path)),
		removed: [...read(before, false).values()].filter((note) => !has.has(note.path)),
	};
}

/**
 * The other side's list once `note` is linked or unlinked.
 *
 * Every other entry is returned exactly as it was written -- a `[[Wikilink]]`
 * stays a wikilink -- because the other side is somebody's note. The one
 * exception is a bare title that `note` shares with another: `namesakes` are the
 * others that link here, and the title is spelled out as those, so unlinking one
 * cannot take another with it.
 */
export function mirrored<T extends Note>(
	current: unknown,
	index: LinkIndex<T>,
	note: T,
	namesakes: T[],
	title: string,
	linked: boolean
): unknown[] {
	const entries = linkEntries(current);
	const certain = entries.map((entry) => resolveLink(index, entry)).filter((n) => n.length === 1);
	const listed = new Set(certain.map(([only]) => only.path));

	const out: unknown[] = [];
	let present = false;
	for (const entry of entries) {
		const found = resolveLink(index, entry);
		if (!found.some((each) => each.path === note.path)) {
			out.push(entry);
		} else if (found.length === 1) {
			if (linked && !present) out.push(entry);
			present = true;
		} else if (linked && namesakes.length === 0) {
			// No other note links here to account for it, so it is not ours to drop.
			out.push(entry);
		} else {
			for (const other of namesakes) {
				if (listed.has(other.path)) continue;
				listed.add(other.path);
				out.push(linkFor(index, other, title));
			}
		}
	}
	if (linked && !present) out.push(linkFor(index, note, title));
	return out;
}
