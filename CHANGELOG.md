# Changelog

All notable changes to this plugin are documented here.
This project follows [Semantic Versioning](https://semver.org/).

## Unreleased

### Fixed

- **A card dragged by finger while its board is drawn again** (a sync, an edit elsewhere)
  now says "The board changed while you were dragging. Drag the card again." instead of
  doing nothing.

## 1.11.1

### Fixed

- **A rule's condition on a relation** can be typed as a link or a path (`[[Alpha]]`,
  `Projects/Alpha`) and still means the note's title.
  A condition that names no note (`Projects/`, `[[]]`) matches nothing, as before, and is
  not read as "empty".
- **A synced block's editor**, after *Save over it*, no longer keeps showing what the
  original said if you type while that save is under way.

### For developers

- `npm run test:live` builds the plugin and checks it in a real Obsidian on a throwaway
  vault: the week calendar, undo, rules, a dashboard panel from another database, typing
  into a synced block, map search and what it refuses, the formula functions, and that a
  server's redirect is followed. It needs Obsidian and Node 22 or newer, and says so and
  stops if it has no Obsidian.

## 1.11.0

### Added

- **Find a place on a map.** A search box above the map moves it to an address, a town
  or a landmark. Nothing is sent until you agree, on the map, to the search server named
  in the sentence (Nominatim at OpenStreetMap by default, changeable under *Settings →
  Maps → Place search address*). What you type, and your IP address, go to that server;
  your rows and their places never do. It is a separate yes from the map pictures, is
  asked again for a new server, and can be turned off under *Place search*.

- **Type straight into a synced block.** Double-click the text of a copy and the editor
  opens with the cursor at the end, with no Edit button to find first. Ctrl/Cmd+Enter
  saves it, and Escape closes it if nothing was typed. Saving still stops and shows you
  the other version if the original changed while you typed, and a double-click on a
  link, a tick box or the bar is left alone.

- **A dashboard can show several databases.** **Add panel** now lists the other
  databases too, and a panel from one shows that database's rows, properties and saved
  views, with its name in the panel's title. A chart or a widget could already name
  another database. A panel whose database is deleted or renamed says so and can be
  removed, and a dashboard still cannot hold another dashboard.

- **A rule can wait for other things to be true, and do more than one thing.** In
  **When this changes, do that…**, **+ Only if…** adds a condition (Priority is High, is
  not High, is empty; all of them must hold), and **+ Also set…** adds another property
  for the rule to write. A rule written before keeps working as it was, and a condition
  that cannot be read stops the rule instead of letting it write. When you change the
  property a rule sets, its value now starts at something that property can hold, rather
  than keeping the old one.

- **More formula functions, and the `let` and `switch` the README already promised.**
  `let name = …;` and `const name = …;` name part of a formula, and `switch(value, case,
  result, …, fallback)` and `ifs(test, result, …, fallback)` pick a result and only work
  out the one they take. New numbers: `sum`, `mean` (or `average`), `median`, `pow`, `sqrt`,
  `cbrt`, `sign`, `mod`, `exp`, `ln`, `log10`, `log2`, `pi()`, `e()`, and `round(x, places)`.
  New text and lists: `trim`, `concat`, `replace`, `repeat`, `join`, `split`, `first`, `last`,
  `at`, `reverse`, `sort`, `unique`. New dates: `year`, `month`, `date`, `day`, `hour`,
  `minute`, `timestamp`, `fromTimestamp`. `min` and `max` now take a list too, and skip empty
  text instead of giving an empty cell. A formula's answer keeps the places `round(x, places)`
  asked for, instead of four. A formula now has limits, so a cell cannot run away: no text
  over 100,000 characters, no list over 100,000 items, and about two million characters and
  items passed to its functions in all, counted for each row on its own; past any of them the
  cell is empty.
  That also stops `replaceAll` from growing a text without limit.

- **Undo for table edits.** An Undo button above the table, Ctrl/Cmd+Z in it, and the
  command "Undo the last edit made in a database view" take back the last 50 edits
  to a cell, a row's name, or one property set on several rows. A value that was
  changed since is left alone and you are told.

- **A week view for the calendar.** Press Week above the calendar, or start a view on
  it with `scale: week`. An entry with a time of day shows it, in time order.
- **Drag an entry to another day** in the calendar, month or week, to change its date.
  The time of day stays. A long press does it on a phone, and the arrow keys move a
  focused entry by a day or a week.

### Fixed

- **Rules.** Cancel in the rule editor now cancels changes to a rule's conditions and
  extra actions too, where before they stayed in the live rule. A new condition's or
  action's value starts as something its property can hold, not the word *today*. A
  condition is read as the table shows the note (no key is an unticked box, `a, b` is two
  tags, a relation is the titles of its links, however they are written), and a
  condition on a property that was deleted, or on a computed one, stops the rule. A
  condition on a checkbox is checked or unchecked: "empty" is no longer offered, and a
  rule saved with it now reads as unchecked, which is what it meant. A rule never
  writes a unique ID. Undo no longer sets rules off, so putting a Status back cannot make
  a rule clear another property.
