# The app (frontend-only)

There is no backend and no build step feeding the pages. The web frontend, the data, the Python
tooling and the surviving JS modules are all in **this** repository (`insiculous_web` —
beinsiculous.com). (The zero-install legacy viewer was removed on 2026-08-16; the two faces moved
onto beinsiculous.com on 2026-08-17, and the FortKnight repository that had stayed canonical for the
data was folded in here on 2026-08-18 — one project, one repo, no sync step.)

## The face: slabs in, keeps out, a fortnight shown

Rebuilt on 2026-12-24, in what is called the transition stage. What the product is, its words and
its rulings are in the working set's `docs/fort-knight.md`; this section says what the code does.

A fort plans its fortnight in one spreadsheet, the **slab**: ten tabs, one per category. Its
Champion chooses that file on the face. The browser reads it, chisels it into eight **stones**,
and makes a **keep** for each person the slab names one for. A keep is a JSON file. It is saved
onto the profile active in that browser, or downloaded and handed to someone, who loads it on
their own device. **Nothing is uploaded, and there is no backend to upload to.**

### The pages

| route | what it does |
|---|---|
| `/fortknight/` | **Overview.** Prose saying what the product is, which is also the no-keep state and the no-JavaScript fallback. With a keep saved on the active profile, the fortnight takes the prose's place: a strip of seven day tiles, the card of today (weekday and date, day number, the kind of day (the rhythm column's name, such as `/MEAL/TASK/`'s, with the `Day Type`, or with the weekday where there is none), the 7:30 AM inspection, its tasks and events counted in two circles that link down to the lists, and a line for each stretch of time the day is in: its season, with a link to the page of each tab kept by season, and the `Work` block the clock is in), the second week's strip, the Fort Knight stone's three tabs as they stand today (today's tasks under their subjects and today's events, each with an **All 14 days** button, and the `Shopping` tab whole; `src/lib/keeps/stone-sections.js`), and the wheel of the year's seasons with its list. A wheel's slices and its list carry numbers, or the emojis of the tab's `Emoji` column when every slice has one of its own (`src/lib/keeps/emoji.js`). The Fort Knight stone is the agenda itself, so the Overview is where it is drawn and it has no page of its own. Where fourteen tiles fit in a row the two weeks sit side by side at the top. Each tile links to its day page. No Create-a-profile button: saving a slab or a keep on `/fortknight/keep/` makes the profile. |
| `/fortknight/keep/` | **Keep.** One file input takes a slab (`.xlsx`) or a keep (`.json`), told apart by content. A slab is read and chiselled, saved onto the active profile as the file it was, and the page draws the fort it builds under the heading `Fort: <name>`, with the file button now saying Upload Keep: the Champion's keep, each knight's keep, and a line each counting the royals and the guests, who have no keep of their own, with a Download button for the Guest keep under the guests when the slab has its row, and for a Champion an Upload button beside it that takes a guest's file back, asked about in the same pop-up of differences as a knight's keep: one with a name of the guest's own is a row to tick, saved as a guest on the slab, with a Code box when someone of the fort already has the guest's code, the one thing typed there, and one still named Guest has the changes to its row to tick. The profile's own file has Remove from profile and Download under its name; each other has Set as profile’s keep beside its name and Download under it, and Upload on a Knight's for a Champion. With no profile saved, choosing a file first asks for a profile's name; a slab read with none named lists its keeps under **The file you chose**, each to save or download. The Slabs and Keeps panel of `/profile/` draws the same fort under the saved slab, and downloads or imports the whole profile as one file. A keep file is checked and offered for saving under the same heading. A refused file changes nothing; the status line says why. |
| `/fortknight/days/1/` to `/fortknight/days/14/` | **A day.** The Overview's fortnight with this day in the card instead of today, drawn by the same code (`src/lib/keeps/fortnight-view.js`), without the wheel. The block of the day is shown on today's card only. Previous and next links count from 1 to 14; the brand and the Stones dropdown lead back to the Overview. |
| `/fortknight/<stone>/` | **A stone.** One page for each of seven stones through `src/pages/fortknight/[stone].astro`: `fixknit`, `forkknife`, `freshkeep`, `folkknowledge`, `foekiss`, `funknee`, `fretknot`. Each tab is drawn as it stands today, by the type its columns give it and never by its name (`src/lib/keeps/stone-today.js`): a tab kept by day (the days tab, `Events`, `Tasks`) shows today's rows, and says so when there are none, with an **All 14 days** button; a tab kept by season (the season-start tab and each tab with a `Season` column) shows the row of the season it is, with **Next season** and **All seasons** buttons, the wheel of the year and a link to each other tab kept by the same seasons; the blocks tab shows the row of the block the clock is in, with **Next block** and **All blocks** and, when the blocks make up one whole day, a wheel of the day. The people tab shows the row of the person the keep is for, with an **All fort knights** button that lists every row under Champion fort knights, Guest fort knights, Royal fort knights and Fort knights, then the rows that receive no keep (`src/lib/keeps/fort-knights.js`). Any other tab with no time in it is a table of all its rows. The eighth stone, Fort Knight, is drawn on the Overview, and `stonePath()` in `src/lib/faces.js` sends every link to it there. A tab whose name the fort marked with `!` shows one sentence saying so. When the days have no dates a tab kept by day or by season is drawn whole. |
| `/fortknight/options/`, `/fortknight/<stone>/options/`, `/fortknight/hidden/options/` | **Options.** Where a Champion changes the slab, one page for each stone and one, Hidden, for every tab the slab marks with `!` (such a tab is on no stone's page, so its stone's options page only says it is changed on Hidden). Each tab's panel folds to its heading with the button at its top right, and under the Save panel every options page links to the others, Hidden last. A stone's page is opened by the **Options** button a stone's page and the Overview show to a Champion's profile. Every row of the stone's tabs is a disclosure of labelled inputs, called by its `Description` where it has one and otherwise by its first cells, never by its row number, the off-screen columns included; a row can be marked for removal or added (not on the days tab), and a formula cell is shown without an input. A cell that takes one of a few values is a dropdown; one whose choices come from another column (a `Responsibility`, a `Category`, an inspected room) is shown and not offered while saved changes to that column are not yet the profile's; and a box that cannot be empty is marked with an asterisk and highlighted when Save finds it empty. **Save** keeps the changes in this browser as the saved slab, and a change the slab's reader refuses is not saved and is said beside its tab. A row with something typed in it also shows a round check mark that saves the whole page as Save does, and every check mark fills for a moment when the save goes through. The Overview, the day pages and the stone pages show the saved changes from then on, each highlighted and tagged, with what the profile's slab says under it and the removed rows listed, and carry an **Accept changes** and a **Delete all changes** button above them, until the saved slab is made the profile's: a pop-up offers that on leaving the page, and the Slabs and Keeps panel of `/profile/` has a button for it and one that deletes every change. Choosing a newer slab, or importing a profile, over saved changes offers each change to the new slab in a pop-up and lists what was not taken, with a button that copies it. With no slab saved on a Champion's profile the page is one sentence saying what it needs. **On any other profile the same pages change the keep.** A knight sees the button on the Overview and Folk Knowledge, the stones with rows of their own, and changes the rows handed out as theirs, their own and those of the people they are responsible for: every cell but a formula, `Code`, `Keep` and `Responsibility`, with tasks and events added and removed, and a changed or removed row put back as it was handed out. A row the fort gives every keep is shown and not changed, and a tab that is the fort's is a sentence. **Save** keeps the changes in this browser as the saved keep, which is shown and settled as the saved slab is: the knight's pages highlight each change with what the profile's keep says under it, a pop-up on leaving the page offers to make the saved keep the profile's, and the Slabs and Keeps panel of `/profile/` has a button for that and one that deletes every change. A day outside 1 to 14 or a `Category` that names nobody of the knight's is refused beside its cell. **Your changes** lists what differs from the rows as they were handed out. A downloaded keep carries those that are in the profile's keep, and the page says to send that file to the fort's Champion, who takes each change into the slab or leaves it from the Slabs and Keeps panel of `/profile/`. |
| `/fortknight/achievements/` | **Achievements.** The active profile's unlocked fortnight achievements, read from the site's achievement store. |

