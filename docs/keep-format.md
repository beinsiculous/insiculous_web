# The stone and keep formats

Two JSON formats carry a fort's plan on this site. A **stone** is one part of the plan, cut from
the fort's slab. A **keep** is the stones one person receives. Both are made in the visitor's
browser and neither is ever uploaded. A keep of type `Champion` is called a **fort** in words (M,
2026-12-26: a Champion has a fort, a knight has a keep); its format, its `meta.format` and its
`meta.type` are the keep's, unchanged.

| format | `meta.format` | written by | machine schema |
|---|---|---|---|
| stone | `stone` | `src/lib/slab/chisel.js` | `data/schema/stone.schema.json` |
| keep | `fort-knight-keep` | `src/lib/keeps/make-keep.js` | `data/schema/fort-knight-keep.schema.json` |

Both are at version 10, in which the tasks tab's column for the task is `Description`; before it, version 9 headed that column `Task`, version 8 took a tab's type from its name, version 1 could not say which columns a fort keeps off the screen, version 2 could not say which tabs, versions 2 and 3 marked a cell with an asterisk where version 4 marks it with an exclamation point, and up to version 4 every tab had one fixed list of headers where version 5 has the fort's own beside the required ones, version 6 headed the people's column `Name` where it was `Recipient`, and version 7 told a fort's people apart by the `Code` column. A keep older than version 10 is refused. The schemas certify what this site writes; `tests/test_stones.py` and
`tests/test_fort_knight_keep.py` hold them to the code.

**Neither is ever committed.** A stone or a keep is a household's plan, and this repository is
public. `scripts/fk_core/no_schedules.py` refuses any JSON file whose `meta.format` is `stone` or
`fort-knight-keep`, with no exempt path, and `npm run verify` runs it. Every value in this document
is invented: the household is the one `tests/slab_fixture.mjs` builds.

The format the site read before 2026-12-24 (`meta.format: "keep"`) is no longer read. Its spec is
at: `git show web-keep-parked:docs/keep-format.md`

What a slab is, and the rulings behind these formats, are in the working set's
`docs/fort-knight.md`.

## A stone

```json
{
  "meta": {
    "format": "stone",
    "version": 10,
    "stone": "fret-knot",
    "name": "Fret Knot",
    "categories": ["Work"]
  },
  "tabs": {
    "Work": [
      { "Block": "Early", "Timeframe": "6:00 AM - 12:00 PM" },
      { "Block": "Midday", "Timeframe": "12:00 PM - 5:00 PM" },
      { "Block": "Late", "Timeframe": "5:00 PM - 10:00 PM" }
    ]
  },
  "headers": { "Work": ["Block", "Timeframe"] },
  "types": { "Work": "blocks" },
  "roles": {},
  "rowNumbers": { "Work": [2, 3, 4] },
  "formulas": { "Work": [[], [], []] },
  "fixed": { "Work": [false, false, false] }
}
```

- `meta.stone` is the stone's key and `meta.name` its name. `meta.categories` names the
  categories the stone is cut from, as a person writes them in a `Category` cell.
- `tabs` holds one array of rows for each slab tab the stone is cut from, under the tab's name
  as the slab has it (`Friends&Family`, with no spaces).
- A row is an object keyed by the tab's headers as its fort's slab has them, without a mark. The
  headers the tab's type requires are always among them (`required` in
  `src/lib/slab/tab-types.js`, which for the days tab is `Weekday` and `Day Key` and for a plain
  tab is nothing); the rest are the fort's own, so no two forts' rows need have the same keys.
  Every header of the tab is present in every row, and nothing else is.
- `types` says what each tab holds: `people`, `days`, `season-starts`, `blocks`, `rooms`,
  `kept-by-season` or `plain`, and `events` and `tasks` for the two tabs of those names. A tab's
  name says which category it is, never what it holds: a fort keeps its people, its days and the
  rest on whichever of eight tabs suits it, and the reader works out which from each tab's
  columns. Everything that needs the people or the days finds them by `types`, never by a tab's
  name. A slab has one tab each of the first five, and any number kept by season or plain.
- `roles` says, for a tab kept by season, which header is its season column
  (`{ "season": "Season" }`), and for the season-start tab also which header says when each
  season starts, as the fort headed it: `{ "season": "Season", "seasonStart": "Season Start On
  The Sunday..." }`. A tab of any other type has no entry.