- **Dragging a card from one board onto another board** on a dashboard, with a mouse or
  a finger, no longer writes the column's name into the card's note. The same goes for
  a card dragged onto a Bases board from another pane.
- **A place search that finds nothing, or cannot reach its server,** says so even when
  the map was drawn again meanwhile, and agreeing to the question with the search box
  emptied closes it instead of leaving it open.
- **The first edit to a note that had no properties at all can be undone.**
- **A synced block's editor** keeps text typed while a save is under way, instead of
  closing over it, and writes only what was sent, so the next save is not taken for a
  clash with the first.
- **A dashboard panel's `database: 2024`** is read as a name instead of being dropped.
- **Formulas.** A list now weighs its text as well as its items toward the limit, and an
  answer longer than 100,000 characters is an empty cell like any other past the cap.

- **`prop("Name")` and `{Name}` in a formula** read the note's title when the database
  has no property of that name, as a filter's `Name` already did. They gave an empty cell.

- **A formula could not start with a closing bracket in text.** `length(")")` and
  `concat(")", "x")` gave an empty cell.

- **A formula could be made slow with operators on very long text.** Joining or
  comparing text of 100,000 characters over and over, or comparing it in a `switch`,
  now counts towards the limit on data one formula may handle, so such a formula shows
  an empty cell instead of stalling the page. A text longer than 64 characters is no
  longer tried as a number.

## 1.10.1

### Fixed

- **A chart or view that was never closed could delete the list items after it.** In
  a list, a block with no closing fence of its own could pick up a later item's
  closing fence, so saving its settings replaced everything between with the new
  settings. A block in a list now ends at the first line indented less than its fence,
  and if it has no closing fence there, the note is left alone and you are told.
  A list in a quote written `>- `, with no space after the quote mark, is left alone too,
  as its text could not be written back in place.
  This was also true of 1.9.0 and 1.10.0.
- **CSV import read `1,250` as 1.25 when another cell in the column was `2,00`.**
  Such a column now shows its decimal mark in the import window, with the first cell
  it changes and what that cell will become, and you can switch between a decimal
  point and a decimal comma before importing.
- Sorting by a property whose name starts with a dash, such as `-Cost`, worked until
  the view's settings were saved, after which it sorted by a property called
  `Cost asc`, newest first. A direction written after the name now wins over the dash,
  so `-Short desc`, meant as the property `Short desc` newest first, now looks for a
  property called `-Short`. Write `Short desc desc` for that.
- **A feed could load something from the web while that was switched off.** A post
  with unusual HTML in it, such as a tag split over two lines of a quote or one with
  a stray quote mark, got past the setting "Load covers from the web". A tag that
  cannot be read with certainty is now shown as text if the note holds a web address.
  A tag with `%%` inside it is always shown as text. So is a tag whose picture is
  written as an unquoted data address with a web address after it.
  Five more ways were found by a security review and closed, none new in 1.10.1 but all
  also in 1.10.0: a picture whose description starts with `[`, a diagram (`mermaid`) node
  with a picture, a drawing (`svg`) attribute such as `mask` or `fill` holding a web address
  written in disguise, a tag that spans lines and could be rewritten by a link definition,
  and a formula's `\style` that sets a cursor picture. A diagram is
  now shown as text when the note holds both a web address and a diagram node of that kind,
  and a note with a web address or a CSS escape has every `\style` in a formula switched off.

## 1.10.0

### Added

- **A setup window for new installs.** It offers a quick setup, or a full one where
  you pick your databases, how things look and what goes on the start page, and see
  a list of everything before any of it happens. It opens once, only in a vault with
  no databases. The command "Set up…" and a button in the settings open it again.
- **Four new views.** A **feed** shows rows as posts with the note's own text. A
  **map** puts rows on a map from a coordinates property, and contacts no map server
  until you say yes. A **dashboard** puts views, charts and widgets for one database
  side by side. A **form** asks for a new row's values one question at a time.
- **Tables** let you drag a column's edge to resize it, wrap long text, and keep the
  first column in place while you scroll.
- **Colour rules.** Colour a row or one cell when a condition holds, such as red when
  Due is before today.
- **Reminders on dates**, for a whole property or one row, with Open and Snooze.
  Obsidian has to be open for one to appear.
- **Dependencies on the timeline.** Name a "blocked by" relation to get arrows and
  see conflicts, and choose whether moving a bar moves what it blocks. Bars can be
  dragged and resized.
- **Synced blocks.** One piece of text, shown and edited in several notes.
- **Button properties.** A button on each row that sets values, makes a linked row,
  or opens a note or link.
