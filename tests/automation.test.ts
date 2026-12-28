/**
 * "When Status becomes Done, set Completed to today."
 *
 * The thing worth testing is when a rule fires: on the *change*, not on the
 * state. Setting Status to Done when it already said Done is not an event, and
 * treating it as one would restamp a completion date every time somebody
 * re-picked the same option from the menu.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { Automation, actionsOf, firedBy, holds, resolveValue, shouldFire } from "../src/db/automation";
import { all, click, installDom } from "./dom";
import { currentModal, openModals, pressButton } from "obsidian";
import { AutomationModal } from "../src/ui/automationModal";
import { fakeVault, flush } from "./fakeVault";
import { DatabaseSchema } from "../src/types";
import { today } from "../src/utils/dates";
import { PropertyDef } from "../src/types";

installDom();

const rule = (over: Partial<Automation> = {}): Automation => ({
	id: "r",
	when: "status",
	becomes: "Done",
	set: "completed",
	to: "today",
	...over,
});

test("a rule fires when its property reaches the value it watches", () => {
	assert.equal(shouldFire(rule(), "status", "Doing", "Done"), true);
});

/** The whole point: a value that did not change is not an event. */
test("re-picking the same value fires nothing", () => {
	assert.equal(shouldFire(rule(), "status", "Done", "Done"), false);
});

test("a different value does not fire it", () => {
	assert.equal(shouldFire(rule(), "status", "Done", "Doing"), false);
});

test("a different property does not fire it", () => {
	assert.equal(shouldFire(rule(), "priority", "Low", "Done"), false);
});

test("a rule with no value watches for any change", () => {
	const any = rule({ becomes: "" });
	assert.equal(shouldFire(any, "status", "Doing", "Done"), true);
	assert.equal(shouldFire(any, "status", "Done", "Blocked"), true);
	assert.equal(shouldFire(any, "status", "Done", "Done"), false, "still not a change");
});

test("a parked rule fires nothing", () => {
	assert.equal(shouldFire(rule({ enabled: false }), "status", "Doing", "Done"), false);
});

test("matching ignores case, the way the rest of the plugin does", () => {
	assert.equal(shouldFire(rule({ becomes: "done" }), "status", "Doing", "Done"), true);
});

test("setting a value for the first time counts as a change", () => {
	assert.equal(shouldFire(rule(), "status", undefined, "Done"), true);
	assert.equal(shouldFire(rule({ becomes: "" }), "status", null, "Doing"), true);
});

/* ------------------------------------------------------ what it writes */

const prop = (type: PropertyDef["type"]): PropertyDef => ({ id: "x", name: "X", type });

test("today is resolved when the rule runs, not when it was written", () => {
	assert.equal(resolveValue(rule({ to: "today" }), prop("date")), today());
	assert.equal(resolveValue(rule({ to: "NOW" }), prop("date")), today());
});

test("an empty target clears the property", () => {
	assert.equal(resolveValue(rule({ to: "" }), prop("text")), null);
	assert.equal(resolveValue(rule({ to: "   " }), prop("text")), null);
});

test("the value is coerced to the property it is being written to", () => {
	assert.equal(resolveValue(rule({ to: "true" }), prop("checkbox")), true);
	assert.equal(resolveValue(rule({ to: "unchecked" }), prop("checkbox")), false);
	assert.equal(resolveValue(rule({ to: "42" }), prop("number")), 42);
	assert.deepEqual(resolveValue(rule({ to: "a, b" }), prop("multiselect")), ["a", "b"]);
	assert.equal(resolveValue(rule({ to: "Shipped" }), prop("select")), "Shipped");
});

test("a number that is not a number clears rather than writing nonsense", () => {
	assert.equal(resolveValue(rule({ to: "lots" }), prop("number")), null);
});

/* --------------------------------------------------------- several rules */