- **Dates come from the seasons.** A season starts on the day its row of the
  season-start tab says, in words, under the column whose header starts `Season Start`, and restarts
  the fortnight on day 1; a season with an odd number of weeks ends in a transition week that
  belongs to no fortnight. `src/lib/keeps/fortnight-calendar.js` reads the words against a short
  list (daylight saving starting and ending by the United States' rule, Easter, eight named days,
  a day of a month, each alone or with *before*, *after*, *on or after* or *on or before*) and
  hands a rule to `src/lib/shared/fortknight-rules.js`. A slab has one season at least. Words
  that are not on the list are not guessed at: the days are then Day 1 to Day 14 with no dates
  and no today, and the page says which words it could not read. **A Knight's keep carries each season's name and
  the words for its start, so a knight's days have the Champion's dates.** A fort whose fortnight starts on a weekday
  other than Sunday has its seasons start on that weekday, which is a recommendation and not yet
  a ruling. "Today" and the block of the day follow the device's own clock.
- **A page with nothing to show says which case it is.** No keep is saved; the saved keep does not
  carry this stone (a Knight's keep carries only some of them); a tab is empty; or here are the
  rows.
- **The mark is an exclamation point** (`OFF_SCREEN_MARK` in `src/lib/slab/contract.js`). It was an asterisk until 2026-12-25, and the code and the stone format still say *starred*. A spreadsheet file allows no asterisk in a tab's name, so Google Sheets dropped it on export. A header still written with an asterisk is refused with a sentence naming the new mark.
- **A starred tab is not drawn.** A fort ends a tab's name with the mark in its slab (`Meals!`) to
  keep the whole tab off the screen. The site still reads the tab, so a starred
  `Spirituality&Development` still dates the days, and the keep still carries it for an assistant.
  Its stone page, or the Overview for a tab of the Fort Knight stone, says the tab is starred and
  shows none of it; the day's card and the day pages leave out its lists, its counts and its names. The stone lists such tabs under `starredTabs`.
- **A starred column is not drawn.** A fort puts the mark in a column's header in its slab to keep
  that column off the screen, and ends a cell of it with the mark to show that one cell anyway
  (`shownValue` in `src/lib/keeps/shown-value.js`). The stone lists its starred columns under
  `starred`, the Overview, the day pages and the stone pages all honour it, and a stone page
  says how many columns it leaves out. The column still travels whole in the keep for an
  assistant to read. Folk Knowledge is where a fort is expected to use it: a Knight's keep
  carries only the knight's own row there.
- **Tables stack.** A tab is drawn as a table with explicit table roles. Below a tablet's width
  each row stacks into a list of header and value, and a tab with more than six columns is
  stacked at every width.
- **A keep is never treated as markup.** `src/lib/keeps/keep-view.js` builds with `createElement`
  and `textContent`, and a `Link` cell is drawn as a link only when it is plainly a web address.

### The menu

`faceNav()` in `src/lib/faces.js` is the menu, and `src/components/FaceNav.astro` draws it:
**Keep**, a **Stones** dropdown of the eight stones, and **Achievements**. **Fort Knight** leads the
dropdown and opens the Overview, which draws that stone. Each of the other seven is listed by its
category (M, 2026-12-29), so Fix Knit's entry says **Operations**; the address it opens
(`/fortknight/fixknit/`) and that page's heading keep the stone's name, with the category under it. The dropdown is a `<details>`
that closes on Escape, on a click outside it and when focus leaves it.

**Every entry has a page, and that is checked.** `scripts/postbuild-check.mjs` fails the build
when a `faceNav()` entry has no route in `dist/`.

**Removed URLs hard-404.** `/fortknight/{build,questionnaire,assistant,ask}/` and every
`/forkknife/*` URL return 404. Redirect stubs are scoped to moves, not removals: `myfort` →
`keep/`, `settings` → `/profile/`, `allocations`, `fortnight` and `fortknight` → the Overview (the Fort Knight stone's page moved onto
it on 2026-12-25), and `fixknitt` → `fixknit/` (Fix Knitt was respelled Fix Knit on 2026-12-24).

### The code

| step | module | what it does |
|---|---|---|
| the contract | `src/lib/slab/contract.js` | the ten tabs, the eight stones and the tabs each is cut from. Its twin is the `slab-contract` block of the working set's `docs/fort-knight.md`, held by the working set's `scripts/check-slab-contract.sh` |
| the types | `src/lib/slab/tab-types.js` | what a tab holds, which its columns decide (people, days, season starts, blocks, rooms, kept by season, plain; `Events` and `Tasks` by name), with the headers each type must have and the ones the site reads when a tab has them. Every other column is the fort's own |
| the file | `src/lib/slab/zip.js`, `xml.js`, `xlsx.js` | read an `.xlsx` in the browser with no dependency; a time arrives as `"HH:MM"` and a date as `"YYYY-MM-DD"` |
| the reader | `src/lib/slab/read-slab.js` | checks the workbook against the contract and the types and returns the ten tabs as plain rows, or one plain sentence naming the tab and the cell. It refuses and never repairs |
| the chisel | `src/lib/slab/chisel.js` | cuts the tabs into the eight stones |
| the keeps | `src/lib/keeps/make-keep.js` | lists who the slab names a keep for and makes a Champion's or a Knight's |
| the check | `src/lib/keeps/read-keep.js` | decides whether a picked or stored keep can be drawn |
| the storage | `src/lib/keeps/keep-store.js`, `profile-keeps.js` | one keep per profile, and a profile and its keep kept together |
| the drawing | `src/lib/keeps/keep-view.js` | the table and the wording every keep-fed page shares |
| the patcher | `src/lib/slab/patch-slab.js`, `sheet-spans.js`, `write-zip.js`, `cell-kinds.js` | sets a cell, empties a row or adds one in the slab's own text, and puts every other entry of the file back byte for byte |
| the editor | `src/lib/keeps/editable-tab.js`, `row-editor.js` | the model of an options page, and its labelled inputs |
| the changes | `src/lib/keeps/changes.js`, `take-changes.js`, `changes-dialog.js` | what differs between two sets of rows, paired by slab row number, and the pop-up that takes each change or leaves it |
| the saved copies | `src/lib/keeps/saved-slab.js`, `saved-keep.js`, `saved-view.js`, `saved-marks.js`, `saved-changes-bar.js` | a Champion's saved slab and a knight's saved keep, the pages that draw them with each change marked, and the two buttons that settle them |
| a knight's side | `src/lib/keeps/knights-rows.js`, `knights-keep.js` | which rows are a knight's to change, and the keep with a change in it |
| a keep coming back | `src/lib/keeps/returned-keep.js` | reads the file a knight sent, works out again whose rows are whose, and sorts each change |
| the moss | `src/lib/moss/moss.js`, `moss-store.js`, `moss-view.js`, `temporary-view.js`, `moss-dialog.js`, `moss-panel.js` | what a moss holds and its one reader, where it is stored and the one way it is written, the boxes, counts and resets a page draws, the temporary ones and their form, the pop-up they share, and the Profile page's panel |

None of these makes a request. The two formats are specified in `docs/keep-format.md`.

### Keeps and storage

- **Two types are made.** A Champion's keep is every stone whole. A Knight's keep holds the people
  tab's row of each of their people (the knight, and the royals and guests their `Responsibility`
  cell names), the `Events` and `Tasks` rows that name one of them, the days tab and the blocks tab
  whole, of the season-start tab, a tab kept by season and the rooms tab only the columns the site
  reads, and of a plain tab such as `Shopping` nothing. A column or a tab the
  fort ends with `@` in its slab travels in every keep, a column with every row of its tab and a
  tab whole. A royal has no keep of their own (ruling 114). The one Guest keep a fort's guests share is made for the row of the people tab whose `Name` and `Keep` cells both say Guest: that row as the screen shows it, and what every keep is given (ruling 115). A Public keep is not made yet.
