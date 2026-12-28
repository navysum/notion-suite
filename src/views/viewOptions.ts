/**
 * The per-view look settings offered in a view's "more" menu, and where each
 * change is kept: the block it came from, or the saved view on the database.
 */
import { Menu } from "obsidian";
import { ViewConfig, ViewType } from "../types";
import { ViewContext } from "./context";
import { saveViewSetting } from "./viewSetting";
import { colorRulesValue } from "./config";
import { ColorRulesModal } from "../ui/colorRulesModal";

export function addViewOptions(menu: Menu, ctx: ViewContext, view: ViewConfig, type: ViewType): void {
	menu.addSeparator();
	if (type === "table") {
		menu.addItem((item) =>
			item
				.setTitle("Wrap text")
				.setIcon("wrap-text")
				.setChecked(view.wrap === true)
				.onClick(() => {
					const wrap = view.wrap !== true;
					saveViewSetting(ctx, view, "wrap", String(wrap), { wrap });
				})
		);
		menu.addItem((item) =>
			item
				.setTitle("Freeze first column")
				.setIcon("pin")
				.setChecked(view.freeze === true)
				.onClick(() => {
					const freeze = view.freeze !== true;
					saveViewSetting(ctx, view, "freeze", String(freeze), { freeze });
				})
		);
	}
	// Neither shows rows of its own to colour.
	if (type === "form" || type === "dashboard") return;
	menu.addItem((item) =>
		item
			.setTitle("Colour rules…")
			.setIcon("palette")
			.onClick(() => {
				new ColorRulesModal(ctx.app, ctx.schema, view.colorRules ?? [], (rules) => {
					const colorRules = rules.length > 0 ? rules : undefined;
					saveViewSetting(ctx, view, "colors", colorRulesValue(rules), { colorRules });
				}).open();
			})
	);
}