test("every rule watching the same change fires, in the order written", () => {
	const rules = [
		rule({ id: "a", set: "completed" }),
		rule({ id: "b", set: "archived", to: "true" }),
		rule({ id: "c", when: "priority" }),
	];
	const fired = firedBy(rules, "status", "Doing", "Done");
	assert.deepEqual(fired.map((r) => r.id), ["a", "b"]);
});

test("a database with no rules does nothing", () => {
	assert.deepEqual(firedBy(undefined, "status", "Doing", "Done"), []);
	assert.deepEqual(firedBy([], "status", "Doing", "Done"), []);
});

/* ------------------------------------------------------------ conditions */

const reading = (values: Record<string, unknown>) => (id: string) => values[id];

test("a rule with conditions fires only while every one of them holds", () => {
	const only = [
		{ property: "priority", is: "High" },
		{ property: "owner", is: "Sam" },
	];
	const both = reading({ priority: "High", owner: "Sam" });
	const one = reading({ priority: "High", owner: "Alex" });
	assert.equal(holds(only, both), true);
	assert.equal(holds(only, one), false, "all of them, not any of them");
	assert.equal(holds([], one), true, "no conditions is always fine");
	assert.equal(holds(undefined, one), true);
	assert.equal(firedBy([rule({ only })], "status", "Doing", "Done", "Done", both).length, 1);
	assert.equal(firedBy([rule({ only })], "status", "Doing", "Done", "Done", one).length, 0);
});

test("a condition can ask for the opposite, or for nothing at all", () => {
	assert.equal(holds([{ property: "priority", is: "High", not: true }], reading({ priority: "Low" })), true);
	assert.equal(holds([{ property: "priority", is: "High", not: true }], reading({ priority: "High" })), false);
	assert.equal(holds([{ property: "owner", is: "" }], reading({})), true, "an empty value means no value");
	assert.equal(holds([{ property: "owner", is: "" }], reading({ owner: "  " })), true);
	assert.equal(holds([{ property: "owner", is: "" }], reading({ owner: "Sam" })), false);
	assert.equal(holds([{ property: "owner", is: "", not: true }], reading({ owner: "Sam" })), true, "has a value");
	assert.equal(holds([{ property: "owner", is: "", not: true }], reading({ owner: [] })), false);
});

test("a condition reads a list as holding the value if any item is it", () => {
	const tags = reading({ tags: ["urgent", "Design"] });
	assert.equal(holds([{ property: "tags", is: "design" }], tags), true, "ignoring case");
	assert.equal(holds([{ property: "tags", is: "later" }], tags), false);
	assert.equal(holds([{ property: "tags", is: "later", not: true }], tags), true);
	assert.equal(holds([{ property: "tags", is: "" }], reading({ tags: [] })), true);
	assert.equal(holds([{ property: "ok", is: "true" }], reading({ ok: true })), true, "a checkbox");
	assert.equal(holds([{ property: "n", is: "3" }], reading({ n: 3 })), true, "a number");
});

test("a condition is no event: the edit still has to be a change", () => {
	const only = [{ property: "priority", is: "High" }];
	assert.equal(firedBy([rule({ only })], "status", "Done", "Done", "Done", reading({ priority: "High" })).length, 0);
});

test("conditions that are not readable stop the rule rather than letting it write", () => {
	const read = reading({ priority: "High" });
	for (const only of ["High", 3, {}, [null], [3], [{}], [{ property: 3, is: "x" }], [{ property: "priority" }]]) {
		assert.equal(holds(only as never, read), false, JSON.stringify(only));
	}
	assert.equal(firedBy([rule({ only: "High" as never })], "status", "Doing", "Done").length, 0);
});

/* --------------------------------------------------------------- actions */

test("a rule may write several properties, the first one it names and then the others", () => {
	const several = rule({ set: "completed", to: "today", also: [{ set: "archived", to: "true" }, { set: "owner", to: "" }] });
	assert.deepEqual(actionsOf(several), [
		{ set: "completed", to: "today" },
		{ set: "archived", to: "true" },
		{ set: "owner", to: "" },
	]);
	assert.deepEqual(actionsOf(rule()), [{ set: "completed", to: "today" }], "a rule as it was before");
});