- `headers`, beside `meta` and `tabs`, lists each tab's headers in the slab's order, an empty
  tab's too: `"headers": { "Work": ["Block", "Timeframe"] }`. That list is the order of a tab's
  columns. The keys of a row are not: a JSON object written by a browser puts a header that is a
  whole number, such as `2026`, before every other. In a Knight's keep the list covers only the
  tabs that travel.
- `rowNumbers`, `formulas` and `fixed` are three lists beside each tab's rows, one entry for each
  row in the same order. `rowNumbers` is the row's number in the slab's spreadsheet, or `null` for a
  row that is in no row of it: a row added since the keep was made.
  The site never renumbers a slab's rows, so a number names a row for as long as its fort does not
  sort or move rows in a spreadsheet program. `formulas` lists the headers of the row's cells that
  hold a formula in the slab, whose value here is the formula's last stored result. `fixed` is
  `true` when the row holds a formula in any column, one kept to the slab included, and so cannot
  be removed on the site. They are lists and not keys of a row because a row is keyed by its
  fort's headers and by nothing else.
- A cell is a string, a number, a boolean, or `null` for a blank. A time of day is `"HH:MM"` and a
  date is `"YYYY-MM-DD"`.
- Nothing is interpreted. A stone carries the plan as the fort wrote it, and a row stays in the
  stone of the tab it was written on: a `Tasks` row whose `Category` cell says Cleaning is still a
  task.
- An empty tab is an empty array. The people, the days and the season-start tabs are never empty:
  a slab without a Champion, fourteen days and one season at least is refused.

The eight stones and their tabs:

| `meta.stone` | `meta.name` | tabs |
|---|---|---|
| `fort-knight` | Fort Knight | `Shopping`, `Events`, `Tasks` |
| `fix-knit` | Fix Knit | `Operations` |
| `fork-knife` | Fork Knife | `Meals` |
| `fresh-keep` | Fresh Keep | `Cleaning` |
| `folk-knowledge` | Folk Knowledge | `Friends&Family` |
| `foe-kiss` | Foe Kiss | `Spirituality&Development` |
| `fun-knee` | Fun Knee | `Health` |
| `fret-knot` | Fret Knot | `Work` |

**A stone whose fort starred any of its columns carries `starred`**, beside `meta` and `tabs`: the
starred headers of each tab that has any, by name.

```json
"starred": { "Friends&Family": ["Shirt", "Sun-sign"] }
```

A fort marks a header in its slab with an exclamation point (`Shirt!`) to keep that column off the screen; the field says *starred* because the mark was an asterisk until 2026-12-25. The row keys never
carry the mark. A cell keeps whatever the fort wrote, so a cell of a starred column that the fort
wants shown still ends in its mark (`"Leo!"`); a page shows it without the mark. A stone with no
starred column has no `starred`. In a Knight's keep the list covers only the tabs that travel. Some headers cannot be starred,
because the site builds the fortnight and the keeps from their columns (`cannotBeMarked`, by type, in
`src/lib/slab/tab-types.js`), and a slab that stars one is refused.

**A stone whose fort starred any of its tabs carries `starredTabs`**, a list of those tabs' names:

```json
"starredTabs": ["Meals"]
```

A fort ends a tab's name with the mark in its slab (`Meals!`) to keep the whole tab off the screen.
The tab is read, cut and carried like any other, under its name without the mark. Any of the ten
tabs may be starred. In a Knight's keep the list covers only the tabs that travel.

**The stone that holds the days tab carries one more thing**, a `fortnight` object beside `meta`
and `tabs`:

```json
"fortnight": { "startWeekday": "Sunday" }
```

`startWeekday` is the `Weekday` of day 1 on the days tab, the weekday the fort starts its
fortnight on. It is on the Fix Knit stone when the fort keeps its days on `Operations`, and on
whichever stone holds them otherwise; no other stone has one.

## A keep

