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

Both are at version 7: version 1 could not say which columns a fort keeps off the screen, version 2 could not say which tabs, versions 2 and 3 marked a cell with an asterisk where version 4 marks it with an exclamation point, and up to version 4 every tab had one fixed list of headers where version 5 has the fort's own beside the required ones, version 6 headed the people's column `Name` where it was `Recipient`, and version 7 tells a fort's people apart by the `Code` column. A keep older than version 7 is refused. The schemas certify what this site writes; `tests/test_stones.py` and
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
    "version": 7,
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
  "headers": { "Work": ["Block", "Timeframe"] }
}
```

- `meta.stone` is the stone's key and `meta.name` its name. `meta.categories` names the
  categories the stone is cut from, as a person writes them in a `Category` cell.
- `tabs` holds one array of rows for each slab tab the stone is cut from, under the tab's name
  as the slab has it (`Friends&Family`, with no spaces).
- A row is an object keyed by the tab's headers as its fort's slab has them, without a mark. The
  headers the slab contract requires of the tab are always among them (`required` in
  `src/lib/slab/contract.js`, which for `Operations` is `Day Key` and `Weekday` and for
  `Spirituality&Development` is nothing); the rest are the fort's own, so no two forts' rows need have the
  same keys. Every header of the tab is present in every row, and nothing else is.
- `headers`, beside `meta` and `tabs`, lists each tab's headers in the slab's order, an empty
  tab's too: `"headers": { "Work": ["Block", "Timeframe"] }`. That list is the order of a tab's
  columns. The keys of a row are not: a JSON object written by a browser puts a header that is a
  whole number, such as `2026`, before every other. In a Knight's keep the list covers only the
  tabs that travel.
- A cell is a string, a number, a boolean, or `null` for a blank. A time of day is `"HH:MM"` and a
  date is `"YYYY-MM-DD"`.
- Nothing is interpreted. A stone carries the plan as the fort wrote it, and a row stays in the
  stone of the tab it was written on: a `Tasks` row whose `Category` cell says Cleaning is still a
  task.
- An empty tab is an empty array, except `Operations` (below).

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
starred column has no `starred`. In a Knight's keep the list covers only the tabs that travel. Nine headers cannot be starred,
because the site reads their columns (`HEADERS_THE_SITE_READS` in `src/lib/slab/contract.js`), and a
slab that stars one is refused.

**A stone whose fort starred any of its tabs carries `starredTabs`**, a list of those tabs' names:

```json
"starredTabs": ["Meals"]
```

A fort ends a tab's name with the mark in its slab (`Meals!`) to keep the whole tab off the screen.
The tab is read, cut and carried like any other, under its name without the mark. Any of the ten
tabs may be starred. In a Knight's keep the list covers only the tabs that travel.

**The Fix Knit stone carries one more thing**, a `fortnight` object beside `meta` and `tabs`:

```json
"fortnight": { "startWeekday": "Sunday", "operationsAreDefault": false }
```

`startWeekday` is the `Weekday` of day 1 on the `Operations` tab, the weekday the fort starts its
fortnight on. When the slab's `Operations` tab is completely empty, the stone holds fourteen default
rows numbered 1 to 14 from a Sunday, with every other cell `null`, and `operationsAreDefault` is
`true` so a page can say the days are a starting point and not the fort's own plan.

## A keep

```json
{
  "meta": {
    "format": "fort-knight-keep",
    "version": 7,
    "type": "Knight",
    "person": "Juniper Vale"
  },
  "stones": [
    {
      "meta": { "format": "stone", "version": 7, "stone": "fort-knight", "name": "Fort Knight", "categories": ["Shopping", "Events", "Tasks"] },
      "tabs": {
        "Shopping": [
          { "Points": 3, "Requirements": "Replaces something worn out" }
        ],
        "Events": [
          {
            "Day Key": 3, "Description": "Library story hour", "Estimated Start": "10:00", "Estimated End": "11:00",
            "Flexibility": "Fixed", "Travel/Prep Complete": "09:30", "Time Start": null, "Time Finished": null,
            "Category": "Juniper Vale", "Link": "https://example.org/story-hour"
          }
        ],
        "Tasks": [
          { "Day Key": 2, "Category": "Juniper Vale", "Subject": "School", "Task": "Pack the library bag" }
        ]
      }
    }
  ]
}
```

The example shows one of the keep's stones, with one row of each tab.

- `meta.type` is the type of keep. This site makes `Champion` and `Knight`. A Royal's and a
  Guest's keep are named by a slab and listed on the page, and are not made yet; a Public keep is
  not made either.
- `meta.person` is who the keep is for: the `Code` cell of their `Friends&Family` row. It is
  `null` only for the Champion's fort of a fort whose `Friends&Family` tab is empty.
- `stones` is an array of stones, each in the stone format above.

Who receives which keep is the fort's choice, written in the `Keep` column of its `Friends&Family`
tab.

### What a Champion's fort carries

Every stone, whole: all eight, in the order of the table above.

### What a Knight's keep carries

| stone | tab | what travels |
|---|---|---|
| Fort Knight | `Shopping` | every row |
| Fort Knight | `Events` | the rows whose `Category` cell names the knight, alone or among several codes joined by `&` |
| Fort Knight | `Tasks` | the rows whose `Category` cell names the knight, alone or among several codes joined by `&` |
| Fix Knit | `Operations` | every row, with the stone's `fortnight` object |
| Folk Knowledge | `Friends&Family` | the knight's own row |
| Fret Knot | `Work` | every row |
| Foe Kiss | `Spirituality&Development` | every row, but only the columns the site reads: `Season`, `Season Start On The Sunday...` and `Emoji`. They are what date a knight's days. A tab that has columns but not both of the first two does not travel |
| Fork Knife | `Meals` | every row, but only `Season` |
| Fresh Keep | `Cleaning` | every row, but only `Room` |
| any | a tab whose name ends in `@` in the slab | every row, whole |
| any | a column whose header ends in `@` in the slab | every row of its tab, other people's included, with that column |

- A knight is matched by name whatever the letter case and spacing of the cell that names them.
- A row whose `Category` cell names a category, not a person, belongs to the fort and stays in the
  Champion's fort.
- A tab or a column whose name starts with `000` in the slab is not read: it is in no stone and no
  keep, the Champion's included.
- A stone lists what its fort marked with `@` under `shared` (headers, by tab) and `sharedTabs`, as
  it lists stars. The mark is not part of a header or a tab's name. A Knight's keep carries neither
  list: what it holds was settled when it was made.
- On `Events`, `Tasks` and `Friends&Family`, a row that is not the knight's own travels only as its
  `@` columns, and not at all when they are blank. Such a row has no `Category` or `Code`, so
  in a Knight's keep the rows of these three tabs are the one place a row may lack a required header
  or any other header of its tab; `tests/test_fort_knight_keep.py` checks a Knight's keep against
  the stone schema with exactly that allowance.
- The Fun Knee stone, with no column the site reads, does not travel unless the fort marks some of it: no stone travels at all, not even as empty
  shells: an empty `Health` tab in a knight's keep would read as "this fort has no health
  reminders".
- A knight no event or task names still gets a keep, with empty `Events` and `Tasks` arrays.

## Reading a keep

`src/lib/keeps/read-keep.js` decides whether a file, or a keep stored earlier, is one the pages can
draw. It is looser than the schema on purpose, so a keep written by a later version of the site
still loads:

- A field, a stone or a tab it does not know is ignored and never drawn.
- A `meta.version` higher than the site's own is refused, with a sentence asking for a reload.
- A keep below the site's own version is refused, and made again from the slab: every change to the
  format bumps old keeps out, by M's ruling of 2026-12-25, until she rules otherwise. A Champion's is
  told to upload the slab, and a Knight's to ask their Champion for a new one.
- A `headers` that is not lists of header names by tab refuses the whole keep.
- `meta.format` `keep` or `myfort`, the formats from before the rebuild, is refused with a sentence
  saying the site no longer reads them.
- A `meta.type` the site does not make yet is refused.
- The same stone given twice is refused.
- The keep must carry the Fix Knit stone with a `fortnight.startWeekday` that is a weekday and at
  least one `Operations` row, each with a whole-number `Day Key` from 1 to 14. Every page draws
  from it.
- Every cell must be a string, a number, a boolean or `null`.
- A `starred` list that is not lists of header names by tab, or a `starredTabs` that is not a
  list of names, is refused: drawing the keep anyway would show what the fort starred.

A refusal is one plain sentence and changes nothing that was already saved.

## Where a keep lives

- **Saved on a profile.** `/fortknight/keep/` saves a keep onto the active profile, in
  `localStorage` under `beinsiculous.fort-knight-keep.<profileId>`, one keep per profile
  (`src/lib/keeps/keep-store.js`). It moves with the profile on rename, is deleted with it, and can
  be deleted on its own from `/profile/`.
- **Downloaded.** The same page downloads a keep made from a slab as
  `fort-knight-keep-<type>-<person>.json`, for example `fort-knight-keep-knight-juniper-vale.json`.
  That file is what a Champion hands a knight, and what a person gives to an AI assistant. A knight
  loads it through the same file input the Champion uses for the slab.
- **Shown.** The Overview, the day pages and the stone pages draw the keep saved on the active
  profile. A tab the fort starred is not drawn, nor a column it starred, except a cell that ends in the mark; each still travels in the
  keep for an assistant to read.