- **One keep per profile.** A keep is stored in `localStorage` under
  `beinsiculous.fort-knight-keep.<profileId>`, apart from the settings record that holds the
  profiles. Saving onto a profile that already holds a keep asks first. A profile that is active
  but not saved yet is saved with the keep.
- **A profile and its keep stay together.** Renaming a profile moves its keep, deleting a profile
  deletes its keep, and no new profile can take a name a keep is stored under. Each operation is
  ordered so that a write the browser refuses leaves the person with what they had.
- **`/profile/` shows what is on the device.** The Slabs and Keeps panel says whose keep the active profile
  holds and deletes it, lists any keep stored under a name no saved profile has so it can be
  deleted, and, when a keep from before the rebuild is still stored, says so and offers to delete
  it. On a Champion's profile each Knight's keep the slab makes has **Upload** beside Download: it
  takes the file that knight sent back, refuses in a sentence one that is not that person's keep of
  this fort, and opens a pop-up listing what differs in it from the rows as they were handed out.
  Each change has a tick box, unticked, or is shown with the reason the site rejects it; a removed
  row that names several people has three answers in its place (keep it for everyone, for the others
  only, or remove it). The ticked changes go into the profile's slab, the stored keep is made again,
  and a second pop-up lists what was left or rejected, with a button that copies it. With changes
  saved on the site, a pop-up first offers to make the saved slab the profile's or delete them.
