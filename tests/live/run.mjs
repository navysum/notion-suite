/**
 * Checks of the built plugin inside a real Obsidian.
 *
 * The unit tests run against a model of Obsidian (tests/dom.ts says what that
 * proves and what it does not). This starts the real app on a throwaway vault
 * and profile in the system's temp folder, installs main.js, styles.css and
 * manifest.json from the repo root, and drives it over the Chrome DevTools
 * protocol. It never touches a vault you use.
 *
 *   npm run test:live
 *
 * Needs Node 22 or newer (a global WebSocket) and Obsidian 1.13 or newer. Set
 * OBSIDIAN_BIN if Obsidian is not where it is looked for. With no Obsidian it
 * says so and exits 0, so it can sit in a script that also runs on a machine
 * without one; set LIVE_REQUIRED=1 to make a missing Obsidian a failure.
 *
 * The window is started with the three flags below. Without them Obsidian stops
 * drawing when its window is hidden, and checks fail for no real reason.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ----------------------------------------------------------- finding things */

function findObsidian() {
	const candidates = [
		process.env.OBSIDIAN_BIN,
		"/Applications/Obsidian.app/Contents/MacOS/Obsidian",
		"/usr/bin/obsidian",
		"/opt/Obsidian/obsidian",
		path.join(process.env.LOCALAPPDATA ?? "", "Obsidian", "Obsidian.exe"),
	];
	return candidates.find((candidate) => candidate && fs.existsSync(candidate));
}

const bin = findObsidian();
if (!bin || typeof WebSocket === "undefined") {
	const why = !bin ? "Obsidian was not found (set OBSIDIAN_BIN)" : "this Node has no WebSocket (use Node 22+)";
	console.log(`Live checks skipped: ${why}.`);
	process.exit(process.env.LIVE_REQUIRED ? 1 : 0);
}
for (const file of ["main.js", "manifest.json", "styles.css"]) {
	if (!fs.existsSync(path.join(root, file))) {
		console.error(`${file} is missing: run "npm run build" first.`);
		process.exit(1);
	}
}

const freePort = () =>
	new Promise((resolve) => {
		const server = net.createServer().listen(0, "127.0.0.1", () => {
			const { port } = server.address();
			server.close(() => resolve(port));
		});
	});

/* ------------------------------------------------------------ the throwaway */

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "notion-suite-live-"));
const vault = path.join(tmp, "live-vault");
const profile = path.join(tmp, "profile");
const plugins = path.join(vault, ".obsidian", "plugins");
fs.mkdirSync(path.join(plugins, "notion-suite"), { recursive: true });
fs.mkdirSync(path.join(plugins, "expose"), { recursive: true });
fs.mkdirSync(profile, { recursive: true });
for (const file of ["main.js", "manifest.json", "styles.css"]) {
	fs.copyFileSync(path.join(root, file), path.join(plugins, "notion-suite", file));
}
// A tiny plugin that hands the checks Obsidian's own module, for requestUrl.
fs.writeFileSync(
	path.join(plugins, "expose", "main.js"),
	'const o=require("obsidian"); module.exports=class extends o.Plugin{onload(){window.OB=o}};'
);
fs.writeFileSync(
	path.join(plugins, "expose", "manifest.json"),
	JSON.stringify({ id: "expose", name: "Expose", version: "1.0.0", minAppVersion: "1.0.0", description: "Test helper", author: "test" })
);
// A first run offers a starter page in a dialog, which would take the focus.
fs.writeFileSync(path.join(plugins, "notion-suite", "data.json"), JSON.stringify({ starterOffered: true, openSidebarOnStart: false }));
fs.writeFileSync(path.join(vault, ".obsidian", "community-plugins.json"), JSON.stringify(["expose", "notion-suite"]));
fs.writeFileSync(path.join(vault, ".obsidian", "app.json"), JSON.stringify({ alwaysUpdateLinks: true, newLinkFormat: "shortest" }));
fs.writeFileSync(
	path.join(profile, "obsidian.json"),
	JSON.stringify({ vaults: { livevault0000001: { path: vault, ts: 1, open: true } } })
);

const port = await freePort();
const app = spawn(
	bin,
	[
		`--user-data-dir=${profile}`,
		`--remote-debugging-port=${port}`,
		"--disable-backgrounding-occluded-windows",
		"--disable-features=CalculateNativeWinOcclusion",
		"--disable-renderer-backgrounding",
	],
	{ stdio: "ignore" }
);