```json
{
  "meta": {
    "format": "fort-knight-keep",
    "version": 10,
    "type": "Knight",
    "person": "JV",
    "fort": "Vale House"
  },
  "stones": [
    {
      "meta": { "format": "stone", "version": 10, "stone": "fort-knight", "name": "Fort Knight", "categories": ["Shopping", "Events", "Tasks"] },
      "types": { "Events": "events", "Tasks": "tasks" },
      "roles": {},
      "tabs": {
        "Events": [
          {
            "Day Key": 3, "Description": "Library story hour", "Estimated Start": "10:00", "Estimated End": "11:00",
            "Flexibility": "Fixed", "Travel/Prep Complete": "09:30", "Time Start": null, "Time Finished": null,
            "Category": "JV", "Link": "https://example.org/story-hour"
          }
        ],
        "Tasks": [
          { "Day Key": 2, "Category": "JV", "Subject": "School", "Description": "Pack the library bag" }
        ]
      }
    }
  ]
}
```

The example shows one of the keep's stones, with one row of each tab.

- `meta.type` is the type of keep. This site makes `Champion`, `Knight` and `Guest`. A slab's royals and
  guests are counted on the page: a royal has no keep of their own, and all of a fort's guests
  receive the one Guest keep (rulings 114 and 115); a Public keep is not made.
- `meta.person` is who the keep is for: the `Code` cell of their row on the people tab. In the
  Guest keep it is the code of the row the keep is made from, which is nobody's own.
- `meta.fort` is the fort's name: the name of its slab's file without `.xlsx`, or `FortKnight`
  when the file has no name to give (`fortNameOfSlab` in `src/lib/slab/fort-name.js`). The name
  is not inside the spreadsheet, so whatever reads a slab or makes a keep is told it.
- `stones` is an array of stones, each in the stone format above.

Who receives which keep is the fort's choice, written in the `Keep` column of its people tab.

### What a Champion's keep carries

Every stone, whole: all eight, in the order of the table above.

### What a Knight's keep carries

What travels goes by a tab's type, on whichever tab the fort keeps it:

| the tab's type | what travels |
|---|---|
| `events`, `tasks` | the rows whose `Category` cell names one of the knight's people, alone or among several codes joined by `&` |
| `people` | the row of each of the knight's people. Never the whole tab: a slab that marks it with `@` is refused, and the keep maker would not carry it whole if one were not |
| `days` | every row, whole, with the stone's `fortnight` object |
| `blocks` | every row, whole |
| `season-starts` | every row, but only the columns the site reads: `Season`, the column that says when each starts, and `Emoji`. They are what date a knight's days |
| `kept-by-season` | every row, but only `Season` |
| `rooms` | every row, but only `Room` |
| `plain` | nothing |
| any but `people` | a tab whose name ends in `@` in the slab: every row, whole |
| any | a column whose header ends in `@` in the slab: every row of its tab, other people's included, with that column |

### What the Guest keep carries

One row of the people tab makes it: the row whose `Name` cell says Guest, in any letter case, and
whose `Keep` cell says Guest (`src/lib/slab/guests-row.js`). A slab with two such rows is refused,
and one with none makes no Guest keep. Every other row that says Guest is a guest file the fort
received.

It carries what the table above gives a Knight's keep, with three differences. Of the people tab it
carries that one row as the screen shows it: without the cells of the columns the fort keeps off
the screen, but for a cell that ends in the mark, which is shown, and `headers` lists only the
columns that travel. A people tab kept off the screen whole is not cut for that: `starredTabs`
says so and no page draws it. No row of `Events` or `Tasks` is anybody's in it, so those travel only by an `@`. And
`handedOut` lists that one row and no other: a guest changes it, to put their own name and code
in or to ask the Champion for a change, and adds no task or event. When the file comes back, a
`Name` other than Guest offers the row to its Champion to save as a guest on the slab, under
another code when someone has the one it came with, and the name Guest has what differs from
`handedOut` asked about, both in the pop-up a Knight's keep has (rulings 117 and 118). Its file is named
`Guest_[Fort Name].json`.

A tab none of which travels is not in the keep, and `types` and `roles` say nothing of it.
`Shopping` is a plain tab like any other: until version 9 it travelled whole by its name, and a
fort that wants every knight to have it marks it `Shopping@`.

- **A knight's people** are the knight and the royals and guests the knight looks after (never
  the row of the Guest keep, which is nobody of the fort), which the
  `Responsibility` cell of the knight's own row says: their codes, several joined
  by `&`, or the fort's name for every royal and every guest. It never reaches another knight, the
  Champion or a row given no keep, and a slab whose cell says otherwise is refused.
  `src/lib/keeps/knights-rows.js` is the one place that rule lives.