- **The old web keep is not read.** The key `beinsiculous.keep` is only ever removed. A file in
  the old format chosen on the Keep page is refused with a sentence saying so. That format's
  reader, writer, pages and schema are preserved at the git tag `web-keep-parked`.
- **Stored wreckage is forgotten; a keep the page cannot draw is kept.** Stored text that does
  not parse is removed. A keep that parses and is refused is usually one from a newer version of
  the site open in an older tab, so it is left alone and the page says so.

### The moss

A profile has a **moss** beside its keep (rulings 121 to 126): a JSON file of its own that holds
which tasks and events are checked off, and its temporary tasks and events. It is never part of
a slab, a stone or a keep. Its format is in `docs/keep-format.md`.

- **Every task and event a page lists by day has a box**: on the Overview, a day's page and the
  `Tasks` and `Events` tabs, today's rows and all fourteen days alike. The circles on a day's card
  say how many are left (`2`) and the tallies on the strips how many are left of how many
  (`2 of 5`), from the one list the page draws (`listOn` in `src/lib/keeps/fortnight-plan.js`). A done row is struck through
  and says *done*. A check changes its own row where it stands, so focus stays on the box.
- **A check holds on to its row by what the row says on the screen** (`rowMark`): replace the
  slab and every row that still reads the same is still checked. A cell kept off the screen is
  no part of it.
- **A temporary task or event** is typed in a pop-up form from **Add a temporary task** or **Add
  a temporary event** under either list, is fixed to a date, and is drawn with the slab's on
  that date with the word *temporary*, a box, **Change** and **Erase**. One dated on none of the
  fourteen days is under *Dated outside these fourteen days*. One of a tab the slab marks with
  `!` is in the **Moss** panel at the top of `/fortknight/hidden/options/`.
- **A day does not hold the same task twice.** The slab's reader refuses two rows of `Tasks`
  that read the same on one day, and the form refuses a temporary task that says what another,
  or one of the slab's, does on that day.
- **Reset tasks, Reset events and Reset fortnight** each open a pop-up that asks *Are you sure?*,
  lists what was not checked off, copies the list, and resets only when the moss is still the
  one it listed. Reset fortnight also erases the temporary ones it lists.
- **A moss of an earlier fortnight is not cleared unasked**: a sentence says which fortnight it
  is from, with Reset fortnight beside it.
- **Storage.** One moss per profile, in `localStorage` under
  `beinsiculous.fort-knight-moss.<profileId>`. `changeMoss` in `moss-store.js` is the one way it
  is changed and holds the profiles' lock; it is never called from inside that lock. A moss
  moves with its profile on a rename and is deleted with it, and outlives the keep or slab it
  grew on. A stored moss the site cannot read is never written over unasked: the page says so,
  with Download and Delete.
- **`/profile/` has a Moss panel**: what the moss holds in one line, **Download**
  (`[CODE]_[Fort Name]_moss.json`), **Load a moss file**, which replaces the profile's after a
  question, **Reset fortnight** and **Delete**. A moss stored under a name no profile has is
  listed with the keeps and slabs stranded that way. A profile's file (version 3) carries the
  moss, with a tick box for download and import; with the box ticked, a moss in it that does
  not read refuses the whole import.

### What holds "never uploaded"

- `scripts/fk_core/no_schedules.py`, run by `validate.py`, refuses any committed JSON that is a
  stone, a keep in the new format or either old one, a champion keep or a moss, and exempts no file.
  `*.xlsx` is gitignored. The tests and gates build an invented household's slab in memory
  (`tests/slab_fixture.mjs`) and make their keeps from it.
- `scripts/offline-check.mjs` (`npm run offline`, in `npm run verify` and the deploy workflow)
  cuts the network, uploads the invented slab, saves the Champion's keep, downloads a Knight's
  keep, loads that file back and opens the pages that draw the saved keep. It checks a task off,
  adds a temporary one, and downloads a moss and loads it back. Any request made while
  a page holds a household's file fails the gate.
- The accessibility, announce, keyboard and layout gates audit the keep-fed pages with a
  Champion's keep made the same way (`scripts/lib/a11y-scenarios.mjs`). Only the accessibility
  gate, `scripts/a11y-check.mjs`, audits them a second time with a Knight's keep.

### Not built yet

Category slabs (a tab that points at one is refused with a plain message), a Public keep, a ruled season rule for a fort that does not start on a Sunday, and defaults for an
empty tab.

### What came before

