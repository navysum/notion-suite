/**
 * The text side of synced blocks. No vault, no DOM: everything here is a
 * string in and a string out.
 *
 * A synced block is a note of its own, and a copy is an ordinary embed of it,
 * so both read correctly without the plugin and the text exists only once.
 */

export interface Embed {
	index: number;
	length: number;
	/** The link without its alias. */
	link: string;
}

/** A line that holds nothing before the embed but quote and list markers. */
export const LINE_PREFIX = /^[\s>]*(?:(?:[-*+]|\d+\.)\s+(?:\[.\]\s+)?)?$/;

export function splitNote(text: string): { head: string; body: string } {
	const head = text.match(/^---\r?\n(?:[\s\S]*?\r?\n)??---(?:\r?\n|$)/)?.[0] ?? "";
	return { head, body: text.slice(head.length) };
}

/** A body as it is edited: no blank lines around it, and plain newlines. */
export function tidy(body: string): string {
	return body.replace(/\r\n/g, "\n").replace(/^\s*\n/, "").trimEnd();
}

export function findEmbeds(text: string): Embed[] {
	return [...text.matchAll(/!\[\[([^\]\n]+)\]\]/g)].map((match) => ({
		index: match.index,
		length: match[0].length,
		link: match[1].split("|")[0].trim(),
	}));
}

/** Put text where an embed was, carrying a quote or list indent onto each line. */
export function spliceEmbed(text: string, embed: Embed, content: string): string {
	const before = text.slice(text.lastIndexOf("\n", embed.index) + 1, embed.index);
	const indent = LINE_PREFIX.test(before)
		? before.replace(/\[.\]\s+$/, "").replace(/[^>\s]/g, " ")
		: (before.match(/^[\s>]*/)?.[0] ?? "");
	return (
		text.slice(0, embed.index) +
		content.split("\n").join(`\n${indent}`) +
		text.slice(embed.index + embed.length)
	);
}

/**
 * The first and last line of the block holding `line`: a run of non-blank
 * lines, a heading on its own, or a whole code fence. Never the frontmatter.
 */
export function blockAround(lines: string[], line: number): { from: number; to: number } | null {
	let start = 0;
	if (lines[0] === "---") {
		const end = lines.indexOf("---", 1);
		if (end > 0) start = end + 1;
	}
	let from = -1;
	let fence = "";
	for (let i = start; i <= lines.length; i++) {
		const text = lines[i] ?? "";
		const heading = !fence && /^#{1,6}\s/.test(text);
		const blank = !fence && !text.trim();
		if (from >= 0 && (i === lines.length || blank || heading)) {
			if (line >= from && line < i) return { from, to: i - 1 };
			from = -1;
		}
		if (i === lines.length || blank) continue;
		if (heading) {
			if (i === line) return { from: i, to: i };
			continue;
		}
		if (from < 0) from = i;
		const mark = text.match(/^\s*(`{3,}|~{3,})/)?.[1];
		if (mark && !fence) fence = mark;
		else if (mark && mark.startsWith(fence)) fence = "";
	}
	return null;
}

/** A file name from the first words of the text. */
export function noteName(content: string): string {
	for (const line of content.split("\n")) {
		if (/^\s*(```|~~~)/.test(line)) continue;
		const name = line
			.replace(/^[\s>#]*(?:(?:[-*+]|\d+\.)\s+)?(?:\[.\]\s+)?/, "")
			.replace(/!?\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
			.replace(/[\\/:*?"<>|#^[\]`_=~%]/g, " ")
			.replace(/\s+/g, " ")
			.replace(/^[. ]+/, "")
			.slice(0, 40)
			.replace(/[. ]+$/, "");
		if (name) return name;
	}
	return "Synced block";
}