const servers = [];
let failures = 0;
let ws;

let finishing = false;
const removeTemp = () => {
	try {
		fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
	} catch (error) {
		console.error(`Could not remove ${tmp}: ${error.message}`);
	}
};
async function finish(code) {
	if (finishing) return;
	finishing = true;
	try {
		ws?.close();
	} catch {
		/* already closed */
	}
	for (const server of servers) server.close();
	// Ask the app to close, give it a few seconds, then make it.
	const gone = new Promise((resolve) => app.once("exit", resolve));
	app.kill();
	if ((await Promise.race([gone.then(() => true), sleep(5000).then(() => false)])) === false) {
		app.kill("SIGKILL");
		await Promise.race([gone, sleep(2000)]);
	}
	removeTemp();
	process.exit(code);
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => void finish(1));
// Output piped into something that closed early ends the run, cleanly.
process.stdout.on("error", () => void finish(1));
// Whatever ended the run, never leave the app or the folder behind.
process.on("exit", () => {
	app.kill("SIGKILL");
	removeTemp();
});
// A check that cannot even run is a failure, and the app must still be closed.
process.on("uncaughtException", (error) => {
	console.error(error);
	// A page that no longer answers must not stop the cleanup.
	Promise.race([
		ev(`return document.querySelector(".workspace-leaf.mod-active")?.innerText.slice(0,600)`),
		sleep(3000),
	])
		.then((text) => text && console.error(`The window showed:\n${text}`))
		.catch(() => undefined)
		.finally(() => void finish(1));
});

/* ------------------------------------------------------------ talking to it */

async function connect() {
	const deadline = Date.now() + 90_000;
	while (Date.now() < deadline) {
		try {
			const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
			const page = pages.find((p) => p.type === "page" && p.title.includes("live-vault"));
			if (page) {
				ws = new WebSocket(page.webSocketDebuggerUrl);
				await new Promise((resolve, reject) => {
					ws.onopen = resolve;
					ws.onerror = reject;
				});
				return;
			}
		} catch {
			/* not listening yet */
		}
		await sleep(500);
	}
	throw new Error("Obsidian did not open the test vault in 90 seconds");
}

let counter = 0;
const waiting = new Map();
const listeners = [];
function listen() {
	ws.onclose = () => {
		for (const [id, reply] of waiting) {
			waiting.delete(id);
			reply.fail?.(new Error("Obsidian closed the connection"));
		}
	};
	ws.onmessage = (message) => {
		const data = JSON.parse(message.data);
		if (waiting.has(data.id)) {
			waiting.get(data.id)(data);
			waiting.delete(data.id);
		}
		for (const listener of listeners) listener(data);
	};
}
/** One command to the page. It fails, rather than waiting for ever, if the page never answers or goes away. */
const send = (method, params) =>
	new Promise((resolve, reject) => {
		const id = ++counter;
		const timer = setTimeout(() => {
			waiting.delete(id);
			reject(new Error(`${method} got no answer in 60 seconds`));
		}, 60_000);
		waiting.set(id, (data) => (clearTimeout(timer), resolve(data)));
		waiting.get(id).fail = (error) => (clearTimeout(timer), reject(error));
		ws.send(JSON.stringify({ id, method, params }));
	});

/** Run an async function body in the app and give back what it returns. */
async function ev(body) {
	const reply = await send("Runtime.evaluate", {
		expression: `(async()=>{${body}})()`,
		awaitPromise: true,
		returnByValue: true,
	});
	const failed = reply.result?.exceptionDetails;
	if (failed) throw new Error(failed.exception?.description ?? failed.text);
	return reply.result.result.value;
}

const read = (file) => fs.readFileSync(path.join(vault, file), "utf8");
function ok(label, condition, detail) {
	if (!condition) failures++;
	console.log(`${condition ? "PASS" : "FAIL"} ${label}${condition || detail === undefined ? "" : `  (${typeof detail === "string" ? detail : JSON.stringify(detail)})`}`);
}

const visible = (selector) => `[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.offsetParent)`;

