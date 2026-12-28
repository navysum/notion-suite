import assert from "node:assert/strict";
import test from "node:test";

import { evaluateFormula } from "../src/db/value";
import { MAX_FORMULA_DEPTH, MAX_FORMULA_LENGTH, runFormula } from "../src/db/formula";
import { DatabaseRow, PropertyDef } from "../src/types";

const props: PropertyDef[] = [
	{ id: "title", name: "Name", type: "text" },
	{ id: "current", name: "Current", type: "number" },
	{ id: "target", name: "Target", type: "number" },
	{ id: "done", name: "Done?", type: "checkbox" },
	{ id: "due", name: "Due", type: "date" },
	{ id: "tags", name: "Tags", type: "multiselect" },
	{ id: "notes", name: "Notes", type: "text" },
	{ id: "blank", name: "Blank", type: "text" },
];

function row(values: Record<string, unknown> = {}): DatabaseRow {
	return { path: "Databases/Tasks/R.md", name: "R", values, ctime: 0, mtime: 0 };
}

const r = row({
	title: "Ship it",
	current: 30,
	target: 40,
	done: true,
	due: "2026-03-05",
	tags: ["urgent", "design"],
	notes: "Hello World",
	blank: "",
});

/** Shorthand: evaluate against the standard row above. */
function f(expression: string, against: DatabaseRow = r) {
	return evaluateFormula(expression, against, props);
}

// --- the original arithmetic engine's behaviour, unchanged -----------------

test("arithmetic over property references still works", () => {
	assert.equal(f("{Current} / {Target}"), 0.75);
	assert.equal(f("({Current} + 10) * 2"), 80);
	assert.equal(f("{Current} - {Target}"), -10);
	assert.equal(f("1 + 2 * 3"), 7);
	assert.equal(f("(1 + 2) * 3"), 9);
	assert.equal(f("-{Current}"), -30);
	assert.equal(f("2 - -3"), 5);
	assert.equal(f("10 % 3"), 1);
	assert.equal(f("1 / 3"), 0.3333, "results are tidied to 4 decimals");
});

test("the historical failure modes still return null", () => {
	assert.equal(f("alert('hi')"), null, "unknown functions never run");
	assert.equal(f("{Current} / 0"), null);
	assert.equal(f("{Current} % 0"), null);
	assert.equal(f("{Current} +"), null);
	assert.equal(f("{Unknown} + 1"), 1, "a missing property counts as zero in arithmetic");
});

// --- property references ---------------------------------------------------

test("property references resolve by name, by id and case-insensitively", () => {
	assert.equal(f("{Current}"), 30);
	assert.equal(f("{current}"), 30, "id match");
	assert.equal(f("{CURRENT}"), 30, "case-insensitive name match");
	assert.equal(f("{ Current }"), 30, "surrounding whitespace is trimmed");
	assert.equal(f('prop("Current")'), 30);
	assert.equal(f('prop("current")'), 30);
	assert.equal(f("prop('Done?')"), true);
	assert.equal(f("{Done?}"), true, "names may contain punctuation");
});

test("names win over ids when the two collide", () => {
	const collide: PropertyDef[] = [
		{ id: "b", name: "a", type: "number" },
		{ id: "a", name: "b", type: "number" },
	];
	const values = row({ a: 1, b: 2 });
	// {a} is the *name* "a", which is the property stored under id "b" -> 2.
	assert.equal(evaluateFormula("{a}", values, collide), 2);
	assert.equal(evaluateFormula("{b}", values, collide), 1);
});

test("missing and empty properties behave like emptiness, not like errors", () => {
	assert.equal(f("{Nope}"), null);
	assert.equal(f('prop("Nope")'), null);
	assert.equal(f("empty({Nope})"), true);
	assert.equal(f("empty({Blank})"), true, "whitespace-only text is empty");
	assert.equal(f("notEmpty({Current})"), true);
	assert.equal(f("empty(0)"), false, "zero is a value, not emptiness");
	assert.equal(f("empty(false)"), false);
	assert.equal(f("empty({Tags})"), false);
	assert.equal(evaluateFormula("empty({Tags})", row({ tags: [] }), props), true);
});

test("property values are read defensively", () => {
	assert.equal(evaluateFormula("{Current} + 1", row({ current: NaN }), props), 1);
	assert.equal(evaluateFormula("{Current} + 1", row({ current: Infinity }), props), 1);
	assert.equal(evaluateFormula("format({Due})", row({ due: new Date(2026, 2, 5) }), props), "2026-03-05");
	assert.equal(evaluateFormula("format({Tags})", row({ tags: [1, null, "x"] }), props), "1, , x");
	assert.equal(evaluateFormula("{Current}", row({ current: { a: 1 } }), props), null);
	assert.equal(evaluateFormula("{Current}", row({}), props), null);
});

// --- literals and types ----------------------------------------------------

test("literals", () => {
	assert.equal(f("42"), 42);
	assert.equal(f("1.5"), 1.5);
	assert.equal(f(".5"), 0.5);
	assert.equal(f('"hi"'), "hi");
	assert.equal(f("'hi'"), "hi");
	assert.equal(f('"say \\"hi\\""'), 'say "hi"');
	assert.equal(f("'it\\'s'"), "it's");
	assert.equal(f('"a\\nb"'), "a\nb");
	assert.equal(f("true"), true);
	assert.equal(f("false"), false);
	assert.equal(f("TRUE"), true, "keywords are case-insensitive");
	assert.equal(f('""'), "");
});

