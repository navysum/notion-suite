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

/** Whether a path names a picture, a recording or a PDF, which embed nothing else. */
export function isMediaFile(path: string): boolean {
	return MEDIA.test(path);
}

function isLocalImage(address: string): boolean {
	if (/^(data:|app:|file:\/\/\/(?!\/))/i.test(address)) return true;
	return !/:|^\/\//.test(address) && !DISGUISED.test(address) && isMediaFile(address.split("#")[0]);
}

/** Whether a raw HTML tag, given what follows its name, would load from the web. */
function tagLoads(name: string, attributes: string): boolean {
	const source =
		name === "a"
			? /\bstyle\s*=|url\s*\(/i
			: /\b(src|srcset|srcdoc|poster|data|background|style|href)\s*=|url\s*\(/i;
	if (name !== "style" && !source.test(attributes)) return false;
	const packed = attributes
		.replace(/\s+/g, "")
		.replace(/data:image\/(png|jpe?g|gif|webp);base64,[\w+/=]*/gi, "")
		.replace(/([="'(])(app:\/\/|file:\/\/\/(?!\/))/gi, "$1");
	return /https?:|\/\//i.test(packed) || DISGUISED.test(packed);
}

/** Remote pictures become links, and HTML that would load something shows as text. */
export function withoutRemote(markdown: string): string {
	const html = markdown.replace(
		/<(?=([a-z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^>])*))/gi,
		(mark: string, name: string, attributes: string, at: number, whole: string) => {
			const tag = name.toLowerCase();
			const inside = tag === "style" ? whole.slice(at).split(/<\/style/i)[0] : attributes;
			return tagLoads(tag, inside) ? mark + BREAK : mark;
		}
	);
	return html
		.split(FENCE_OR_CODE)
		.map((part, i) => {
			const code = i % 2 === 1;
			const text = code
				? part
				: part.replace(LINKED_IMAGE, (whole: string, alt: string, address: string) =>
						isLocalImage(address) ? whole : `[${alt || "image"}`
					);
			return text.replace(
				/(\\*)(!+)\[(?!\[)/g,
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