- **CSV import** into a new or existing database. You can check and change the
  column types first.
- **A default template for new rows**, and **Duplicate** in a row's menu.

### Changed

- CSV export writes numbers in full rather than as displayed, so an exported file
  can be imported again without losing anything. Dates are written as the note holds
  them, with their time of day.
- "Set up an example database and page" no longer makes a second Tasks database, or
  uses a folder that is already there.

### Fixed

- **The "Next due" countdown on the start page never found a date.** It named the
  due property in the wrong place. Pages made before this can be fixed by changing
  `date: due` to `date_property: due` in that block.
- Saving a view's settings no longer drops its hidden columns, totals or board limits,
  nor what belongs to another type of view when you switch type.
- **Changing a view or chart in a note never writes over other text.** If the block is
  not where Obsidian says it is, or its settings cannot be changed safely, the note is
  left alone and you are told. A block in a list or with a longer fence keeps its shape.
- A title or database name such as `Bugs: new` no longer breaks the block it is saved in.
- A row made with no values no longer starts with a stray `{}`.
- A URL cell holding a `javascript:` or `data:` address is shown as text, not a link.
- **Boards and galleries loaded covers from the web without asking.** The setting
  "Load covers from the web", which is off by default, only applied to page covers.
  It now decides for card covers too, so covers with a web address disappear from
  boards and galleries until you turn it on, under Editing in the settings. Covers
  stored in your vault are not affected.
- On a database's own page, the tabs did nothing once the view had been switched from
  the toolbar, or when the page was opened on a saved view.
- Saving a view after switching it, say from table to board, saved the old kind.
- The buttons above a view can be reached and pressed from the keyboard.

## 1.9.0

### Added

- **Settings to hide the database emoji, and the name above a view.** Both are
  under Databases in the settings. Asked for in #5.
- **A way for other plugins and scripts to edit a database.** `api.set` makes the
  same change a cell does, so two-way links stay in step and automations run.
  See "For other plugins and scripts" in the README. Asked for in #3.

### Changed

- "Calculate" under a table only shows while the pointer is on that row. On a
  touch screen it is always there.

### Fixed

- **Clicking a name to edit it moved everything.** The text box was added after
  the buttons and wrapped onto a second line. It now sits where the name was,
  grows as you type, and has no heavy border. Reported in #5.
- **Linking and unlinking in quick succession could leave a link on the other
  side,** because the second change was compared with what the note held before
  the first. Edits now wait for each other.
- **Renaming a note that two identical notes linked to updated only one of them.**

## 1.8.3

### Fixed

- **Two notes with the same title were treated as one.** Linking to the second
  `Launch` told the first one instead, and when two tasks called `Action` were
  linked to one project, unlinking one removed the other as well. A link to a
  note that shares its title is now stored with its folder, as
  `[[Projects/B/Launch]]`, and links written that way by hand are understood
  everywhere. Every other link is still a plain title. Formulas, sorting and
  automations go on reading such a link as its title. Reported in #4.
- **The relation picker could not tell two notes with the same title apart.** It
  now shows the folder next to each of them.
- **Moving a note, or renaming its folder, left links that spell out its path
  behind.** They now follow the note, as they do when it is renamed.
- **A card dropped on a board grouped by a relation could lose its link** when
  the linked note's name or folder has a comma in it.

### Changed

- The README now says that two-way links are only kept in step for changes made
  through Notion Suite, not for edits made directly in the frontmatter.

## 1.8.2

### Fixed

- **Renaming a note could rewrite links that pointed at a different note.**
  Links were matched on the title alone, so renaming any note in the vault
  changed every relation and sub-item link that held the same title. Now only
  links that refer to the database the renamed note was in are changed. If
  another note in that database still has the old title, the link is left as it
  is, because nothing says which of the two was meant. Reported in #4.

## 1.8.1

Found by throwing deliberately hostile input at everything. Six real problems,
all of them from the same habit: trusting the shape of a value that came out of
somebody's hand-written frontmatter.

### Fixed

- **A list property holding a bare string crashed the view.** `tags: Work` is
  far more common in hand-written frontmatter than `tags: [Work]`, and four
  places iterated such a value with a cast rather than a check. A number or a
  map threw "not iterable" straight out of the render, which does not land in a
  tidy error box -- it takes the note's rendering with it. A bare string was
  worse in its way: it iterated character by character and drew a chip per
  letter.
- **Adding a tag to a multi-select written as a bare string threw the old one
  away.** The same guard, used the other way round: `tags: Work` fell through
  to an empty list, so adding `Urgent` left you with only `Urgent`.
- **A property holding a map rendered as `[object Object]`** in a cell, a card
  and a chart label, as though that were data.
