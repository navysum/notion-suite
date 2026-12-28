import { App, MarkdownPostProcessorContext, Notice, TFile, parseYaml, setIcon } from "obsidian";
import { pressable } from "../utils/dom";

/**
 * Editing a rendered code block in place.
 *
 * A chart or view is configured by the YAML inside its code block, but nobody
 * should have to remember that YAML. These helpers let the rendered block
 * rewrite its own source, so every setting can be a dropdown.
 */

/** Splice a replacement block over the given line range. Pure, so it is testable. */
export function spliceLines(
	document: string,
	lineStart: number,
	lineEnd: number,
	replacement: string
): string {
	const lines = document.split("\n");
	// Trailing blank lines would accumulate on every edit.
	const replacementLines = replacement.replace(/\n+$/, "").split("\n");
	lines.splice(lineStart, lineEnd - lineStart + 1, ...replacementLines);
	return lines.join("\n");
}

/**
 * Set one top-level key in a block's body, preserving every other line. A value
 * that ran over several lines is replaced whole.
 *
 * Used for single-setting changes (switching view type) where regenerating the
 * whole block would discard filters, sorts and anything else the user wrote.
 */
export function setBlockKey(source: string, key: string, value: string): string {
	const lines = source.split("\n");
	const pattern = new RegExp(`^\\s*${key}\\s*:`);
	const unindented = lines.findIndex((line) => pattern.test(line) && !/^\s/.test(line));
	const existing = unindented !== -1 ? unindented : lines.findIndex((line) => pattern.test(line));
	if (existing !== -1) {
		const depth = (line: string) => line.length - line.trimStart().length;
		let end = existing + 1;
		for (let i = end; i < lines.length; i++) {
			const text = lines[i].trim();
			if (!text) continue;
			const deeper = depth(lines[i]) - depth(lines[existing]);
			// Deeper lines, and list entries level with their key, belong to it.
			if (deeper > 0 || (deeper === 0 && /^-(\s|$)/.test(text))) end = i + 1;
			else break;
		}
		lines.splice(existing, end - existing, `${key}: ${value}`);
		return lines.join("\n");
	}
	// Put it just under `database:` so the block keeps reading top-down.
	const anchor = lines.findIndex((line) => /^\s*(database|db|source)\s*:/.test(line));
	lines.splice(anchor === -1 ? 0 : anchor + 1, 0, `${key}: ${value}`);
	return lines.join("\n");
}

/** A top-level line of a block: a key, bare or quoted, and its colon. */
const TOP_KEY = /^(?:"([^"\\]+)"|'([^']+)'|([^\s#:"'{}[\]&*!|>%@`,?-][^:]*?))\s*:(?:\s|$)/;

/**
 * What the settings dialog wrote, plus every key and comment of the old body it
 * has no control for. Rebuilding the block from the dialog alone used to throw
 * away hidden columns, totals and board limits each time someone pressed Save.
 *
 * Null when the old body is laid out some other way, such as on one line in
 * braces, and so cannot be taken apart by its lines without losing something.
 */
export function keepOtherKeys(
	oldBody: string,
	newBody: string,
	owned: ReadonlySet<string>
): string | null {
	const kept: string[] = [];
	let keeping: boolean | undefined;
	for (const line of oldBody.split("\n")) {
		if (!line.trim()) continue;
		if (line.startsWith("#")) {
			kept.push(line);
			continue;
		}
		const match = TOP_KEY.exec(line);
		if (match) keeping = !owned.has(match[1] ?? match[2] ?? match[3]);
		// Deeper lines, and list entries level with their key, belong to it.
		else if (keeping === undefined || !/^(\s|-(\s|$))/.test(line)) return null;
		if (keeping) kept.push(line);
	}
	return [newBody.replace(/\n+$/, ""), ...kept].join("\n");
}

export function fence(language: string, body: string): string {
	return `\`\`\`${language}\n${body.replace(/\n+$/, "")}\n\`\`\``;
}

/** How far in a line's text starts. A tab runs on to the next multiple of four. */
function columns(line: string): number {
	let width = 0;
	for (const char of line) {
		if (char === "\t") width += 4 - (width % 4);
		else if (char === " ") width += 1;
		else break;
	}
	return width;
}

const FENCE = /^([\s>]*(?:(?:[-*+]|\d+[.)])\s+)?)(`{3,}|~{3,})\s*([^\s`{]+)/;

/**
 * The block on the given lines, or null if they hold anything else. Obsidian
 * can name a whole list or callout as a block's section, and its line numbers
 * lag behind an edit made a moment ago.
 */