- **A Knight's keep carries `handedOut`** in each stone that has a tab whose rows belong to
  people: by tab, each row that is one of the knight's people's, as it was when the keep was made,
  with its row of the slab.

  ```json
  "handedOut": { "Tasks": [{ "rowNumber": 4, "cells": { "Day Key": 2, "Category": "JV", "Subject": "School", "Description": "Pack the library bag" } }] }
  ```

  Those are the rows a knight may change. What differs between them and the tab's rows when the
  keep goes back to its Champion is what the knight changed, wherever the change was made: on the
  site, by hand in the file, or by an assistant. A row of the tab whose number is in `handedOut`
  and differs was changed; a row of `handedOut` with no row of that number in the tab was removed;
  a row of the tab with `null` for its number was added. A row that travels only for an `@`
  column or tab is not in `handedOut`, and nothing done to it is a change. Whoever edits the file
  leaves `handedOut` and the numbers alone, adds a row at the end of its tab, and, when removing
  a row, removes its entry from `rowNumbers`, `formulas` and `fixed` too.
- A knight is matched by name whatever the letter case and spacing of the cell that names them.
- A row whose `Category` cell names a category, not a person, belongs to the fort and stays in the
  Champion's keep.
- A tab or a column whose name starts with `000` in the slab is not read: it is in no stone and no
  keep, the Champion's included.
- A stone lists what its fort marked with `@` under `shared` (headers, by tab) and `sharedTabs`, as
  it lists stars. The mark is not part of a header or a tab's name. A Knight's keep carries neither
  list: what it holds was settled when it was made.
- On `Events`, `Tasks` and the people tab, a row that is not the knight's own travels only as its
  `@` columns, and not at all when they are blank. Such a row has no `Category` or `Code`, so
  in a Knight's keep the rows of these three tabs are the one place a row may lack a required header
  or any other header of its tab; `tests/test_fort_knight_keep.py` checks a Knight's keep against
  the stone schema with exactly that allowance.
- A stone none of whose tabs travels does not travel at all, not even as an empty shell: an empty
  `Health` tab in a knight's keep would read as "this fort has no health reminders".
- A knight no event or task names still gets a keep, with empty `Events` and `Tasks` arrays.

## Reading a keep

`src/lib/keeps/read-keep.js` decides whether a file, or a keep stored earlier, is one the pages can
draw. It is looser than the schema on purpose, so a keep written by a later version of the site
still loads:

- A field, a stone or a tab it does not know is ignored and never drawn.
- A `meta.version` higher than the site's own is refused, with a sentence asking for a reload.
- A keep below the site's own version is refused, and made again from the slab: every change to the
  format bumps old keeps out, by M's ruling of 2026-12-25, until she rules otherwise. A Champion's is
  told to upload the slab, and a Knight's to ask their Champion for a new one. A Champion's file
  on a profile that still holds its slab is made again from that slab when a page next opens
  (`remakeBumpedFile` in `src/lib/keeps/saved-slab.js`), and the page says so once; a slab that no
  longer reads leaves the file as it is, with the reason.
- A tab with no list of its headers under `headers` refuses the whole keep.
- So does a tab with no type under `types`, or one this site does not know; `Events` or `Tasks`
  with any type but its own, or another tab with one of theirs; two tabs of a type a slab has on
  one tab, anywhere in the keep; and a season-start tab or a tab kept by season whose `roles` do
  not name headers the tab lists. `types` and `roles` are read only for the tabs the keep
  carries: what a file says of any other is left behind.
- A `meta.fort` that is not a name refuses it.
- `rowNumbers`, `formulas` and `fixed` are checked entry by entry. A list shorter than its tab's
  rows is filled out as a row added since would be (`null`, no formulas, not fixed), so a row added
  at the end of a tab in the file reads. A list longer than its rows, a number given to two rows, or
  an entry of another kind refuses the keep: such a list says where rows are that it cannot.
- A `handedOut` that is not rows of cells by tab, each with a row number given once, refuses it.
- `readKeep` never throws, whatever it is given: the pages call it while they start.
- `meta.format` `keep` or `myfort`, the formats from before the rebuild, is refused with a sentence
  saying the site no longer reads them.
- A `meta.type` the site does not make yet is refused.
- The same stone given twice is refused.
- The keep must carry a days tab of fourteen rows, with `Day Key` 1 to 14 once each, and the
  stone that holds it a `fortnight.startWeekday` that is a weekday. No other stone may carry a
  `fortnight`. Every page draws from it.
