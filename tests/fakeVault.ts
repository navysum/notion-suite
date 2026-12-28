/**
 * Enough of a vault to run the real store against: notes with frontmatter and a
 * body, in folders. The stubbed `stringifyYaml` writes JSON, so that is what
 * this reads back.
 */
import { TFile, TFolder } from "obsidian";
import { DatabaseStore } from "../src/db/store";
import { DatabaseSchema } from "../src/types";

export interface FakeNote {
	frontmatter: Record<string, unknown>;
	body: string;
}

export function fakeVault(
	schemas: DatabaseSchema[],
	initial: Record<string, Record<string, unknown>> = {}
) {
	const notes = new Map<string, FakeNote>();
	const files = new Map<string, TFile>();
	const folders = new Set<string>();
	const listeners = new Set<(file: TFile) => void>();
	const written: string[] = [];
	const taken = new Set<string>();

	function fileAt(path: string): TFile {
		let file = files.get(path);
		if (!file) {
			const name = path.split("/").pop()!;
			file = Object.assign(new TFile(), {
				path,
				basename: name.replace(/\.[^.]+$/, ""),
				extension: name.split(".").pop(),
				stat: { ctime: files.size + 1, mtime: files.size + 1 },
				parent: { path: path.split("/").slice(0, -1).join("/") },
			});
			files.set(path, file);
		}
		return file;
	}

	// Looked up without walking the folder, as a real vault does.
	function folderAt(path: string): TFolder | null {
		if (!folders.has(path)) return null;
		const folder = Object.assign(new TFolder(), { path });
		return Object.defineProperty(folder, "children", {
			get: () => {
				const children = new Map<string, TFile | TFolder>();
				for (const each of [...notes.keys(), ...folders]) {
					if (!each.startsWith(`${path}/`)) continue;
					const next = `${path}/${each.slice(path.length + 1).split("/")[0]}`;
					const node = notes.has(next) ? fileAt(next) : folderAt(next);
					if (node) children.set(next, node);
				}
				return [...children.values()];
			},
		});
	}

	const add = (path: string, note: FakeNote): TFile => {
		notes.set(path, note);
		taken.add(path.toLowerCase());
		const parts = path.split("/");
		for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join("/"));
		return fileAt(path);
	};
	for (const [path, frontmatter] of Object.entries(initial)) add(path, { frontmatter, body: "" });

	const serialise = (note: FakeNote) => `---\n${JSON.stringify(note.frontmatter)}\n---\n${note.body}`;
	const parse = (content: string): FakeNote => {
		const match = content.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
		return match
			? { frontmatter: JSON.parse(match[1]) as Record<string, unknown>, body: match[2] }
			: { frontmatter: {}, body: content };
	};

	const app = {
		vault: {
			getAbstractFileByPath: (path: string) => (notes.has(path) ? fileAt(path) : folderAt(path)),
			createFolder: async (path: string) => {
				folders.add(path);
			},
			create: async (path: string, content: string) => {
				// A case-insensitive disk, as macOS and Windows have.
				if (taken.has(path.toLowerCase())) {
					throw new Error("File already exists.");
				}
				const file = add(path, parse(content));
				written.push(path);
				for (const listener of listeners) listener(file);
				return file;
			},
			getMarkdownFiles: () => [...notes.keys()].filter((p) => p.endsWith(".md")).map(fileAt),
			read: async (file: TFile) => serialise(notes.get(file.path)!),
			process: async (file: TFile, change: (data: string) => string) => {
				notes.set(file.path, parse(change(serialise(notes.get(file.path)!))));
				written.push(file.path);
			},
			on: (_name: string, listener: (file: TFile) => void) => {
				listeners.add(listener);
				return listener;
			},
			offref: (listener: (file: TFile) => void) => {
				listeners.delete(listener);
			},
		},
		metadataCache: {
			getFileCache: (file: TFile) => {
				const note = notes.get(file.path);
				return note ? { frontmatter: structuredClone(note.frontmatter) } : null;
			},
			getFirstLinkpathDest: () => null,
		},
		fileManager: {
			processFrontMatter: async (
				file: TFile,
				mutate: (frontmatter: Record<string, unknown>) => void
			) => {
				const note = notes.get(file.path);
				if (!note) throw new Error("gone");
				mutate(note.frontmatter);
				written.push(file.path);
			},
		},
		workspace: { getLeaf: () => ({ openFile: async () => undefined }) },
	};
	// As Obsidian does: the same file object, under its new name.
	Object.assign(app.fileManager, {
		renameFile: async (file: TFile, target: string) => {
			notes.set(target, notes.get(file.path)!);
			notes.delete(file.path);
			files.delete(file.path);
			taken.delete(file.path.toLowerCase());
			taken.add(target.toLowerCase());
			const name = target.split("/").pop()!;
			Object.assign(file, { path: target, basename: name.replace(/\.[^.]+$/, "") });
			files.set(target, file);
		},
	});

	let saves = 0;
	const store = new DatabaseStore(app as never, async () => {
		saves++;
	});
	store.load(schemas);

	return {
		app,
		store,
		notes,
		written,
		saves: () => saves,
		frontmatter: (path: string) => notes.get(path)?.frontmatter,
		/** Paths of the notes directly or indirectly in a folder. */
		paths: (folder: string) => [...notes.keys()].filter((p) => p.startsWith(`${folder}/`)),
	};
}

/** Let detached work -- click handlers, writes -- run to the end. */
export function flush(ms = 10): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}