- **Sorting by a text property was eighteen times slower than it needed to
  be.** `localeCompare(x, undefined, options)` builds a fresh collation on
  every call, and a sort makes n log n of them -- five thousand rows took
  328ms, on every render, including every keystroke in the search box. One
  reused collator, and the property looked up once per sort rather than once
  per comparison: the same sort is now 18ms, and fifty thousand rows went from
  two seconds to seventy milliseconds.
- **A relation link written as a wikilink could be added but never removed.**
  The helpers compared a normalised entry against a raw title. Nothing in the
  plugin passed one, so no vault was affected, but a function that takes a
  title should not care how it was written.

### Added

- A fuzzing suite: every parser, every view, every chart and every widget are
  drawn against generated hostile input, with a seeded generator so a failure
  reproduces exactly. It is the suite that found all of the above.
- Menus are now drivable from a test. Almost every action in this plugin is
  behind one -- the row menu, the column menu, "add an option" -- and none of
  it had ever been reachable from a test.

## 1.8.0

Obsidian ships its own database feature now, so this release is partly about
sitting beside it rather than against it -- and partly about two things that
were quietly broken.

### Added

- **The board is now a view type inside Obsidian's own Bases.** Open any Base,
  pick Board from the view menu, drag a card, and the grouping property is
  written. Bases does the querying, filtering and grouping that every Obsidian
  user already has; this adds the view it has not got. Grouping by a formula is
  readable but not draggable, and says so, because only a note property is a
  frontmatter key anything can write.
- **Two-way relations.** A relation can name the property on the other database
  to mirror into, so linking a task to a project puts the task on the project.
  The mirror is an ordinary list of titles in ordinary frontmatter -- no hidden
  link table -- so a vault opened without this plugin still shows both sides,
  and a link already written as `[[Wikilink]]` is left exactly as written.
- **Rules: when this changes, do that.** "When Status becomes Done, set
  Completed to today." Each rule reads as that sentence, and fires on the
  change rather than the state, so re-picking a value it already had does
  nothing — a completion date is stamped once, not every time the menu opens.
- **Something to land on.** A new install showed an empty sidebar. There is now
  one command that builds a Tasks database with rows in it and a page driving
  them: a board, a table, live counts and a chart. It is made of ordinary
  blocks, so all of it can be clicked, changed and copied.
- **A way to tell us something is wrong.** Settings has a "Report a problem"
  button that opens a bug report with your versions already filled in.

### Fixed

- **Dragging did nothing on a phone.** The manifest has always said
  `isDesktopOnly: false`, and the boards used HTML5 drag-and-drop, which never
  fires on touch: a card could not be moved at all, with no movement, no error
  and no hint that the gesture was unsupported. Dragging is now also
  implemented with pointer events, kept alongside the native one so desktop
  keeps Obsidian's own drag affordances. A touch drag waits for a long press,
  since a finger that moves is usually scrolling.
- **Narrow screens.** Boards scroll sideways rather than squeezing columns to
  nothing, and the property panel stacks rather than giving its labels a third
  of a phone's width.

## 1.7.2

The real cause of the collapsed table, found in a pull request against 1.7.0.

### Fixed

- **The table view stacked every value into one column.** `renderCell` added
  `.nfo-cell` to whatever element it was handed, and that class is
  `display: flex`. On a board card that element is a `div`, where flex is
  right; in the table it is the `<td>` itself, and a flex `<td>` stops being a
  table cell -- so the columns collapsed and every value piled up under the
  first heading. The cell layout now lives on an element `renderCell` creates,
  so the helper no longer restyles its container.

  1.7.1 blamed this on themes and added display rules that most likely masked
  it by specificity. That was the wrong diagnosis: the offending CSS was this
  plugin's own. The defensive rules stay -- a database table should not be at
  the mercy of a theme either way -- but they are no longer what is holding the
  layout together.

  A test now renders a table and fails if a `<td>` ever carries `.nfo-cell`
  again. Nothing caught this for eight releases because the unit tests never
  laid out a page.

- **`dateBetween` came up a day short across a clock change.** Days and weeks
  were counted as elapsed time, and a span over a daylight-saving change is an
  hour short of whole days, so `dateBetween("2026-03-10", "2026-03-05", "days")`
  was 4 in New York. Days and weeks are now counted on the calendar; hours and
  minutes are still elapsed time.

### Changed

- **The test suite runs in three time zones** -- UTC, New York and Berlin, plus
  whatever `TZ` you run it with. West and east of UTC break dates in opposite
  directions, so a suite that only runs in its author's zone passes one of them
  by luck. It did: the 1.7.0 suite failed in New York on the bug above, and in
  Berlin on a test that built local midnight and printed it as UTC.

## 1.7.1

Three things found by using it on a real vault.

### Fixed

- **A theme could collapse the table into one column.** Several themes make
  markdown tables responsive with `table, tr, td { display: block }` so cells
  stack on a narrow screen, and the plugin's own table inherited it -- every
  value in a row piled into the first column under the first heading. In a
  database that is not cosmetic: the table stops being readable. The table now
  declares its own display roles instead of relying on the ones a theme is free
  to change.