function blockAt(
	lines: string[],
	lineStart: number,
	lineEnd: number,
	language: string
): { indent: string; body: string } | null {
	const open = FENCE.exec(lines[lineStart] ?? "");
	if (!open || open[3] !== language || lineEnd <= lineStart || lineEnd >= lines.length) return null;
	// `>- ` has one space fewer than the lines under it need, as the quote mark takes one of theirs.
	if (/>(?:[-*+]|\d+[.)])/.test(open[1])) return null;
	// A quote mark is repeated on every line of the block; a list marker is not.
	const indent = open[1].replace(/[^\s>]/g, " ");
	const inside: string[] = [];
	for (const line of lines.slice(lineStart + 1, lineEnd + 1).map((each) => each.replace(/\r$/, ""))) {
		// A list item's block ends at the first line indented less than its fence, so a
		// block left open must not borrow a later item's closing fence and swallow the items between.
		if (line.trim() && columns(line) < columns(indent)) return null;
		if (line.startsWith(indent)) inside.push(line.slice(indent.length));
		else if (line.trimEnd() === indent.trimEnd()) inside.push("");
		// Quoted some other way than the fence is, so its text cannot be told from its marks.
		else if (indent.includes(">")) return null;
		else inside.push(line.trimStart().padStart(Math.max(line.length - indent.length, line.trimStart().length)));
	}
	const closes = new RegExp(`^\\s*${open[2][0]}{${open[2].length},}\\s*$`);
	if (inside.findIndex((line) => closes.test(line)) !== inside.length - 1) return null;
	const body = inside.slice(0, -1);
	const margin = Math.min(
		...body.filter((line) => line.trim()).map((line) => line.length - line.trimStart().length)
	);
	return { indent, body: body.map((line) => line.slice(margin)).join("\n") };
}

/** Whether a body still reads as settings. Broken YAML would replace the view with an error. */
function readsAsSettings(body: string): boolean {
	try {
		const raw = parseYaml(body) as unknown;
		return typeof raw === "object" && raw !== null && !Array.isArray(raw);
	} catch {
		return false;
	}
}

/**
 * Rewrite a block by transforming its *current* body. A transform that returns
 * null, or something that is not YAML, leaves the note as it was.
 *
 * Reads the body back out of the file rather than trusting the source string
 * captured when the block was rendered: an earlier edit in this same session
 * would have made that copy stale, and writing it back would silently undo the
 * change. `getSectionInfo` is read at call time for the same reason: earlier
 * edits to the note shift every line number below them.
 */
export async function updateBlockBody(
	app: App,
	ctx: MarkdownPostProcessorContext,
	el: HTMLElement,
	language: string,
	transform: (body: string) => string | null
): Promise<boolean> {
	const lost = "Couldn't locate this block in the note — try again in reading view.";
	const info = ctx.getSectionInfo(el);
	if (!info) {
		new Notice(lost);
		return false;
	}
	const file = app.vault.getAbstractFileByPath(ctx.sourcePath);
	if (!(file instanceof TFile)) return false;

	let problem = "";
	await app.vault.process(file, (data) => {
		const lines = data.split("\n");
		const block = locate(lines, info.lineStart, info.lineEnd, language, info.text === data);
		if (!block) {
			problem = "Couldn't tell which block this is in the note, so nothing was changed. Edit it by hand.";
			return data;
		}
		const next = transform(block.body);
		if (next === null || !readsAsSettings(next)) {
			problem = "This block's text could not be changed safely, so it was left as it is. Edit it by hand.";
			return data;
		}
		const eol = lines[block.start].endsWith("\r") ? "\r" : "";
		const body = next
			.replace(/\n+$/, "")
			.split("\n")
			.map((line) => (line ? block.indent + line : block.indent.trimEnd()) + eol);
		// The fences stay as written: they may be longer, tildes, or in a list.
		const replacement = [lines[block.start], ...body, lines[block.end]].join("\n");
		return spliceLines(data, block.start, block.end, replacement);
	});
	if (problem) new Notice(problem);
	return !problem;
}

/**
 * Where a block is, given the lines Obsidian names for it. Inside a list or a
 * callout those are the whole list or callout, so the block is looked for there,
 * and found only if it is the one block of its kind. Not when the note has moved
 * on since (`current` false): the lines could then hold somebody else's block.
 */
function locate(lines: string[], from: number, to: number, language: string, current: boolean): Located | null {
	// Counted by their fences alone, as one that cannot be read may be the one that was clicked.
	const opens = new RegExp(`(?:\`{3,}|~{3,})\\s*${language}(?![^\\s\`{])`);
	if (lines.slice(from, to + 1).filter((line) => opens.test(line)).length > 1) return null;
	const whole = blockAt(lines, from, to, language);
	if (whole) return { ...whole, start: from, end: to };
	if (!current) return null;
	const found: Located[] = [];
	for (let start = from; start < to; start++) {
		for (let end = start + 1; end <= to; end++) {
			const block = blockAt(lines, start, end, language);
			if (!block) continue;
			found.push({ ...block, start, end });
			start = end;
			break;
		}
	}
	return found.length === 1 ? found[0] : null;
}

interface Located {
	indent: string;
	body: string;
	start: number;
	end: number;
}

/** The small gear that opens a block's settings. */
export function addEditButton(
	parent: HTMLElement,
	label: string,
	onClick: () => void
): HTMLElement {
	const button = parent.createDiv({ cls: "nfo-block-edit" });
	setIcon(button.createSpan(), "settings-2");
	button.createSpan({ text: label });
	button.setAttribute("aria-label", label);
	pressable(button);
	button.addEventListener("click", (evt) => {
		evt.stopPropagation();
		onClick();
	});
	return button;
}
