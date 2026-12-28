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
import { decodeText, parseCsv, parseImportDate, parseNumber, readTable } from "../src/db/csvParse";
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
	assert.equal(parseImportDate("14.03.2026"), "2026-03-14");
	assert.equal(parseImportDate("3.4.2026 09:30", false), "2026-04-03T09:30");
	assert.equal(parseImportDate("31.02.2026"), null);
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
		["1.234.567", 1234567],
		["-1.234.567,5", -1234567.5],
		["12,34,567.00", 1234567],
		["0,125", 0.125],
		["-0,125", -0.125],
		["192.168.1.10", null],
		["1.2.3", null],
		["0.123.456", null],
		["14.03.2026", null],
		["1.2,345.6", null],
		["1,23.4", null],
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

test("addresses and versions stay text, and dotted dates are dates", () => {
	const vault = fakeVault([]);
	const table = readTable("Name,Host,Version,Day\na,192.168.1.10,1.2.3,14.03.2026\nb,10.0.0.1,2.0.1,01.04.2026");
	const plan = planImport(vault.store, table, null);
	const type = (name: string) => plan.columns.find((c) => c.name === name)?.type;
	assert.equal(type("Day"), "date");
	assert.notEqual(type("Host"), "number");
	assert.notEqual(type("Version"), "number");
});

test("a file is read in the encoding it was saved in", () => {
	const utf16 = (big: boolean) => {
		const view = new DataView(new ArrayBuffer(10));
		[..."\uFEFFCafé"].forEach((c, i) => view.setUint16(i * 2, c.charCodeAt(0), !big));
		return view.buffer;
	};
	assert.equal(decodeText(bytes("Café")), "Café");
	assert.equal(decodeText(bytes(Uint8Array.of(0x43, 0x61, 0x66, 0xe9, 0x80))), "Café€");
	assert.equal(decodeText(utf16(false)), "Café");
	assert.equal(decodeText(utf16(true)), "Café");
	assert.equal(decodeText(new ArrayBuffer(0)), "");
});

test("a row of nothing but commas is not a note", () => {
	const table = readTable("Name,A\nx,1\n,\n , \n,2\n,");
	assert.deepEqual(table.records, [["x", "1"], ["", "2"]]);
});

test("the first of two columns with one name takes the property", async () => {
	const schema = full("to", "To");
	const vault = fakeVault([schema]);
	const table = readTable("Name,Text,text\nx,kept,");
	const plan = planImport(vault.store, table, schema);
	assert.deepEqual(plan.columns.map((c) => c.target), ["text", "new"]);
	await runImport(vault.store, schema, table, plan);
	assert.equal(vault.frontmatter("To/x.md")?.text, "kept");
});

test("two columns sent to one property are refused before anything is written", async () => {
	const schema = full("to", "To");
	schema.properties.push({ id: "until", name: "Until", type: "date" });
	const vault = fakeVault([schema]);
	const table = readTable("Name,Text,Note\nx,a,b");
	const plan = planImport(vault.store, table, schema);
	plan.columns[1].target = "text";
	await assert.rejects(runImport(vault.store, schema, table, plan), /Two columns go into “Text”/);

	const ranges = readTable("Name,When,Until\nx,2026-01-01 → 2026-01-02,2026-01-09");
	const ranged = planImport(vault.store, ranges, schema);
	ranged.columns[0].end = { name: "When end", target: "until" };
	await assert.rejects(runImport(vault.store, schema, ranges, ranged), /Two columns go into “Until”/);
	assert.equal(vault.paths("To").length, 0);
});

test("an absurd id in the file cannot spoil the counter, and changed ids are counted", async () => {
	const schema = full("to", "To");
	const vault = fakeVault([schema]);
	const table = readTable("Name,ID\na,T-99999999999999999999999\nb,T-5\nc,T-5\nd,");
	const result = await runImport(vault.store, schema, table, planImport(vault.store, table, schema));
	assert.equal(result.renumbered, 2, "one absurd, one repeated; a blank was never an id");
	assert.equal(vault.frontmatter("To/b.md")?.uid, 5);
	assert.ok(Number.isSafeInteger(schema.nextId) && schema.nextId! < 20, String(schema.nextId));
});