test("string concatenation rides on +", () => {
	assert.equal(f('"a" + "b"'), "ab");
	assert.equal(f('{Name} + " (" + {Current} + ")"'), "Ship it (30)");
	assert.equal(f('"n=" + 1.5'), "n=1.5");
	assert.equal(f('"x" + true'), "xtrue");
	assert.equal(f('"x" + {Nope}'), "x", "an empty property concatenates as nothing");
	assert.equal(f('"x" + {Tags}'), "xurgent, design");
});

// --- operators and precedence ---------------------------------------------

test("precedence and associativity", () => {
	assert.equal(f("2 + 3 * 4 - 6 / 2"), 11);
	assert.equal(f("10 - 3 - 2"), 5, "left-associative");
	assert.equal(f("100 / 10 / 2"), 5);
	assert.equal(f("1 + 2 == 3"), true, "+ binds tighter than ==");
	assert.equal(f("1 < 2 == true"), true, "relational binds tighter than equality");
	assert.equal(f("true or false and false"), true, "and binds tighter than or");
	assert.equal(f("not true and true"), false, "not binds tighter than and");
	assert.equal(f("-2 * 3"), -6);
	assert.equal(f("not 1 > 0"), false, "unary not applies to 1, then 1>0... (not 1) is false");
	assert.equal(f("2 > 1 and 3 > 2"), true);
});

test("comparisons", () => {
	assert.equal(f("{Current} > {Target}"), false);
	assert.equal(f("{Current} < {Target}"), true);
	assert.equal(f("{Current} >= 30"), true);
	assert.equal(f("{Current} <= 29"), false);
	assert.equal(f("{Current} == 30"), true);
	assert.equal(f("{Current} != 30"), false);
	assert.equal(f('"abc" < "abd"'), true, "strings compare lexically");
	assert.equal(f('"2026-01-02" > "2026-01-01"'), true, "ISO dates sort lexically");
	assert.equal(f('"10" > "9"'), true, "numeric-looking strings compare numerically");
	assert.equal(f('30 == "30"'), true);
	assert.equal(f('"a" == "a"'), true);
	assert.equal(f('"a" == "b"'), false);
	assert.equal(f("true == true"), true);
	assert.equal(f("{Nope} == {Nope}"), true, "empty equals empty");
	assert.equal(f("{Nope} == 0"), false, "empty is not zero");
	assert.equal(f('{Tags} == {Tags}'), true, "lists compare element-wise");
	assert.equal(f('{Tags} == "urgent"'), false);
	assert.equal(f('"abc" > 1'), null, "an unorderable mix is an error, not a guess");
});

test("logical operators, both spellings, with short-circuiting", () => {
	assert.equal(f("true and false"), false);
	assert.equal(f("true && false"), false);
	assert.equal(f("false or true"), true);
	assert.equal(f("false || true"), true);
	assert.equal(f("not false"), true);
	assert.equal(f("!false"), true);
	assert.equal(f("!!true"), true);
	assert.equal(f("AND" === "AND" ? "true And true" : ""), true, "keyword case is ignored");
	assert.equal(f('false and ("x" * 1)'), false, "the dead branch never type-errors");
	assert.equal(f('true or ("x" * 1)'), true);
	assert.equal(f('true and ("x" * 1)'), null, "the live branch still errors");
	assert.equal(f("{Done?} and {Current} > 10"), true);
	assert.equal(f('not {Blank}'), true, "empty text is falsy");
	assert.equal(f("not 0"), true);
	assert.equal(f("not {Tags}"), false, "a non-empty list is truthy");
});

// --- functions -------------------------------------------------------------

test("if()", () => {
	assert.equal(f('if({Current} > {Target}, "over", "under")'), "under");
	assert.equal(f("if(true, 1, 2)"), 1);
	assert.equal(f("if({Done?}, {Current}, {Target})"), 30);
	assert.equal(f('if(false, 1 / 0, "safe")'), "safe", "the untaken branch is never evaluated");
	assert.equal(f('if({Blank}, "a", "b")'), "b");
	assert.equal(f("if(true, 1)"), null, "wrong arity");
	assert.equal(f("if(true, 1, 2, 3)"), null);
	assert.equal(f("if()"), null);
});

test("contains() over strings and lists", () => {
	assert.equal(f('contains({Notes}, "World")'), true);
	assert.equal(f('contains({Notes}, "world")'), false, "case-sensitive, like Notion");
	assert.equal(f('contains({Tags}, "urgent")'), true);
	assert.equal(f('contains({Tags}, "nope")'), false);
	assert.equal(f('contains({Nope}, "x")'), false);
	assert.equal(f('contains(12345, "34")'), true, "numbers are formatted first");
	assert.equal(f('contains("abc")'), null, "wrong arity");
});

test("length()", () => {
	assert.equal(f("length({Notes})"), 11);
	assert.equal(f("length({Tags})"), 2, "lists report item count");
	assert.equal(f("length({Nope})"), 0);
	assert.equal(f("length(12345)"), 5);
	assert.equal(f('length("")'), 0);
});

test("string functions", () => {
	assert.equal(f("lower({Notes})"), "hello world");
	assert.equal(f("upper({Notes})"), "HELLO WORLD");
	assert.equal(f("lower({Nope})"), "");
	assert.equal(f("slice({Notes}, 0, 5)"), "Hello");
	assert.equal(f("slice({Notes}, 6)"), "World");
	assert.equal(f("slice({Notes}, -5)"), "World", "negative indices count from the end");
	assert.equal(f("slice({Notes}, 99)"), "");
	assert.equal(f("slice({Notes}, 3, 1)"), "");
	assert.equal(f('replaceAll("a-b-c", "-", "+")'), "a+b+c");
	assert.equal(f('replaceAll("a.b.c", ".", "-")'), "a-b-c", "the needle is literal, not a regex");
	assert.equal(f('replaceAll("aaa", "", "-")'), "aaa", "an empty needle is a no-op");
	assert.equal(f('replaceAll({Notes}, "World", "there")'), "Hello there");
	assert.equal(f('replaceAll("a", "a")'), null, "wrong arity");
});