- **"This database no longer exists" stayed on screen above a working
  database.** A tab restored at startup can draw before the store has finished
  loading; the message shown then was never cleared, and the next render
  inserted the header above it and the table below it, so a perfectly fine
  database sat under a red box saying it was gone.
- **Money was always dollars.** A currency-formatted number was hard-coded to
  `$`, which is wrong for most people using this and silently wrong -- a UK
  budget reading `$1,500` looks like a working number rather than a bug.

### Added

- **Pick the currency on a number property.** Forty-four of them, defaulting to
  the one your machine's locale implies, so someone in Manchester gets pounds
  without going looking. It is not only the symbol: placement, digit grouping
  and decimals all follow the currency, so `1.500,00 €` in Germany and `₹1,500`
  in India come out right.
- Column totals, board totals and group totals carry the currency too -- a sum
  of money is money, while a count of rows stays a number.

### Also

- A fractional price showed a single decimal: `$419.5` rather than `$419.50`. A
  currency with no minor unit, like the yen, still never grows one.

## 1.7.0

Six bugs found by auditing what people are hitting now that the plugin is in
real use, and the features that were still missing.

### Fixed

- **Dates read a day early for anyone west of Greenwich.** A date-only value in
  YAML parses to midnight UTC, and reading it back with the local getters gives
  the day before: a task due on the 14th displayed as the 13th, sat in the
  Overdue column, and filtered as though it had already passed. The whole of the
  Americas saw every date shifted by one.
- **Renaming a row silently broke every link into it.** Relations and sub-item
  links hold a note's title. Obsidian rewrites wikilinks on rename, but a bare
  title is a string it has no reason to touch, so nothing errored -- the link
  stopped matching and sub-items quietly became top-level rows. References are
  now repointed off the vault's own rename event, so it covers renames made in
  the file explorer too, and a wikilink stays a wikilink, alias and all.
- **Renaming onto a name that was taken did nothing, silently.** It now says so.
  Renaming to blank, or to a name made only of characters Obsidian forbids,
  no longer silently becomes "Untitled".
- **The relation picker stopped at fifty rows**, with no search and no sign it
  had stopped, so on a database of three hundred tasks the last two hundred and
  fifty could not be linked at all. It is now searchable and uncapped, and says
  how much of the database it is showing.
- **Failed writes vanished.** Twenty-two writes ran detached with no error
  handling, so a read-only note or a row deleted since the view drew it left the
  old value on screen as though the click had never happened. They now report.
- **A page cover set to a web address was fetched without asking**, which told
  that server your IP and when you opened the note -- and contradicted the
  README. Now a setting, off by default.

### Added

- **Filters and sorts are built by clicking.** Each condition is three controls;
  the tests offered follow the property's type, and the value control does too.
  The typed form is still the storage format, so it is a round trip both ways.
- **Grouped tables.** Notion's Group by: a foldable band per value, each with
  its own count and its own column totals.
- **Properties on the page.** A row's properties at the top of its own note,
  editable the same way they are in a view, instead of raw frontmatter.
- **Repeating rows.** Tick one off and the next appears, dated by a rule written
  the way you would say it -- `weekly`, `every other week`, `every Tuesday`,
  `weekdays`.
- **Saved views**, listed under their database in the sidebar.
- **CSV export**, for a view or a whole database.
- **Row icons** everywhere a row is drawn, and **totals under board columns**.

### Changed

- **A view draws a hundred rows and offers the rest.** Four thousand rows used
  to take seconds to open and every keystroke in the search box paid for it
  again. Opening a view is now flat rather than linear in the size of the
  database, and the search waits for a pause in typing.
- The README no longer claims formulas are arithmetic only. They have not been
  for some time.

### Behind the scenes

Every bug above was put back, one at a time, to confirm a test notices --
twenty-two for twenty-two. Five fixes turned out to have no guard at all, which
is how two further problems were found. The suite is 312 tests.

## 1.6.5

No change to how the plugin behaves. The parts of it that only ran inside
Obsidian are now tested.

Four of the six bugs found in the last audit were in code that only exists while
Obsidian is running -- element lifecycles, panes, drag handlers. Nothing could
reach them from a test, so the only check was a person clicking through the app,
which is precisely the check that kept missing them.

### Added

- `tests/dom.ts`: a DOM, plus the element helpers Obsidian adds to it, so the
  plugin's real renderers run in CI and can be driven the way a user drives
  them.
- `tests/view.test.ts` and `tests/interact.test.ts`: the search box keeps what
  you typed and keeps narrowing; calendar and timeline navigation advance and
  come back; collapsed rows and ticked rows survive a refresh; a side peek
  reuses its own pane and never takes over the left sidebar; a card dragged
  between columns writes the column it landed in and nothing else; dismissing
  the delete dialog deletes nothing.

  Every one of these was written by reintroducing the original bug and watching
  the test fail.
