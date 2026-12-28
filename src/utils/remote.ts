/**
 * Keeping a note's text from loading anything off the web.
 *
 * This works on the markdown because the rendered page is too late: a browser
 * starts fetching a picture as soon as its element exists. Where it cannot tell,
 * it treats a source as remote.
 */

/** Stops a mark from being read as markup, and cannot be seen. */
export const BREAK = "\u200b";

const MEDIA = /\.(png|jpe?g|gif|bmp|svg|webp|avif|mp3|wav|m4a|ogg|3gp|flac|webm|mp4|ogv|mov|mkv|pdf)$/i;
const FENCE_OR_CODE = /(^[ \t>]*(?:`{3,}|~{3,})[\s\S]*?^[ \t>]*(?:`{3,}|~{3,})|`[^`\n]+`)/m;
/** A markdown image from its `!` on: the address, with or without angle brackets. */
const IMAGE = /^!\[[^[\]]*\]\([ \t]*(?:<([^<>\n]*)>|((?:[^\s<>()]|\([^\s<>()]*\))*))(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'))?[ \t]*\)/;
const LINKED_IMAGE = /\[!\[([^[\]]*)\]\([ \t]*((?:[^\s<>()]|\([^\s<>()]*\))*)(?:[ \t]+"[^"\n]*")?[ \t]*\)(?=\]\()/g;
/** A slash, colon or letter written so that only a browser reads it as one. */
const DISGUISED = /\\|&(#|colon|sol|bsol|tab|newline)/i;

/** A tag, or a link in angle brackets, that can only end at the `>` this stops at. */
const CLEAR_TAG =
	/^<(?:[a-z][^\s"'<>=/]*(?:\s+[^\s"'<>=/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>=`]+))?)*\s*\/?|[a-z][a-z0-9+.-]*:[^\s"'<>]*)>/i;

/** Whether a path names a picture, a recording or a PDF, which embed nothing else. */
export function isMediaFile(path: string): boolean {
	return MEDIA.test(path);
}

function isLocalImage(address: string): boolean {
	if (/^(data:|app:|file:\/\/\/(?!\/))/i.test(address)) return true;
	return !/:|^\/\//.test(address) && !DISGUISED.test(address) && isMediaFile(address.split("#")[0]);
}

/**
 * Whether the tag starting here ends where it seems to. A stray quote can hide the
 * real end, a `>` that starts a line may be a quote mark, and `%%` text is taken out.
 */
function endIsClear(text: string): boolean {
	const tag = CLEAR_TAG.exec(text)?.[0];
	return tag !== undefined && !/[\r\n]|%%/.test(tag);
}

/** Whether a raw HTML tag, given what follows its name, would load from the web. */
function tagLoads(name: string, written: string): boolean {
	// Quote marks at the start of a line are gone by the time a browser reads this.
	const attributes = written.replace(/[\r\n][\s>]*/g, "\n");
	const source =
		name === "a"
			? /\b(style|fill|stroke|filter|mask|clip-path|cursor|marker(-start|-mid|-end)?)\s*=|url\s*\(/i
			: /\b(src|srcset|srcdoc|poster|data|background|style|href|fill|stroke|filter|mask|clip-path|cursor|marker(-start|-mid|-end)?)\s*=|url\s*\(/i;
	if (name !== "style" && !source.test(attributes)) return false;
	const packed = attributes
		// A picture's own data address ends where its value does; run on, it swallows the next address.
		.replace(/([="'(])data:image\/(png|jpe?g|gif|webp);base64,[\w+/=]*(?=["')\s>]|$)/gi, "$1")
		.replace(/\s+/g, "")
		.replace(/([="'(])(app:\/\/|file:\/\/\/(?!\/))/gi, "$1");
	return /https?:|\/\//i.test(packed) || DISGUISED.test(packed);
}

/** Whether text holds something that reads as a web address. A formula is full of backslashes, so it skips those. */
function reaches(text: string, backslashes = true): boolean {
	return /https?:|\/\//i.test(text) || (backslashes ? DISGUISED : /&(#|colon|sol|bsol|tab|newline)/i).test(text);
}

/** Remote pictures become links, and HTML that would load something shows as text. */
export function withoutRemote(markdown: string): string {
	let any: boolean | undefined;
	const html = markdown.replace(
		/<(?=([a-z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^>])*))/gi,
		(mark: string, name: string, attributes: string, at: number, whole: string) => {
			// Should Obsidian ever drop `%%` text from inside a tag, what it reads is not what is seen here.
			if (name.includes("%%") || attributes.includes("%%")) return mark + BREAK;
			const tag = name.toLowerCase();
			const inside = tag === "style" ? whole.slice(at).split(/<\/style/i)[0] : attributes;
			if (tagLoads(tag, inside)) return mark + BREAK;
			// It may hold anything written after it, so it is judged by the whole note.
			if (!endIsClear(whole.slice(at)) && (any ??= tagLoads("", markdown))) return mark + BREAK;
			return mark;
		}
	);
	// A diagram node can hold a picture, so with one anywhere in the note every diagram is shown as the text it is.
	// Where a diagram ends is for Obsidian to say, not a pattern here.
	const diagrams =
		/@\s*\{/.test(markdown) && reaches(markdown)
			? html.replace(/((?:`{3,}|~{3,})[ \t]*)mermaid(?![\w-])/gi, "$1text")
			: html;
	// Markdown can spell a web address in CSS escapes, so any of those counts, and a macro can stand for `\style`.
	const web = reaches(markdown, false) || /\\[0-9a-f:/]/i.test(markdown);
	return diagrams
		.split(FENCE_OR_CODE)
		.map((part, i) => {
			const code = i % 2 === 1;
			const text = code
				? part
				: part
						.replace(LINKED_IMAGE, (whole: string, alt: string, address: string) =>
							isLocalImage(address) ? whole : `[${alt || "image"}`
						)
						// A formula's `\style` can set a cursor picture, which a safe mode lets through.
						.replace(/\\style(?![a-zA-Z])/g, (mark: string) => (web ? `\\${BREAK}style` : mark));
			return text.replace(
				/(\\*)(!+)\[(?!\[[^[\]\n]+\]\])/g,
				(mark: string, slashes: string, bangs: string, at: number, whole: string) => {
					// An escaped mark is not an image to begin with.
					if (slashes.length % 2 === 1 && bangs.length === 1) return mark;
					const from = at + mark.length;
					const image = IMAGE.exec(whole.slice(from - 2));
					if (image && isLocalImage(image[1] ?? image[2])) return mark;
					// A code sample should still read as it was written.
					const before = slashes + bangs.slice(1) + (code ? "!" : "") + BREAK;
					return `${before}[${!code && whole[from] === "]" ? "image" : ""}`;
				}
			);
		})
		.join("");
}