async function clickAt(expression) {
	const at = await ev(
		`const e=${expression}; if(!e) return null; e.scrollIntoView({block:"center"}); await new Promise(r=>setTimeout(r,150)); const r=e.getBoundingClientRect(); return [r.x+r.width/2,r.y+r.height/2]`
	);
	if (!at) throw new Error(`nothing to click: ${expression}`);
	await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at[0], y: at[1] });
	for (const type of ["mousePressed", "mouseReleased"]) {
		await send("Input.dispatchMouseEvent", { type, x: at[0], y: at[1], button: "left", clickCount: 1 });
	}
	await sleep(400);
}

async function doubleClickAt(expression) {
	const at = await ev(`const e=${expression}; if(!e) return null; const r=e.getBoundingClientRect(); return [r.x+10,r.y+r.height/2]`);
	if (!at) throw new Error(`nothing to double-click: ${expression}`);
	for (const [type, clickCount] of [["mousePressed", 1], ["mouseReleased", 1], ["mousePressed", 2], ["mouseReleased", 2]]) {
		await send("Input.dispatchMouseEvent", { type, x: at[0], y: at[1], button: "left", clickCount });
	}
	await sleep(500);
}

async function typeText(text) {
	await send("Input.insertText", { text });
	await sleep(150);
}

/** Press a key, with Ctrl (modifiers: 2) if asked. */
async function press(key, code, windowsVirtualKeyCode, modifiers = 0, text) {
	await send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode, modifiers, ...(text ? { text } : {}) });
	await send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode, modifiers });
	await sleep(300);
}
const enter = (modifiers = 0) => press("Enter", "Enter", 13, modifiers, modifiers ? undefined : "\r");
const escape = () => press("Escape", "Escape", 27);

/** Put a note in the vault and show it, as the reading view. */
async function show(file, text, wait = 2200) {
	await ev(
		`document.querySelectorAll(".modal-close-button").forEach(b=>b.click()); await app.workspace.detachLeavesOfType("markdown"); const t=${JSON.stringify(text)}; const f=app.vault.getAbstractFileByPath(${JSON.stringify(file)}); if(f) await app.vault.modify(f,t); else await app.vault.create(${JSON.stringify(file)},t); await app.workspace.getLeaf().openFile(app.vault.getAbstractFileByPath(${JSON.stringify(file)})); const l=app.workspace.activeLeaf,s=l.getViewState(); s.state.mode="preview"; await l.setViewState(s); await new Promise(r=>setTimeout(r,${wait}))`
	);
}
const block = (...lines) => `\`\`\`notion-db\n${lines.join("\n")}\n\`\`\`\n`;

/* ------------------------------------------------------------------ set up */

await connect();
listen();
const setup = await ev(
	`// A vault that comes with plugins asks whether you trust its author, once.
	for(let i=0;i<20&&!document.querySelector(".modal-container");i++) await new Promise(r=>setTimeout(r,250));
	[...document.querySelectorAll(".modal-container button")].find(b=>/Trust author/i.test(b.innerText))?.click(); await new Promise(r=>setTimeout(r,2500));
	await app.plugins.setEnable(true); await app.plugins.loadManifests();
	for(const id of ["expose","notion-suite"]) if(!app.plugins.plugins[id]) await app.plugins.enablePluginAndSave(id);
	window.errs=[]; const oe=console.error; console.error=(...a)=>{errs.push(a.map(String).join(" ")); oe(...a)};
	window.P=app.plugins.plugins["notion-suite"]; window.nap=ms=>new Promise(r=>setTimeout(r,ms)); window.f=p=>app.vault.getAbstractFileByPath(p);
	app.vault.setConfig("nativeMenus",false);
	if(!P) throw new Error("the plugin did not load");
	await nap(3000);
	const today=(()=>{const d=new Date(); return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")})();
	const Plan=await P.store.createDatabase({name:"Plan",folder:"Plan",properties:[
		{id:"status",name:"Status",type:"select",options:[{name:"Todo"},{name:"Doing"},{name:"Done"}]},
		{id:"count",name:"Count",type:"number"},{id:"start",name:"Start",type:"date"},{id:"end",name:"End",type:"date"},
		{id:"place",name:"Place",type:"text"}]});
	await P.store.createRow(Plan,"Design",{status:"Doing",count:2,start:today,place:"35.68, 139.69"});
	await P.store.createRow(Plan,"Build",{status:"Doing",count:2,place:"48.8584, 2.2945"});
	await P.store.createRow(Plan,"Launch day",{status:"Todo",count:3});
	await nap(1200);
	if(!P.store.get("Plan")) throw new Error("the database just made is not in the store");
	return P.manifest.version`
);
const version = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8")).version;
console.log(`Notion Suite ${setup} running in a real Obsidian (manifest says ${version}).\n`);
ok("the plugin loaded in the real app", setup === version, setup);