test("an action that is not readable is left out", () => {
	const bad = rule({ also: "x" as never });
	assert.deepEqual(actionsOf(bad), [{ set: "completed", to: "today" }]);
	const mixed = rule({ also: [null, {}, { set: 3, to: "x" }, { set: "owner" }, { set: "archived", to: "true" }] as never });
	assert.deepEqual(actionsOf(mixed), [{ set: "completed", to: "today" }, { set: "archived", to: "true" }]);
	assert.equal(actionsOf(rule({ set: 3 as never })).length, 0, "a rule with no readable target writes nothing");
});

/* ------------------------------------------------------ through the store */

const tasks = (rules: Automation[]): DatabaseSchema => ({
	id: "tasks",
	name: "Tasks",
	folder: "Tasks",
	createdAt: 0,
	views: [],
	automations: rules,
	properties: [
		{ id: "status", name: "Status", type: "select", options: [{ name: "Todo" }, { name: "Done" }] },
		{ id: "priority", name: "Priority", type: "select", options: [{ name: "High" }, { name: "Low" }] },
		{ id: "completed", name: "Completed", type: "date" },
		{ id: "archived", name: "Archived", type: "checkbox" },
		{ id: "owner", name: "Owner", type: "text" },
		{ id: "total", name: "Total", type: "formula", formula: "1" },
	],
});

test("through the store, a rule with a condition and two actions does both or neither", async () => {
	const schema = tasks([
		rule({ only: [{ property: "priority", is: "High" }], also: [{ set: "archived", to: "true" }, { set: "owner", to: "" }] }),
	]);
	const vault = fakeVault([schema], {
		"Tasks/a.md": { status: "Todo", priority: "High", owner: "Sam" },
		"Tasks/b.md": { status: "Todo", priority: "Low", owner: "Sam" },
	});
	await vault.store.setValue(schema, "Tasks/a.md", "status", "Done");
	await vault.store.setValue(schema, "Tasks/b.md", "status", "Done");
	await flush();
	const a = vault.frontmatter("Tasks/a.md")!;
	assert.equal(a.completed, today(), "the first action");
	assert.equal(a.archived, true, "the second");
	assert.equal(a.owner, undefined, "the third, which clears it");
	const b = vault.frontmatter("Tasks/b.md")!;
	assert.equal(b.completed, undefined, "a low priority task is left alone");
	assert.equal(b.archived, undefined);
	assert.equal(b.owner, "Sam");
});

test("through the store, a condition can name the property being edited", async () => {
	const schema = tasks([rule({ becomes: "", only: [{ property: "status", is: "Done" }], set: "archived", to: "true" })]);
	const vault = fakeVault([schema], { "Tasks/a.md": { status: "Todo" } });
	await vault.store.setValue(schema, "Tasks/a.md", "status", "Done");
	assert.equal(vault.frontmatter("Tasks/a.md")!.archived, true, "it sees the new value, not the old one");
});

test("through the store, a computed property is never written, and the other actions still run", async () => {
	const schema = tasks([rule({ set: "total", to: "5", also: [{ set: "archived", to: "true" }] })]);
	const vault = fakeVault([schema], { "Tasks/a.md": { status: "Todo" } });
	await vault.store.setValue(schema, "Tasks/a.md", "status", "Done");
	const a = vault.frontmatter("Tasks/a.md")!;
	assert.equal(a.total, undefined);
	assert.equal(a.archived, true);
});

test("through the store, what a rule writes does not set off another rule", async () => {
	const schema = tasks([
		rule({ id: "one", set: "priority", to: "Low", also: [{ set: "owner", to: "Pat" }] }),
		rule({ id: "two", when: "priority", becomes: "Low", set: "archived", to: "true" }),
	]);
	const vault = fakeVault([schema], { "Tasks/a.md": { status: "Todo", priority: "High" } });
	await vault.store.setValue(schema, "Tasks/a.md", "status", "Done");
	const a = vault.frontmatter("Tasks/a.md")!;
	assert.equal(a.priority, "Low");
	assert.equal(a.owner, "Pat");
	assert.equal(a.archived, undefined, "no chains");
});