- Every cell must be a string, a number, a boolean or `null`.
- A `starred` list that is not lists of header names by tab, or a `starredTabs` that is not a
  list of names, is refused: drawing the keep anyway would show what the fort starred.

A refusal is one plain sentence and changes nothing that was already saved.

## The moss

A third format sits beside a keep and is no part of it: a profile's **moss**, `meta.format:
"fort-knight-moss"`, version 1, written by `src/lib/moss/moss-store.js` and read by
`readMossText` in `src/lib/moss/moss.js`, the one reader storage, a loaded file and a profile's
file all go through. It holds what a keep never does: which tasks and events are checked off,
and the profile's temporary tasks and events. It names no fort and no person, and it has no
machine schema: `tests/moss.test.mjs` holds the reader to this section.

```json
{
  "meta": { "format": "fort-knight-moss", "version": 1 },
  "fortnightStart": "2026-12-20",
  "checked": {
    "Tasks": [{ "mark": "[\"Tasks\",[[\"Category\",\"AV\"],[\"Day Key\",\"5\"],[\"Description\",\"Water the tomatoes\"],[\"Subject\",\"Garden\"]]]", "rowNumber": 5, "place": 0 }],
    "Events": []
  },
  "temporary": [
    { "id": 1, "kind": "event", "date": "2027-01-05", "description": "Dentist", "start": "14:30", "end": null, "done": false },
    { "id": 2, "kind": "task", "date": "2026-12-24", "description": "Post the parcel", "subject": null, "done": true }
  ]
}
```

- **`fortnightStart`** is the date of day 1 of the fortnight the checks are from, or null while
  the days have no dates.
- **A check** is its row's `mark`, the slab row number it was made on (null for a row that has
  none) and its `place` among the rows with that mark and no number. The mark is the tab and the
  row's `[header, value]` pairs as JSON: only the cells a screen shows, each value as text with
  its ends trimmed, the pairs sorted by header, and a cell that shows nothing left out. It is
  readable on purpose. The reader takes any text for a mark: one that matches no row is a check
  that is not drawn, and nothing says so.
- **A temporary one** has an `id`, a whole number from 1, a `kind` (`task` or `event`), a `date`, a `description` and
  `done`; a task has a `subject` or null, an event a `start` and an `end` or null. A date is
  `YYYY-MM-DD` and a real day, a time is `HH:MM`, an end needs a start and is not before it, and
  no two share an `id`.
- **The reader refuses and never repairs**: a file that is not a moss, one of a higher version,
  or one that breaks a rule above is refused in one sentence, and what is stored is left as it
  was.
- **Where it lives.** In `localStorage` under `beinsiculous.fort-knight-moss.<profileId>`, one
  per profile. It downloads from `/profile/` as `[CODE]_[Fort Name]_moss.json`, or
  `[profile's name]_moss.json` for a profile with no keep, and rides in a profile's file as its
  `moss` part: absent when left out, null when the profile has none.
- **Never committed.** `scripts/fk_core/no_schedules.py` refuses a file of this format too.

## Where a keep lives

- **Saved on a profile.** `/fortknight/keep/` saves a keep onto the active profile, in
  `localStorage` under `beinsiculous.fort-knight-keep.<profileId>`, one keep per profile
  (`src/lib/keeps/keep-store.js`). It moves with the profile on rename, is deleted with it, and can
  be deleted on its own from `/profile/`. A knight's changes saved on the site and not yet accepted
  are a second keep beside it, under `beinsiculous.fort-knight-saved-keep.<profileId>`
  (`src/lib/keeps/saved-keep.js`): the same format, never downloaded, and removed with the keep it
  was saved over.
- **Downloaded.** The same page downloads a keep made from a slab as
  `[CODE]_[Fort Name].json`, for example `JV_Vale House.json`; a slab downloads as `[Fort Name].xlsx`. A
  character a file system refuses becomes a hyphen in the file's name only (`src/lib/download.js`).
  That file is what a Champion hands a knight, and what a person gives to an AI assistant. A knight
  loads it through the same file input the Champion uses for the slab.
- **Shown.** The Overview, the day pages and the stone pages draw the keep saved on the active
  profile. A tab the fort starred is not drawn, nor a column it starred, except a cell that ends in the mark; each still travels in the
  keep for an assistant to read.
