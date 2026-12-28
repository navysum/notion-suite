import { Component, MarkdownRenderer } from "obsidian";
import { DatabaseRow, PropertyDef, ViewConfig } from "../types";
import { openRow, rowContextMenu, ViewContext } from "./context";
import { findProperty } from "../db/query";
import { findEmbeds } from "../db/synced";
import { formatValue, isEmpty } from "../db/value";
import { autoColor, pill, rowIcon } from "../utils/dom";
import { formatDate, parseDate } from "../utils/dates";
import { BREAK, isMediaFile, withoutRemote } from "../utils/remote";
import { asList } from "../utils/text";
import { runDetached } from "../utils/async";
import { choiceButton, renderScope, saveViewSetting } from "./viewSetting";
import { colorItem, markProp } from "./ruleColors";
import { SurfaceState } from "./viewState";

/** A body longer than either of these is cut until "Show more". */
const CUT_CHARS = 1200;
const CUT_LINES = 20;
/** How deep notes embedded in notes are followed. */
const MAX_EMBEDS = 5;

function dateProperty(ctx: ViewContext, view: ViewConfig): PropertyDef | undefined {
	return view.dateProperty ? findProperty(ctx.schema, view.dateProperty) : undefined;
}

/** The date a post is shown with: the chosen property, else when the note was made. */
function postDate(prop: PropertyDef | undefined, row: DatabaseRow): Date {
	return (prop && parseDate(row.values[prop.id])) || new Date(row.ctime);
}

export function newestFirst(ctx: ViewContext, view: ViewConfig, rows: DatabaseRow[]): DatabaseRow[] {
	const prop = dateProperty(ctx, view);
	return [...rows].sort((a, b) => postDate(prop, b).getTime() - postDate(prop, a).getTime());
}

/** The note without its frontmatter, and without views that would draw this feed again. */
function postBody(text: string): string {
	return text
		.replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/, "")
		.replace(
			/(`{3,}|~{3,})[ \t]*notion-db[ \t]*\r?\n([\s\S]*?)\1/g,
			(block: string, _fence: string, config: string) =>
				/^[\s>]*(view|type)[ \t]*:[ \t]*["']?(feed|dashboard)\b/im.test(config)
					? "*A feed or dashboard is not shown inside a feed.*"
					: block
		)
		.trim();
}

/**
 * The text with nothing left in it that loads from the web. An embedded note is
 * drawn by Obsidian, out of reach, so one that would load something is a link.
 */
async function localOnly(
	ctx: ViewContext,
	markdown: string,
	path: string,
	above: string[] = []
): Promise<string> {
	let out = withoutRemote(markdown);
	for (const embed of findEmbeds(out).reverse()) {
		const target = embed.link.split("#")[0];
		const file = target
			? ctx.app.metadataCache.getFirstLinkpathDest(target, path)
			: ctx.store.getFile(path);
		if (!file || above.includes(file.path) || isMediaFile(file.path)) continue;
		if (file.extension === "md" && above.length < MAX_EMBEDS) {
			const text = await ctx.app.vault.cachedRead(file);
			if ((await localOnly(ctx, text, file.path, [...above, file.path])) === text) continue;
		}
		out = out.slice(0, embed.index) + BREAK + out.slice(embed.index + 1);
	}
	return out;
}

/** The start of a long body, or null when it is short enough to show whole. */
function cutBody(markdown: string): string | null {
	const lines = markdown.split("\n");
	if (markdown.length <= CUT_CHARS && lines.length <= CUT_LINES) return null;

	const kept: string[] = [];
	let length = 0;
	let fence = "";
	let fenceAt = -1;
	for (const line of lines) {
		if (kept.length >= CUT_LINES || length + line.length > CUT_CHARS) break;
		const mark = line.match(/^[ \t>]*(`{3,}|~{3,})/)?.[1];
		if (mark && !fence) {
			fence = mark;
			fenceAt = kept.length;
		} else if (mark && mark.startsWith(fence)) {
			fence = "";
		}
		kept.push(line);
		length += line.length + 1;
	}
	// One enormous line.
	if (kept.length === 0) return `${markdown.slice(0, CUT_CHARS)}…`;
	if (fence) {
		// Half a code or database block reads worse than none, unless it is all there is.
		if (fenceAt > 0) kept.length = fenceAt;
		else kept.push(fence);
	}
	return kept.join("\n");
}