const requests = [];
await send("Network.enable", {});
listeners.push((data) => {
	if (data.method === "Network.requestWillBeSent" && /^https?:/.test(data.params.request.url)) requests.push(data.params.request.url);
});
// This sees what the page asks for, such as map pictures. It does not see requestUrl,
// which Obsidian sends from outside the page (checked: a request to a local server
// does not appear here), so a search that went out would not show up in this list.
// What stops a search is shown by the refusals below, which throw before any request.
const leftTheApp = () => requests.filter((url) => !/^app:|^file:|^data:|obsidian\.md/.test(url) && !/^https?:\/\/127\.0\.0\.1/.test(url));

/* ---------------------------------------------------------------- calendar */

console.log("# calendar week");
await show("Live.md", block("database: Plan", "view: calendar", "date: start"));
const cells = () => ev(`return [...document.querySelectorAll(".nfo-calendar-cell")].filter(e=>e.offsetParent).length`);
const month = await cells();
/** Wait for something the page does on its own time, up to a few seconds. */
async function until(check, ms = 5000) {
	const end = Date.now() + ms;
	while (Date.now() < end) {
		if (await check()) return true;
		await sleep(150);
	}
	return check();
}
const mode = (name) => `[...document.querySelectorAll(".nfo-calendar-mode")].find(e=>e.offsetParent&&e.innerText.trim()===${JSON.stringify(name)})`;
await clickAt(mode("Week"));
await until(async () => (await cells()) === 7);
ok("the week view shows seven days", (await cells()) === 7, await cells());
ok("a row dated today shows in the week", await ev(`return [...document.querySelectorAll(".nfo-calendar-cell")].some(e=>e.offsetParent&&/Design/.test(e.innerText))`));
await clickAt(mode("Month"));
await until(async () => (await cells()) === month);
ok("back to a month", (await cells()) === month && month >= 28, [month, await cells()]);

/* -------------------------------------------------------------------- undo */

console.log("\n# undo");
await show("Live.md", block("database: Plan", "view: table"), 1800);
const countCell = `(()=>{const hs=[...document.querySelectorAll(".nfo-th")].filter(e=>e.offsetParent); const i=hs.findIndex(h=>h.innerText.trim()==="Count"); const r=[...document.querySelectorAll("tr")].filter(e=>e.offsetParent&&e.querySelector(".nfo-td")?.innerText.trim()==="Design")[0]; return r&&[...r.querySelectorAll(".nfo-td")][i]})()`;
ok("no Undo button before an edit", await ev(`return !${visible(".nfo-undo")}`));
await clickAt(countCell);
await sleep(300);
await ev(`document.activeElement.select?.()`);
await typeText("99");
await enter();
await sleep(1200);
ok("the cell edit reached the note", /count: 99/.test(read("Plan/Design.md")), read("Plan/Design.md"));
const undoLabel = await ev(`const e=${visible(".nfo-undo")}; return e&&e.getAttribute("aria-label")`);
ok("an Undo button appears with a label", /Undo/.test(undoLabel ?? ""), undoLabel);
await clickAt(visible(".nfo-undo"));
await sleep(1200);
ok("Undo puts the old value back", /count: 2\b/.test(read("Plan/Design.md")), read("Plan/Design.md"));
ok("the button goes away when nothing is left to undo", await ev(`return !${visible(".nfo-undo")}`));

/* ------------------------------------------------------------------- rules */

console.log("\n# rules");
await ev(
	`const D=P.store.get("Plan"); await P.store.updateDatabase(D.id,d=>{d.automations=[{id:"live1",when:"status",becomes:"Done",set:"end",to:"today",only:[{property:"count",is:"3"}],also:[{set:"place",to:"Finished"}]}]}); await nap(300);
	await P.api.set("Plan/Build.md","Status","Done"); await nap(900)`
);
ok("Count is 2, so the rule did not fire on Build", !/place: Finished/.test(read("Plan/Build.md")) && /status: Done/.test(read("Plan/Build.md")), read("Plan/Build.md"));
await ev(`await P.api.set("Plan/Launch day.md","Status","Done"); await nap(1200)`);
const launch = read("Plan/Launch day.md");
ok("Count is 3, so the rule wrote both things", /place: Finished/.test(launch) && /end: /.test(launch) && /status: Done/.test(launch), launch);
await ev(`await P.store.updateDatabase(P.store.get("Plan").id,d=>{d.automations=[]}); await P.api.set("Plan/Build.md","Status","Doing"); await nap(400)`);