- The Obsidian stub's dialogs are now real enough to answer: a test can press a
  named button or dismiss the dialog outright.

### Changed

- `docs/SMOKE.md` is down from twenty-one manual checks to eleven -- the ones
  that turn on Obsidian's own semantics, a real drag gesture, or what the thing
  actually looks like.

## 1.6.4

Two silent filter bugs, and a set of checks so that this class of bug cannot
come back quietly.

### Fixed

- **Opening a view's settings and pressing Save could change which rows it
  showed, without touching anything.** The filter textarea was read one line at
  a time by the single-rule parser, but it is filled by the renderer, which
  writes anything with an `or` in it as one line: `Status is Doing or Priority >
  4`. That line came back as a single rule about a property called "Status" with
  the value "Doing or Priority > 4", which matches nothing. Nested filters
  degraded the same way. Both readers now share one parser.
- **Two unused imports** that the linter had been warning about.

### Changed

- Per-view state — the search box, collapsed sub-items, ticked rows, the
  calendar's month, the timeline's window — now lives in one place
  (`src/views/viewState.ts`) and is passed down as a typed value. Three separate
  shipped bugs came from state keyed on an element that the next render threw
  away; there is now no element for a renderer to get wrong.

### Added

- `tests/guards.test.ts`: build-failing checks for the mistakes this codebase
  has actually made — element-keyed state, dead exports, duplicated aggregation,
  `eval`.
- `tests/roundtrip.test.ts`: every filter shape is rendered to text and read back
  through both readers, and has to still select the same rows.
- `CONTRIBUTING.md`, documenting each rule alongside the bug that motivated it
  and the check that enforces it, and `docs/SMOKE.md`, the manual checklist for
  the paths that only exist while Obsidian is running.

## 1.6.3

A pass over the whole codebase looking for bugs rather than adding features.
Six found and fixed.

### Fixed

- **A full-page database forgot itself constantly.** Its search box, collapsed
  sub-items and ticked rows were stored against an element the view rebuilt on
  every refresh — so typing a letter into the search box destroyed the thing
  holding the search box's contents.
- **Opening a row could hijack a pane in the left sidebar.** "Reuse an existing
  side pane" matched any pane outside the main editor, which includes the left
  sidebar, so glancing at a row could replace whatever you had pinned there.
- **Assigning unique IDs to a large database appeared to hang.** Each row
  re-resolved every row in the database and saved the plugin's data to disk, so
  the work grew with the square of the row count. It now counts up in memory and
  saves once.
- **Column limits counted rows the board was hiding.** On a filtered board a
  column could refuse a card while visibly holding two, because the limit was
  counting cards the filter had removed.
- **Deleting a row silently orphaned its sub-items.** They were left pointing at
  a note that no longer existed and quietly became top-level rows. Deleting a
  row with sub-items now says how many, and offers to take them too — and
  dismissing that dialog cancels rather than choosing for you.
- Removed a helper nothing used.

## 1.6.2

### Fixed

- **Dragging a card between columns no longer asks about ordering.** Moving a
  card from To do to Doing is about its status; being asked whether you want a
  position property afterwards was a non sequitur. The offer now appears only
  when you drag a card *within* a column, which is the only time you were
  asking about order at all.
- **Declining that offer is remembered.** It used to ask again on the very next
  drag, and the one after that. It now takes no for an answer until Obsidian
  restarts.
- **A failed card move now says so.** The work after a drop runs detached,
  because a drop handler cannot wait, so any failure vanished silently and the
  card just snapped back with no explanation.

## 1.6.1

Both trade-offs from 1.6.0 turned into choices rather than constraints.

### Changed

- **Dragging cards into an order now sets itself up.** Manual ordering still
  keeps each position in the note, because that is the only durable place on a
  folder-of-notes model — but the first drag offers to add the property for
  you, in one click, instead of failing silently until you found the setting.
  The property is hidden, since a position is presentation rather than content,
  and existing rows are given spaced positions so the first drop has gaps to
  aim at.
- **Column limits no longer have one fixed meaning.** What to do when a drop
  would exceed a limit is a judgement only you can make, so a board offers all
  three: colour the count and allow it (the default), ask first, or hold the
  line. Set it from the column menu.

## 1.6.0

Notion Suite stops being a set of code blocks and starts being a workspace.

### Added

- **A databases sidebar.** Every database in one place, with a live row count,
  opening on click. Until now a database only existed where you had pasted a
  block, so forgetting which note held it effectively lost it.
- **Full-page databases.** Open one as its own tab, with a view switcher across
  the top and no code block anywhere. Blocks keep their job of embedding a view
  inside a note; they stop being the only way in.