/* ------------------------------------------------------------- the editor */

const choose = (el: HTMLElement | undefined, value: string) => {
	const select = el as HTMLSelectElement;
	select.value = value;
	select.dispatchEvent(new Event("change", { bubbles: true }));
};

test("the editor adds a condition and an action to a rule, and saves them", async () => {
	const schema = tasks([rule({ id: "r1" })]);
	const vault = fakeVault([schema]);
	openModals.length = 0;
	let saved = 0;
	new AutomationModal(vault.app as never, vault.store, vault.store.get("tasks")!, () => saved++).open();
	const body = (currentModal() as unknown as { contentEl: HTMLElement }).contentEl;

	click(all(body, ".nfo-automation-add").find((el) => el.textContent?.startsWith("+ Only if")));
	click(all(body, ".nfo-automation-add").find((el) => el.textContent?.startsWith("+ Also set")));
	const sub = all(body, ".nfo-automation-sub");
	assert.equal(sub.length, 2, "one line for the condition and one for the action");

	const condition = sub[0];
	choose(condition.querySelectorAll("select")[0] as HTMLElement, "priority");
	const again = all(body, ".nfo-automation-sub")[0];
	assert.equal(again.querySelectorAll("select").length, 3, "a property, is or is not, and its choices");
	choose(again.querySelectorAll("select")[2] as HTMLElement, "High");

	const action = all(body, ".nfo-automation-sub")[1];
	choose(action.querySelectorAll("select")[0] as HTMLElement, "archived");
	const sameAction = all(body, ".nfo-automation-sub")[1];
	choose(sameAction.querySelectorAll("select")[1] as HTMLElement, "false");

	pressButton("Save");
	await flush();
	const stored = vault.store.get("tasks")!.automations![0];
	assert.deepEqual(stored.only, [{ property: "priority", is: "High" }]);
	assert.deepEqual(stored.also, [{ set: "archived", to: "false" }]);
	assert.equal(stored.set, "completed", "what it already did is unchanged");
	assert.equal(saved, 1);
});

test("a condition on a checkbox is checked or unchecked, never empty", async () => {
	const schema = tasks([
		rule({ id: "r1" }),
		rule({ id: "r2", only: [{ property: "archived", is: "" }] }),
	]);
	const vault = fakeVault([schema]);
	openModals.length = 0;
	new AutomationModal(vault.app as never, vault.store, vault.store.get("tasks")!, () => undefined).open();
	const body = (currentModal() as unknown as { contentEl: HTMLElement }).contentEl;

	click(all(body, ".nfo-automation-add").find((el) => el.textContent?.startsWith("+ Only if")));
	choose(all(body, ".nfo-automation-sub")[0].querySelectorAll("select")[0] as HTMLElement, "archived");
	const values = (line: HTMLElement) => [...(line.querySelectorAll("select")[2] as HTMLSelectElement).options].map((o) => o.value);
	const chosen = all(body, ".nfo-automation-sub")[0];
	assert.deepEqual(values(chosen), ["true", "false"], "there is no empty box to be");
	assert.equal((chosen.querySelectorAll("select")[2] as HTMLSelectElement).value, "false");

	// A rule saved with the old "empty" meant an unticked box, and still does.
	const saved = all(body, ".nfo-automation-sub").find((line) => line !== chosen && line.textContent?.includes("only if"));
	assert.equal((saved!.querySelectorAll("select")[2] as HTMLSelectElement).value, "false");

	pressButton("Save");
	await flush();
	const [first, second] = vault.store.get("tasks")!.automations!;
	assert.deepEqual(first.only, [{ property: "archived", is: "false" }]);
	assert.deepEqual(second.only, [{ property: "archived", is: "false" }]);
});