/* --------------------------------------------------------------- dashboard */

console.log("\n# a dashboard panel from another database");
await ev(
	`const D=await P.store.createDatabase({name:"People",folder:"People",properties:[{id:"age",name:"Age",type:"number"}]}); await P.store.createRow(D,"Ada Lovelace",{age:36}); await P.store.createRow(D,"Grace Hopper",{age:85}); await nap(1500)`
);
await show("Live.md", block("database: Plan", "view: dashboard", 'panels: [{"type":"table","width":"half"},{"database":"People","type":"table","width":"half"}]'), 2800);
const panels = await ev(`return [...document.querySelectorAll(".nfo-dash-panel")].filter(e=>e.getClientRects().length).map(e=>e.innerText.replace(/\\s+/g," "))`);
ok("the People panel shows People rows and its own columns", /People · Table/.test(panels[1] ?? "") && /Ada Lovelace/.test(panels[1] ?? "") && /Age/.test(panels[1] ?? ""), panels[1]);
ok("the Plan panel shows none of them", !/Ada Lovelace/.test(panels[0] ?? "") && /Design/.test(panels[0] ?? ""), panels[0]);

/* ------------------------------------------------------------ synced block */

console.log("\n# typing into a synced block");
await ev(
	`await app.vault.create("Sync A.md","Before\\n\\nFirst para\\n\\n- item one\\n- item two\\n\\nAfter\\n"); await app.workspace.openLinkText("Sync A","",false);
	const l=app.workspace.activeLeaf,s=l.getViewState(); s.state.mode="source"; s.state.source=false; await l.setViewState(s); await nap(800);
	l.view.editor.setSelection({line:2,ch:0},{line:5,ch:10}); app.commands.executeCommandById("notion-suite:synced-block"); await nap(3500)`
);
const embed = /!\[\[(.+?)\]\]/.exec(read("Sync A.md"))?.[1];
ok("the selection became an embed", !!embed, read("Sync A.md"));
if (embed) {
	const original = `${embed}.md`;
	await ev(
		`await app.vault.create("Sync B.md","B\\n\\n![[${embed}]]\\n\\nend\\n"); await app.workspace.openLinkText("Sync B","",false); const l=app.workspace.activeLeaf,s=l.getViewState(); s.state.mode="preview"; await l.setViewState(s); await nap(3500)`
	);
	const text = `[...document.querySelectorAll(".markdown-reading-view .internal-embed .markdown-embed-content p")].find(e=>e.offsetParent&&/^First para/.test(e.innerText))`;
	const editor = visible(".nfo-synced textarea");
	ok("the copy shows the text", await ev(`return !!${text}`));
	await doubleClickAt(text);
	ok("double-click opens the editor with the cursor in it", await ev(`const t=${editor}; return !!t&&document.activeElement===t`));
	await escape();
	ok("Escape closes an untouched editor", await ev(`return !${editor}`));
	await doubleClickAt(text);
	await typeText(" typed in place");
	ok("typing goes in the box, not the file", (await ev(`return ${editor}.value.includes("typed in place")`)) && !read(original).includes("typed in place"));
	await enter(2);
	await sleep(1200);
	ok("Ctrl+Enter saved it into the original", read(original).includes("typed in place"), read(original));
	ok("the editor closed after saving", await ev(`return !${editor}`));
	ok("the copy shows the new text", await ev(`return document.querySelector(".markdown-reading-view .internal-embed")?.innerText.includes("typed in place")`));
	await doubleClickAt(
		`[...document.querySelectorAll(".markdown-reading-view .internal-embed .markdown-embed-content p, .markdown-reading-view .internal-embed .markdown-embed-content li")].find(e=>e.offsetParent&&/typed in place/.test(e.innerText))`
	);
	await typeText("ZZZ");
	await escape();
	ok("Escape does not throw away typed text", await ev(`return !!${editor}&&${editor}.value.includes("ZZZ")`));
}
await ev(`await app.workspace.detachLeavesOfType("markdown")`);