test("format() and toNumber()", () => {
	assert.equal(f("format(1.5)"), "1.5");
	assert.equal(f("format(true)"), "true");
	assert.equal(f("format({Tags})"), "urgent, design");
	assert.equal(f("format({Nope})"), "");
	assert.equal(f("format(0.1 + 0.2)"), "0.3", "floating-point noise is trimmed");
	assert.equal(f('toNumber("12")'), 12);
	assert.equal(f('toNumber("1,200")'), 1200);
	assert.equal(f('toNumber("50%")'), 50);
	assert.equal(f('toNumber("abc")'), null);
	assert.equal(f('toNumber("")'), null);
	assert.equal(f("toNumber(true)"), 1);
	assert.equal(f("toNumber(false)"), 0);
	assert.equal(f("toNumber({Nope})"), null);
	assert.equal(f("toNumber({Tags})"), null);
	assert.equal(f('toNumber("7") + 1'), 8);
});

test("numeric functions", () => {
	assert.equal(f("min(3, 1, 2)"), 1);
	assert.equal(f("max(3, 1, 2)"), 3);
	assert.equal(f("min({Current}, {Target})"), 30);
	assert.equal(f("max(-5)"), -5);
	assert.equal(f("min({Nope}, 4)"), 4, "empties are skipped");
	assert.equal(f("min({Nope})"), null, "nothing to compare");
	assert.equal(f("min()"), null, "wrong arity");
	assert.equal(f("abs(-3.5)"), 3.5);
	assert.equal(f("round(2.5)"), 3);
	assert.equal(f("round(-2.5)"), -2, "JS rounding: half away from zero towards +inf");
	assert.equal(f("floor(2.9)"), 2);
	assert.equal(f("ceil(2.1)"), 3);
	assert.equal(f("floor(-2.1)"), -3);
	assert.equal(f("abs()"), null);
	assert.equal(f('abs("x")'), null, "non-numeric input is an error");
	assert.equal(f("abs({Nope})"), null, "a missing value is not silently zero here");
});

// --- dates -----------------------------------------------------------------

test("today() and now()", () => {
	const today = f("today()");
	assert.match(String(today), /^\d{4}-\d{2}-\d{2}$/);
	const now = f("now()");
	assert.match(String(now), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/);
	assert.equal(f("dateBetween(today(), today(), 'days')"), 0);
	assert.equal(f("today(1)"), null, "wrong arity");
});

test("dateBetween is first argument minus second", () => {
	assert.equal(f('dateBetween("2026-03-10", "2026-03-05", "days")'), 5);
	assert.equal(f('dateBetween("2026-03-05", "2026-03-10", "days")'), -5, "the sign flips when swapped");
	assert.equal(f('dateBetween("2026-03-19", "2026-03-05", "weeks")'), 2);
	assert.equal(f('dateBetween("2026-03-18", "2026-03-05", "weeks")'), 1, "partial units truncate");
	assert.equal(f('dateBetween("2027-03-05", "2026-03-05", "years")'), 1);
	assert.equal(f('dateBetween("2027-03-04", "2026-03-05", "years")'), 0);
	assert.equal(f('dateBetween("2026-05-05", "2026-03-05", "months")'), 2);
	assert.equal(f('dateBetween("2026-05-04", "2026-03-05", "months")'), 1);
	assert.equal(f('dateBetween("2026-03-05", "2026-05-05", "months")'), -2);
	assert.equal(f('dateBetween("2026-03-05T12:00", "2026-03-05T09:30", "hours")'), 2);
	assert.equal(f('dateBetween("2026-03-05T12:00", "2026-03-05T09:30", "minutes")'), 150);
	assert.equal(f('dateBetween("2026-03-10", "2026-03-05", "day")'), 5, "singular units are accepted");
	// The spans above cross America's daylight-saving change on 8 March; these
	// cross Europe's on 29 March. Either way they are an hour short of whole days.
	assert.equal(f('dateBetween("2026-04-01", "2026-03-27", "days")'), 5, "across a DST change");
	assert.equal(f('dateBetween("2026-04-09", "2026-03-26", "weeks")'), 2, "across a DST change");
	assert.equal(f('dateBetween({Due}, "2026-03-01", "days")'), 4);
	assert.equal(f('dateBetween("2026-03-10", "2026-03-05", "fortnights")'), null);
	assert.equal(f('dateBetween("nope", "2026-03-05", "days")'), null);
	assert.equal(f('dateBetween({Nope}, "2026-03-05", "days")'), null);
	assert.equal(f('dateBetween("2026-03-10", "2026-03-05")'), null, "wrong arity");
});

test("dateAdd() and dateSubtract()", () => {
	assert.equal(f('dateAdd("2026-03-05", 3, "days")'), "2026-03-08");
	assert.equal(f('dateAdd("2026-03-05", 1, "weeks")'), "2026-03-12");
	assert.equal(f('dateAdd("2026-03-05", 1, "months")'), "2026-04-05");
	assert.equal(f('dateAdd("2026-12-31", 1, "days")'), "2027-01-01", "year rollover");
	assert.equal(f('dateSubtract("2026-03-05", 5, "days")'), "2026-02-28");
	assert.equal(f('dateSubtract("2026-03-05", 1, "years")'), "2025-03-05");
	assert.equal(f('dateAdd("2026-03-05", -1, "days")'), "2026-03-04", "negative amounts work");
	assert.equal(f('dateAdd("2026-03-05", 2, "hours")'), "2026-03-05T02:00:00", "hour maths keeps a time");
	assert.equal(f('dateAdd("2026-03-05T10:00", 1, "days")'), "2026-03-06T10:00:00", "a time on input is kept");
	assert.equal(f('dateBetween(dateAdd({Due}, 1, "days"), {Due}, "days")'), 1, "round-trips");
	assert.equal(f('dateAdd("2026-03-05", 1, "centuries")'), null);
	assert.equal(f('dateAdd("x", 1, "days")'), null);
	assert.equal(f('dateAdd("2026-03-05", "x", "days")'), null);
});