test("the editor shows a saved rule's conditions and actions, and removes them", async () => {
	const schema = tasks([
		rule({ id: "r1", only: [{ property: "priority", is: "High", not: true }], also: [{ set: "owner", to: "Pat" }] }),
	]);
	const vault = fakeVault([schema]);
	openModals.length = 0;
	new AutomationModal(vault.app as never, vault.store, vault.store.get("tasks")!, () => undefined).open();
	const body = (currentModal() as unknown as { contentEl: HTMLElement }).contentEl;
	const sub = all(body, ".nfo-automation-sub");
	assert.equal(sub.length, 2);
	assert.equal((sub[0].querySelectorAll("select")[1] as HTMLSelectElement).value, "not", "is not");
	assert.equal((sub[0].querySelectorAll("select")[2] as HTMLSelectElement).value, "High");
	assert.equal((sub[1].querySelector("input") as HTMLInputElement).value, "Pat");

	click(sub[0].querySelector(".nfo-filter-remove"));
	click(all(body, ".nfo-automation-sub")[0].querySelector(".nfo-filter-remove"));
	pressButton("Save");
	await flush();
	const stored = vault.store.get("tasks")!.automations![0];
	assert.equal(stored.only, undefined, "no empty list is kept");
	assert.equal(stored.also, undefined);
});

test("opening and saving a rule that was written before conditions existed changes nothing", async () => {
	const before = rule({ id: "r1", to: "2026-01-01", set: "completed" });
	const vault = fakeVault([tasks([{ ...before }])]);
	openModals.length = 0;
	new AutomationModal(vault.app as never, vault.store, vault.store.get("tasks")!, () => undefined).open();
	pressButton("Save");
	await flush();
	assert.deepEqual(vault.store.get("tasks")!.automations![0], before);
});

/* ------------------------------------------------- found by an independent review */

test("cancelling the editor changes no rule, not even its conditions and actions", async () => {
	const schema = tasks([
		rule({ id: "r1", only: [{ property: "priority", is: "High" }], also: [{ set: "owner", to: "Pat" }] }),
	]);
	const vault = fakeVault([schema]);
	const before = JSON.stringify(vault.store.get("tasks")!.automations);
	openModals.length = 0;
	new AutomationModal(vault.app as never, vault.store, vault.store.get("tasks")!, () => undefined).open();
	const body = (currentModal() as unknown as { contentEl: HTMLElement }).contentEl;
	choose(all(body, ".nfo-automation-sub")[0].querySelectorAll("select")[2] as HTMLElement, "Low");
	click(all(body, ".nfo-filter-remove").find((el) => el.getAttribute("aria-label") === "Remove this action"));
	pressButton("Cancel");
	await flush();
	assert.equal(JSON.stringify(vault.store.get("tasks")!.automations), before);
});

test("a new action or rule starts with a value its property can hold", async () => {
	const schema = tasks([rule({ id: "r1" })]);
	const vault = fakeVault([schema]);
	openModals.length = 0;
	new AutomationModal(vault.app as never, vault.store, vault.store.get("tasks")!, () => undefined).open();
	const body = (currentModal() as unknown as { contentEl: HTMLElement }).contentEl;
	click(all(body, ".nfo-automation-add").find((el) => el.textContent?.startsWith("+ Also set")));
	click(all(body, ".nfo-filter-add").find((el) => el.textContent?.includes("Add a rule")));
	pressButton("Save");
	await flush();
	const [first, second] = vault.store.get("tasks")!.automations!;
	assert.deepEqual(first.also, [{ set: "status", to: "Todo" }], "a choice, not the word today");
	assert.equal(second.to, "Todo");
});

