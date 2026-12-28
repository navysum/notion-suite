# Notion Suite

Bring the parts of Notion you actually miss into Obsidian: the `/` menu, databases,
table / board / gallery / list / calendar / timeline / feed / map / dashboard / form views, inline property editing,
sub-items, relations, rollups, and charts built from your own data.

Everything stays plain markdown. There is no lock-in, no sync service, and no
account. If you uninstall this plugin tomorrow, every note you made is still a
normal `.md` file you can open in any editor.

---

## Table of contents

1. [The one idea you need first](#1-the-one-idea-you-need-first)
2. [Installing it](#2-installing-it)
3. [Your first database, step by step](#3-your-first-database-step-by-step)
4. [The slash menu](#4-the-slash-menu)
5. [Database views](#5-database-views)
6. [Getting around: the sidebar and full-page databases](#6-getting-around-the-sidebar-and-full-page-databases)
7. [Filtering and sorting](#7-filtering-and-sorting)
8. [Property types, relations and rollups](#8-property-types-relations-and-rollups)
9. [Sub-items, unique IDs, bulk editing and repeats](#9-sub-items-unique-ids-bulk-editing-and-repeats)
10. [Boards in depth](#10-boards-in-depth)
11. [Charts](#11-charts)
12. [Widgets](#12-widgets)
12b. [Properties on the page, saved views, and getting your data out](#12b-properties-on-the-page-saved-views-and-getting-your-data-out)
13. [Page furniture: icons, covers, contents, breadcrumbs, columns](#13-page-furniture-icons-covers-contents-breadcrumbs-columns)
14. [Coming from Notion](#14-coming-from-notion)
15. [What this plugin touches](#15-what-this-plugin-touches)
16. [Settings and commands](#16-settings-and-commands)
17. [Troubleshooting](#17-troubleshooting)
18. [Developing](#18-developing)

---

## 1. The one idea you need first

Notion stores your databases on Notion's servers, in a format only Notion understands.
Obsidian stores everything as markdown files in a folder on your computer.

So this plugin does not invent a new storage format. It reuses what Obsidian already has:

| In Notion | Here |
| --- | --- |
| A database | A **folder** |
| A row / page in that database | A **note** inside that folder |
| A property on that row | A line of **frontmatter** at the top of that note |
| A view (board, calendar…) | A small **code block** you paste into any note |

That's the whole model. Once it clicks, everything else follows.

Here's a row. It is just a note:

```markdown
---
status: In progress
priority: 3
due: 2026-03-14
tags:
  - Work
  - Urgent
---

Notes about this task go here, like any other Obsidian note.
```

That block between the `---` lines is **frontmatter**. Obsidian already understands it;
this plugin gives it a Notion-style interface. When you tick a checkbox or drag a card
between board columns, the plugin edits those frontmatter lines. Nothing else.

**Why this is worth knowing:** you can always edit a row by hand, in any text editor,
without the plugin. That is the escape hatch Notion never gave you.

---

## 2. Installing it

> **Requires Obsidian 1.13.0 or later.** The settings tab uses the declarative
> settings API, which is what puts your settings into Obsidian's own search.

### Option A — the community directory (recommended)

Settings → Community plugins → **Browse** → search for **Notion Suite** → Install
→ Enable.

Updates arrive through Obsidian itself from then on; there is nothing else to set up.

> If it doesn't appear in Browse, Obsidian is showing you a cached plugin list.
> Close and reopen the Browse dialog, or restart Obsidian, and search again.

### Option B — BRAT

BRAT installs a plugin straight from a GitHub repository. Useful if you want
releases the moment they are cut rather than when the directory catches up.

1. Install **BRAT** from Settings → Community plugins → Browse.
2. Run the command **BRAT: Plugins: Add a beta plugin for testing**.
3. Paste `https://github.com/navysum/notion-suite`, choose **Latest version**,
   and tick "enable after installing".

### Option C — build it yourself

You need [Node.js](https://nodejs.org).

```bash
git clone https://github.com/navysum/notion-suite
cd notion-suite
npm install
npm run build
```

That produces `main.js`. Copy `main.js`, `manifest.json` and `styles.css` into:

```
<your vault>/.obsidian/plugins/notion-suite/
```

Create that folder if it doesn't exist. (On macOS press `Cmd+Shift+.` in Finder
to reveal hidden folders; on Windows tick "Hidden items" in File Explorer's View
tab.) Then in Obsidian go to Settings → Community plugins, hit the reload icon,
and toggle **Notion Suite** on.

`main.js` is deliberately **not** committed to this repository — it is a build
artifact, published as a release asset. The community directory verifies that a
release was genuinely built from the committed source, and a stale checked-in
bundle is what that check exists to catch.

You should now see a database icon in the left ribbon.

### The first time you turn it on

In a vault with no databases yet, a setup window opens once:

- **Quick setup** makes a Tasks database with three example rows, and a start page
  that shows them as counts, a board, a table and a chart.
- **Full setup** lets you pick your databases and their folder, how things look, and
  what goes on the start page. The last step lists everything it will do.
- **Not now** closes it.

Nothing is made or changed until you press **Quick setup**, or **Set it up** at the
end of the full setup. A database, folder or start page that already exists is left
alone. To open it again, run the command **Set up…** or use **Set up Notion Suite…**
in the settings.

---

## 3. Your first database, step by step

**Step 1.** Make a new note. Call it anything — `Dashboard` works well.

**Step 2.** In the body of the note, type `/database`.

A menu appears as soon as you type the `/`. Pick **Database — new**.

**Step 3.** Choose a starter. There are nine, including Task tracker, Projects, Goals,
Habit log, Reading list, Expenses and People/CRM. Pick **Task tracker** for now — it
comes with a Status property already set up, which is what makes a board work.

Leave "Add a few example rows" ticked so you have something to look at.

**Step 4.** Press **Create database**.

Two things just happened:

- A folder was created (`Databases/Tasks` by default), with three example notes in it.
- A small block was inserted into your note:

```notion-db
database: Tasks
view: board
group: status
```

**Step 5.** Switch the note out of edit mode (`Cmd/Ctrl+E`, or click away from the block).

You now have a working kanban board. Try these:

- **Drag a card** between columns. Open the note behind that card and you'll see its
  `status:` line has changed. That's the whole trick.
- **Click "+ New"** at the bottom of a column. It creates a note already tagged with
  that column's status.
- **Click the "Board" button** in the toolbar and switch to Table. Now you can click
  any cell and edit it in place.
- **Type in the search box.** It filters across the title and every property.
- **Click a row.** It opens beside the view rather than over it — Notion's "side peek",
  so you don't lose the board you were working in.

**Step 6.** Add a second view of the *same* data. Type `/database` again, pick
**Database — view**, choose Tasks, and choose Calendar.

You now have two live views of the same folder, both editable, both staying in sync.
That is the thing Notion does that plain markdown doesn't.

---

## 4. The slash menu

Type `/` anywhere in the editor. Type more letters to narrow it down, arrow keys to
move, `Enter` to insert, `Esc` to dismiss.

The `/` only triggers at the start of a line or after a space, so URLs (`https://`),
dates (`2026/03/14`) and phrases like `and/or` are left alone.

**Basic blocks** — Text, Heading 1/2/3, Bulleted list, Numbered list, To-do list,
Toggle list, **Toggle heading 1/2/3**, Quote, Divider, Code, Table, Columns,
Synced block, Synced copy

**Page structure** — Table of contents, Breadcrumb, Page icon and cover

**Callouts** — Callout, Tip, Warning, Danger, Success, Question

**Databases** — Database (new), Database view, Add item, Chart from database, Widget

**Inline** — Date (today), Date (tomorrow), Link to page, Embed page, Equation, Highlight

You don't have to type the exact name. Every command has aliases, so `/kanban` finds the
database view, `/graph` finds the chart, `/collapse` finds the toggle, `/checkbox`
finds the to-do, and `/banner` finds the page icon and cover.

Want a different trigger character? Settings → Notion Suite → Trigger character.

---

## 5. Database views

**You never have to write this by hand.** `/database` → **Database view** opens a
dialog for every setting. On any rendered view, the toolbar has a **⚙ Settings**
button that reopens it, pre-filled.

Switching view type is even quicker: click the view-type button in the toolbar
(**Table**, **Board**, …) and pick another. That choice is saved into the note,
so it sticks — it isn't just a preview.

### The views

**Table** — a spreadsheet. Click any cell to edit it. Click a column header to sort,
hide it, or set a **footer calculation** (sum, average, percent checked…). Rows with
sub-items get a twisty to fold them away. Set **Group by** and the table splits
into foldable bands, each with its own count and its own totals. **Undo** (the button
above the table, or Ctrl/Cmd+Z with the table clicked) takes back the last edit; see
[Undo](#undo).

**Board** — kanban. Drag cards between columns to change the grouping property. Empty
columns still show, so you can drag into them. Columns can carry totals as well as
counts. See [Boards in depth](#10-boards-in-depth).

**Gallery** — cards with cover images. Good for a reading list, recipes, or anything
visual. A cover on the web is shown only if you turn on *Load covers from the web*.

**List** — a compact line per row. If the database has a checkbox property, it becomes a
tickable to-do list.

**Calendar** — a month grid, or one week at a time: press **Week** or **Month** above
it (a view can start on the week with `scale: week`). Hover a day and press `+` to
create a row already dated to that day. Arrows move between months, or between weeks.
In the week view an entry with a time of day shows it, and the day's entries are
in time order.

**Drag an entry to another day** to change its date; its time of day stays. On a phone,
press and hold first. From the keyboard, focus an entry and press the left and right
arrows to move it a day, or the up and down arrows for a week. A date that the plugin
works out for itself (created, last edited, a formula) cannot be moved.

> **Large databases.** A view draws a hundred rows and offers the rest — *"Showing
> 100 of 1,240"*, with **Show 100 more** and **Show all**. Drawing four thousand
> rows at once froze Obsidian for seconds; this keeps opening a view instant
> whatever the size. A view's own `limit:` still wins.

**Timeline** — a Gantt-style chart. Each row becomes a bar between a start and an end
date. Scale it by day, week or month. Drag a bar to move it and drag its ends to
resize it (on a phone, press and hold first; from the keyboard, the arrow keys
move a focused bar and Shift with an arrow moves its end). Times of day are kept.
Under **Dependencies**, pick the relation property that means "Blocked by": an
arrow runs from each blocker to what it blocks, and a row that starts before its
blocker ends is outlined. **Shift dependents when a blocker moves later** (off by
default) then pushes blocked rows forward by whole days, keeping their length,
along the whole chain. Rows are never pulled earlier, and a loop of blockers is
not followed round.

**Feed** — the rows as a column of posts: icon, title, date, properties and the
note's own text. Newest first unless the view sorts otherwise. The date is the
note's creation time, or a date property you choose with the **Date** button above
the feed. Long notes are cut off with **Show more**, and a feed inside a feed
lists its posts without their text. Pictures on the web show as links until you turn
on *Load covers from the web*.

**Map** — the rows as pins. Choose which property holds each row's place: it reads
`51.5, -0.12`, `51.5° N, 0.12° W`, a two-item list, or a pasted Google, Apple,
Bing or OpenStreetMap link that contains coordinates. Drag to move; zoom with the
wheel, the buttons or the keyboard (arrows, `+`, `-`, `0` to fit). Pins that are
close together become one, which zooms in or lists them. Rows without a usable
location are listed under the map. Type a place into **Find a place** (an address, a
town, a landmark) and press Enter to move the map there; it asks before the first
search, as below.

**Dashboard** — several views, charts and widgets on one page, from one database or
from several. **Add panel** offers the database's saved views, a plain view of any
type, a chart or a widget, and then each other database by name (**Projects…**), with
its saved views and a plain view of any type. Such a panel is titled with its
database (*Projects · Board*), shows that database's own rows and properties, and keeps
what you change inside it (a sort, a filter, a column width) with that database's views.
Each panel has a width (one third to full), arrows to reorder it, ✎ to change it and ×
to remove it. A panel showing a saved view follows it by name, and says so if that view
or that database has been deleted or renamed. A dashboard cannot hold another
dashboard, its own database's or another's. In a block, a panel from another database
is `{"database": "Projects", "type": "board"}` or `{"database": "Projects", "view":
"Live"}`; a chart or a widget names its database inside its own keys, as it always did.

**The map and the network.** A map shows pins on a plain grid and contacts nobody
until you press **Show map pictures**, under a sentence naming the server. From
then on, that server receives your IP address and requests for the tiles of the
area you are looking at. It is OpenStreetMap unless you change the address (https
only) under *Settings → Maps*, where you can also turn the pictures off again. A
new server is asked about again. Your rows are never sent anywhere.

The search box above the map is separate. Its first search shows a sentence naming
the server (Nominatim, at OpenStreetMap, unless you change the address under
*Settings → Maps → Place search address*) and says that **what you type** is sent to
it, along with your IP address. Nothing is sent until you press **Search** there, and
it is asked again for a new server. Agreeing to the pictures does not agree to this, nor
the other way round. *Place search* in the same settings turns it off again. Only the
words you typed are sent: never your rows, their places or the map you were looking at. If the server you agreed to answers by sending the request on to another address, Obsidian follows it (checked in Obsidian 1.16.2), so what you typed would reach that address too. Choose a server you trust.

### Widths, wrapping, freezing and colour

**Column widths.** Drag the right edge of a column heading, or focus the edge and
use the arrow keys (`Shift` for bigger steps). Double-click it to go back to the
natural width. Widths belong to the database, so every table of it shares them.

**Wrap text** and **Freeze first column** are in a table view's **⋯** menu.
Wrapping on wraps long cells and off cuts them off with an ellipsis; a view you
have never switched looks as it always did. Freezing keeps the name column in
place while the table scrolls sideways.

**Colour rules** are in the **⋯** menu of every view that shows rows, which is all
but forms and dashboards. Each rule is a condition, a colour, and what to colour:
the whole row or one property's cell. They are tried in order, and the first match
wins for the row, and for each cell. Where the values a rule reads are not on
screen, the condition is written beside the item, or in a map pin's label, so
colour is never the only sign. A cell rule has nothing to colour in a view that
does not show that property.

In a block:

```
colors:
  - red when Due before today
  - orange Priority when Priority >= 3 and Status is not Done
```

A rule that a sentence cannot hold exactly, such as one for a property called
“When” or a value containing “and”, is written out in full instead:
`{color: red, property: When, when: {all: [{property: Team, operator: is, value: R and D}]}}`.

**Form** — questions instead of rows. A title, an optional description and one
question per property; **Submit** creates a row (with the default row template
filling what was left blank) and offers another. A send that fails keeps what was
typed. Press **Edit form** to pick the questions, their order, wording, help text
and which are required. Rollups, formulas, unique IDs, created/updated times and
buttons cannot be asked.

<details>
<summary>The underlying syntax, if you ever want to read or hand-edit it</summary>

A view is a fenced code block tagged `notion-db`. The only required line is `database:`.

````markdown
```notion-db
database: Tasks
view: board
group: status
```
````

| Key | What it does | Example |
| --- | --- | --- |
| `database` | Which database to show. Required. | `database: Tasks` |
| `view` | `table`, `board`, `gallery`, `list`, `calendar`, `timeline`, `feed`, `map`, `dashboard` or `form`. Defaults to `table`. | `view: board` |
| `title` | A heading for this view. | `title: This week` |
| `description` | Form: the text under the title. | `description: "One per bug."` |
| `questions` | Form: what to ask, in order — property names (`name` is the title), or maps with `label`, `help` and `required`. Left out, everything is asked. | `questions: [name, due]` |
| `group` | Board columns. Needs a select, status, multi-select or checkbox property. | `group: status` |
| `subgroup` | A second grouping that splits each board column. | `subgroup: priority` |
| `collapsed` | Board columns that start folded. | `collapsed: [Done]` |
| `limits` | Per-column card limits (WIP limits). | `limits: {Doing: 3}` |
| `limit_mode` | `soft` (default), `ask` or `strict` — what a limit does on a drop. | `limit_mode: ask` |
| `buckets` | Bucket a date grouping into overdue / today / this week / later. | `buckets: true` |
| `date` | Which date property the calendar or feed uses. | `date: due` |
| `start` / `end` | The properties bounding each timeline bar. | `start: begins` |
| `scale` | Timeline scale: `day`, `week` or `month`. A calendar starts on its week with `week`. | `scale: week` |
| `location` | The property holding each row's coordinates on a map. | `location: place` |
| `blocked_by` | Timeline: the relation property naming each row's blockers. | `blocked_by: blocked_by` |
| `shift` | Timeline: move blocked rows when a blocker moves later. | `shift: true` |
| `panels` | Dashboard panels, in order. Each has one of `view` (a saved view's name), `type`, `chart` or `widget` (the keys of those blocks), and optionally `database` (the name of another database, for `view` or `type`) and `width`: `third`, `half`, `wide`, `full`. | `panels: [{"type": "board", "width": "full"}]` |
| `cover` | Which property holds the card image (gallery/board). | `cover: cover` |
| `size` | Gallery card size: `small`, `medium`, `large`. | `size: large` |
| `properties` | Which properties to show, in this order. | `properties: [status, due]` |
| `hide` | Properties to hide **in this view only**. | `hide: [notes]` |
| `calculate` | Table footer calculations, per property. | `calculate: {hours: sum}` |
| `filter` | Which rows to show. See below. | `filter: [Status is not Done]` |
| `sort` | Row order. | `sort: due asc` |
| `limit` | Show at most this many rows. | `limit: 10` |
| `wrap` | Table: `true` wraps long cells, `false` cuts them off. | `wrap: true` |
| `freeze` | Table: keep the name column in place when scrolling sideways. | `freeze: true` |
| `colors` | Colour rules, first match wins: `<colour> [property] when <condition>`. Colours are those of select options. | `colors: [red when Due before today]` |

</details>

---

## 6. Getting around: the sidebar and full-page databases

Two views of a database are useful. Fifteen are a filing problem, which is why
Notion puts databases in a sidebar rather than only inside pages.

**The sidebar.** Click the database icon in the left ribbon, or run **Notion: Show
the databases sidebar**. Every database in the vault is listed with a live row
count. Click one to open it.

**Full-page databases.** A database opened from the sidebar fills a whole tab,
with no host note around it — the same views, the same toolbar, the same editing,
just not embedded in anything. Run **Notion: Open a database** to jump straight to
one.

Use inline blocks when a view belongs to a note ("this project's tasks"), and the
sidebar when the database *is* the thing you're working in.

---

## 7. Filtering and sorting

**You build a filter by clicking.** In any view's ⚙ Settings, each condition is
three controls — property, test, value — with **+ Add a condition** underneath
and an **all / any** switch on top. The tests offered follow the property's
type, so a checkbox only offers *is*, a number never offers *starts with*, and
choosing *is empty* removes the value box because there's nothing left to
compare. Sorting works the same way, and a second sort breaks ties rather than
replacing the first.

Underneath, a filter is still plain English, one per line — that's the storage
format, so anything you build can be read by hand and anything you write by hand
opens in the builder:

````markdown
```notion-db
database: Tasks
view: table
filter:
  - Status is not Done
  - Due is not empty
  - Priority >= 3
sort: due asc
```
````

Multiple filters are combined with **and** by default. For **or**, nest them under `any`:

````markdown
```notion-db
database: Tasks
filter:
  any:
    - Status is Blocked
    - Priority is Urgent
```
````

You can also write a group inline, and nest up to three levels deep:

```
filter:
  - Priority >= 3
  - (Status is Doing or Owner is me)
```

Brackets are the one thing the click-built rows can't express, so a nested
filter hands over to a text box rather than being silently flattened.

**Operators you can use:**

`is` · `is not` · `contains` · `does not contain` · `starts with` · `ends with` ·
`is empty` · `is not empty` · `before` · `after` · `on or before` · `on or after` ·
`>` · `>=` · `<` · `<=` · `=` · `!=`

**Two useful tricks:**

- `Due before today` — the word `today` works anywhere a date does, and re-evaluates
  every time the view renders.
- `Name contains report` — `Name` refers to the note's title, not a frontmatter key.

**Sorting:** `sort: due asc`, `sort: -priority` (the minus means descending), or a list
for tie-breaking. Write the direction out when a property's own name starts with a dash:
`sort: -Cost asc`.

A list for tie-breaking:

```
sort:
  - priority desc
  - due asc
```

---

## 8. Property types, relations and rollups

| Type | Stored as | Editing |
| --- | --- | --- |
| `text` | a string | click to type |
| `number` | a number | click to type; formats as plain, percent or currency |
| `select` | a string | click for a menu of options |
| `status` | a string | like select, but options are bucketed into To-do / In progress / Done |
| `multiselect` | a list | click to tick several |
| `date` | `YYYY-MM-DD` | click for a date picker |
| `checkbox` | `true` / `false` | click the box |
| `url` / `email` / `phone` | a string | rendered clickable, pencil icon to edit |
| `person` | a list of names | click to tick several |
| `files` | a path or URL | used as the cover image in gallery and board |
| `relation` | a list of note titles | click to link rows in another database |
| `rollup` | computed | read-only, see below |
| `formula` | computed | read-only, see below |
| `uniqueid` | a number, with an optional prefix | assigned once, never reused |
| `created` / `updated` | from the file itself | read-only |
| `button` | nothing | click to run its actions, see below |

### Relations and rollups

This is the pair that makes a set of databases behave like one system, and it's
worth setting up once slowly so you see how the two halves fit.

A **relation** links a row to rows in another database. A **rollup** reaches
through that link and does maths on what it finds. Relations alone just give you
clickable links; rollups are what turn them into numbers.

**Worked example — Projects that total up their Tasks.**

Say you have a `Tasks` database with an `Hours` number property and a `Done`
checkbox, and a `Projects` database. You want each project to show its total
hours and how far along it is.

**Step 1 — add the relation.** Open a view of `Projects`, click **Properties →
New property…**. Name it `Tasks`, set the type to **Relation**, and choose
`Tasks` as the related database. Save.

You now have a Tasks cell on every project. Click one and tick the tasks that
belong to that project. Behind the scenes this writes a plain list of note
titles into the project's frontmatter:

```yaml
tasks:
  - Design the homepage
  - Build the homepage
```

If two notes in the related database have the same title, the picker shows their
folders and the link is stored with its folder, so it always means one note:

```yaml
tasks:
  - "[[Tasks/Website/Build the homepage]]"
```

One exception: a folder with `#`, `|`, `^`, `[` or `]` in its name cannot be part
of an Obsidian link, so a shared title in there is stored as a plain title and
may mean either note. Rename the folder or the note to tell them apart.

**Two-way relations.** Set **Mirror it back as** on a relation and linking a row
also links back from the other side; unlinking removes it again. This happens
when you make the change through Notion Suite. If you edit the frontmatter by
hand, or another plugin or script does, the other side is not updated: change it
there too, or make the link in the relation picker instead. Scripts can use
[the plugin's own interface](#for-other-plugins-and-scripts).

**Step 2 — add the rollup.** **Properties → New property…** again. Name it
`Total hours`, type **Rollup**. Now three dropdowns appear, and they read as a
sentence:

- **Relation** → `Tasks` — *which link to follow*
- **Property** → `Hours` — *what to grab off each related row*
- **Calculate** → `Sum` — *how to squash those into one number*

Save. Every project now shows the total hours of its tasks, and it updates the
moment you change an hour count on any task.

**Step 3 — try a different calculation.** Add another rollup called `Progress`,
same relation, property `Done`, calculate **Percent checked**. That's a live
completion percentage per project, computed from the task notes themselves.

### Buttons

A **Button** property is a label and a list of actions that run on its row:

- **Set a property**: a fixed value, today or now, flip a checkbox, or add to a number.
- **Create a row**, here or in another database, optionally linked back to this one.
- **Open the row**, or **open a link** (`https`, `http`, `obsidian` or `mailto` only).

Set it up in the property dialog. The actions run in order, through the same write
path as editing a cell, so relations and rules follow. If one fails, the rest do
not run and you are told what already had. Turn on **Ask before changing more than
this row** to confirm buttons that create rows or write to linked notes.

A button holds no value: nothing is written to the note, and it cannot be filtered,
sorted, grouped, rolled up or exported. It cannot run code or commands.

### What you can calculate

| Group | Functions |
| --- | --- |
| Show | `Show original` — lists the values rather than reducing them |
| Count | `Count all` (related rows), `Count values`, `Count unique values`, `Count empty`, `Count not empty`, `Percent empty`, `Percent not empty` |
| Numbers | `Sum`, `Average`, `Median`, `Min`, `Max`, `Range` |
| Dates | `Earliest date`, `Latest date`, `Date range (days)` |
| Checkboxes | `Checked`, `Unchecked`, `Percent checked`, `Percent unchecked` |

The same list powers **table footer calculations** — click a column header and pick
one to get a total under the column.

Two distinctions that trip people up:

- **`Count all` vs `Count values`** — `Count all` counts related *rows*. `Count
  values` counts the *values gathered*, which is larger when the property you're
  rolling up is a multi-select. Rolling up a `Tags` multi-select across 3 rows
  that carry 7 tags between them gives `Count all: 3`, `Count values: 7`.
- **Empty rows still count.** `Percent checked` divides by every gathered value,
  including unset ones, so a task with no `Done` value drags the percentage down
  rather than being ignored.

### Things worth knowing

- **Rollups are read-only.** They're computed when a view renders and never
  written to your notes, so nothing is duplicated and nothing can drift.
- **Rollups can feed formulas.** Rollups resolve first, so a formula like
  `{Total hours} * {Rate}` works and gives you a live project cost.
- **You can roll up a rollup.** The far side's rollups resolve before this one
  reads them.
- **Circular rollups won't hang.** If Projects rolls up Tasks and Tasks rolls
  back up into Projects, that has no stable answer — every value depends on
  itself. Rather than spinning forever, resolution stops after one level and
  those results aren't cached. You'll get a number, but treat it as approximate;
  it's better to avoid the loop.
- **Matching is by note title**, case-insensitive, and `[[Wikilinks]]`,
  `[[Links|with aliases]]` and bare text all work. If two notes in the target
  database share a title, the first one found wins.

### Formulas

Reference other properties in `{braces}` and use `+ - * / ( )`:

```
{Current} / {Target}
({Revenue} - {Cost}) / {Revenue}
{Hours} * 85
```

`{Name}` is the note's title, unless the database has a property of that name.

There's a good deal more than arithmetic:

| Group | Functions |
| --- | --- |
| Logic | `if(test, then, else)`, `ifs(test, result, test, result, …, fallback)`, `switch(value, case, result, …, fallback)`, `empty(x)`, `notEmpty(x)` |
| Numbers | `round(x)`, `round(x, places)`, `floor`, `ceil`, `abs`, `sign`, `min`, `max`, `sum`, `mean` (or `average`), `median`, `pow`, `sqrt`, `cbrt`, `mod`, `exp`, `ln`, `log10`, `log2`, `pi()`, `e()`, `toNumber` |
| Text | `length`, `lower`, `upper`, `trim`, `slice`, `contains`, `concat`, `replace`, `replaceAll`, `repeat`, `format` |
| Lists | `join(list, separator)`, `split(text, separator)`, `first`, `last`, `at(list, position)`, `reverse`, `sort`, `unique` |
| Dates | `today()`, `now()`, `dateAdd`, `dateSubtract`, `dateBetween`, `formatDate`, `year`, `month`, `date`, `day`, `hour`, `minute`, `timestamp`, `fromTimestamp` |
| Bindings | `let name = …;`, `const name = …;`, so a long formula can name its parts |

```
if({Done}, "✓", if(dateBetween({Due}, today(), "days") < 0, "Overdue", "On track"))
let rate = 85; {Hours} * rate
formatDate({Due}, "ddd")
switch({Status}, "Todo", "⚪", "Doing", "🟡", "Done", "🟢", "?")
ifs({Score} >= 90, "A", {Score} >= 70, "B", "C")
round({Cost} / {Hours}, 2)
join(sort(unique({Tags})), " · ")
```

A few things to know:

- **`let` and `const` come first**, each ending in a semicolon, and each can use the ones
  before it. A name is case-sensitive and cannot be `true`, `false`, `and`, `or`, `not`,
  `let` or `const`. Notion's `let(name, value, …)` form is not supported.
- **`switch` and `ifs` only work out the branch they take**, so a branch that would fail
  is harmless when it is not chosen. Without a fallback, no match gives an empty cell.
- **Lists** come from multi-select properties and from `split`. `sum`, `mean`, `median`,
  `min` and `max` take a list as well as plain numbers, and skip empty values.
- **`date` is the day of the month and `day` is the day of the week**, Monday as 1 and
  Sunday as 7, as in Notion. `month` counts January as 1.
- **`round(x, places)` rounds half up**, so `round(1.005, 2)` is `1.01`; a negative
  `places` rounds to tens, hundreds and so on. A half goes to the higher number, so
  `round(-2.5)` is `-2`. A formula's answer shows four decimals, or as many as the
  largest `places` given to a `round` in it.
- **A formula has limits**, so a cell cannot run away: no text
  longer than 100,000 characters, no list longer than 100,000 items, and about two million
  characters and items in all passed to its functions, counted for each row on its
  own. Past any of them the cell is empty.

`replaceAll` takes a literal string, **not** a regular expression — `replaceAll(s, ".", "-")`
replaces full stops, not every character. Notion's version takes a regex; this one
deliberately doesn't, so your own text is never accidentally a pattern.

What it cannot do is run code. There's no `eval` anywhere near it — it's a hand-written
tokenizer and parser, which is why it's safe to evaluate automatically on every render.
Checkboxes count as `1` and `0`, a reference to a property that doesn't exist counts as
`0`, and division by zero gives an empty cell rather than an error.

---

## 9. Sub-items, unique IDs, bulk editing and repeats

### Sub-items

A row can be nested under another row. Add a property to hold the parent's title (**Properties → New property…**,
type **Text** or **Relation**), and turn on **Use as the parent link** in that
same dialog. Rows that name a parent appear indented underneath it, with a
twisty to fold them away.

Because the link is an ordinary property holding a title, the hierarchy is
visible and editable in the note itself — not hidden in plugin state.

Deleting a parent asks what to do with anything nested under it: take them too,
or leave them (they become top-level rows). Dismissing that dialog cancels the
delete outright.

### Unique IDs

Add a property of type **Unique ID** and every row gets a number that is assigned
once and never reused, optionally with a prefix — `TASK-1`, `TASK-2`. Deleting a
row does not free its number, which is the point: an ID you can quote in a
conversation has to keep meaning the same thing.

Already have rows? Run **Notion: Assign unique IDs to existing rows**.

### Bulk editing

Tick the box beside several rows in a table and a bar appears. It sets one
property across every ticked row at once — the fastest way to re-triage a
backlog. Deleting from that bar asks first, and tells you how many sub-items
are about to be orphaned so you can take them too.

### Undo

The button **Undo** appears above a table once something in it has been edited, and
Ctrl/Cmd+Z does the same when the table has been clicked and no box is being typed
in. The command **Notion: Undo the last edit made in a database view** takes back the
latest edit in any database. It covers editing a cell, renaming a row from the table,
and setting a property on several ticked rows (those are undone together).

- It goes back through the last 50 edits, newest first, and ends when Obsidian closes.
- A value is put back only if it still holds what the edit wrote. If it was changed
  since, in the note or by a later edit, it is left alone and you are told.
- What an automation did in answer to the edit stays, and so does the next row of a
  repeating row that was ticked off, which is why that edit is not offered for undo.
- A cell edited on a board or gallery card goes on the same list. Deleting rows, and
  moving a card or a calendar entry by dragging, are not covered.

### Rules: when this changes, do that

Open the **⋯** menu of a database view and choose **When this changes, do that…**.
A rule reads as a sentence: *when* Status *becomes* Done, *set* Completed *to*
today. It fires on a **change**, not on a state, so picking Done on a row that already
says Done does nothing, and a completion date is stamped once.

Two things make a rule do more:

- **+ Only if…** adds a condition: *only if* Priority *is* High, or *is not* High, or *is*
  empty. A rule may have several, and **all** of them must be true, as the row is after
  the edit. For a list, such as a multi-select, one item matching is enough. A condition
  that cannot be read (one typed into the settings file by hand and not shaped right)
  stops the rule rather than letting it write on a guess.
- **+ Also set…** adds another property for the same rule to write: *also set* Archived
  *to* checked. The properties are written in the order the lines are, after the first.

A rule never sets off another rule, so there are no chains and no loops, and it never
writes a property that is worked out (a formula, a rollup, created or edited time, a
unique ID). What a rule writes is not offered for undo; see [Undo](#undo).

In the settings file the same rule looks like this, and one written before conditions
existed keeps working:

```json
{ "when": "status", "becomes": "Done", "set": "completed", "to": "today",
  "only": [{ "property": "priority", "is": "High" }],
  "also": [{ "set": "archived", "to": "true" }] }
```

### Duplicating a row

Right-click a row and choose **Duplicate**. The copy sits beside the original with
the next free name, the same properties and page content, and its own unique ID.
Two-way relations are updated to name it. Sub-items stay with the original, since
a row has one parent.

### Row templates

Right-click a row and choose **Save as template** to start new rows with the same
values. The chevron beside **New** picks a template for one row.

Under **Manage templates…** (or **Row templates…** on the database in the sidebar),
**Make default** makes a template the one every **New** starts from: the button, a
board column, a calendar day, the *Add item* command, and the Board view in a
Base. What the place implies — that column, that day — wins over the template.
**Blank** stays in the chevron menu. Deleting the default template clears the mark.

A database's `defaultTemplate` setting (plain frontmatter in the plugin's data) is
a different thing and still applies to every new row, blank or not, underneath
whatever the row template sets.

### Repeating rows

"Water the plants, every Tuesday" is a task you want back the moment you've done
it. Set it up from a database's context menu → **Repeating rows…**: which text
property holds the rule, which date moves, and which checkbox ticking off means
done.

Ticking the row off creates the next one, copied from the one you finished, with
the tick cleared and the date moved on. Nothing appears until you finish the last
one — so a fortnight away doesn't leave you fourteen identical rows.

Rules are written the way you'd say them: `daily` · `weekly` · `fortnightly` ·
`monthly` · `quarterly` · `yearly` · `every 3 days` · `every other week` ·
`every Tuesday` · `weekdays`. Anything it can't read is ignored, so a text
property holding ordinary prose never starts creating rows.

### Reminders

A date property can remind you. Edit the property and choose **Reminder**: at the
time, or some minutes, hours or days before. That is the default for every row.
The bell beside a date in a row's note (or the command **Set a reminder for this
row**) gives one row its own, or switches it off, and sets a time of day on the
date. Both are kept in the note, in plain words:

```yaml
due: 2026-03-14T15:30
due_reminder: 2 days before   # or: at time, 30 minutes before, off
```

A property of your own cannot use that key. If one already does, the row's reminder
is refused, not written over it.

A date without a time reminds at **Time of day** from the settings (09:00). A
reminder is a notice with **Open** and **Snooze**, plus a system notification if
you turn that on. Several at once, including those missed while Obsidian was
closed, come as one notice. Each fires once per row and date; change the date and
it is armed again. Rows with a status in the Complete stage, or with the repeat
checkbox ticked, stay quiet. Reminders more than 30 days old are not popped up.

**Show upcoming reminders** lists what is overdue and what comes due in the next
seven days.

**Nothing can fire while Obsidian is closed**, and phones suspend it in the
background: there the notice appears when you next open the app. What has already
been shown is remembered on each device separately, so a second device shows it
once too.

---

## 10. Boards in depth

Boards are where most of Notion's day-to-day feel lives, so they carry the most
options. All of them are in the ⚙ Settings dialog.

- **Sub-grouping.** Split every column by a second property, so a Status board
  reads Priority-first inside each column.
- **Collapsible columns.** Fold a column you aren't working in. The state is
  saved into the block, so it stays folded.
- **WIP limits.** Give a column a card limit. What a limit *means* is yours to
  choose: `soft` colours the count and lets the drop through (the default — a
  limit is a signal, not a rule), `ask` confirms first, `strict` refuses.
- **Manual ordering.** Drag a card within its column to reorder it. The first
  time you do, the plugin offers to store positions in a hidden property; say no
  and it won't ask again that session.
- **Date buckets.** Group by a date property and the columns become **Overdue /
  Today / This week / Later** rather than one column per date.

---

## 11. Charts

This is the piece Notion charges for.

**You never have to write any of this by hand.** Type `/chart`, and you get a
dialog of dropdowns with a **live preview** — the chart redraws as you change
each setting, so you pick by looking rather than by remembering.

Once a chart is in your note, hover it and click **⚙ Edit chart** to change it.
Same dialog, pre-filled with what that chart currently does.

<details>
<summary>The underlying syntax, if you ever want to read or hand-edit it</summary>

Behind the scenes a chart is a code block. You can edit it directly if you
prefer, but the dialog writes every one of these keys for you.

````markdown
```notion-chart
database: Tasks
chart: donut
group: status
aggregate: count
title: Where my tasks are
```
````

| Key | What it does |
| --- | --- |
| `database` | Which database. Required. |
| `group` | The property whose values become bars or slices. Required. |
| `chart` | `column`, `bar`, `line`, `area`, `pie`, `donut`, `scatter`. Default `column`. |
| `aggregate` | `count`, `sum`, `average`, `median`, `min`, `max`, `count_unique`, `percent_checked`. |
| `value` | Which numeric property to aggregate. Not needed for `count`. A rollup counts as numeric here. |
| `series` | Split into multiple coloured series by a second property. |
| `stacked` | `true` to stack the series instead of placing them side by side. |
| `filter` | Same syntax as a view's filter. |
| `sort` | `value_desc` (default), `value`, `label` or `none`. |
| `limit` | Only chart the top N groups. |
| `height` | Chart height in pixels. Default 340. |
| `legend` / `values` | `false` to hide the legend or the data labels. |

</details>

**Some charts worth stealing** — paste these, or build them in the dialog:

Spending by category this year:

````markdown
```notion-chart
database: Expenses
chart: bar
group: category
value: amount
aggregate: sum
filter: [Date after 2026-01-01]
sort: value_desc
title: Where the money went
```
````

Tasks completed per month, split by priority:

````markdown
```notion-chart
database: Tasks
chart: column
group: due
series: priority
aggregate: count
stacked: true
filter: [Done is true]
```
````

Habit consistency:

````markdown
```notion-chart
database: Habit log
chart: line
group: date
value: completed
aggregate: percent_checked
sort: label
```
````

Charts re-draw whenever the underlying notes change, take their colours from your
Obsidian theme, and are drawn as plain SVG — no chart library, nothing loaded from the
internet. Hover any bar or slice for exact numbers.

Grouping by a date buckets into months automatically, since a chart with one bar per day
is unreadable.

---

## 12. Widgets

A chart answers "how is this distributed?". A widget answers "what's the one
number?" — the small, glanceable things a Notion dashboard is made of. Type
`/widget` and pick a kind.

| Kind | Shows |
| --- | --- |
| `metric` | A single figure: a count, a sum, an average, a percentage |
| `progress` | A bar: how much of a filtered set is done |
| `countdown` | Days until the next date in a property |
| `list` | The top few rows, as links |
| `button` | A button that adds a row with values already filled in |

````markdown
```notion-widget
kind: metric
database: Tasks
aggregate: count
filter: [Status is not Done]
label: Still open
```
````

Every kind takes `database`, `filter` and `label`; `metric` adds `aggregate`,
`value`, `prefix` and `suffix`; `progress` adds a `total` filter to divide by;
`countdown` takes a `date` property or a literal `target`; `list` takes a `limit`.

---

## 12b. Properties on the page, saved views, and getting your data out

### Properties on the page

Click a row and it opens beside the view. At the top of that note you now get the
same property controls the view has — a select opens its menu, a date opens a
picker, a relation opens its searchable list — instead of leaving you editing raw
frontmatter. Nothing is written into the note's body; the panel edits the
frontmatter that was already there.

A note belongs to the most specific database whose folder contains it, so with
both `Work` and `Work/Tasks` defined, a note in `Work/Tasks` is a task.

Turn it off under *Properties on the page*.

### Saved views

A view is a block of settings — a filter, a sort, which properties, which type —
and rebuilding "this week's work" every time is what saved views exist to stop.
From any view's **⋯** menu pick **Save this view…**, give it a name, and it
appears under its database in the sidebar. Clicking it opens a full page with the
filter and sort intact. Right-click to forget it.

### Row icons

A note that sets `icon:` in its frontmatter already gets a page banner from it.
That emoji now travels with the row: beside its title in a table and a list, on
its card in a board, and as a gallery card's cover when there's no image.

### CSV export

From a view's **⋯** menu, **Export to CSV** writes what that view is showing —
filter and sort included — to a file beside the note. From the sidebar's
right-click menu it exports the whole database. Values are written as they
display, so a rollup exports its number. A date is written as the note holds it,
such as `2026-03-14`, with its time of day if it has one.
Where that would lose something (a number with more than two decimals, a list
item containing a comma) the full value is written instead.

### CSV import

Run **Notion: Import a CSV file**, or choose **Import CSV…** from a view's **⋯**
menu or a database's right-click menu. Pick the file and where it goes (a new or
an existing database), then check the title column and what each other column
becomes. The first rows are previewed. A progress line counts the rows and
**Stop** ends early, keeping what was already made.

- Comma, semicolon and tab-separated files are recognised, in UTF-8, UTF-16 or
  the older Windows encoding.
- Notion's dates, date ranges (into a second property), Yes/No boxes,
  comma-separated multi-selects and `Name (https://www.notion.so/…)` relations are read.
- No existing note is written over. Two rows with one title both arrive, the
  second with a number after its name. A new database needs a folder without notes.
- Each property takes one column. Rows with nothing in them are skipped.
- A unique ID that is taken or not a number is replaced, and counted.
- A value that does not fit its column's type is kept as text and counted.
- Times are kept as text unless you choose **Date**, and time zones are dropped.
- A number column shows its **decimal mark**, with the first cell that depends on it
  and what that cell will become (`1,250` is 1250 with a decimal point and 1.25 with
  a decimal comma). It is guessed from the cells that can only be read one way;
  change it if the guess is wrong.
- A date like `03/04/2026` follows the column's other dates, or your system's
  day/month order if they do not settle it. `14.03.2026` is always day first.

---

## 13. Page furniture: icons, covers, contents, breadcrumbs, columns

### Icons and covers

Run **Notion: Set this note's icon and cover** (or `/cover`). Pick an emoji and a
cover image, and they appear above the note's title the way a Notion page header
does. Both are stored in the note's own frontmatter.

Turn the whole feature off, or change the cover height, in Settings.

### Table of contents and breadcrumbs

````markdown
```notion-toc
```
````

Builds a live list of the note's headings. `notion-breadcrumb` does the same for
the note's folder path, as clickable links.

### Toggle headings

A heading that folds the section underneath it — `/toggle heading 1`. Notion's
single most-used organising device, and markdown has no equivalent.

### Columns

Markdown has no side-by-side syntax, so this adds one. Separate the columns with a line
containing `===`:

````markdown
```notion-columns
### Today
- [ ] Ship the thing

===

### This week
- [ ] Plan the next thing
```
````

Each column is rendered as normal markdown, so links, embeds and even database views
work inside one. Columns collapse to a single stack on narrow screens.

### Synced blocks

The same text in several notes, editable from any of them. Select some text (or
just stand in a paragraph) and run **Turn selection into a synced block**, or type
`/synced`. The text moves into its own note in `Synced blocks/`, and an ordinary
embed takes its place:

```markdown
![[Synced blocks/Opening hours]]
```

So the text is stored once and still reads correctly without the plugin. Put it
elsewhere with **Insert a synced copy** (`/synced copy`), or copy that line.

Each copy carries a bar saying it is synced and where the original is, with:

- **Edit** — change the original from here. If it changed somewhere else while you
  were typing, nothing is written over it: you keep your text, see the new one,
  and decide. Or skip the button: **double-click the text** of a copy and start
  typing, with the cursor at the end. **Ctrl/Cmd+Enter** saves, and **Escape** closes
  the editor if you have typed nothing; it never throws text away. A double-click on
  a link, a tick box or the bar does what it always did.
- **Unsync** — replace this copy with ordinary text. The original and other copies
  stay. With several copies in one note, click the line of one and run **Unsync
  the synced block on this line**.

The note is marked `notion-synced: true`, so you may rename or move it (let
Obsidian update links when it asks). If it is deleted, its copies say so and are
left as they are. Unsyncing every copy does not delete it.

---

## 14. Coming from Notion

**Export from Notion** as Markdown & CSV. You'll get a folder per database, with one
`.md` file per row and the properties already in frontmatter — exactly the shape this
plugin expects.

**Import it:** Settings → Notion Suite → **Import folder**. Point it at the
exported folder. It reads every note's frontmatter, guesses a property type for each key
it finds, and collects the distinct values of select properties into options.

Have only the CSV? **Notion: Import a CSV file** makes a database from it; see
[CSV import](#csv-import). Page content is only in the Markdown files.

Then drop a view block into any note and you're running.

**What carries over well:** properties, select options, dates, checkboxes, relations by
title, sub-items, page content, and nested pages.

**What differs, honestly:**

- **Formulas** cover logic, text, numbers and dates — `if`, `switch`, `dateBetween`,
  `formatDate` and the rest — but not Notion's full library, and `replaceAll` is
  literal rather than a regex. See [Formulas](#formulas).
- **Permissions, comments and sharing** are Notion-server features with no local
  equivalent.
- **The calendar** shows a month or a week, but not a single day with hours, and an
  entry has one date: a range runs on the timeline.
- **Created by** and **Last edited by** have no equivalent, as a vault has one owner.
- **The block-level drag handle** isn't reproduced; Obsidian's editor is text-first.
- **Synced blocks** live in a note of their own, and a copy is edited by
  double-clicking it, which opens a small editor, rather than by typing in the page's
  own text.

Everything else in this README works today.

---

## 15. What this plugin touches

Worth stating plainly, since the community directory publishes a behaviour
report for every listed plugin:

- **Your vault files.** It creates and edits notes in your database folders, and
  writes property values into their frontmatter. That is the entire point of it.
- **The network: only if you ask.** No telemetry, no accounts, no remote calls.
  Charts are drawn locally as SVG, with no charting library, and nothing is
  loaded from a CDN. There are three exceptions, all **off until you say so**.
  - **Pictures with a web address**, common in Notion exports, have to be fetched
    from their server to be shown, telling it your IP address and when you looked.
    One setting, *Load covers from the web*, decides for page covers, for the
    covers of board and gallery cards, and for pictures, video and frames in the
    notes a feed shows. While it is off, covers are left out and a feed shows links
    or the HTML as text; a note embedded in a post becomes a link if it holds
    something of the kind. Pictures stored in your vault always work and never touch
    the network.
  - **A map** can load map pictures from a tile server (OpenStreetMap by default),
    which then learns your IP address and which area you look at. It asks on the map
    itself first.
  - **A place search** on a map sends the words you typed to a search server
    (Nominatim, at OpenStreetMap, by default), which then learns your IP address and
    what you looked for. It asks on the map before the first search, separately from
    the pictures, and nothing is sent when you only move the map.

  None of these changes what Obsidian and other plugins do: a note you open loads its own
  web pictures as it always has, and a block that something else draws inside a feed
  post, such as Mermaid or Dataview, follows that thing's rules.
- **Your clipboard: never.** Nothing is read from or written to it.
- **Code execution: never.** The formula engine is a hand-written parser, not
  `eval` — a build-failing test enforces that, and two more fail the build if a
  network call, or a picture that does not ask the setting first, appears in the
  source.

You do not have to take that on trust. The directory's review reports no
suspicious network patterns, no obfuscation, and reproduces the released
`main.js` byte-for-byte from this repository — so the code you can read here is
provably the code you are running.

---

## 16. Settings and commands

### Settings

- **Slash command menu** — turn the `/` menu on or off.
- **Trigger character** — use something other than `/`.
- **Page icons and covers** — show them above the note title, and set the cover height.
- **Properties on the page** — a row's properties, editable at the top of its note.
- **Load covers from the web** — page covers, card covers and pictures in feed posts;
  off by default; see [What this plugin touches](#15-what-this-plugin-touches).
- **Notion typography** — Notion-like heading sizes, line spacing and callout styling.
- **Default folder** — where new databases get created. Default `Databases`.
- **Show the databases sidebar on startup**.
- **Time of day** — when a date with no time reminds you.
- **System notifications** — also raise reminders outside Obsidian's window.
- **Open rows beside the view** — the side peek. Turn it off to open rows in place.
- **Compact rows** — tighter rows in table and list views.
- **Database emoji** — turn off to hide the emoji next to database names. Icons on
  your own notes stay.
- **Name above a view** — turn off to hide the name and row count above a view
  placed in a note.
- **Set up Notion Suite…** — opens the setup window from your first day again.
- **Import an existing folder** — turn any folder of notes into a database.
- **Your databases** — copy a view block for any database, or remove a database
  definition. Removing only forgets the schema; **your notes are never deleted**.

### Commands

Bind any of these to a key in Settings → Hotkeys.

| Command | What it does |
| --- | --- |
| Set up… | The setup window: databases, look and start page |
| Set up an example database and page | The quick setup, without the window |
| Show the databases sidebar | Opens the sidebar |
| Open a database | Jumps to a full-page database |
| New database | The create dialog |
| Insert database view | A view block in the current note |
| Insert chart from database | A chart block |
| Add item to a database | A new row, without leaving the note |
| Add a property to a database | The property dialog |
| Turn a folder into a database | Import |
| Set this note's icon and cover | The page header dialog |
| Toggle the checkbox property on the active row | Tick a to-do from inside the note |
| Assign unique IDs to existing rows | Backfills a Unique ID property |
| Toggle the slash menu | On/off without opening settings |
| Undo the last edit made in a database view | Takes back a cell, a title or a bulk edit |
| Refresh all database views | When something looks stale |
| Show upcoming reminders | Overdue, and due in the next seven days |
| Set a reminder for this row | Time of day and reminder for the open row |
| Turn selection into a synced block | Text that can be shown and edited in several notes |
| Insert a synced copy | Another copy of one |
| Unsync the synced block on this line | That copy becomes ordinary text |

### For other plugins and scripts

Notes are ordinary Markdown, so anything may read them. To *change* a property,
go through the plugin, and two-way relations stay in step and automations run:

```js
const suite = app.plugins.plugins["notion-suite"]?.api;

suite.databases();
// [{ id, name, folder, properties: [{ id, name, type }] }]

await suite.set("Tasks/Write the spec.md", "Project", ["[[Projects/B/Launch]]"]);
await suite.set("Tasks/Write the spec.md", "Status", "Done");
await suite.set("Tasks/Write the spec.md", "Status", null); // clears it
```

- The property can be given by name or by id. A relation takes a list of links or
  titles and replaces what was there. Use a link with its folder when two notes
  share a title.
- `set` takes what the property holds: a number, `true` or `false`, a date such as
  `"2026-03-14"`, text, or a list of texts for multi-select, person, files and
  relation. A select option that is new is added, and ticking off a repeating row
  creates the next one, as in the table.
- It throws an error, and changes nothing, if the value is of another kind, the note
  is not in a database, the property does not exist, or it is one you cannot edit in
  the table either (a formula, a rollup, created, updated or a unique ID).
- `version` is `1`, and goes up only if something here changes in a way that would
  break a script.

---

## 17. Troubleshooting

**"No database called X"** — the name in `database:` must match the database name in
settings, not the folder name. Settings → Notion Suite lists them, and each has a
"Copy view block" button that gets it right for you.

**The block shows as raw text** — you're in edit mode. Press `Cmd/Ctrl+E`, or click
outside the block; Obsidian renders code blocks in reading mode and in live preview when
the cursor is elsewhere.

**A board says it needs a group property** — boards group by a `select`, `status`,
`multiselect` or `checkbox` property. Add one, then set `group: <property>`.

**A property isn't showing** — check the `id` matches the frontmatter key exactly
(case-sensitive). The key in the note is what's read; the property's `name` is only a
label.

**Changes not appearing** — run the command **Notion: Refresh all database views**.
Views normally update themselves when files change.

**Edits aren't saving** — the note is probably open in another pane with unsaved changes.
Close the duplicate pane.

**It's not in Browse** — Obsidian caches the plugin list. Close and reopen the
Browse dialog, or restart Obsidian.

---

## 18. Developing

```bash
npm install
npm run dev        # rebuild on save
npm run build      # typecheck, then a production bundle
npm test           # the full test suite
npm run test:live  # the plugin in a real Obsidian, on a throwaway vault (needs Obsidian)
npm run lint       # eslint, including eslint-plugin-obsidianmd
npm run typecheck  # types only
```

For live development, symlink the project folder into
`<vault>/.obsidian/plugins/notion-suite` so `npm run dev` rebuilds straight into
your vault. The [Hot Reload plugin](https://github.com/pjeby/hot-reload) will then pick
up each rebuild without restarting Obsidian.

**Before you change anything, read [CONTRIBUTING.md](CONTRIBUTING.md).** It is not
style advice: every rule in it exists because the same bug shipped more than once,
and each is backed by a check that fails the build.

### How the code is laid out

```
src/
  main.ts            plugin entry: code blocks, commands, settings, lifecycle
  types.ts           the data model
  settings.ts        settings tab
  db/
    store.ts         schemas; folder-of-notes <-> rows; all frontmatter writes
    query.ts         filtering, sorting, grouping, date buckets
    value.ts         property coercion, formatting, comparison
    formula.ts       the formula language: tokenizer, parser, evaluator
    rollup.ts        gathering related values and collapsing them
    resolve.ts       rollup/formula resolution, with cycle protection
    undo.ts          the list of edits that can be taken back
    calculate.ts     table footer calculations
    tree.ts          sub-items: building and walking the hierarchy
    order.ts         manual ordering positions
    recur.ts         repeating rows
    currency.ts      money values and currency formatting
    csv.ts           CSV export
    dependencies.ts  "Blocked by": conflicts and shifting dates
    csvParse.ts      reading CSV files and the values in them
    csvImport.ts     guessing column types and writing imported rows
    button.ts        what a button property may do
  views/
    renderer.ts      toolbar, search, dispatch to a view
    context.ts       shared view context: guarded writes, opening a row
    viewState.ts     per-view state that has to survive a re-render
    table.ts board.ts gallery.ts list.ts calendar.ts timeline.ts feed.ts
    map.ts           the map view and its consent
    dashboard.ts     the dashboard view and its panels
    timelineEdit.ts  dragging timeline bars, dependency arrows
    viewSetting.ts   settings chosen inside a view, and per-render cleanup
    cells.ts         the editable cell widgets
    form.ts button.ts   the form view and button cells
    config.ts        parses ```notion-db and ```notion-chart blocks
    blockEdit.ts     writing settings back into a note's code block
    sidebar.ts       the databases sidebar
    databaseView.ts  full-page databases
    pageBlocks.ts    table of contents and breadcrumbs
    columns.ts       the ```notion-columns block
  charts/
    aggregate.ts     rows -> chart data
    svg.ts           chart data -> inline SVG
  widgets/
    widget.ts        parsing ```notion-widget blocks
    render.ts        drawing them
  slash/
    commands.ts      the command catalogue and its matching
    suggest.ts       the / menu itself
  ui/
    modals.ts        create database, insert view, insert chart, import folder
    propertyModal.ts create/edit/delete a property, including rollups
    confirmModal.ts  confirm() and choose() dialogs
    widgetPanelModal.ts a dashboard's widget settings
    bulkModal.ts     setting one property across many rows
    filterBuilder.ts click-to-build filters and sorts
    propertyPanel.ts a row's properties at the top of its own note
    relationModal.ts picking which rows a relation points at
    recurrenceModal.ts  setting up repeating rows
    saveViewModal.ts naming a view so it can be reopened
    templateModal.ts saving a row as a reusable template
    pageStyleModal.ts   page icon/cover starting points
    pageBanner.ts    page icons and covers
    templates.ts     the nine starter databases
    setupModal.ts    the setup window
    starter.ts       carrying out a setup, and the start page
  utils/
    async.ts         fire-and-forget work that reports its failures
    dates.ts         ISO YYYY-MM-DD date helpers
    dom.ts           element factory over Obsidian's createEl
    geo.ts           reading coordinates; map projection
    text.ts          turning unknown values into display text
```

### Tests

```
tests/
  logic.test.ts      query, chart, config and value engines
  rollup.test.ts     rollup aggregation, relation matching, cycle safety
  formula.test.ts    the formula language
  widget.test.ts     widget parsing and rendering
  roundtrip.test.ts  anything rendered to text and read back must survive it
  guards.test.ts     build-failing checks for mistakes this repo has made
  view.test.ts       views rendered into a real DOM and driven like a user
  interact.test.ts   dialogs, panes and drag-and-drop
  filterBuilder.test.ts  building filters by clicking
  propertyPanel.test.ts  properties at the top of a row's note
  relation.test.ts   the relation picker
  rename.test.ts     renaming a row and everything pointing at it
  recur.test.ts      repeating rows
  currency.test.ts   money
  csv.test.ts        CSV export
  guardgaps.test.ts  regression checks for fixes nothing else watched
  run.mjs            bundles the suite and runs it once per time zone (UTC, New York, Berlin)
  dom.ts             a DOM plus Obsidian's element helpers
  obsidian-stub.ts   a stand-in for the Obsidian API
  setup.test.ts      the setup window: what it makes, and what it leaves alone
```

`tests/dom.ts` gives the suite a real document and the helper methods Obsidian
adds to `HTMLElement`, so the plugin's actual renderers run in CI: a test can
type into the search box, press "next month", drop a card or dismiss a dialog and
then check what the user would be looking at. Every one of those tests was
written by reintroducing the original bug and watching it fail.

The harness is a *model* of Obsidian, though, and a wrong model passes its own
tests. What turns on Obsidian's real semantics — a real drag gesture, when a
post-processor re-runs — plus anything visual stays in
[docs/SMOKE.md](docs/SMOKE.md), which is the short manual checklist to walk
before a release that touches views or panes.

### Releasing

Publishing is driven by the version in `manifest.json`, not by tags:

```bash
npm version patch   # or minor / major
git push
```

`npm version` bumps `manifest.json` and `versions.json`, and the push triggers a
workflow that typechecks, lints, tests, builds, attests the build and publishes a
GitHub release whose tag matches the manifest version — which is what Obsidian's
updater reads. A push that does not change the version releases nothing.

---

## Taking part

Notion Suite is built in the open, and most fixes in it began with somebody
saying "this feels off".

- **Something broken or awkward?** [Open an issue](https://github.com/navysum/notion-suite/issues/new/choose).
  A screenshot and one sentence is enough.
- **An idea?** Same place. Say what you are trying to get done, not only what to add.
- **Want to change the code?** [CONTRIBUTING.md](CONTRIBUTING.md) gets you from a
  clone to a running plugin in a few minutes.
- **Made a template or a CSS snippet?** Share it in an issue so others can use it.

## License

MIT