test("formatDate() tokens", () => {
	assert.equal(f('formatDate("2026-03-05", "YYYY-MM-DD")'), "2026-03-05");
	assert.equal(f('formatDate("2026-03-05", "DD/MM/YY")'), "05/03/26");
	assert.equal(f('formatDate("2026-03-05", "MMMM D, YYYY")'), "March 5, 2026");
	assert.equal(f('formatDate("2026-03-05", "MMM D")'), "Mar 5");
	assert.equal(f('formatDate("2026-03-05", "dddd")'), "Thursday");
	assert.equal(f('formatDate("2026-03-05", "ddd")'), "Thu");
	assert.equal(f('formatDate("2026-03-05T09:07:06", "HH:mm:ss")'), "09:07:06");
	assert.equal(f('formatDate("2026-03-05", "HH:mm:ss")'), "00:00:00");
	assert.equal(f('formatDate({Due}, "M/D")'), "3/5");
	assert.equal(f('formatDate("2026-03-05", "")'), "");
	assert.equal(f('formatDate("2026-03-05", "[on] dddd")'), "[on] Thursday", "unknown text passes through");
	assert.equal(f('formatDate({Nope}, "YYYY")'), null);
	assert.equal(f('formatDate("not a date", "YYYY")'), null);
	assert.equal(f('formatDate("2026-03-05")'), null, "wrong arity");
});

// --- errors, limits and hostile input --------------------------------------

test("syntax errors return null instead of throwing", () => {
	const broken = [
		"",
		"   ",
		"(",
		")",
		"()",
		"(1",
		"1)",
		"1 +",
		"+ 1",
		"* 2",
		"1 ++ 2",
		"1 2",
		"1 , 2",
		"{",
		"{Unclosed",
		"}",
		"{}",
		'"unterminated',
		"'unterminated",
		"1 = 2",
		"1 & 2",
		"1 | 2",
		"@",
		"#$^",
		"foo",
		"foo()",
		"foo(1, 2)",
		"if",
		"if(",
		"if(,)",
		"prop()",
		"prop({Current})",
		"prop(1)",
		'prop("a", "b")',
		"true true",
		"and",
		"not",
		"1 and",
		"upper(",
		"upper()",
		"upper(1, 2)",
		"..",
		"1..2",
		"--",
		"{Current} {Target}",
		'"a" "b"',
		"(((",
		")))",
		"if(true, 1, 2))",
		" ",
		"🙂",
	];
	for (const expression of broken) {
		assert.equal(f(expression), null, `expected null for ${JSON.stringify(expression)}`);
	}
});

test("type errors return null instead of throwing", () => {
	const bad = [
		'"abc" * 2',
		'"abc" - 1',
		"{Notes} / 2",
		"{Tags} * 2",
		"{Tags} - 1",
		'-"abc"',
		"1 / 0",
		"1 / ({Current} - 30)",
		'abs("x")',
		'round({Tags})',
		'formatDate(true, "YYYY")',
		'dateBetween(true, false, "days")',
		'slice("abc", "x")',
	];
	for (const expression of bad) {
		assert.equal(f(expression), null, `expected null for ${expression}`);
	}
});

test("non-string expressions are tolerated", () => {
	const anything = runFormula as unknown as (e: unknown, r: DatabaseRow, p: PropertyDef[]) => unknown;
	assert.equal(anything(null, r, props), null);
	assert.equal(anything(undefined, r, props), null);
	assert.equal(anything(42, r, props), null);
	assert.equal(anything({}, r, props), null);
});

test("a very long expression is rejected by the length cap", () => {
	const long = `1${" + 1".repeat(MAX_FORMULA_LENGTH)}`;
	assert.ok(long.length > MAX_FORMULA_LENGTH);
	assert.equal(f(long), null);
	// Just inside the cap it is only the token budget that stops it, still no throw.
	const nearly = `1${" + 1".repeat(200)}`;
	assert.ok(nearly.length < MAX_FORMULA_LENGTH);
	assert.equal(f(nearly), 201);
	const tokenHeavy = `1${"+1".repeat(600)}`;
	assert.ok(tokenHeavy.length < MAX_FORMULA_LENGTH);
	assert.equal(f(tokenHeavy), null, "the token budget catches what the length cap does not");
});

test("deep nesting is rejected by the depth cap rather than blowing the stack", () => {
	const shallow = `${"(".repeat(4)}1${")".repeat(4)}`;
	assert.equal(f(shallow), 1);
	const deep = `${"(".repeat(MAX_FORMULA_DEPTH)}1${")".repeat(MAX_FORMULA_DEPTH)}`;
	assert.equal(f(deep), null);
	const deepCalls = `${"upper(".repeat(MAX_FORMULA_DEPTH)}"x"${")".repeat(MAX_FORMULA_DEPTH)}`;
	assert.equal(f(deepCalls), null);
	const deepUnary = `${"-".repeat(MAX_FORMULA_DEPTH * 2)}1`;
	assert.equal(f(deepUnary), null);
	const deepNot = `${"not ".repeat(MAX_FORMULA_DEPTH * 2)}true`;
	assert.equal(f(deepNot), null);
});