test("a column cannot take the key a date's reminder is kept under", async () => {
	const vault = fakeVault([projects()]);
	const schema = vault.store.get("projects")!;
	const table = readTable("Name,Due,Due_reminder\nx,2026-01-01,call first");
	await runImport(vault.store, schema, table, planImport(vault.store, table, schema));
	const made = vault.store.get("projects")!.properties;
	assert.ok(made.some((p) => p.name === "Due_reminder"));
	assert.ok(!made.some((p) => p.id === "due_reminder"), made.map((p) => p.id).join());
});

test("an export with times of day comes back whole", async () => {
	const vault = fakeVault([full("from", "From"), full("to", "To")], {
		"From/a.md": { when: "2026-12-28T15:30" },
		"From/b.md": { when: "2026-12-28" },
		"From/c.md": { when: "some day" },
	});
	const from = vault.store.get("from")!;
	const to = vault.store.get("to")!;
	const path = await vault.store.writeCsv(from, vault.store.rows(from), from.properties, "N.md");
	const table = readTable(vault.notes.get(path)!.body);
	await runImport(vault.store, to, table, planImport(vault.store, table, to));
	for (const name of ["a", "b", "c"]) {
		assert.equal(vault.frontmatter(`To/${name}.md`)?.when, vault.frontmatter(`From/${name}.md`)?.when);
	}
});

/* ------------------------------------------------------------ the dialog */

function bytes(content: string | Uint8Array): ArrayBuffer {
	const raw = typeof content === "string" ? new TextEncoder().encode(content) : content;
	return raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;
}

const importError = (body: Element) => body.querySelector(".nfo-csv-error")?.textContent ?? "";