- **Page icons and covers.** `icon: 🚀` and `cover:` in a note's frontmatter,
  set from a dialog rather than typed. Probably the single biggest reason
  Notion *looks* like Notion.
- **Nested filters** — `Status is not Done and (Priority is High or Urgent)`,
  three levels deep, written inline or as `any`/`all` objects.
- **Sub-items.** Rows nest under a parent, with a fold arrow. The parent link
  is an ordinary relation property, so the hierarchy lives in the note.
- **Bulk editing.** Tick rows, set one property across all of them at once.
- **Unique IDs** — `TASK-1`, `TASK-2`, assigned at creation and stable for the
  row's life, with a command to backfill rows that predate the property.
- **Per-view hidden properties.** Hiding a property in one view no longer hides
  it everywhere.
- **Board sub-grouping**, **collapsible columns**, **column limits** that colour
  the count when exceeded, **date bucketing** (Overdue / Today / This week /
  Next week / Later), and **manual card order** you can drag within a column.
- **Table of contents** and **breadcrumb** blocks, **toggle headings**, and
  commands for page style and toggling a row's checkbox.

## 1.5.0

The biggest release so far: real formulas, a timeline view, column footers, a
status property, row templates, side peek and dashboard widgets.

### Added

- **A real formula language.** Previously arithmetic only, which could not
  express "days until due" or "overdue?" — most of what anyone writes a formula
  for. Now: `if`, comparisons, `and`/`or`/`not`, string functions, `prop()`,
  `dateBetween`, `dateAdd`, `dateSubtract`, `formatDate`, `now`, `today`,
  `empty`, `contains`, `length`, `min`/`max`/`round`/`abs`, and more. Still no
  `eval` and no `Function` constructor: a formula is data a user typed, so it
  must never become code. Input length, token count and nesting depth are all
  capped, since this runs on the UI thread on every render.
- **Timeline view.** Bars across a time axis at day, week or month scale. Rows
  without an end date become single-day markers; rows with no date at all get an
  "Unscheduled" section instead of vanishing.
- **Calculate footers.** A row under each table where any column can show a sum,
  average, min, percent checked and so on. It aggregates the rows the *view* is
  showing, so it can never contradict the numbers above it.
- **Status property.** Options belong to a to-do, in-progress or complete stage,
  and boards order their columns by that stage rather than by the order options
  happen to be listed in.
- **Row templates.** Set a row up the way you like, right-click it, and save it
  as a template. The "New" button then offers it — and only shows a chevron when
  a database actually has templates.
- **Side peek.** Clicking a row opens its note beside the view instead of over
  it, reusing an existing side pane. Losing your board every time you glance at
  a row was the main reason a row-per-file database felt heavy.