test("no formula-shaped string, however hostile, throws", () => {
	const alphabet = ['{Current}', '"a"', "1", "+", "-", "*", "/", "(", ")", ",", "if", "and", "not", "==", "{", "}", "'"];
	let seed = 7;
	const next = (n: number) => {
		seed = (seed * 1103515245 + 12345) % 2147483648;
		return seed % n;
	};
	for (let i = 0; i < 2000; i++) {
		let expression = "";
		const pieces = 1 + next(10);
		for (let p = 0; p < pieces; p++) expression += alphabet[next(alphabet.length)] + (next(2) ? " " : "");
		const result = f(expression);
		assert.ok(
			result === null || ["number", "string", "boolean"].includes(typeof result),
			`bad result type for ${expression}`
		);
	}
});

test("code-injection attempts evaluate to nothing", () => {
	const attacks = [
		"constructor",
		"this.constructor.constructor('return 1')()",
		"process.exit(1)",
		"require('fs')",
		"globalThis",
		"__proto__",
		'({}).__proto__',
		"eval('1+1')",
		"Function('return 1')()",
		"import('fs')",
		"`${1}`",
		"1;2",
	];
	for (const attack of attacks) {
		assert.equal(f(attack), null, `expected null for ${attack}`);
	}
	// A property named after a prototype member is still just a property.
	const odd: PropertyDef[] = [{ id: "toString", name: "toString", type: "number" }];
	assert.equal(evaluateFormula("{toString} + 1", row({ toString: 2 }), odd), 3);
	assert.equal(evaluateFormula("{constructor}", row({}), odd), null);
	assert.equal(evaluateFormula("{__proto__}", row({}), odd), null);
});

test("realistic formulas end to end", () => {
	assert.equal(f('if({Current} >= {Target}, "Done", format(round({Current} / {Target} * 100)) + "%")'), "75%");
	assert.equal(f('if(contains({Tags}, "urgent") and not {Done?}, "Escalate", "Fine")'), "Fine");
	assert.equal(f('upper(slice({Name}, 0, 4)) + "-" + formatDate({Due}, "YYYY")'), "SHIP-2026");
	assert.equal(f('if(empty({Due}), "No date", formatDate({Due}, "MMM D"))'), "Mar 5");
	assert.equal(f('max(0, {Target} - {Current}) + " to go"'), "10 to go");
});

// --- bindings, switch and ifs ---------------------------------------------

test("let and const name part of a formula", () => {
	assert.equal(f("let rate = 85; {Current} * rate"), 2550);
	assert.equal(f("const a = 2; const b = a * 3; a + b"), 8);
	assert.equal(f("LET a = 2; a"), 2, "the keyword is not case-sensitive");
	assert.equal(f("let a = 1; let a = a + 1; a"), 2, "a name can be bound again");
	assert.equal(f("let max = 3; max(1, max)"), 3, "a name followed by ( is still a function");
	assert.equal(f("let a = {Blank}; empty(a)"), true, "an empty value can be named");
});

test("a binding only sees what came before it, and a name must be bound", () => {
	assert.equal(f("let a = b; let b = 1; a"), null);
	assert.equal(f("let a = 1; A"), null, "names are case-sensitive");
	assert.equal(f("x + 1"), null);
	assert.equal(f("let a = 1;"), null, "a formula needs an expression after its bindings");
	assert.equal(f("let a = 1 a"), null, "a binding ends with a semicolon");
	assert.equal(f("let a 1; a"), null);
	assert.equal(f("let = 1; 1"), null);
	assert.equal(f("let(a, 1, a)"), null, "only the semicolon form exists");
	assert.equal(f("(let a = 1; a)"), null, "bindings come first, not inside brackets");
	assert.equal(f("1; 2"), null);
	assert.equal(f("1 = 1"), null);
});

test("a binding cannot take the name of a keyword", () => {
	for (const word of ["true", "false", "and", "or", "not", "let", "const"]) {
		assert.equal(f(`let ${word} = 1; 5`), null, word);
	}
});

test("a bound name is never looked up on the object prototype", () => {
	assert.equal(f("let constructor = 1; constructor"), 1);
	assert.equal(f("let __proto__ = 2; __proto__"), 2);
	assert.equal(f("let toString = 3; toString"), 3);
	assert.equal(f("constructor"), null);
	assert.equal(f("hasOwnProperty"), null);
});

test("naming a text and doubling it cannot be used to run a machine out of memory", () => {
	let source = 'let a0 = "xxxxxxxx"; ';
	for (let i = 1; i <= 40; i++) source += `let a${i} = a${i - 1} + a${i - 1}; `;
	const started = Date.now();
	assert.equal(f(`${source}length(a40)`), null);
	assert.ok(Date.now() - started < 2000, "refused quickly");
	assert.equal(f('let s = repeat("ab", 1000); length(s + s)'), 4000, "a long text that stays within bounds is fine");
});

test("switch picks the result for the first matching case", () => {
	assert.equal(f('switch({Current}, 10, "ten", 30, "thirty", "other")'), "thirty");
	assert.equal(f('switch({Current}, 10, "ten", 20, "twenty", "other")'), "other", "the last argument is the fallback");
	assert.equal(f('switch({Name}, "Ship it", 1, 2)'), 1, "text compares by value");
	assert.equal(f('switch({Done?}, true, "yes", "no")'), "yes");
	assert.equal(f('switch(5, 1, "a")'), null, "no match and no fallback is empty");
	assert.equal(f('switch(5, 1, "a", 5, "b")'), "b");
});

test("switch only evaluates the branch it takes", () => {
	assert.equal(f('switch(1, 1, "ok", 1 / 0)'), "ok", "a fallback that would fail is never reached");
	assert.equal(f('switch(2, 1, 1 / 0, 2, "ok")'), "ok", "a result that would fail is never reached");
	assert.equal(f("switch(1)"), null);
	assert.equal(f("switch(1, 2)"), null);
});