async function choose(text: string | Uint8Array, name = "Tasks 0123456789abcdef0123456789abcdef.csv") {
	const body = currentModal().contentEl;
	const input = body.querySelector('input[type="file"]') as HTMLInputElement;
	Object.defineProperty(input, "files", {
		configurable: true,
		value: [{ name, arrayBuffer: async () => bytes(text) }],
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

/** Reported on 1.10.0: 1,250 read as 1.25 beside a 2,00, and nothing said so. */
test("the dialog shows a number column's decimal mark and lets it be changed", async () => {
	const vault = fakeVault([]);
	openModals.length = 0;
	new CsvImportModal(vault.app as never, vault.store).open();
	const body = await choose("Name;Weight;Note\na;1,250;x\nb;2,00;y");
	assert.equal(body.querySelectorAll(".nfo-csv-decimal").length, 1, "only a number column has one");
	const mark = () => body.querySelector(".nfo-csv-decimal") as HTMLSelectElement;
	const note = () => body.querySelector(".nfo-csv-decimal-note")?.textContent ?? "";
	assert.equal(mark().value, ",");
	assert.match(note(), /1,250.*1\.25/);
	mark().value = ".";
	mark().dispatchEvent(new Event("change", { bubbles: true }));
	assert.equal(mark().value, ".");
	assert.match(note(), /1,250.*1250/);

	pressButton("Import");
	await flush(50);
	assert.equal(vault.frontmatter("Tasks/a.md")?.weight, 1250);
	assert.equal(vault.frontmatter("Tasks/b.md")?.weight, 2);
});

test("a chosen decimal mark survives a change of title column or destination", async () => {
	const vault = fakeVault([]);
	openModals.length = 0;
	new CsvImportModal(vault.app as never, vault.store).open();
	const body = await choose("Name;Weight;Note\na;1,250;x\nb;2,00;y");
	const mark = () => body.querySelector(".nfo-csv-decimal") as HTMLSelectElement;
	mark().value = ".";
	mark().dispatchEvent(new Event("change", { bubbles: true }));
	const title = body.querySelector(".nfo-csv-title-column") as HTMLSelectElement;
	title.value = "2";
	title.dispatchEvent(new Event("change", { bubbles: true }));
	assert.equal(mark().value, ".", "the choice was reset by another change");
});

test("the decimal mark cannot be changed while the import is running", async () => {
	const vault = fakeVault([]);
	openModals.length = 0;
	new CsvImportModal(vault.app as never, vault.store).open();
	const rows = ["a;2,00", ...Array.from({ length: 59 }, (_, i) => `r${i};1,250`)];
	const body = await choose(`Name;Weight\n${rows.join("\n")}`);
	pressButton("Import");
	const mark = body.querySelector(".nfo-csv-decimal") as HTMLSelectElement;
	mark.value = ".";
	mark.dispatchEvent(new Event("change", { bubbles: true }));
	await flush(100);
	const weights = new Set(vault.paths("Tasks").map((path) => vault.frontmatter(path)?.weight));
	assert.deepEqual([...weights].sort(), [1.25, 2], "the rows were read with two different marks");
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

test("a new database is refused a hidden folder, one outside the vault, and one with notes in it", async () => {
	const vault = fakeVault([], { "Journal/Monday.md": {} });
	openModals.length = 0;
	new CsvImportModal(vault.app as never, vault.store).open();
	const body = await choose("Name\na");
	for (const [folder, reason] of [
		[".trash", /cannot start with a dot/],
		["../outside", /cannot start with a dot/],
		["journal", /already holds notes/],
		["/", /already holds notes/],
	] as [string, RegExp][]) {
		type(body.querySelector(".nfo-csv-folder"), folder);
		pressButton("Import");
		await flush();
		assert.match(importError(body), reason, folder);
	}
	assert.equal(vault.store.all().length, 0);
});

test("an import that fails after making its database can be tried again", async () => {
	const vault = fakeVault([]);
	openModals.length = 0;
	new CsvImportModal(vault.app as never, vault.store).open();
	const body = await choose("Name,Count\na,1");
	const update = vault.store.updateDatabase;
	let failures = 0;
	vault.store.updateDatabase = async (id, mutate) => {
		// Fails after the change took hold, as a full disk does.
		await update.call(vault.store, id, mutate);
		if (failures++ === 0) throw new Error("disk full");
	};
	pressButton("Import");
	await flush();
	assert.match(importError(body), /disk full/);
	pressButton("Import");
	await flush(50);
	assert.equal(vault.store.all().length, 1);
	assert.deepEqual(vault.store.all()[0].properties.map((p) => p.name), ["Count"]);
	assert.equal(vault.frontmatter("Tasks/a.md")?.count, 1);
});

/** 1,250 and 1.250 read either way, so one cell alone cannot say. */
test("a column's decimal mark comes from the cells that can only be read one way", async () => {
	for (const [cells, want] of [
		[["0,750", "1,250", "12,5"], [0.75, 1.25, 12.5]],
		[["1.250", "12.500,00", "999,00"], [1250, 12500, 999]],
		[["1,250", "3.5"], [1250, 3.5]],
		[["1.250", "0.5"], [1.25, 0.5]],
		[["1,250", "2,000"], [1250, 2000]],
		[["1,250.00", "999"], [1250, 999]],
		[["12,34,567.00", "1,250"], [1234567, 1250]],
		[["1.234.567", "1,5 €"], [1234567, 1.5]],
	] as [string[], number[]][]) {
		const vault = fakeVault([]);
		const table = readTable(["Name;Weight", ...cells.map((cell, i) => `r${i};${cell}`)].join("\n"));
		const schema = await vault.store.createDatabase({ name: "W", folder: "W", properties: [] });
		await runImport(vault.store, schema, table, planImport(vault.store, table, null));
		assert.deepEqual(cells.map((_, i) => vault.frontmatter(`W/r${i}.md`)?.weight), want, cells.join(" | "));
	}
});