The creation chain (the Build, Questionnaire and Assistant pages, the builder JavaScript graph in
`src/lib/shared/`, six Python CLIs and half of `fk_core`, the committed bundle and its
`/bundle.json` endpoint) was removed from `main` on 2026-08-30 and is preserved at the annotated
tag `creation-chain-parked`. **Nothing under `src/` reads `data/`**: the committed bundle was the
only path from the repository's data to a rendered page, so `data/` is a person-neutral vocabulary
that `validate.py` checks and that ships nowhere.

**Recovery, and why the tag alone is not enough.** `creation-chain-parked` lives on origin and
preserves the functional chain, but it pins the **2026-08-26** snapshot — before the 2026-08-28/29
naming settlements. So `git show creation-chain-parked:PATH` recovers the parked *pages*, while a
file's state *at removal* comes from `main` history: the removal commit's parent. Restoring from the
tag alone would reintroduce naming drift. The face branches `fortknightdev` and `forknifedev` are
that chain's playgrounds, never merge, and have been local-only since 2026-08-29 — deleted from
origin and kept off it by tracked `hooks/pre-push`, installed by the working set's `scripts/setup.sh`.

**In "The site" below, the bullets marked as the parked design describe that chain**, not the
site. They are kept as the design record the chain was built against; read them as history.

## The site
beinsiculous.com is one Astro 7 build, deployed to Cloudflare as a static-assets Worker. It carries two surfaces
that deliberately look like two different websites:
the **Be Insiculous studio** (`/`, `/games/`, `/devlog/`, `/engine/` — its own `BaseLayout.astro`),
and the FortKnight planner face under `FaceLayout.astro`, with its own skin.

Multi-page, no UI framework. `npm install` once, then:
- `npm run dev` / `npm run build` / `npm run preview`; `npm run validate` after any change under
  `data/`, and `npm run verify` for everything CI gates on. **There is no `npm run data`** — it ran
  `build.py`, which is gone.
- **No generated tree.** `build/fortknight.bundle.json`, the `/bundle.json` endpoint that re-served
  it and `scripts/build.py` were all deleted on 2026-08-30, and with them the only path from `data/`
  to a rendered page: nothing under `src/` reads `data/` now. So `data/` is a validated vocabulary
  that ships nowhere, and there is nothing to regenerate or commit alongside a data edit. The
  surviving JS modules live in `src/lib/shared/` — three of them are twins `tests/helpers.py` drives
  through node against their Python counterparts (see "Shared modules" below).
- **One face live, one profile** (`src/lib/faces.js`, `FaceLayout.astro`): **FortKnight** under `/fortknight/`
  (🏰🛡️) is the live face. Its menu is **Keep**, a **Stones** dropdown of the eight
  stones, and **Achievements** (see "The menu" above). Achievements boards the active profile's
  unlocked fortnight achievements.
  **Fork Knife** under `/forkknife/` (🍴: the fortnight menu) had its routes removed on
  2026-08-28, and everything about it in this bullet — and the profile-driven FortKnight pages in the next two —
  is the parked creation chain's design, kept here as its contract. That design gave each face the same
  four-page menu **Overview · <its building page> · Questionnaire · Assistant**, where the building page is the one
  that adds things by hand and is named for its face — Fork Knife's **Spoon Feed** (`/forkknife/spoon-feed/`) and
  FortKnight's **Build** (`/fortknight/build/`), both declared as `FACES[face].build` in `src/lib/faces.js` and
  assembled by `faceNav()`; the shared **Profile** page at `/profile/`. `/` is the
  Be Insiculous studio home, not a face. The header's switcher sits left of the brand: the **studio button** (💧,
  `STUDIO.logo` in `src/lib/faces.js`) back out to the studio site. Every page takes a
  `face` prop (`fortknight` | `fork-knife` | null on Profile), and the face decides the page's skin and tab icon
  (`FACES[face].theme` / `.favicon`) — so the face and the studio read as two different websites. Profile
  belongs to neither, so it takes the studio's: it is a `BaseLayout` page whose look lives in the
  site's own `src/styles/global.css`, with its planner widgets styled by `src/styles/app-widgets.css`
  (`themes.css` is mirrored from this repo and knows only the one
  face), and its chrome is the studio's too — the `be_insiculous` wordmark, a `STUDIO_NAV` of Games ·
  Achievements · FortKnight,
  the studio `beinsiculous.jpg` tab icon, and no emoji switcher, those two links already going everywhere it went. Both faces read and write the same on-device profile (one localStorage, one `settings.weightsProfiles`) —
  each face's questionnaire is its settings, and each of the four writing pages saves only its own answer keys over
  the profile *as stored at save time* (`pickAnswers` in `weights-rules.js` over the key sets the chain's
  `answer-keys.js` named — deleted on `main` with the rest of the chain, preserved at the tag
  `creation-chain-parked`: Spoon Feed owned `mealPlan`, Build owned `mealPlan` + `standingAppointments` + `tasks`,
  Fork Knife's questionnaire owned `FORKKNIFE_ANSWER_KEYS`, FortKnight's owned the rest), so none wipes another's,
  whatever tab or page saved last. Once a profile is saved on the device the top right shows the **profile dropdown** (every saved
  profile, the active unsaved one marked, and *New profile…*: switching makes that profile active and reloads the
  page, *New profile…* prompts for a name and opens the current face's Questionnaire — `data-questionnaire-href`;
  `FaceLayout.astro` re-renders it on the `fortknight:settings-saved` event that Save and Apply dispatch, and a page with
  unsaved edits can veto a switch by cancelling `fortknight:profile-switch`) and a **⚙ Profile** link.
  *(Of that switcher, only the dropdown survives: the two custom events and the
  `data-questionnaire-href` were removed on 2026-08-30 with the pages that fed them. "New profile…" went
  with them and came back on 2026-12-26 as the dropdown's last option, which asks for a name and saves
  an empty profile.)* Old URLs keep
  working through meta-refresh stubs: `/fortknight/settings/` → `/profile/`, and
  `/fortknight/allocations/` and `/fortknight/fortnight/` → `/fortknight/`. **`/fortknight/ask/` no
  longer redirects** — it pointed at the Assistant, which is removed, so it was deleted with it and
  now 404s.