test("ifs takes the first condition that holds", () => {
	assert.equal(f('ifs({Current} > 100, "big", {Current} > 10, "mid", "small")'), "mid");
	assert.equal(f('ifs({Current} > 100, "big", {Current} > 50, "mid", "small")'), "small");
	assert.equal(f('ifs({Current} > 100, "big")'), null, "no match and no fallback is empty");
	assert.equal(f('ifs(true, "a", 1 / 0)'), "a", "later branches are not evaluated");
	assert.equal(f("ifs(true)"), null);
});

// --- numbers -----------------------------------------------------------------

test("sum, mean and median take numbers or a list of numbers", () => {
	assert.equal(f("sum(1, 2, 3)"), 6);
	assert.equal(f('sum(split("1,2,3", ","))'), 6, "a list is spread out");
	assert.equal(f('sum(1, split("2,3", ","))'), 6);
	assert.equal(f("sum({Missing}, 4)"), 4, "an empty value adds nothing");
	assert.equal(f("sum({Blank}, 4)"), 4, "so does empty text");
	assert.equal(f("sum({Missing})"), 0);
	assert.equal(f("sum({Tags})"), null, "text that is not a number is an error");
	assert.equal(f("mean(1, 2, 3, 4)"), 2.5);
	assert.equal(f("average(2, 4)"), 3, "average is another name for mean");
	assert.equal(f("mean({Missing})"), null, "no numbers, no mean");
	assert.equal(f("median(3, 1, 2)"), 2);
	assert.equal(f("median(1, 2, 3, 4)"), 2.5);
	assert.equal(f('median(split("9,1,5", ","))'), 5);
	assert.equal(f("median({Missing})"), null);
});

test("min and max also take a list", () => {
	assert.equal(f('max(split("3,9,2", ","))'), 9);
	assert.equal(f('min(1, split("5,0", ","))'), 0);
	assert.equal(f("max({Missing}, {Blank})"), null);
});

test("powers, roots, logarithms and signs", () => {
	assert.equal(f("pow(2, 10)"), 1024);
	assert.equal(f("pow(4, 0.5)"), 2);
	assert.equal(f("pow(-1, 0.5)"), null, "not a real number");
	assert.equal(f("pow(10, 1000)"), null, "too large");
	assert.equal(f("sqrt(16)"), 4);
	assert.equal(f("sqrt(-1)"), null);
	assert.equal(f("cbrt(27)"), 3);
	assert.equal(f("cbrt(-8)"), -2);
	assert.equal(f("sign(-5)"), -1);
	assert.equal(f("sign(0)"), 0);
	assert.equal(f("sign(9)"), 1);
	assert.equal(f("mod(10, 3)"), 1);
	assert.equal(f("mod(10, 0)"), null);
	assert.equal(f("ln(1)"), 0);
	assert.equal(f("ln(0)"), null);
	assert.equal(f("ln(-1)"), null);
	assert.equal(f("log10(1000)"), 3);
	assert.equal(f("log2(8)"), 3);
	assert.equal(f("exp(0)"), 1);
	assert.equal(f("exp(1000)"), null);
	assert.equal(f("pi()"), 3.1416);
	assert.equal(f("e()"), 2.7183);
	assert.equal(f("pi(1)"), null);
});

test("round takes the number of decimal places", () => {
	assert.equal(f("round(3.14159, 2)"), 3.14);
	assert.equal(f("round(1.005, 2)"), 1.01, "not 1 through floating-point error");
	assert.equal(f("round(2.675, 2)"), 2.68);
	assert.equal(f("round(1234, -2)"), 1200);
	assert.equal(f("round(2.5)"), 3, "one argument is unchanged");
	assert.equal(f("round(2.4999, 0)"), 2);
	assert.equal(f("round(7, 100)"), 7, "more places than a number has changes nothing");
	assert.equal(f("round(pow(10, 20), 2)"), 1e20, "a number too large to have decimals is left alone");
	assert.equal(f("round(1, 2, 3)"), null);
});

// --- text and lists ------------------------------------------------------------

test("trim, concat, replace and repeat", () => {
	assert.equal(f('trim("  hi  ")'), "hi");
	assert.equal(f('trim("   ")'), "");
	assert.equal(f('concat("a", 1, true)'), "a1true");
	assert.equal(f("concat({Tags}, {Missing}, {Name})"), "urgent, designShip it");
	assert.equal(f('replace("a.b.c", ".", "-")'), "a-b.c", "only the first match, and literal");
	assert.equal(f('replace("abc", "", "x")'), "abc");
	assert.equal(f('replace("abc", "z", "x")'), "abc");
	assert.equal(f('repeat("ab", 3)'), "ababab");
	assert.equal(f('repeat("ab", 0)'), "");
	assert.equal(f('repeat("ab", -1)'), null);
	assert.equal(f('repeat("ab", 1000000)'), null, "a text that long is refused");
	assert.equal(f('repeat("", 1000000)'), "");
});

test("a text longer than the limit is refused by every function that can grow one", () => {
	const big = 'let s = repeat("a", 90000); ';
	assert.equal(f(`${big} length(s)`), 90000);
	assert.equal(f(`${big} length(s + s)`), null);
	assert.equal(f(`${big} length(concat(s, s))`), null);
	assert.equal(f(`${big} length(replaceAll(s, "a", "bbbbbbbbbb"))`), null, "replacing can grow it");
	assert.equal(f(`${big} length(replace(s, "a", "bb"))`), 90001);
	assert.equal(f(`${big} length(replace(s, "a", repeat("b", 90000)))`), null, "the result would be 179999");
	assert.equal(f(`${big} length(replaceAll(s, "a", repeat("b", 90000)))`), null, "up to 90000 * 90000 characters");
	assert.equal(f(`${big} length(join(split(s, ""), "--"))`), null);
});

