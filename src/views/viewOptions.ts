/**
 * The per-view look settings offered in a view's "more" menu, and where each
 * change is kept: the block it came from, or the saved view on the database.
 */
import { Menu } from "obsidian";
import { ViewConfig, ViewType } from "../types";
import { ViewContext, runWrite } from "./context";
import { colorRulesValue } from "./config";
import { ColorRulesModal } from "../ui/colorRulesModal";

function saveViewSetting(ctx: ViewContext, view: ViewConfig, key: string, value: string): void {
	if (ctx.persistKey) {
		ctx.persistKey(key, value);
		return;
	}
	const saved = ctx.schema.views.find((v) => v.id === view.id);
	if (!saved) {
		ctx.refresh();
		return;
	}
	runWrite(
		ctx,
		"save that view setting",
		ctx.store.updateDatabase(ctx.schema.id, () => {
			Object.assign(saved, { wrap: view.wrap, freeze: view.freeze, colorRules: view.colorRules });
		})
	);
}

export function addViewOptions(menu: Menu, ctx: ViewContext, view: ViewConfig, type: ViewType): void {
	menu.addSeparator();
	if (type === "table") {
		menu.addItem((item) =>
			item
				.setTitle("Wrap text")
				.setIcon("wrap-text")
				.setChecked(view.wrap === true)
				.onClick(() => {
					view.wrap = view.wrap !== true;
					saveViewSetting(ctx, view, "wrap", String(view.wrap));
				})
		);
		menu.addItem((item) =>
			item
				.setTitle("Freeze first column")
				.setIcon("pin")
				.setChecked(view.freeze === true)
				.onClick(() => {
					view.freeze = view.freeze !== true;
					saveViewSetting(ctx, view, "freeze", String(view.freeze));
				})
		);
	}
	menu.addItem((item) =>
		item
			.setTitle("Colour rules…")
			.setIcon("palette")
			.onClick(() => {
				new ColorRulesModal(ctx.app, ctx.schema, view.colorRules ?? [], (rules) => {
					view.colorRules = rules.length > 0 ? rules : undefined;
					saveViewSetting(ctx, view, "colors", colorRulesValue(rules));
				}).open();
			})
	);
}