- FortKnight pages (the parked design — the live pages are the ones in "The pages" above): `/fortknight/` **Overview** — the fortnight grid + date resolver (navigates to the resolved day) and, below it,
  time by category (bars rendered from the active profile by `src/lib/shared/allocations-rules.js` — the "Weights"
  view always, the "Focus grid" view once the profile has a grid, "Proposed grid" for the generator's proposal
  recomputed for the resolver's date) — **rendered from the
  person's settings**: the prerendered cards carry the bundle's days only as no-JS /
  pre-hydration fallback (day keys and `—` on the neutral data; a `<noscript>` note says so); the client replaces every card's focus line
  and chips from the active profile's weights (`activeWeights(settings)`; or, on a fresh device / a save from before this version,
  weights derived on device from the saved answers or the typical-person defaults —
  `userWeightsFromAnswers`): one chip per focus block of the person's day (a `flexible` block shows
  no header), the focus from `weights.blockFocusGrid` (the person's own grid — an adopted proposal — or the
  import applied on the Assistant page; `—` until either exists), `•` on standing appointments and imported
  appointment blocks, an "appointments" tag on the appointment weekdays, and a day-focus line when one focus
  leads the day outright. A **Your grid / Proposed grid** switch shows the generator's proposal
  (`docs/generator.md`, recomputed on the page for the season of the resolver's date; differing cells outlined,
  reason in the tooltip, *Why each cell* lists them all with the warnings); **Use this grid** writes it to
  `answers.blockFocusGrid`, re-derives and saves the active profile; **Drop your grid** removes it again;
  `/fortknight/days/<dayKey>/` (14 day pages: a prerendered shell — label, week, weekday — and a body rendered
  from the active profile by `src/lib/shared/day-plan.js`: the person's blocks with the imported focus and
  appointment block, the generator's proposed activities for that day (`docs/generator.md`, generated live for
  the person's own grid — or the proposed grid when they have none, the note says which — listed with a
  ` · proposed` suffix; *Show proposed activities* hides them for the session), the imported fixed activities of that day key (placed by their `block`, else by
  start time, else listed "outside your blocks"), the standing appointments landing on it, the Fork Knife menu line
  and the menu line from the import's `meals`; "no import applied yet" otherwise), `/fortknight/questionnaire/` — **the questionnaire is the answers**:
  the form rendered from `bundle.questionnaire` — the sections without a `face` (Startup, Your day and year,
  Your week, Focus, About you; typical-person defaults, one collapsible row per
  category whose slider scales its subjects, live share + block-split preview, Startup Q2 no longer holds the
  commitments and tasks editors — they are the Build page's — but still counts what the profile has and links to the
  two ways in, by hand on `/fortknight/build/` or uploaded on the Assistant page, and still shows what that page
  applied (`docs/importers.md`)); each question renders through
  `components/QuestionField.astro` (the wrapper + the simple kinds `number`, `multi-select`, `single-select`, `text`,
  `meals`; the page's bespoke kinds go in as its slot; `src/lib/question-fields.js` reads/populates the simple kinds
  — both deleted on `main` with the rest of the chain, preserved at the tag `creation-chain-parked`), a profile line above the form naming the active profile and whether it is saved (several
  saved answer sets, one active — "User settings" below; switching lives in the nav dropdown); a settings file is applied via the Assistant page (*Apply from assistant*); a stored
  cycle-anchor override is shown with a *Clear it* link only while one exists — it bends the date
  resolver, not the questionnaire's derivation; Save derives the active profile's weights file
  (`settings.weightsProfiles[activeWeightsId]`), Download gives `weights.<id>.json`, Reset touches only this page's
  answers; `/fortknight/assistant/` — *Apply from assistant* in two steps — 1: get the JSON from your assistant (the
  spreadsheet guide + a copyable prompt), 2: `components/ApplyFromAssistant.astro` (shared with Fork Knife's assistant
  page: paste it and Apply — an import document, a meal-plan document, a weights or a settings file — then read the
  review; the component fetches the bundle itself, `data-face` picks its links) — the component is deleted on `main`
  with the rest of the chain and now lives only on the parked chain, at the tag `creation-chain-parked`; `/fortknight/build/` — **Build**, the
  page that puts things into a profile by hand: the commitments that anchor the day's blocks and the tasks that land
  on the day pages (one entry row each, *Add* commits it into a compact read-only list, *Edit* only reveals remove),
  and the same fortnight-menu editor Spoon Feed carries. Save writes `standingAppointments`, `tasks` and `mealPlan`
  over the stored profile and re-derives, which is what turns the commitments back into `blockSplit.anchors`.