test("through the store, a condition reads the row as it is shown, not as it is written", async () => {
	const withTags = (rules: Automation[]) => {
		const s = tasks(rules);
		s.properties.push({ id: "tags", name: "Tags", type: "multiselect" });
		return s;
	};
	const fires = async (only: Automation["only"], held: Record<string, unknown>) => {
		const s = withTags([rule({ becomes: "", only, set: "owner", to: "Pat" })]);
		const vault = fakeVault([s], { "Tasks/a.md": { status: "Todo", ...held } });
		await vault.store.setValue(s, "Tasks/a.md", "status", "Done");
		return vault.frontmatter("Tasks/a.md")!.owner === "Pat";
	};
	assert.equal(await fires([{ property: "archived", is: "false" }], {}), true, "no key reads as unchecked");
	assert.equal(await fires([{ property: "archived", is: "false", not: true }], {}), false);
	assert.equal(await fires([{ property: "archived", is: "true" }], { archived: "yes" }), true, "yes is checked");
	assert.equal(await fires([{ property: "tags", is: "a", not: true }], { tags: "a, b" }), false, "a, b is two tags");
	assert.equal(await fires([{ property: "tags", is: "b" }], { tags: "a, b" }), true);
	assert.equal(await fires([{ property: "gone", is: "High", not: true }], {}), false, "a deleted property stops the rule");
	assert.equal(await fires([{ property: "gone", is: "" }], {}), false);
});

test("through the store, a condition on a relation reads the titles, however the links are written", async () => {
	const fires = async (only: Automation["only"], held: unknown) => {
		const s = tasks([rule({ becomes: "", only, set: "owner", to: "Pat" })]);
		s.properties.push({ id: "project", name: "Project", type: "relation" });
		const vault = fakeVault([s], { "Tasks/a.md": { status: "Todo", project: held } });
		await vault.store.setValue(s, "Tasks/a.md", "status", "Done");
		return vault.frontmatter("Tasks/a.md")!.owner === "Pat";
	};
	assert.equal(await fires([{ property: "project", is: "Alpha" }], "[[Alpha]]"), true, "a link with no path");
	assert.equal(await fires([{ property: "project", is: "Alpha" }], ["[[Projects/Alpha|a]]"]), true, "a link with a path");
	assert.equal(await fires([{ property: "project", is: "Alpha", not: true }], ["[[Alpha]]"]), false);
	assert.equal(await fires([{ property: "project", is: "Alpha" }], "Alpha, Beta"), true, "two titles");
	assert.equal(await fires([{ property: "project", is: "Beta", not: true }], "Alpha"), true);
	// The title in the rule may be typed as a link too.
	assert.equal(await fires([{ property: "project", is: "[[Alpha]]" }], "[[Alpha]]"), true, "a link typed into the rule");
	assert.equal(await fires([{ property: "project", is: "Projects/Alpha", not: true }], ["[[Alpha]]"]), false, "a path typed into the rule");
	// A condition with no usable title names nothing: it is not "empty".
	for (const is of ["Projects/", "[[]]", "[[#Heading]]"]) {
		assert.equal(await fires([{ property: "project", is }], undefined), false, `"${is}" matched a row with no project`);
	}
	assert.equal(await fires([{ property: "project", is: "" }], undefined), true, "empty still means empty");
});

test("through the store, a condition on a computed property stops the rule", async () => {
	const s = tasks([rule({ becomes: "", only: [{ property: "total", is: "1", not: true }], set: "owner", to: "Pat" })]);
	const vault = fakeVault([s], { "Tasks/a.md": { status: "Todo" } });
	await vault.store.setValue(s, "Tasks/a.md", "status", "Done");
	assert.equal(vault.frontmatter("Tasks/a.md")!.owner, undefined, "a guess is not a condition");
});

test("through the store, a rule never writes a unique ID", async () => {
	const s = tasks([rule({ set: "ticket", to: "5", also: [{ set: "owner", to: "Pat" }] })]);
	s.properties.push({ id: "ticket", name: "Ticket", type: "uniqueid" });
	const vault = fakeVault([s], { "Tasks/a.md": { status: "Todo" } });
	await vault.store.setValue(s, "Tasks/a.md", "status", "Done");
	assert.equal(vault.frontmatter("Tasks/a.md")!.ticket, undefined);
	assert.equal(vault.frontmatter("Tasks/a.md")!.owner, "Pat");
});