/* ------------------------------------------------------------- map search */

console.log("\n# map search asks first, and only goes where it was agreed");
await ev(
	`P.settings.mapSearchConsent=""; P.settings.mapConsent=""; P.settings.mapDeclined=false; await P.saveSettings(); window.asked=[]; const o=P.mapAccess.bind(P); P.mapAccess=()=>{const a=o(); a.find=async u=>{window.asked.push(u); return [{lat:"48.8584",lon:"2.2945"}]}; return a}`
);
await show("Live.md", block("database: Plan", "view: map", "location: place"), 1800);
const finderButton = `[...document.querySelectorAll(".nfo-map-finder button")].find(e=>e.offsetParent&&e.getAttribute("aria-label")==="Find place")`;
const pins = () =>
	ev(
		`const m=${visible(".nfo-map")}; const r=m.getBoundingClientRect(); return [...m.querySelectorAll(".nfo-map-pin")].map(p=>{const b=p.getBoundingClientRect(); return [p.getAttribute("aria-label"),Math.round(b.x+b.width/2-r.x-r.width/2),Math.round(b.y+b.height/2-r.y-r.height/2)]})`
	);
ok("the search box is there", await ev(`return !!${visible(".nfo-map-search")}`));
await clickAt(visible(".nfo-map-search"));
await typeText("Eiffel Tower");
await clickAt(finderButton);
await sleep(400);
ok("nothing was asked before agreeing", (await ev(`return asked.length`)) === 0, await ev(`return asked`));
const banner = (await ev(`return ${visible(".nfo-map-search-consent")}?.innerText`)) ?? "";
ok("the question names the server and what is sent", /nominatim\.openstreetmap\.org/.test(banner) && /what you type/.test(banner), banner);
await clickAt(`[...document.querySelectorAll(".nfo-map-search-consent button")].find(e=>e.innerText==="Not now")`);
ok("Not now closes it and still nothing is asked", await ev(`return asked.length===0&&!document.querySelector(".nfo-map-search-consent")`));
await clickAt(finderButton);
await clickAt(`[...document.querySelectorAll(".nfo-map-search-consent button")].find(e=>e.innerText==="Search")`);
await sleep(800);
const asked = await ev(`return asked`);
ok("one search was made with the typed words", asked.length === 1 && /nominatim\.openstreetmap\.org\/search\?.*q=Eiffel%20Tower/.test(asked[0]), asked);
ok("the yes was kept", JSON.parse(read(".obsidian/plugins/notion-suite/data.json")).mapSearchConsent === "nominatim.openstreetmap.org");
const after = await pins();
ok("the pin near the answer is now at the centre", after.some((pin) => /Build/.test(pin[0]) && Math.abs(pin[1]) < 20 && Math.abs(pin[2]) < 20), after);
await ev(`window.asked.length=0`);
await clickAt(visible(".nfo-map-search"));
await ev(`${visible(".nfo-map-search")}.select()`);
await typeText("Big Ben");
await enter();
await sleep(600);
ok("Enter searches with no second question", await ev(`return asked.length===1&&/Big%20Ben/.test(asked[0])`), await ev(`return asked`));
ok("no map picture was requested by the page (pictures were not agreed)", leftTheApp().length === 0, leftTheApp());

const tryFind = (consent, url, setting) =>
	ev(
		`P.settings.mapSearchConsent=${JSON.stringify(consent)}; ${setting ? `P.settings.mapSearchUrl=${JSON.stringify(setting)};` : ""} try{ await app.plugins.plugins["notion-suite"].mapAccess().find(${JSON.stringify(url)}); return "asked" }catch(e){ return String(e.message) }`
	);
// The real search function, not the stand-in above.
await ev(`delete P.mapAccess; await nap(10)`);
const NOMINATIM = "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=x";
ok("no consent: refused", /not agreed/.test(await tryFind("", NOMINATIM)));
ok("consent for another server: refused", /not agreed/.test(await tryFind("other.example", NOMINATIM)));
ok("consent but a url for another host: refused", /not agreed/.test(await tryFind("nominatim.openstreetmap.org", "https://evil.example/?q=x")));
ok("consent but the setting now names another server: refused", /not agreed/.test(await tryFind("nominatim.openstreetmap.org", NOMINATIM, "https://other.example/s?q={q}")));
await ev(`P.settings.mapSearchUrl="https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q={q}"; P.settings.mapSearchConsent=""; await P.saveSettings()`);