- Fork Knife pages (the parked design — these routes are removed from the live site) (`docs/meal-plan.md`): `/forkknife/` **Overview** — the fortnight menu as the 14-day grid
  (`components/MenuDayCard.astro`, deleted on `main` with the rest of the chain and preserved at the tag
  `creation-chain-parked`: one line per meal per day from `menuForDay`, leftovers marked, rotated to the
  person's week start; each card links to the FortKnight day page), the coverage per meal, and **the meal-prep and
  cooking tasks** the menu implies as an import document (Copy / Download; every other week from the next date of each day)
  to paste into the Assistant page, step 2; `/forkknife/spoon-feed/` — **Spoon Feed**, the **fortnight menu** editor:
  per meal the dishes and the day(s) they are eaten (first serving + an allowed leftovers day: never the next
  day, at most three later, the fortnight wraps; leftovers of an afternoon/evening meal may become an earlier meal —
  the leftovers dropdown offers "as Breakfast"; one dish per meal per day — servings already in the plan leave the
  dropdowns; coverage per meal). One implementation, the site's `src/lib/meal-plan-editor.js` +
  `components/MealPlanEditor.astro`, which FortKnight's Build page renders too — both deleted on
  `main` with the rest of the chain and now living only on the parked chain, at the tag `creation-chain-parked`; Save writes only `mealPlan`.
  `/forkknife/questionnaire/` — **Fork Knife's questionnaire is its settings**:
  the `face: "fork-knife"` section of `bundle.questionnaire` (the meals question — names, when each is eaten (1–2 times
  of day), prepping/cooking + minutes — and the meal preferences: eaters, dietary rules, allergies and dislikes,
  cuisines, favourite dishes, cooking skill, budget, kitchen kit, shopping cadence). The menu is Spoon Feed's, but
  this page still carries it: renaming a meal retags its dishes and lowering the meal count drops the dropped meal's
  dishes with a note — applied at save time to the plan **as stored right then**, never a load-time snapshot, so a
  save here cannot undo a dish added on Spoon Feed meanwhile. Save writes `meals`, the preferences and that carried
  `mealPlan` over the stored profile (the day pages' menu line, the generator's meal titles);
  `/forkknife/assistant/` — step 1: **Copy the prompt**
  (`mealPlanPrompt` in `workspace-docs.js`: the person's meals with slots and minutes plus every answered preference —
  option labels, free text quoted with fences stripped — asking for a meal-plan document), the `meal-plan.md` contract
  row and the **template** (the document shape with the person's meals filled in); step 2: the shared Apply.
- Static hosting: the face is a path under `beinsiculous.com/`, sharing the origin with the Be Insiculous
  studio pages; one `dist/` tree carries all of it and is deployed as a static-assets Cloudflare Worker
  (`wrangler.toml`) by the site repo's GitHub Actions workflow on every push to its `main` (production) or
  `dev` (the staging environment) — type-check and build
  first, so a broken build cannot ship; `npm run deploy` there is the gated manual equivalent. Profiles survive every such move because localStorage is origin-scoped. `withBase()`
  (`src/lib/paths.js`) still routes every in-app URL through Astro's `BASE_URL`, so a sub-path build stays possible.
- Settings live in one localStorage file (`fortknight.user-settings`). The face's skin: **fort-knight** — the
  treehouse on the left, the knight by the campfire on the right, a generated composite of two Unsplash photographs
  in `public/app/images/`, dark. (The **fork-knife** skin — the butcher's-block flat-lay — went with the routes.)
  Credits in `public/app/images/README.md`. FortKnight also
  swaps the three mouse cursors (wooden arrow / sword / shield).
- Theme identities (fonts, textures, palettes) live in one `public/app/shared/themes.css`, linked by
  `FaceLayout.astro`; the skin uses a system font stack, so nothing is vendored under `public/app/fonts/`
  today, but a theme can vendor a webfont by dropping it there and referencing it as `url(../fonts/…)`.
  The cursor `url()`s live in `src/styles/faces.css` instead, because they resolve relative to
  `src/styles/`.

## Shared modules (`src/lib/shared/`)
Plain ES modules with no build step (the root `package.json` marks the repository `"type": "module"`,
so node imports them directly — `tests/helpers.py` drives them that way). **Five survive** the
creation chain's removal:

| module | Python twin | note |
|---|---|---|
| `fortknight-rules.js` | `fk_core/dates.py` | day keys, season start rules; `tests/test_dates.py` runs both |
| `astronomy.js` | `fk_core/astronomy.py` | equinoxes, solstices, new moons; `tests/test_dates.py` runs both |
| `clock.js` | `fk_core/timeconv.py` | time parsing and display; `tests/test_timeconv.py` runs both, and `tests/test_clock.py` drives `clock.js` |
| `user-settings.js` | none | on-device settings, migration, the profile operations |
| `profile-names.js` | none | the generated `adjective-noun-title` profile name |

Plus `themes.css` (at `public/app/shared/`, linked by `FaceLayout.astro`) and `cursors/` (at
`src/styles/cursors/`, inlined by Vite from `faces.css`). Each is the only copy — edit it in place.

**Nine modules were deleted on 2026-08-30** and are preserved at `creation-chain-parked`:
`weights-rules.js`, `generator-rules.js`, `workspace-docs.js`, `import-document.js`, `meal-plan.js`,
`day-plan.js`, `allocations-rules.js`, `import-review.js`, `download.js`. Their Python counterparts
`weights.py`, `meal_plan.py` and `import_document.py` survive — kept alive by `validate.py`, not by a
twin — so those three files' headers now say so rather than claiming a mirror. Anywhere else in
`docs/` that names one of the nine as a live twin is describing the parked design.

## User settings (`data/schema/user-settings.schema.json`)
```json
{
  "schemaVersion": 3,
  "theme": "fort-knight",
  "epochOverride": null,
  "timezone": null,
  "activeSeasonId": null,
  "weightsProfiles": {"lucky-garden-poet": {"id": "lucky-garden-poet", "questionnaire": {"answers": {}}, "…": "…"}},
  "activeWeightsId": "lucky-garden-poet",
  "hidden": [],
  "overrides": {},
  "added": [],
  "dayNotes": {}
}
```
`weightsProfiles` are the **profiles** this device keeps — one saved set of answers each (a person
on a shared device, or one person's alternative), keyed by weights id (`weights.schema.json`; each
profile's `id` equals its key, kebab-case, immutable once created); `activeWeightsId` names the one
in use — FortKnight's Overview, the assistant workspace and *Apply from assistant* all read and write
that one (`activeWeights(settings)` in `src/lib/shared/weights-rules.js`; null while a freshly created
profile has not been saved). The questionnaire answers ride inside each profile at
`questionnaire.answers` and are the source of truth — the app re-derives the weights from them on
every save/import. Device extras (`epochOverride`, `timezone`, …) are device-wide, not per profile.
Nothing secret lives in the file, so export is never redacted. A profile's keep is not in this
file: it is stored under a key of its own (see "Keeps and storage" above).

A device with no saved profile shows a generated `[Adjective]-[Noun]-[Title]` name —
`lucky-garden-poet` — instead of a shared placeholder: the tables live in
`src/lib/shared/profile-names.js`, the name is rolled once and kept under the
`fortknight.default-profile-id` key, and `loadSettings` applies it wherever nothing is saved and the
active id is still the bare fallback. That covers a device that has never visited, a version 2 record
whose `weights` was null, and the reload after the last profile is deleted — so an existing device
sitting on an unsaved `username` picks up a generated name on its next load too. `DEFAULT_WEIGHTS_ID`
stays `username` as the deterministic fallback for an unnamed imported file, which keeps
`migrateSettings` pure.

Naming happens in one dialog (`src/lib/profile-name-dialog.js`, the site's only `<dialog>`): a name box, a
**Regenerate** button that rolls another generated name, and a confirm button. It is used by both
questionnaires, Build, Spoon Feed, Apply from assistant, *New profile…* and *Duplicate as…*. **Cancel appears
only where it would mean something** — the create paths, where nothing exists until a name comes back. After
a save the profile is already written, so there is nothing to cancel and the button is absent; Escape closes
the dialog and keeps the generated name. A name already in use keeps the dialog open with the reason, rather
than closing and reporting it elsewhere. `showModal()` supplies the focus trap, Escape and focus restore.

The nav's profile dropdown (shown once a profile is saved) switches profiles and creates new ones
(*New…*, an unsaved slot showing typical defaults until the questionnaire is saved — the id survives page
loads); the first Save of an unsaved profile (the generated default included) opens the naming dialog, which wherever it creates a profile also asks for the player's code and offers a profile picture: none, or one game's look; the
Profile page shows the active profile's name with an **Edit profile** button beside it, which shows and hides the rest of what is said here, the player's code and color, the choice of a profile picture (what the profile wears in one game, drawn beside its name, or none) and the profile's file buttons; each game with a wardrobe shows what the profile wears in it in its row of Achievements, with an **Edit** button that opens the game's look and gear there; the name, the player and each game's look show a round check mark while they hold a change that is not saved, and pressing any of them saves them all (`src/lib/save-marks.js`), each filling for a moment as it is saved; it renames (the name field: the id changes with it — `renameProfile` moves the
saved answers under the new id, the active id follows), with *Regenerate* beside it dropping a fresh
generated name into that field, which Rename then takes. It also copies (*Duplicate as…*) and deletes the
active one (the last one included — the
device is then back to a blank, unsaved default). **Delete profile** asks in a pop-up first, which says it
cannot be undone and that a profile not downloaded before is gone forever, and it deletes everything: the
profile, its player, its slab, its keep, the changes saved to either, and the achievements, high scores,
games' settings, game-editor projects and display preferences this browser holds for every profile. Ticking
**Save game progress** in the pop-up keeps those last ones, and carries the last profile's player onto a
new profile (`src/lib/delete-profile.js`) — operations in `src/lib/shared/user-settings.js`; leaving the
questionnaire with unsaved edits triggers the browser's leave-page prompt. Names are slugified into ids
(`slugifyId`).

Migration (`migrateSettings()` in `src/lib/shared/user-settings.js`, on load and on import): version 1
files (`weightsProfiles` + `activeWeightsId`, an `aiProvider` block with an API key) keep all their
profiles and lose the AI block; version 2 files (a single `weights`) become one profile under its
id (`username` when unnamed — the deterministic fallback, not the generated name). Every profile key is
normalised to a kebab-case id; a missing `activeWeightsId`
falls back to the first profile (one that names no saved profile is kept — a profile started and not saved yet). The migrated record is written back at once and
the pre-migration record (minus the AI block) is kept under its own key,
`fortknight.user-settings.v<N>-backup` (never reused across versions); on the v2 → v3 step the
profiles that the earlier v1 → v2 collapse parked in the v1 backup are added back when their id is
free — lossless, and the person can delete them. Newer-than-known records are read through, never
rewritten.
Resolution order
when rendering: bundle → `epochOverride` (else season-anchored: the person's own seasons from the
saved answers — `personCalendarFromSettings()` in `src/lib/shared/weights-rules.js`, their year split +
week start — when one of them has started by that date, else FortKnight's seasons; the resolver
reports `seasonSource`) → `hidden` / `overrides` / `added` activities → `dayNotes` for the concrete
date. The bundle is never mutated. The fortnight grid on `/` starts on the person's week-start
weekday (a display rotation, `dayKeyOrderStartingOn`; the canonical day-key order never changes).