test("join and split turn a list into text and back", () => {
	assert.equal(f('join({Tags}, " / ")'), "urgent / design");
	assert.equal(f("join({Tags})"), "urgent, design");
	assert.equal(f('join("x", ",")'), "x", "a single value is its own list");
	assert.equal(f("length(split(\"a,b,c\", \",\"))"), 3);
	assert.equal(f('split("a,b,c", ",")'), "a, b, c", "a list shows as comma-separated text");
	assert.equal(f('length(split("abc", ""))'), 3, "an empty separator gives one item per character");
	assert.equal(f('length(split("", ","))'), 1, "an empty text splits into one empty item");
	assert.equal(f('length(split({Missing}, ","))'), 0, "an empty value splits into nothing");
});

test("first, last, at, reverse, sort and unique work on a list", () => {
	assert.equal(f("first({Tags})"), "urgent");
	assert.equal(f("last({Tags})"), "design");
	assert.equal(f("first({Missing})"), null);
	assert.equal(f('first(split("", ","))'), "", "the one empty item");
	assert.equal(f("at({Tags}, 1)"), "design");
	assert.equal(f("at({Tags}, 0)"), "urgent");
	assert.equal(f("at({Tags}, -1)"), "design", "a negative position counts from the end");
	assert.equal(f("at({Tags}, 5)"), null, "past the end is empty");
	assert.equal(f("at({Tags}, -5)"), null);
	assert.equal(f("reverse({Tags})"), "design, urgent");
	assert.equal(f("sort({Tags})"), "design, urgent");
	assert.equal(f('sort(split("10,9,100,1", ","))'), "1, 9, 10, 100", "numbers inside text sort by value");
	assert.equal(f('unique(split("a,b,a,c,b", ","))'), "a, b, c");
	assert.equal(f('length(unique(split("a,b,a", ",")))'), 2);
	assert.equal(f("first({Name})"), null, "text is not a list");
});

// --- dates ---------------------------------------------------------------------------

test("year, month, date, day, hour and minute read a date", () => {
	assert.equal(f('year("2026-03-05")'), 2026);
	assert.equal(f('month("2026-03-05")'), 3, "January is 1");
	assert.equal(f('date("2026-03-05")'), 5, "the day of the month");
	assert.equal(f('day("2026-03-05")'), 4, "the day of the week: Monday is 1, so Thursday is 4");
	assert.equal(f('day("2026-03-08")'), 7, "Sunday is 7");
	assert.equal(f('day("2026-03-09")'), 1);
	assert.equal(f('hour("2026-03-05T14:30")'), 14);
	assert.equal(f('minute("2026-03-05T14:30")'), 30);
	assert.equal(f('hour("2026-03-05")'), 0, "a date with no time is midnight");
	assert.equal(f("year({Due})"), 2026);
	assert.equal(f("month({Due}) + 1"), 4);
	assert.equal(f('year("nonsense")'), null);
	assert.equal(f("year({Missing})"), null);
	assert.equal(f("month({Due}, 1)"), null);
});

test("timestamp and fromTimestamp convert a date to milliseconds and back", () => {
	assert.equal(f('fromTimestamp(timestamp("2026-03-05T10:20:30"))'), "2026-03-05T10:20:30");
	assert.equal(f('fromTimestamp(timestamp("2026-03-05"))'), "2026-03-05T00:00:00");
	assert.equal(f('timestamp("2026-03-06") > timestamp("2026-03-05")'), true);
	assert.equal(f('timestamp("nonsense")'), null);
	assert.equal(f('fromTimestamp("nonsense")'), null);
	assert.equal(f("fromTimestamp(1e20)"), null, "a date out of range is refused");
});

test("the new functions are not a way to run code", () => {
	const attacks = [
		'let f = 1; f("x")',
		"let a = 1; a.constructor",
		'join(constructor, ",")',
		'split("a", ",").length',
		"at({Tags}, __proto__)",
		"sort(globalThis)",
		'let x = "(" ; eval(x)',
		"constructor(1)",
		"toString(1)",
		"hasOwnProperty('a')",
		"__proto__()",
		"valueOf()",
	];
	for (const attack of attacks) assert.equal(f(attack), null, attack);
});

// --- found in review: the text cap and round ------------------------------------

test("a list cannot be turned into text, again and again, to build a huge list", () => {
	const chain = 'length(split(split(split(split(split(split(split(repeat("a",100000),""),""),""),""),""),""),""))';
	const started = Date.now();
	assert.equal(f(chain), null);
	assert.ok(Date.now() - started < 1000, "refused before it was built");
	assert.equal(f('length(split(split(repeat("a", 30000), ""), ""))'), 89998, "one step of it, within the cap, is fine");
});

test("every function that returns text is held to the cap", () => {
	assert.equal(f('length(upper(repeat("ß", 100000)))'), null, "ß becomes SS, which is twice as long");
	assert.equal(f('length(formatDate({Due}, repeat("MMMM", 25000)))'), null, "March is longer than M");
	assert.equal(f('length(join(split(repeat("a", 100000), ""), repeat("b", 5000)))'), null, "refused before it is joined");
	assert.equal(f('length(concat(repeat("a", 60000), repeat("a", 60000)))'), null);
	assert.equal(f('length(upper(repeat("a", 100000)))'), 100000, "exactly the limit is allowed");
});

test("min and max take a very long list", () => {
	assert.equal(f('let l = split(repeat("1", 100000), ""); max(l, l)'), 1);
	assert.equal(f('let l = split(repeat("1", 100000), ""); min(l, 0)'), 0);
});

