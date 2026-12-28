/**
 * CSV import: the parser, the guesses, and what ends up in the vault.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { click, installDom, texts, type } from "./dom";

installDom();

import { currentModal, openModals, pressButton } from "obsidian";
import { fakeVault, flush } from "./fakeVault";
import { rowsToCsv } from "../src/db/csv";
import { parseCsv, parseImportDate, parseNumber, readTable } from "../src/db/csvParse";
import { planImport, runImport } from "../src/db/csvImport";
import { CsvImportModal } from "../src/ui/csvImportModal";
import { DatabaseSchema } from "../src/types";

test("the parser reads quotes, newlines, CRLF and a BOM", () => {
	assert.deepEqual(parseCsv('\uFEFFa,b\r\n"x, ""y""","two\r\nlines"\r\n'), [
		["a", "b"],
		['x, "y"', "two\r\nlines"],
	]);
	assert.deepEqual(parseCsv("a,b\r1,\n\n,2"), [
		["a", "b"],
		["1", ""],
		["", "2"],
	]);
	assert.deepEqual(parseCsv('a,b\n5" nail,""'), [
		["a", "b"],
		['5" nail', ""],
	]);
});

test("semicolon and tab files are told apart by their header", () => {
	assert.deepEqual(parseCsv('Name;Cost\n"a;b";1,5'), [
		["Name", "Cost"],
		["a;b", "1,5"],
	]);
	assert.deepEqual(parseCsv("Name\tNote\na\tx, y, z"), [
		["Name", "Note"],
		["a", "x, y, z"],
	]);
	assert.deepEqual(parseCsv('"a, b, c";d\n1;2')[0], ["a, b, c", "d"]);
});

test("an unclosed quote is refused rather than guessed at", () => {
	assert.throws(() => parseCsv('a,b\n"oops,1\n2,3'), /never closed/);
});

test("short rows are padded, long ones counted, and the formula guard removed", () => {
	const table = readTable('Name,A\nx\ny,1,extra\n"\t=SUM(A1)","\t-3"\n');
	assert.deepEqual(table.records, [
		["x", ""],
		["y", "1"],
		["=SUM(A1)", "-3"],
	]);
	assert.equal(table.ragged, 1);
	assert.throws(() => readTable(""), /empty/);
});

test("Notion's dates are read, and nothing impossible is", () => {
	assert.equal(parseImportDate("December 28, 2026"), "2026-12-28");
	assert.equal(parseImportDate("Dec 8, 2026"), "2026-12-08");
	assert.equal(parseImportDate("8 December 2026"), "2026-12-08");
	assert.equal(parseImportDate("December 28, 2026 3:05 PM (GMT+1)"), "2026-12-28T15:05");
	assert.equal(parseImportDate("December 28, 2026 12:00 AM"), "2026-12-28T00:00");
	assert.equal(parseImportDate("2026-12-28"), "2026-12-28");
	assert.equal(parseImportDate("2026-12-28T09:30"), "2026-12-28T09:30");
	assert.equal(parseImportDate("28/12/2026"), "2026-12-28");
	assert.equal(parseImportDate("12/28/2026"), "2026-12-28");
	assert.equal(parseImportDate("03/04/2026", true), "2026-04-03");
	assert.equal(parseImportDate("03/04/2026", false), "2026-03-04");
	for (const not of ["February 30, 2026", "2026-13-01", "Q1 2026", "version 2", "soon", "5", ""]) {
		assert.equal(parseImportDate(not), null, not);
	}
});

test("numbers are read as spreadsheets write them", () => {
	for (const [text, want] of [
		["5", 5],
		["-1.25", -1.25],
		["1,234.5", 1234.5],
		["1.234,5", 1234.5],
		["1,5", 1.5],
		["1,234,567", 1234567],
		["£1,500.00", 1500],
		["-$3", -3],
		["12,00 €", 12],
		["45%", 45],
		["v1.2", null],
		["5$5", null],
		["1kr2", null],
		["a lot", null],
		["", null],
	] as [string, number | null][]) {
		assert.equal(parseNumber(text), want, text);
	}
});

const NOTION = [
	"Name,Done,Due,Tags,Stage,Cost,Project,Link,Notes,Code",
	'One,Yes,"December 28, 2026","a, b",Open,£5.00,"Alpha (https://www.notion.so/Alpha-0123), Beta, Inc (https://www.notion.so/Beta-4567)",https://x.co,"Just: some words",007',
	'Two,No,"December 1, 2026 → December 3, 2026",b,Open,"£1,200.00",Alpha (https://www.notion.so/Alpha-0123),,[[x]],042',
	"Three,No,,a,Closed,,,,other words here,100",
	"",
].join("\n");

const projects = (): DatabaseSchema => ({
	id: "projects",
	name: "Projects",
	folder: "Projects",
	createdAt: 0,
	views: [],
	properties: [],
});

test("each column of a Notion export gets a sensible type", () => {
	const vault = fakeVault([projects()], { "Projects/Alpha.md": {} });
	const plan = planImport(vault.store, readTable(NOTION), null);
	assert.equal(plan.titleColumn, 0);
	assert.deepEqual(
		plan.columns.map((c) => [c.name, c.type]),
		[
			["Done", "checkbox"],
			["Due", "date"],
			["Tags", "multiselect"],
			["Stage", "select"],
			["Cost", "number"],
			["Project", "relation"],
			["Link", "url"],
			["Notes", "text"],
			["Code", "text"],
		]
	);
	assert.equal(plan.columns[1].end?.name, "Due end");
	assert.equal(plan.columns[4].currency, "GBP");
	assert.equal(plan.columns[5].relationDatabaseId, "projects");
});

test("a code that only looks like money stays text", () => {
	const vault = fakeVault([]);
	const plan = planImport(vault.store, readTable("Name,Ref\na,kr5\nb,kr7"), null);
	assert.equal(plan.columns[0].type, "text");
});

test("a Notion export lands in a new database with its values intact", async () => {
	const vault = fakeVault([projects()]);
	const table = readTable(NOTION);
	const plan = planImport(vault.store, table, null);
	const schema = await vault.store.createDatabase({ name: "In", folder: "In", properties: [] });
	const result = await runImport(vault.store, schema, table, plan);
	assert.equal(result.created, 3);
	assert.deepEqual(result.failed, []);
	const one = vault.frontmatter("In/One.md")!;
	assert.equal(one.done, true);
	assert.equal(one.due, "2026-12-28");
	assert.deepEqual(one.tags, ["a", "b"]);
	assert.equal(one.stage, "Open");
	assert.equal(one.cost, 5);
	assert.deepEqual(one.project, ["Alpha", "Beta, Inc"]);
	assert.equal(one.code, "007");
	assert.equal(vault.frontmatter("In/Two.md")?.due, "2026-12-01");
	assert.equal(vault.frontmatter("In/Two.md")?.due_end, "2026-12-03");
	assert.equal(vault.frontmatter("In/Two.md")?.notes, "[[x]]");
	assert.equal("due" in vault.frontmatter("In/Three.md")!, false);
	const stage = schema.properties.find((p) => p.id === "stage")!;
	assert.deepEqual(stage.options?.map((o) => o.name), ["Open", "Closed"]);
});

function full(id: string, folder: string): DatabaseSchema {
	return {
		id,
		name: folder,
		folder,
		createdAt: 0,
		views: [],
		defaultTemplate: { status: "Todo" },
		properties: [
			{ id: "uid", name: "ID", type: "uniqueid", idPrefix: "T" },
			{ id: "text", name: "Text", type: "text" },
			{ id: "amount", name: "Amount", type: "number" },
			{ id: "price", name: "Price", type: "number", numberFormat: "currency", currency: "GBP" },
			{ id: "share", name: "Share", type: "number", numberFormat: "percent" },
			{ id: "status", name: "Status", type: "status", options: [] },
			{ id: "tags", name: "Tags", type: "multiselect" },
			{ id: "when", name: "When", type: "date" },
			{ id: "done", name: "Done", type: "checkbox" },
			{ id: "link", name: "Link", type: "relation", relationDatabaseId: "from" },
			{ id: "sum", name: "Sum", type: "formula", formula: "1" },
		],
	};
}

test("the plugin's own export comes back with the same values", async () => {
	const source: Record<string, Record<string, unknown>> = {
		"From/=first.md": {
			uid: 7,
			text: "=SUM(A1:A9)",
			amount: 1.23456789,
			price: 1234.5,
			share: 0.4567,
			status: "Doing",
			tags: ["a, b", "c", '"quoted"'],
			when: "2026-12-28",
			done: true,
			link: ["second", "[[From/=first]]"],
		},
		"From/second.md": {
			uid: 9,
			text: "true\n\"x\", y\ttab  ",
			amount: -5,
			price: 0.001,
			status: "2026-12-28",
			tags: ["null"],
			when: "2026-01-02",
			done: false,
		},
		"From/third.md": { uid: 3, text: "\t=already guarded", done: false },
	};
	const vault = fakeVault([full("from", "From"), full("to", "To")], source);
	const from = vault.store.get("from")!;
	const to = vault.store.get("to")!;
	const csv = rowsToCsv(vault.store.rows(from), from.properties);

	const table = readTable(csv);
	const result = await runImport(vault.store, to, table, planImport(vault.store, table, to));
	assert.deepEqual(result.failed, []);
	for (const [path, values] of Object.entries(source)) {
		const got = vault.frontmatter(path.replace("From/", "To/"))!;
		for (const [key, value] of Object.entries(values)) {
			assert.deepEqual(got[key], value, `${path} ${key}`);
		}
		for (const key of Object.keys(got)) {
			// A blank stays blank: the database's own new-row values are not applied.
			const blankBox = (got[key] as unknown) === false || String(got[key]) === "";
			assert.ok(key in values || blankBox, `${path} gained ${key}`);
		}
	}
	assert.equal(to.nextId, 10);
});

test("nothing is written over, and two rows with one title both survive", async () => {
	const schema = full("to", "To");
	const vault = fakeVault([schema], { "To/Same.md": { text: "mine", uid: 4 } });
	const table = readTable("Name,Text,ID\nSame,one,T-4\nsame,two,T-20\n,three,\n../up/\x07x,four,");
	const result = await runImport(vault.store, schema, table, planImport(vault.store, table, schema));
	assert.equal(result.created, 4);
	assert.equal(vault.frontmatter("To/Same.md")?.text, "mine");
	assert.equal(vault.paths("To").length, 5);
	const ids = vault.paths("To").map((p) => vault.frontmatter(p)?.uid);
	assert.equal(new Set(ids).size, 5, `ids repeat: ${ids.join(" ")}`);
	assert.ok(ids.includes(20), "a free imported id was thrown away");
	for (const path of vault.paths("To")) {
		assert.match(path, /^To\/[^/\x00-\x1f]+\.md$/);
		assert.doesNotMatch(path, /\/\./);
	}
});

test("a value that does not fit its column is kept as written", async () => {
	const schema = full("to", "To");
	const vault = fakeVault([schema]);
	const table = readTable("Name,Amount,When,Done\na,lots,someday,maybe");
	const result = await runImport(vault.store, schema, table, planImport(vault.store, table, schema));
	assert.equal(result.kept, 3);
	const fm = vault.frontmatter("To/a.md")!;
	assert.deepEqual([fm.amount, fm.when, fm.done], ["lots", "someday", "maybe"]);
});

const many = (n: number) =>
	`Name,Stage\n${Array.from({ length: n }, (_, i) => `row ${i},s${i % 3}`).join("\n")}`;

test("5,000 rows go in without holding the window", { timeout: 60000 }, async () => {
	const vault = fakeVault([projects()]);
	const table = readTable(many(5000));
	const schema = vault.store.get("projects")!;
	let ticked = false;
	setTimeout(() => (ticked = true), 0);
	const seen: number[] = [];
	const result = await runImport(vault.store, schema, table, planImport(vault.store, table, schema), {
		onProgress: (done) => seen.push(done),
	});
	assert.equal(result.created, 5000);
	assert.ok(ticked, "no timer ran while importing");
	assert.ok(seen.length >= 100 && seen[seen.length - 1] === 5000);
});

test("an import can be stopped part way", async () => {
	const vault = fakeVault([projects()]);
	const table = readTable(many(200));
	const schema = vault.store.get("projects")!;
	let stop = false;
	const result = await runImport(vault.store, schema, table, planImport(vault.store, table, schema), {
		onProgress: (done) => (stop = done >= 40),
		shouldStop: () => stop,
	});
	assert.equal(result.stopped, true);
	assert.ok(result.created >= 40 && result.created < 200);
	assert.equal(vault.paths("Projects").length, result.created);
});

/* ------------------------------------------------------------ the dialog */

