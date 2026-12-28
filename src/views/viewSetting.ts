import { Component, Menu } from "obsidian";
import { ViewConfig } from "../types";
import { runWrite, ViewContext } from "./context";
import { SurfaceState } from "./viewState";

/**
 * Keep a setting chosen inside a view.
 *
 * A code block writes it back into its own text. Anywhere else it goes on the
 * view stored with the database, which is created the first time there is
 * something to keep. One made for a page has no name, and that is what keeps it
 * out of every list of saved views.
 */
export function saveViewSetting(
	ctx: ViewContext,
	view: ViewConfig,
	key: string,
	text: string,
	patch: Partial<ViewConfig>
): void {
	Object.assign(view, patch);
	if (ctx.persistKey) {
		ctx.persistKey(key, text);
		ctx.refresh();
		return;
	}
	runWrite(
		ctx,
		"save that view setting",
		ctx.store.updateDatabase(ctx.schema.id, (schema) => {
			const at = schema.views.findIndex((v) => v.id === view.id);
			if (at >= 0) {
				schema.views[at] = { ...schema.views[at], ...patch };
				return;
			}
			schema.views.push({ ...view, databaseId: schema.id });
		})
	);
}

export interface Choice {
	title: string;
	checked?: boolean;
	pick: () => void;
}

/** A button that offers a short list of choices. */
export function choiceButton(parent: HTMLElement, label: string, choices: Choice[]): HTMLElement {
	const button = parent.createEl("button", { cls: "nfo-view-choice", text: label });
	button.addEventListener("click", (evt) => {
		const menu = new Menu();
		for (const choice of choices) {
			menu.addItem((item) =>
				item
					.setTitle(choice.title)
					.setChecked(!!choice.checked)
					.onClick(choice.pick)
			);
		}
		menu.showAtMouseEvent(evt);
	});
	return button;
}

/**
 * A component for one render of a view: unloaded when the view is redrawn, and
 * with the surface when that closes.
 */
export function renderScope(ctx: ViewContext, state: SurfaceState): Component {
	const scope = new Component();
	if (ctx.component) ctx.component.addChild(scope);
	else scope.load();
	state.cleanup = () => {
		if (ctx.component) ctx.component.removeChild(scope);
		else scope.unload();
	};
	return scope;
}