/* ----------------------------------------------------------------- formulas */

console.log("\n# formulas, in a table of the real app");
const cases = [
	['let rate = 85; {Count} * rate', "2550"],
	['switch({Count}, 10, "ten", 30, "thirty", "other")', "thirty"],
	['ifs({Count} > 100, "big", {Count} > 10, "mid", "small")', "mid"],
	['sum(split({Words}, ","))', "10"],
	["round({Count} / 7, 2)", "4.29"],
	['join(sort(unique(split({Words2}, ","))), " · ")', "a · b · c"],
	["median(3, 1, 2) + pow(2, 3) + sqrt(16)", "14"],
	['year({Due}) + "-" + month({Due}) + "-" + date({Due}) + " d" + day({Due})', "2026-3-5 d4"],
	['trim("  x ") + repeat("ab", 2)', "xabab"],
	['length(prop("Name")) + 0', "8"],
	// Past the limit on what one formula may handle, a cell is empty, shown as a dash.
	[`let a = "xxxxxxxx"; ${"bcdefghijklmnop".split("").map((name, i, all) => `let ${name} = ${i === 0 ? "a" : all[i - 1]} + ${i === 0 ? "a" : all[i - 1]};`).join(" ")} length(p)`, "—"],
];
await ev(
	`const D=await P.store.createDatabase({name:"Calc",folder:"Calc",properties:[{id:"count",name:"Count",type:"number"},{id:"words",name:"Words",type:"text"},{id:"words2",name:"Words2",type:"text"},{id:"due",name:"Due",type:"date"},
	...${JSON.stringify(cases)}.map(([formula],i)=>({id:"f"+i,name:"F"+i,type:"formula",formula}))]});
	await P.store.createRow(D,"Formulas",{count:30,words:"1,2,3,4",words2:"c,a,b,a",due:"2026-03-05"}); await nap(1200)`
);
await show("Live.md", block("database: Calc", "view: table"), 2500);
const shown = await ev(
	`const hs=[...document.querySelectorAll(".nfo-th")].filter(e=>e.offsetParent).map(h=>h.innerText.trim()); const r=[...document.querySelectorAll("tr")].find(e=>e.offsetParent&&e.querySelector(".nfo-td")?.innerText.trim()==="Formulas"); const tds=[...r.querySelectorAll(".nfo-td")].map(t=>t.innerText.trim()); return Object.fromEntries(hs.map((h,i)=>[h,tds[i]]))`
);
cases.forEach(([formula, want], i) => ok(`${formula.length > 60 ? `${formula.slice(0, 60)}…` : formula} → ${want}`, shown[`F${i}`] === want, shown[`F${i}`]));

/* ---------------------------------------------------------------- redirects */

console.log("\n# a redirect from a server is followed, which the README says");
const landed = [];
const target = http.createServer((req, res) => (landed.push(req.url), res.writeHead(200, { "content-type": "application/json" }), res.end("[]")));
await new Promise((resolve) => target.listen(0, "127.0.0.1", resolve));
const redirector = http.createServer((req, res) => {
	res.writeHead(302, { location: `http://127.0.0.1:${target.address().port}/landed?q=secret` });
	res.end();
});
await new Promise((resolve) => redirector.listen(0, "127.0.0.1", resolve));
servers.push(target, redirector);
const status = await ev(`const r=await window.OB.requestUrl({url:"http://127.0.0.1:${redirector.address().port}/search?q=secret"}); return r.status`);
ok("requestUrl follows the redirect to the other address", status === 200 && landed.some((url) => url.startsWith("/landed?q=secret")), { status, landed });

/* ------------------------------------------------------------------ the end */

const errors = await ev(`return errs`);
console.log(`\nConsole errors from the plugin during the run: ${errors.length === 0 ? "none" : `\n  ${errors.join("\n  ")}`}`);
console.log(failures === 0 ? "\nAll live checks passed." : `\n${failures} live check${failures === 1 ? "" : "s"} FAILED.`);
await finish(failures === 0 ? 0 : 1);