function renderProps(
	parent: HTMLElement,
	ctx: ViewContext,
	row: DatabaseRow,
	props: PropertyDef[]
): HTMLElement {
	const meta = parent.createDiv({ cls: "nfo-feed-props" });
	for (const prop of props) {
		const value = row.values[prop.id];
		if (isEmpty(value) && prop.type !== "checkbox") continue;
		const field = meta.createSpan({ cls: "nfo-card-field" });
		field.createSpan({ cls: "nfo-card-field-name", text: `${prop.name}:` });
		if (prop.type === "select" || prop.type === "status" || prop.type === "multiselect") {
			for (const item of asList(value)) {
				pill(field, item, ctx.store.optionFor(prop, item)?.color ?? autoColor(item));
			}
		} else {
			field.createSpan({ text: formatValue(prop, value) });
		}
		markProp(meta, prop.id);
	}
	return meta;
}

export function renderFeed(
	container: HTMLElement,
	ctx: ViewContext,
	view: ViewConfig,
	rows: DatabaseRow[],
	properties: PropertyDef[],
	state: SurfaceState
): void {
	const scope = renderScope(ctx, state);
	let alive = true;
	scope.register(() => (alive = false));

	const feed = container.createDiv({ cls: "nfo-feed" });
	const dateProp = dateProperty(ctx, view);

	const bar = feed.createDiv({ cls: "nfo-feed-bar" });
	const dates = ctx.schema.properties.filter((p) => p.type === "date");
	if (dates.length > 0) {
		choiceButton(bar, `Date: ${dateProp?.name ?? "Created time"}`, [
			{
				title: "Created time",
				checked: !dateProp,
				pick: () => saveViewSetting(ctx, view, "date", "", { dateProperty: undefined }),
			},
			...dates.map((prop) => ({
				title: prop.name,
				checked: prop.id === dateProp?.id,
				pick: () => saveViewSetting(ctx, view, "date", prop.id, { dateProperty: prop.id }),
			})),
		]);
	}

	const shownProps = properties.filter((p) => p.id !== dateProp?.id);
	for (const row of rows) {
		const post = feed.createDiv({ cls: "nfo-feed-post" });
		const head = post.createDiv({ cls: "nfo-feed-head" });
		rowIcon(head, row.icon);
		const title = head.createEl("button", { cls: "nfo-row-title nfo-feed-title", text: row.name });
		title.addEventListener("click", (evt) => openRow(ctx, row.path, evt));
		head.createSpan({ cls: "nfo-feed-date", text: formatDate(postDate(dateProp, row)) });
		const meta = renderProps(post, ctx, row, shownProps);
		colorItem(ctx.schema, view, row, { item: post, title, meta, shown: [dateProp?.id] });
		post.addEventListener("contextmenu", (evt) => rowContextMenu(ctx, row.path, evt));

		const body = post.createDiv({ cls: "nfo-feed-body" });
		runDetached("show that note", () => loadBody(body, row));
	}

	if (rows.length === 0) feed.createDiv({ cls: "nfo-empty-row", text: "No rows match this view." });

	async function loadBody(body: HTMLElement, row: DatabaseRow): Promise<void> {
		const file = ctx.store.getFile(row.path);
		if (!file) return;
		const text = postBody(await ctx.app.vault.cachedRead(file));
		const markdown = ctx.allowRemote ? text : await localOnly(ctx, text, row.path);
		// Checked after the read, by when a block inside a post is in the page: a
		// feed there (a note can embed one) lists its posts and goes no deeper.
		if (!alive || !markdown || container.closest(".nfo-feed-body")) return;

		const cut = state.expanded.has(row.path) ? null : cutBody(markdown);
		let part = await show(body, row, cut ?? markdown);
		if (cut === null) return;
		const more = body.createEl("button", { cls: "nfo-feed-more", text: "Show more" });
		more.addEventListener("click", () => {
			state.expanded.add(row.path);
			scope.removeChild(part);
			body.empty();
			runDetached("show that note", async () => {
				part = await show(body, row, markdown);
			});
		});
	}

	async function show(body: HTMLElement, row: DatabaseRow, markdown: string): Promise<Component> {
		const part = scope.addChild(new Component());
		await MarkdownRenderer.render(ctx.app, markdown, body.createDiv(), row.path, part);
		return part;
	}
}