- **Dashboard widgets** via a ```notion-widget block: `metric` (one big number),
  `progress` (a bar with n of m), `countdown` (days to a date), `list` (recent or
  soonest rows) and `button` (one click creates a pre-filled row). Several can
  sit side by side as a card row.

## 1.4.0

Adding and naming rows no longer takes you out of the view you are working in.

### Changed

- **A row's title is edited in the grid.** Click it and type. Previously the
  only way to name a row was to open its note and rename the file — which is
  the main reason databases felt heavier here than in Notion.
- **"+ New" stays put.** It adds the row and puts the cursor in its title,
  instead of navigating away from your board or table to the new note. Opening
  the note is now its own button on the row, always visible rather than
  appearing on hover.
- **Add a property from the table header.** A `+` sits at the end of the header
  row, where your eye already is, instead of only in the Properties menu.

## 1.3.0

Clears every item in the community directory's review. Needs Obsidian 1.13.0
or later — see below.

### Changed

- **Settings now appear in Obsidian's settings search.** The settings tab is
  declared through `getSettingDefinitions()` rather than drawn by hand, which is
  what lets Obsidian index it. Each setting also carries search aliases, so
  "kanban", "density" or "migrate" find the right one.
- **The default-folder setting is now a folder picker** with autocomplete,
  rather than a free-text box.
- **The trigger character now rejects bad input** with an inline message instead
  of silently rewriting what you typed.
- **Your databases are a proper list** with a delete affordance and an add
  button, and each row can jump straight to adding a property.

### Removed

- **Clipboard access.** "Copy view block" and "Copy link" were the only two
  uses, and both are now redundant: views are inserted and edited through
  dialogs, and Obsidian's own file menu copies links. The plugin no longer
  touches your clipboard at all.

### Requirements

`minAppVersion` is now **1.13.0**. The declarative settings API and the
non-deprecated destructive-button style both arrived in 1.13.0, and there is no
way to adopt either on an older build. If you are below 1.13.0, stay on 1.2.1 —
it is functionally identical apart from the settings tab.

## 1.2.1

Pre-submission pass against `eslint-plugin-obsidianmd`, the linter the Obsidian
community directory's review is based on. It found a real bug.

### Fixed

- **Deleting a row crashed on Obsidian 1.5.0 through 1.6.5.** The manifest
  claimed support from 1.5.0, but row deletion uses `FileManager.trashFile`,
  which only exists from 1.6.6. `minAppVersion` is now 1.6.6, which is what the
  plugin has actually required all along.
- **Values that were not plain text rendered as `[object Object]`.** Frontmatter
  and block YAML are hand-written, so a key meant to hold a scalar can come back
  as a map or nested list. Twenty-eight places converted such values with
  `String()`, which would show, filter on, or chart that placeholder. They now
  read as empty, which every caller already handles as "no value".
- Two navigation calls could reject unobserved; a calendar click handler
  returned a promise into a slot that ignored it.

### Changed

- `npm run lint` runs the directory's review rules, and CI runs it on every
  push, so a regression cannot reach a release.
- Dropped the `builtin-modules` dependency for the Node built-in it wrapped.
- Settings headings use Obsidian's own heading control rather than raw `<h2>`.

## 1.2.0

You should not have to memorise a configuration syntax to use a chart. This
release makes every setting a control, the way Notion does.

### Added

- **Chart settings dialog with a live preview.** Every key a chart block
  understands now has a control — type, grouping, measure, series, stacking,
  filter, order, limit, title, height, legend, data labels — and the chart
  redraws as you change them. You choose by looking, not by remembering.
- **Edit any chart in place.** Hover a rendered chart and click **Edit chart**
  to reopen that dialog, pre-filled with what the chart currently does.
- **Settings button on every database view**, likewise pre-filled, now covering
  cover image, card size, visible properties, limit and heading as well as the
  filter and sort it already had.
- **Switching view type sticks.** Picking Board or Calendar from the toolbar
  writes that choice into the note instead of resetting on reload.

### Fixed

- Editing a view no longer discards settings the old dialog could not show.
  Filters are round-tripped back into the editor as the same English you typed,
  which is covered by a test.

## 1.1.1

Fixes found by an adversarial review of the 1.1.0 rollup code. No behaviour
changes you have to act on; if you are on 1.1.0, take this one.

### Fixed

- **Rollup cycles made every render slower, not just the cyclic part.** A single
  circular rollup anywhere disabled result caching for every database resolved
  in that pass, so each rollup re-read its target folder from disk and the cost
  grew as 2^depth. A twelve-deep chain took 8,191 folder walks; it now takes 14,
  and the common Projects/Tasks pair no longer re-reads on every render.
- **A derived value could be written into a note.** Creating a row from a view
  filtered on a rollup or formula (or a board grouped by one) persisted that
  computed value into the note's frontmatter, where it went stale immediately.
  Rollups and formulas are now never written to disk.
- **"Percent not empty" read 100% over mostly-blank rows.** A related row whose
  list property was empty contributed nothing at all and so vanished from the
  denominator. It now counts as one empty value.
- **Deleting a relation sometimes left orphaned rollups.** The cascade keyed off
  the type currently shown in the editor's dropdown rather than the type the
  property actually had, so merely opening the dropdown could skip it.
- **Stale dropdowns could save a broken configuration.** If a relation's target
  database or a rollup's property had been deleted, the editor displayed the
  first option while silently keeping the dangling id.
- `Min`, `Max`, `Range` and the date aggregations crashed the view outright on
  very large gathers (roughly 125,000+ values).
- Date aggregations pointed at a number property reported a confident
  `1970-01-01`; they now report nothing.
- The same note listed twice in one relation is counted once, as in Notion.

## 1.1.0

### Added

- **Rollups.** A relation could link rows but not compute anything from them.
  A rollup follows a relation, gathers one property off every related row and
  collapses those values into one — 21 calculations across show, count, number,
  date and checkbox groups.
- **Property editor.** Create, edit and delete properties from Properties →
  New property, from a table column header, or from a command. Relations and
  rollups had no way to be configured before this.
- Rollups can be read by formulas (`{Total hours} * {Rate}`), sorted
  numerically, and used as the value of a chart.

### Fixed

- Circular rollups (A rolls up B while B rolls up A) no longer recurse without
  end. Resolution stops after one level, and results computed inside a cycle
  are not cached so they cannot leak into a later read.
- Deleting a relation now also removes any rollup that followed it, instead of
  leaving a permanently blank column.

## 1.0.0

Initial release.

- Slash command menu with 30 commands across blocks, callouts, databases and
  inline insertions.
- Databases backed by folders of notes, with table, board, gallery, list and
  calendar views, inline cell editing and kanban drag-and-drop.
- Filter and sort language (`Status is not Done`, `Due before today`).
- Charts with seven chart kinds and eight aggregations, drawn as inline SVG.
- Side-by-side columns.
- Nine starter database templates and a folder importer for Notion exports.