async function choose(text: string, name = "Tasks 0123456789abcdef0123456789abcdef.csv") {
	const body = currentModal().contentEl;
	const input = body.querySelector('input[type="file"]') as HTMLInputElement;
	Object.defineProperty(input, "files", {
		configurable: true,
		value: [{ name, text: async () => text }],
	});
	input.dispatchEvent(new Event("change", { bubbles: true }));
	await flush();
	return body;
}

test("the dialog previews, lets a type be changed and imports", async () => {
	const vault = fakeVault([]);
	openModals.length = 0;
	new CsvImportModal(vault.app as never, vault.store).open();
	const rows = Array.from({ length: 8 }, (_, i) => `n${i},${i}`).join("\n");
	const body = await choose(`Name,Count\n${rows}`);
	assert.equal(body.querySelectorAll(".nfo-csv-preview tbody tr").length, 5);
	assert.deepEqual(texts(body, ".nfo-csv-preview th"), ["Name", "Count"]);

	const kind = body.querySelector(".nfo-csv-type") as HTMLSelectElement;
	assert.equal(kind.value, "number");
	kind.value = "text";
	kind.dispatchEvent(new Event("change", { bubbles: true }));
	assert.equal((body.querySelector(".nfo-csv-name") as HTMLInputElement).value, "Tasks");

	pressButton("Import");
	pressButton("Import");
	await flush(50);
	assert.equal(vault.store.all().length, 1, "a double press made two databases");
	assert.equal(vault.paths("Tasks").length, 8);
	assert.equal(vault.frontmatter("Tasks/n3.md")?.count, "3");
});

test("the dialog says why a file cannot be read, and refuses a taken folder", async () => {
	const vault = fakeVault([projects()]);
	openModals.length = 0;
	new CsvImportModal(vault.app as never, vault.store).open();
	let body = await choose('Name\n"broken');
	assert.match(body.querySelector(".nfo-csv-error")?.textContent ?? "", /never closed/);
	body = await choose("Name\na");
	type(body.querySelector(".nfo-csv-name"), "Projects");
	pressButton("Import");
	await flush();
	assert.equal(vault.store.all().length, 1);
	assert.equal(vault.paths("Projects").length, 0);
	click(body);
});
