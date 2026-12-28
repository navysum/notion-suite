import { PropertyDef } from "../types";
import { asKey, asText } from "../utils/text";
import { today } from "../utils/dates";

/**
 * "When Status becomes Done, set Completed to today."
 *
 * The bookkeeping a database is meant to remove. Recurring rows already do one
 * fixed version of this -- tick the box, get the next row -- and the general
 * shape is the same: something changed, so something else should change too.
 *
 * Rules are deliberately small. There is no condition language, no chaining,
 * no scripting: a rule watches one property and matches one value. It may ask
 * that other properties hold given values at that moment (`only`, every one of
 * them), and it sets one property or several (`set`, then `also`). Anything
 * cleverer than that is a formula's job, and a formula is already here,
 * already safe, and already computed on read rather than written into
 * somebody's notes.
 */

export interface Automation {
	id: string;
	/** Off without deleting it, so a rule can be parked. */
	enabled?: boolean;
	/** The property whose change is watched. */
	when: string;
	/**
	 * The value it has to become. Empty means any change at all -- useful for
	 * "whenever Status moves, stamp Updated".
	 */
	becomes?: string;
	/** The property to write. */
	set: string;
	/**
	 * What to write. `today` is resolved when the rule runs; anything else is
	 * written literally, and `""` clears the property.
	 */
	to: string;
	/**
	 * Other properties that must hold a value, as the row is once the edit is
	 * made. All of them, not any. A rule with one that cannot be read does not
	 * fire: writing on a guess is worse than not writing.
	 */
	only?: Condition[];
	/** More properties to write, after `set`, each with its own value. */
	also?: Action[];
}

/** "Priority is High": a property holding a value, or with `not`, not holding it. */
export interface Condition {
	property: string;
	/** Empty means no value at all. For a list, any one item being it is enough. */
	is: string;
	not?: boolean;
}

/** One property to write, and what to write into it. */
export interface Action {
	set: string;
	to: string;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null;

const isAction = (value: unknown): value is Action =>
	isObject(value) && typeof value.set === "string" && typeof value.to === "string";

/**
 * Whether every condition holds. `read` gives a property's value in the row as
 * it is after the edit. Rules are typed by hand into a settings file, so a
 * condition that is not shaped right fails the whole list.
 */
export function holds(
	only: unknown,
	read: (propertyId: string) => unknown,
	/** Whether a property is one the database has: a condition on one it lacks stops the rule. */
	known: (propertyId: string) => boolean = () => true
): boolean {
	if (only === undefined) return true;
	if (!Array.isArray(only)) return false;
	return only.every((condition: unknown) => {
		if (!isObject(condition) || typeof condition.property !== "string" || typeof condition.is !== "string") {
			return false;
		}
		if (!known(condition.property)) return false;
		const value = read(condition.property);
		const items = (Array.isArray(value) ? value : [value]).filter((item) => asText(item).trim() !== "");
		const wanted = asKey(condition.is.trim());
		const found = wanted === "" ? items.length === 0 : items.some((item) => asKey(item) === wanted);
		return condition.not === true ? !found : found;
	});
}

/** What a rule writes, in order: its `set`, then each readable `also`. */
export function actionsOf(rule: Automation): Action[] {
	const first: Action[] = isAction({ set: rule.set, to: rule.to }) ? [{ set: rule.set, to: rule.to }] : [];
	return [...first, ...(Array.isArray(rule.also) ? rule.also.filter(isAction) : [])];
}

/** The values `to` understands beyond a literal. */
export const AUTOMATION_TOKENS: { token: string; label: string }[] = [
	{ token: "today", label: "Today's date" },
	{ token: "now", label: "Today's date" },
	{ token: "true", label: "Checked" },
	{ token: "false", label: "Unchecked" },
	{ token: "", label: "Clear it" },
];

/**
 * Whether a rule fires for this edit.
 *
 * It fires on the *change*, not on the state: setting Status to Done when it
 * already said Done is not an event, and treating it as one would restamp a
 * completion date every time somebody re-picked the same option.
 *
 * `reads` is what the new value is matched as, where that is not how it is
 * stored: a relation may hold a path and a rule names the title.
 */
export function shouldFire(
	rule: Automation,
	propertyId: string,
	before: unknown,
	after: unknown,
	reads: unknown = after
): boolean {
	if (rule.enabled === false) return false;
	if (rule.when !== propertyId) return false;
	if (asKey(before) === asKey(after)) return false;
	if (!rule.becomes) return true;
	return asKey(reads) === asKey(rule.becomes);
}

/**
 * The value a rule writes, resolved at the moment it fires.
 *
 * Returns null to mean "clear it", which is distinct from writing the string
 * "null" and from the rule not firing at all.
 */
export function resolveValue(rule: Pick<Automation, "to">, prop: PropertyDef | undefined): unknown {
	const raw = rule.to.trim();
	const lower = raw.toLowerCase();

	if (raw === "") return null;
	if (lower === "today" || lower === "now") return today();
	if (prop?.type === "checkbox") return lower === "true" || lower === "yes" || lower === "checked";
	if (prop?.type === "number") {
		const n = Number(raw);
		return Number.isFinite(n) ? n : null;
	}
	if (prop?.type === "multiselect" || prop?.type === "person") {
		return raw.split(",").map((part) => part.trim()).filter(Boolean);
	}
	return asText(raw);
}

/**
 * Every rule that fires for one edit, in the order they were written.
 *
 * A rule never triggers another: the writes it causes are applied without
 * re-running the rule list. Two rules both watching Status both fire, which is
 * predictable; a rule firing a rule firing a rule is not, and the loop it can
 * form is not worth the power it buys.
 */
export function firedBy(
	rules: Automation[] | undefined,
	propertyId: string,
	before: unknown,
	after: unknown,
	reads: unknown = after,
	/** A property's value in the row once the edit is made, for conditions. */
	read: (propertyId: string) => unknown = () => undefined,
	known: (propertyId: string) => boolean = () => true
): Automation[] {
	return (rules ?? []).filter(
		(rule) => shouldFire(rule, propertyId, before, after, reads) && holds(rule.only, read, known)
	);
}