test("round keeps the places it was asked for, and never fails on a large number", () => {
	assert.equal(f("round(1000000, 15)"), 1000000);
	assert.equal(f("round(123456789012, 12)"), 123456789012);
	assert.equal(f("round(1 / 3, 6)"), 0.333333, "a formula that ends in round(x, places) shows those places");
	assert.equal(f("round(0.00001, 5)"), 0.00001);
	assert.equal(f("let k = 2; round(1 / 3 * k, 6)"), 0.666667, "also after bindings");
	assert.equal(f("round(1 / 3, 2)"), 0.33);
	assert.equal(f("round(1 / 3, 6) * 2"), 0.666666, "the places carry through what is done with the result");
	assert.equal(f("if(true, round(1 / 3, 6), 0)"), 0.333333);
	assert.equal(f("let x = round(1 / 3, 6); x"), 0.333333);
	assert.equal(f("round(1 / 3, 2) + 1 / 3"), 0.6633, "fewer places than four do not shorten anything else");
	assert.equal(f("1 / 3 * 2"), 0.6667, "without a round, at most four decimals");
	assert.equal(f("1 / 3"), 0.3333);
	assert.equal(f("round(1234567890123456, -3)"), 1234567890123000, "negative places work on a large number too");
	assert.equal(f("round(-1.005, 2)"), -1, "half rounds up, so -1.005 is -1.00");
});

test("a bracket inside text is only text", () => {
	assert.equal(f('length(")")'), 1, "as the first argument too");
	assert.equal(f('concat(")", "x")'), ")x");
	assert.equal(f('length("(")'), 1);
	assert.equal(f('contains("a)b", ")")'), true);
	assert.equal(f('if(")" == ")", 1, 2)'), 1);
});

test("a formula that handles a great deal of data in total is refused, not run", () => {
	const l = 'let l = split(repeat("9182736450", 10000), ""); ';
	const many = (n: number, part: string) => Array(n).fill(part).join(" + ");
	for (const attack of [
		`${l}median(${Array(280).fill("l").join(", ")})`,
		`${l}sum(${Array(280).fill("l").join(", ")})`,
		`let l = split(repeat("ba9", 33333), ""); ${many(50, "length(sort(l))")}`,
		`let l = split(repeat("ba9", 33333), ""); ${many(50, "length(unique(l))")}`,
		many(40, 'length(split(repeat("a", 100000), ""))'),
	]) {
		const started = Date.now();
		assert.equal(f(attack), null, attack.slice(0, 60));
		assert.ok(Date.now() - started < 1000, `refused quickly: ${attack.slice(0, 60)}`);
	}
	assert.equal(f('let l = split(repeat("ba9", 33333), ""); length(sort(l)) + length(sort(l)) + length(reverse(l))'), 299997, "a few of them are fine");
	assert.equal(f('let l = split(repeat("1", 100000), ""); sum(l, l)'), 200000, "two lists of 100,000 are fine");
});

test("operators and switch are charged for large text, and a long text is not a number", () => {
	const t = 'let t = repeat("9", 100000); ';
	const chain = (n: number, part: string, join: string) => Array(n).fill(part).join(join);
	for (const attack of [
		`${t}length(t${' + ""'.repeat(380)})`,
		`${t}${chain(150, "(t < t)", " or ")}`,
		`${t}${chain(150, "(t != t)", " or ")}`,
		`${t}${chain(150, "(t >= t)", " and ")}`,
		`${t}${chain(80, 'switch(t, "a", 1, 2)', " + ")}`,
		`${t}${chain(200, "-length(t)", " + ")}`,
	]) {
		const started = Date.now();
		assert.equal(f(attack), null, attack.slice(0, 60));
		assert.ok(Date.now() - started < 1000, `refused quickly: ${attack.slice(0, 60)}`);
	}
	assert.equal(f('let t = repeat("9", 100) + "x"; length(t + t + t)'), 303, "ordinary text is not charged out of reach");
	assert.equal(f('"a" < "b" and "10" > "9" and "x" == "x"'), true);
	assert.equal(f(`"${"1".repeat(64)}" * 0`), 0, "64 characters can still be a number");
	assert.equal(f(`"${"1".repeat(65)}" * 0`), null, "65 cannot");
});

test("a list is weighed by its text, and an answer past the cap is no answer", () => {
	const items = 'let l = split(repeat(repeat("x", 999) + ",", 100), ","); ';
	const many = (n: number, part: string) => Array(n).fill(part).join(" + ");
	assert.equal(f(`${items}${many(70, "length(sort(l))")}`), null, "seventy sorts of a hundred long items");
	assert.equal(f(`${items}${many(3, "length(sort(l))")}`), 303, "a few are fine");
	assert.equal(f('split(repeat("a", 100000), "")'), null, "a list that joins to far more than the cap is empty");
	assert.equal(f('repeat("a", 100000)'), "a".repeat(100000), "exactly the cap is fine");
});

test("Name is the note's title when the database has no property of that name", () => {
	const bare: PropertyDef[] = [{ id: "n", name: "Notes", type: "text" }];
	const named = row({});
	named.name = "Ship it";
	assert.equal(evaluateFormula('length(prop("Name"))', named, bare), 7);
	assert.equal(evaluateFormula("{Name} + \"!\"", named, bare), "Ship it!");
	assert.equal(evaluateFormula('prop("name")', named, bare), "Ship it", "case does not matter");
	const own: PropertyDef[] = [{ id: "title", name: "Name", type: "text" }];
	assert.equal(evaluateFormula('prop("Name")', row({ title: "Own" }), own), "Own", "a property of that name wins");
});
