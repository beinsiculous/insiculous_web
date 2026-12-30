# beinsiculous.com — agent guide

One repository, two surfaces of one site (`docs/app.md`): the **Be Insiculous** studio (`/`,
`/games/`, `/devlog/`, `/engine/`, `/midi-evil/`) and the planner face **FortKnight** (`/fortknight/`), with the
shared profile at `/profile/`. The second face, **Fork Knife** (`/forkknife/`), was removed from the
live site on 2026-08-28; its chain stays as design documents (`docs/meal-plan.md`,
`docs/fork-knife-chain.md`). `/fortknight/forkknife/` is now the Fork Knife stone's page, which
draws the slab's `Meals` tab.

**The face reads slabs, makes keeps and shows a fortnight** (the transition stage, 2026-12-24).
A Champion chooses the fort's slab, a ten-tab `.xlsx`, on `/fortknight/keep/`. The browser reads
it with no dependency, chisels it into eight stones, and makes a keep for each person the slab
names one for. A keep is JSON: it is saved onto the active in-browser profile or downloaded as a
file, and a knight loads the file they were given through the same input. Nothing is uploaded.
What the product is, its words and its rulings live in the working set's `docs/fort-knight.md`;
read it before changing the face. Two earlier designs are gone from the code and preserved at
annotated tags: the creation chain (the Build, Questionnaire and Assistant pages, the builder
JavaScript, the Python builder CLIs and the committed bundle, removed 2026-08-30) at
`creation-chain-parked`, and the web keep the site read until 2026-12-24 (`meta.format: "keep"`,
the `sun-a` to `sat-b` day pages, its writer and its schema) at `web-keep-parked`.

The planner is *data first*: a set of JSON files plus companion Markdown docs. An Astro build
renders the site with no backend. No server ever holds user data or AI credentials.

Read `docs/domain.md` before touching data — the vocabulary (day keys, blocks, seasons,
focus, weights) is specific to this project.

## Source of truth, in order
1. `data/*.json` — canonical and **person-neutral**: the vocabulary (categories, the neutral five-block
   day, day keys, seasons, questionnaire, schemas) and *nobody's* schedule — `activities` is empty,
   `menus/` is empty, `days.json` carries no focus. A fresh device starts blank. **Edit these** for
   vocabulary/rules; never put a person's schedule here.
2. `examples/workbook/` — *the workbook* — a proper noun here, meaning the archived single `FortKnight.xlsx` of August 2026 and never a slab (the working set's `docs/archive/megaseed/name-drop.md`, *The word "workbook"*) — as a **sample data set** (64 activities, the block focus
   grid, the Spooky Season menu, the baseline weights), laid over `data/` with `--overlay examples/workbook`
   and used by `validate.py` and the tests. Every record keeps its spreadsheet text under `raw`
   (+ `sourceRow`). The CLIs that also read it are gone; `validate.py` is the only one left that takes
   `--overlay`.
3. `src/`: the site. `src/lib/slab/` reads a slab and chisels it into stones (`contract.js` holds
   the ten tabs and the eight stones, `tab-types.js` says what type each tab is from its columns and
   the headers that type must have, `zip.js`, `xml.js` and `xlsx.js` read the spreadsheet
   file, `read-slab.js` checks it against the contract and refuses in one sentence, `chisel.js`
   cuts the stones, and `patch-slab.js`, `sheet-spans.js`, `write-zip.js` and `cell-kinds.js` write a
   changed slab back). `src/lib/keeps/` makes, reads, stores and draws keeps (`make-keep.js`,
   `read-keep.js`, `keep-store.js`, `profile-keeps.js`, `keep-view.js`, and the fortnight's
   `fortnight-calendar.js`, `fortnight-plan.js`, `fortnight-view.js`, `period-view.js` and
   `season-wheel.js`), and changes a slab or a keep on the options pages (`editable-tab.js`,
   `row-editor.js`, `changes.js`, `take-changes.js`, `saved-slab.js`, `saved-keep.js`,
   `knights-keep.js`, `returned-keep.js`). `src/lib/moss/` is the moss, a profile's file of checks
   and temporary tasks and events beside its keep (`moss.js`, `moss-store.js`, `moss-view.js`,
   `temporary-view.js`, `moss-dialog.js`, `moss-panel.js`). None of it makes a
   request. `src/lib/shared/*.js` is what survived the creation chain's removal: `clock.js`,
   `astronomy.js` and `fortknight-rules.js` (each with a Python twin in `scripts/fk_core/`), plus
   `user-settings.js` and `profile-names.js`, which have none. The tests build an invented
   household's slab in memory (`tests/slab_fixture.mjs`); no slab, stone or keep is committed.

**There is no `build/` step and no bundle.** `scripts/build.py` and `build/fortknight.bundle.json`
were deleted on 2026-08-30, and with them the only path from `data/` to a rendered page — verified:
nothing under `src/` reads `data/`. So `data/` is now a validated vocabulary that ships nowhere, and
`npm run data` no longer exists. Editing `data/` changes what `validate.py` checks and nothing a
visitor sees.

This repository is **public** and holds nobody's schedule. The archived `FortKnight.xlsx` and the
owner's own import document live outside it, in `source/` (gitignored). A person's schedule reaches
this site one way only: as a slab or a keep file the visitor chooses in their own browser. It is
read there, the slab and a keep made from it are kept in `localStorage`, and nothing is uploaded. Never through
`data/`.

## Commands (stdlib Python 3 and Node 24 — `npm ci` is the only install)
```
python3 scripts/validate.py                       # schemas + referential rules + the schedule sweep; exit 1 on error
python3 scripts/validate.py --overlay examples/workbook           # the same on the workbook sample set
python3 -m unittest discover tests                # test suite (also `npm run test:data`)
npm run test:scripts                             # browser-script unit tests (also in verify)
npm run dev                                       # the site: / (studio) + /fortknight/ + /profile/
npm run validate                                  # validate.py alone
npm run offline                                   # the offline gate: a slab becomes keeps with the network cut (needs a build)
npm run verify                                    # validate, test:data, test:scripts, check, build, a11y, announce, keyboard, offline,
                                                  # the layout gate, boot, touch, party-room, test:migrations, test:windows
npm run verify:face                               # verify without the game and playground gates (boot, touch, party-room, test:migrations,
                                                  # test:windows): for a change to the face alone. A change to a shared layout, the nav,
                                                  # /profile/ or a shared style still takes the full verify
```
**Six CLIs and `npm run data` are gone** (2026-08-30): `build.py`, `questionnaire_to_weights.py`,
`generate_grid.py`, `analyze_allocations.py`, `xlsx_to_json.py` and `resolve_date.py`, along with the
`fk_core` half only they reached (`generator.py`, `allocations.py`, `derive.py`, `xlsx.py`,
`parse.py`). They are preserved at `creation-chain-parked`. Any doc, comment or habit that tells you
to run one is stale — say so rather than reviving it.

The edit loop is now just: change `data/` → `npm run validate` → tests. Nothing to regenerate and
nothing to commit alongside.
Every push to `main` (production) or `dev` (staging) deploys (`.github/workflows/deploy.yml`):
validate → tests → `astro check` → build → axe-core over every page → the announce gate
(`npm run announce`) → the keyboard gate (`npm run keyboard`) → the offline gate
(`npm run offline`) → the layout gate (`LARGE_TEXT=1 npm run shots`) → the boot, Party Room,
migration and editor-window gates → `wrangler deploy` → a request to the live domain.

## Coding conventions (apply to Python, JavaScript, and JSON field names)
- **Human-readable names, no abbreviations.** `estimatedStartTime`, not `estStart`; `dayKey`, not `dk`; `durationMinutes`, not `dur`. Loop variables included (`activity`, not `a`).
- **DRY** — shared logic lives in `scripts/fk_core/` (Python) or `src/lib/shared/*.js` (plain ES modules with no build step, driven by the tests through node); never copy a rule (day-key order, season rules, time parsing) into a second place. **Three twin pairs survive** the creation chain's removal: `clock.js`/`timeconv.py`, `astronomy.js`/`astronomy.py`, `fortknight-rules.js`/`dates.py`. The file headers name each pair. Change one, change the other. The slab contract has a twin of another kind: `src/lib/slab/contract.js` and the `slab-contract` block of the working set's `docs/fort-knight.md`, held together by the working set's `scripts/check-slab-contract.sh`; `data/schema/stone.schema.json` is held to the same contract by `tests/test_stones.py`. Every other "mirrored by" claim you meet in `docs/` refers to a JavaScript file that no longer exists.
- **KISS** — the simplest thing that works; stdlib only in Python; `src/lib/shared/` stays framework-free with no build step, the site is plain Astro with no UI framework.
- **SRP** — one responsibility per module and per script; a script orchestrates, a module implements.
- Times are `"HH:MM"` 24h strings; dates ISO `YYYY-MM-DD`; durations integer minutes; ids lowercase kebab-case and **immutable** once published.

## Invariants (validate.py enforces most of these)
- Exactly 14 day keys in canonical order in `data/`: `sun-a, mon-b, tue-a, wed-b, thu-a, fri-b, sat-a, sun-b, mon-a, tue-b, wed-a, thu-b, fri-a, sat-b`. This is the `data/` vocabulary only. The face does not use these keys: a slab numbers its days 1 to 14 in a `Day Key` column, and the face shows Day 1 to Day 14.
- The neutral five-block day: `too-early, early, midday, late, too-late`; only early/midday/late carry a focus and activities. Questionnaire profiles carry their own 2–5 blocks (`weights.*.json` → `blocks`; rule in `docs/questionnaire.md`; a one-focus-block day's block is keyed `flexible` and shown without a header).
- The site has one face (`docs/app.md`): FortKnight (`/fortknight/`), plus the shared `/profile/` (the studio's skin and chrome, not a face's) and a landing at `/`. The face's menu is `faceNav()` in `src/lib/faces.js`: **Keep** (`/fortknight/keep/`), a **Stones** dropdown of the eight stones, and **Achievements**. **Fort Knight** leads the dropdown and opens the Overview, which draws that stone, and each of the other seven is listed by its category (`Operations` for Fix Knit; M, 2026-12-29), as it is under **Other options** on an options page, while its address and its page's heading keep the stone's name; the brand at the left of the bar is the Overview's other link. Every entry has a page, and `scripts/postbuild-check.mjs` check 7 fails the build if one does not, or if a stone has no options page.
- Eight stones. Seven have a page each through `src/pages/fortknight/[stone].astro`: `fixknit`, `forkknife`, `freshkeep`, `folkknowledge`, `foekiss`, `funknee`, `fretknot` (a stone's key without its hyphen, `stonePath()`). The eighth, Fort Knight, is the agenda itself and is drawn on the Overview (`OVERVIEW_STONE` in `src/lib/faces.js`): its page moved there on 2026-12-25, `stonePath()` sends every link to it to the Overview, and `/fortknight/fortknight/` is a redirect stub. `src/lib/keeps/stone-sections.js` draws a stone's tabs for both. A stone's page draws each tab as it stands today (`src/lib/keeps/stone-today.js`): today's rows of a tab kept by day, the season's row of a tab kept by season, the row of the block the clock is in on the blocks tab, each with a button for the rest, a wheel where the tab is kept by a stretch of time, and links between tabs kept by the same seasons. The people tab shows the row of the person the keep is for, with a button for all the fort's knights by the keep each receives. Which tab is which goes by its type (`types` in the stone), never by its name, so a fort that keeps its days on `Health` sees them there. Any other tab with no time in it is a table of all its rows (wherever only one column is drawn, a list under that column's header, not a table), and a tab whose name the fort marked with an exclamation point (`Meals!`, `OFF_SCREEN_MARK`; the code says *starred*, from when the mark was an asterisk) shows nothing but a sentence saying so. Fix Knitt was respelled Fix Knit on 2026-12-24, and `/fortknight/fixknitt/` is a redirect stub.
- The face writes only into the visitor's own browser. `/fortknight/keep/` (titled Keep, M, 2026-12-29; it was My Fort for a day) takes a slab or a keep file through one input, saves a slab onto the active profile, and draws the fort it builds, each file of which is set as the profile's or downloaded. Once a slab builds a fort the page's heading is `Fort: <name>` and the file button says Upload Keep; it still takes either file. The Overview keeps its prose while no keep is saved and draws the fortnight in its place once one is: two weeks of day tiles round the card of today, which names the season and the block the clock is in with links to their stone pages, the Fort Knight stone's tabs as they stand today (today's tasks under their subjects and its events, each with a button for all fourteen days, and `Shopping` whole), and the wheel of the year's seasons. `/fortknight/days/1/` to `/fortknight/days/14/` draw the same with that day in the card; `src/lib/keeps/fortnight-view.js` draws both, from what `fortnight-plan.js` works out. A day's date comes from the fort's seasons (`src/lib/keeps/fortnight-calendar.js`): a season starts where its cell under the season-start column (a header that starts `Season Start`) says in words and restarts the fortnight on day 1. Words the reader does not know are never guessed at: the days are Day 1 to Day 14 with no dates and the page says why. A page with nothing to show says which of the cases it is: no keep saved, a keep that does not carry this stone, or an empty tab. A profile is created from the buttons on `/` and `/fortknight/`.
- `/fortknight/{build,questionnaire,assistant,ask}/` hard-404 by ruling. Removals get no redirect stub, which is scoped to moves: `myfort`, `settings`, `allocations`, `fortnight`, `fortknight` and `fixknitt` keep theirs, because their targets are alive.
- Ten categories: `meals, cleaning, work, spirituality-development, friends-family, health, operations, events, shopping, tasks` (+ `flexible` pseudo-focus). The set is closed. On a slab each category is one tab, and the ten tabs are cut into eight stones because the Fort Knight stone takes `Shopping`, `Events` and `Tasks` (`STONES` in `src/lib/slab/contract.js`; `data/schema/stone.schema.json` enumerates both). Subjects are a fort's own, and `data/categories.json` is the shipped default. The category is `work`, not `working`.
- **Not built yet:** category slabs (a tab that points at one is refused), a Public keep (royals and guests are counted on the page; a royal has no keep of their own, ruling 114), a ruled season rule for a fort that does not start on a Sunday, and defaults for an empty tab. A slab is refused without its people, its fourteen days and a season, and nothing is filled in for them.
- In every menu file present, every day has exactly one brunch, snack, and dinner; every meal-prep `mealRef` resolves to a menu meal (the neutral `data/` has no menu files).
- Season starts are computed by rule (`fk_core/dates.py` `start_date_for_rule`, one structured rule shape for the workbook seasons and a person's year-split sections), never typed in — the only typed dates are `manual` sections' `knownStarts`; each season restarts the fortnight on its `startDayKey`.
- Appointment block: week 1 (`sun-a`…`sat-a`) = `midday`, week 2 = `early`.

## The north star: weights — *the parked chain's design, not this site*
The creation chain's endgame was a questionnaire whose output is `weights.*.json` (see
`docs/weights.md`) — how much of the fortnight each category should get — with a generator
(`docs/generator.md`) turning weights into a proposed block focus grid. **None of it runs here any
more.** The generator, the analyser and the questionnaire→weights CLI were deleted on 2026-08-30 and
are preserved at `creation-chain-parked`; `fk_core/weights.py` survives only because `validate.py`
needs one function from it, and it no longer emits a `proposal`. Keep the contract in mind when
reading `data/schema/weights.schema.json`, which is still validated — but do not design new features
against a pipeline that is not here. What replaces it is the slab → stone → keep chain in the
working set's `docs/fort-knight.md`.

## Assistant workspace (no AI in the app) — *the parked chain's design*
The app never calls an LLM and holds no credentials, and Python scripts never call one either. That
much is permanent. The rest of this section describes a design that **is not implemented**: the app
generating a file set (README + docs + schemas + data + the person's settings/weights) for the
person to upload into their *own* AI workspace, and accepting back what the assistant produces. The
file list, the classifier and the two prompts lived in `src/lib/shared/workspace-docs.js`, deleted
2026-08-30 and preserved at `creation-chain-parked`; the contract is `docs/assistant-workspace.md`,
which carries a status banner saying the same thing. **`/profile/` has no workspace downloads and no
page promises any** — it holds the profile actions, the stored keep and the achievements board.
Named profiles per device still live at `settings.weightsProfiles` with one `activeWeightsId`,
switched from the nav dropdown, whose last option, **New profile…**, asks for a name and creates one
(`createProfile` saves it, so the dropdown lists it); that part is live and is
`src/lib/shared/user-settings.js`. **A profile is whole and holds everything** (M, 2026-12-26):
**Download profile** on `/profile/` (behind the **Edit profile** button beside the profile's name, with the name form, Import, Duplicate and Delete) saves one file with the profile and the achievements and high
scores this browser recorded (`src/lib/profile-download.js`, `meta.format: "beinsiculous-profile"`),
with or without its slab and its keep (two checkboxes; a part left out is absent from the file, which
is not the `null` of a profile that has none), and **Import profile** reads that file back
(`src/lib/profile-import.js`): the profile becomes what the file says and is made active, a part
the file lacks or the checkboxes turn away leaves this device's as it is, the site's achievements are
added to, and the games' saves go through `restoreGameProgress`. Game progress is imported and
exported no other way: the page has no button for it alone. A game progress backup exported on its
own before that (`format: "beinsiculous.game-progress"`) is still restored by **Import profile**,
which changes no profile for it. The only files that come out of or go
into a profile on their own are a slab (`.xlsx`) and a keep (`.json`).

**Delete profile deletes everything, after a pop-up** (M, 2026-12-28). The button on `/profile/`
opens `askToDeleteProfile` (`src/lib/delete-profile-dialog.js`), which says what goes, that it cannot
be undone and that a profile not downloaded before is gone forever, with Cancel holding the focus.
`deleteProfileFromThisDevice` (`src/lib/delete-profile.js`) then removes the profile, its player, its
slab, its keep and the changes saved to either, and with them what the browser holds for every
profile (`src/lib/device-data.js`): the achievements, every key under `beinsiculous.games.`, the
preferences and the game editors' database. That shared data goes by the `beinsiculous.` prefix, so a
store added later is deleted too; a profile that stays keeps its own keys, and when none stays
nothing of the site is left, the copies of the profiles from before a migration included. The pop-up's
**Save game progress** tick box keeps the shared data instead, and carries the last profile's code,
color and looks onto a new profile under a new name, since a player lives on a profile and nowhere
else. With everything to go and a game or an editor page open, nothing is deleted and the page says
to close it: that page would write its saves straight back. A browser that cannot tell which pages
are open says so in the pop-up and deletes. A profile another tab renamed or deleted meanwhile is
refused before anything is touched.

**A slab is saved on the profile** (M, 2026-12-26). A slab that reads on `/fortknight/keep/` is stored
as the file it was under `beinsiculous.fort-knight-slab.<profileId>` (`src/lib/keeps/slab-store.js`),
replacing the one before it; `profile-keeps.js` moves it on rename and deletes it with the profile. With
no profile saved, choosing a slab or a keep first opens the profile namer. The Slabs and Keeps panel of `/profile/`
lists the slab (Delete, Download) and the changes saved on the site, says which kind of keep
the profile holds (a Champion's keep, a Knight's keep or a Guest keep), and then, as the Keep page
(`/fortknight/keep/`) does, draws the fort the slab builds: the Champion's keep, each knight's
keep, and a line each counting the royals and the guests (`Royals — 5`, `Guests — 2`): a royal has
no keep of their own and the guests share the one Guest keep, whose own row is not counted as a
guest (rulings 114 and 115) and which is downloaded from the button under the guests' count. The
profile's own file has Remove from profile and Download under its name, and each other has Set as
profile’s keep beside its name and Download under it, with Upload on a Knight's for a
Champion (M, 2026-12-28; the button was Replace). One module draws both and
holds what the buttons do (`src/lib/keeps/keep-rows.js`); the keeps are made again from the
stored bytes by `src/lib/keeps/keeps-of-slab.js`. The Achievements panel holds
the board and each game's progress and high scores together.

## The site (Astro 7, Node 24)
Static build, deployed to Cloudflare as a static-assets Worker. No UI framework; the face pages are
plain untyped JavaScript, so `tsconfig.json` excludes them from `astro check` and the Python parity
tests are what keep them honest. **Accessibility is a top priority at Be Insiculous**, and these
gates hold it in every `npm run verify` and in CI, so a regression blocks the deploy:
`scripts/postbuild-check.mjs` (every build — structure + static a11y + prose: `scripts/lib/prose-check.mjs`
gates a word glued to an inline tag and a straight apostrophe — Astro drops the newline between a
word and an inline tag on the next source line, so keep the tag on the word’s line — and any
`user-select: none` that lost its `-webkit-` twin, the only spelling an iPhone's browsers read),
`scripts/a11y-check.mjs` (axe-core over
**every** built page, WCAG 2.2 AA), `scripts/announce-check.mjs` (the browser’s accessibility tree
over every route and scenario: landmarks, heading levels, named controls and regions),
`scripts/keyboard-check.mjs` (Playwright Tab walkthrough over every route and scenario: DOM order,
`:focus-visible`, Escape handling, and MIDI Evil's canvas keeping one height across its stops with
each stop's name, role and state in sight, also at 320 CSS px),
`scripts/screenshot-pages.mjs` (every page answers 200 and none scrolls sideways — desktop, phone,
641px, and the two extra passes under `LARGE_TEXT=1`: 125% text on a phone, and 320 CSS px reflow),
`scripts/party-room-check.mjs` (`npm run party-room`: the built site behind the real Worker in `wrangler dev` —
the room API and a Tong match where a WebRTC guest and a relay guest each move and aim P2 and receive a cue.
The host's WebGPU frames must show the local P2's ice checks before and after each guest's candy stripes.
The direct guest also receives the live picture and sound. On a phone, the guest sees the game without
the host's touch controls and steers by sliding a thumb around the cross. The software driver leaves
the video blank, so the gate checks delivery and layout only on the receiving side. Check axe, sideways
scroll and overlap on the connected `/join/` controller in all six layouts at 390, 320 and 160px and
with the picture on phones, a tablet and a laptop.
A Bratdog room checks who joins: a browser that has never been here is asked who it is before it takes a seat,
letters the host has are changed directly and over the relay, a clashing color becomes a free one, and a seat
held for a minute is let go. `src/lib/party-room/guest-roster.js` holds those rules.
`PARTY_ROOM_SHOTS=<dir>` keeps the pictures; `npm run party-room:turn` is separate and runs against a deployed
site, checking that the picture still arrives over Cloudflare TURN when no direct connection is allowed),
`scripts/party-modes-check.mjs` (`npm run party-modes [-- tong bratdog chicken-coop]`: each game's party mode with a
full room, every seat's badge moving as it is steered and the match reaching a result the phones are told;
`PARTY_MODES_SHOTS=<dir>` keeps the pictures), and
`scripts/boot-check.mjs` (headless Chromium with SwiftShader WebGPU verifies `/playground/` fires `playground-ready`, responds on the bridge, mirrors revisioned errors into their live region and copies the last nonempty status through the DOM button without losing focus).
The target they hold is WCAG 2.2 AA with no separate "blind mode" — one properly semantic
codebase. After changing a layout or an interactive component, also do the manual pass the PR template
lists (focus-ring contrast look, one screen-reader run on new interactions, 200% text size look on a phone).

The local `npm run verify` also includes the touch check. Before publishing a change to game
pages or bundles, verify touch locally in portrait and landscape. The deployment workflow
does not run that step. See the README for the native GPU option when software capture fails.

**Branches.** `main` is production and
only receives merges — `dev` integrates, and a `dev → main` pull request is the deploy. Commit on
**`m`**, push it, merge `m` into `dev`; never commit straight to `dev`.

The chain was parked on 2026-08-28 (placeholder routes kept as files) and then **removed outright on
2026-08-30** by the display-only ruling, because keeping dead routes wired into the nav was itself a
lie the site told. Everything removed is recoverable, from two places, **and the difference matters**:
the annotated tag `creation-chain-parked` lives on origin and preserves the functional chain — but it
pins the **2026-08-26** snapshot, before the 2026-08-28/29 naming settlements, so a file's state *at
removal* comes from `main` history (the removal commit's parent), not the tag. Restoring from the tag
alone would reintroduce naming drift. The face branches `fortknightdev` and `forknifedev` are that
chain's playgrounds, never merge, and are local-only as of 2026-08-29 — deleted from origin and kept
off it by tracked `hooks/pre-push`, installed by the working set's `scripts/setup.sh`.

The face's routes: the Overview (`/fortknight/`), the Keep page (`/fortknight/keep/`), the
fourteen day pages (`/fortknight/days/1/` to `/fortknight/days/14/`), the seven stone pages, the
eight options pages, the Hidden options page and `/fortknight/achievements/`; beside them `/profile/` and the studio pages. The landing page shows the
six games under its “The games” heading as a row of capsule-art tiles, each a link to its play page. Fork Knife's
`/forkknife/*` routes are removed.

**The slab** is the fort's one spreadsheet: ten tabs, one per category (`SLAB_TABS` in
`src/lib/slab/contract.js`). A tab's name says which category it is, never what it holds. **What a
tab holds is its type, and its columns decide it** (M, 2026-12-27; `TAB_TYPES` in
`src/lib/slab/tab-types.js`, the one place): a `Code` column makes a tab the people, `Weekday` the
days, a header that starts `Season Start` the season starts, `Block` the blocks, `Room` the rooms, a
`Season` column with none of those a tab kept by season, and anything else a plain tab. Only
`Events` and `Tasks` are fixed by name (`FIXED_TYPE_OF_TAB`). A tab holds one type and a slab has
at most one tab of each but the last two, and it must have the people, the days and the season
starts on some tab (`REQUIRED_TYPES`): the reader fills in nothing, so there are no default days,
and a slab with no Champion's row or no season is refused. Everything after the reader asks a stone
or a keep what a tab is (`types`, `tabOfType()`), so **no page or module matches a tab by its
name**; two fixtures with the tabs moved (`tests/slab_fixture.mjs`) run through the tests and the
browser gates to catch one that does. Only the columns the site cannot work without are fixed
(`required`, by type): each must be on its tab under its exact header, in any column.
`readWhenPresent` lists the columns the site also reads when a tab has them and does without when it
has not: the day type and the inspection on the days tab, `Emoji` on the season-start tab and the
blocks tab, and `Description` on `Events`, which names an event's row on an options page. Every other column is the fort's own, to add, rename, move or remove, and
is displayed under whatever header it has, so no page may read a column that is in neither list, and a page
that reads one from `readWhenPresent` must draw sensibly without it. `Emoji` (`EMOJI_HEADER`) is
one of those: on the season-start tab
and the blocks tab it gives the wheel's slices their emojis in place of numbers, when every slice has one
of its own (`src/lib/keeps/emoji.js`). `read-slab.js` reads the `.xlsx` bytes in the browser with no
dependency and either returns the ten tabs as plain rows or refuses with one plain sentence naming
the tab and the cell. It refuses and never repairs, so a keep cannot disagree with the spreadsheet
the fort is looking at. `*.xlsx` is gitignored here, and the tests build theirs in memory.

**A stone says where its rows are** (version 8, 2026-12-26). Beside each tab's rows it lists, one
entry for each row, `rowNumbers` (the row of the slab, or null for a row that is in none), `formulas`
(the headers of the row's formula cells) and `fixed` (true when the row holds a formula in any column
and cannot be removed on the site). A Knight's keep also carries `handedOut`, its own rows as they
were when it was made: what differs from them is what the knight changed, on the site or in the file.
`make-keep.js` cuts the rows and the lists in one pass, and `read-keep.js` checks each entry and never
throws. A Champion edits the slab on the options pages and a knight their keep (both below). The plan is
the working set's `coordination/slab-editing/plan.md`.

**A slab is changed in its own text** (2026-12-26). `src/lib/slab/patch-slab.js`
(`patchSlab(bytes, edits)`) sets a cell, empties a row or adds one, on a tab named as the contract
names it and under a header the site reads. The file stays the fort's own: `sheet-spans.js` finds
the rows and cells of a sheet in its own text and only those are replaced, and `write-zip.js` puts
every other entry of the archive back byte for byte, as `zip.js` lists them. Rows are never
renumbered: a removed row is emptied under the headers the site reads and its line stays, and an
added row goes under the last row that holds anything. A formula is never written over and a row
that holds one is not removed, and a file with a formula anywhere is told to calculate again when it
is next opened. A cell that is written loses the link it carried. A cell keeps its kind (`cell-kinds.js`): a number cell takes a number, a date, a
time and a checkbox their own, text stays text, and a cell with no kind takes what its column
usually holds. `patchSlab` refuses in one sentence and does not judge the result as a slab:
`readSlab` still does. The site's reader forgives what a spreadsheet program does not, so
`tests/test_patched_slab.py` opens a patched file the strict way; a change to the patcher is also
tried by hand on a real slab, outside every repository, in Google Sheets and LibreOffice.

**A Champion edits the slab on an options page** (2026-12-27). Each stone has one:
`/fortknight/options/` for the Fort Knight stone and `/fortknight/<stone>/options/` for the other
seven (`stoneOptionsPath()`, `src/components/StoneOptions.astro`), reached by an **Options** button
that a stone's page and the Overview show only once their script has read a Champion's keep. The page
draws every row of the stone's tabs as a disclosure of labelled inputs, called by its `Description`
cell where the tab has that column on the screen and the row has it filled (M, 2026-12-28; the tasks
tab must have the column and the events tab is read for it) and otherwise by its first cells, and
never by its row number (M, 2026-12-28), the off-screen columns included (`editable-tab.js` works
out the model, `row-editor.js` draws it). **A tab marked with an exclamation point is on the
Hidden options page and not on its stone's** (M, 2026-12-28): `/fortknight/hidden/options/`
(`HIDDEN_OPTIONS` in `src/lib/faces.js`) is the same component given all ten tabs and
`holdsHiddenTabs`, it draws every tab the slab marks, whichever stone it is cut into, and a stone's
own page says in a sentence which of its tabs went there. Hidden is no stone: it has no page but
this one and its way back is the Overview. Each tab's panel folds to its heading with the button at
its top right and stays folded through a save, and a refusal unfolds every panel so its cell can
take the focus. Under the Save panel every options page lists the others by their categories, Hidden last
(`optionsMenus()`), leaving out a stone whose every tab is marked, since its page has nothing to
change (M, 2026-12-29): one tab still on the screen keeps it listed. An input's kind
comes from the shape of the value, a cell that takes one of a few values is a dropdown (a day key,
said with its weekday on the events and tasks tabs, as `1 Sunday`, and written as the key alone
(M, 2026-12-28; `choiceWords`), a
weekday, a `Keep`, a `Category`, a `Responsibility`, the room a day inspects; the cell's own value
is always among them, so several people joined by `&` are a choice once the column holds them, and
a new joining is written in the spreadsheet), a dropdown whose choices come from columns a Champion
can change waits while the saved slab differs from the profile's in those columns (M, 2026-12-27;
`CHOICES_COME_FROM` in `editable-tab.js`: a `Responsibility` on `Code` and `Keep`, a `Category` on
`Code`, an inspected room on `Room`), shown and not offered until the changes are accepted or
deleted, and a tab whose new row would need one takes no new row meanwhile, a `Code` is one to three characters (M, 2026-12-27; `MOST_CHARACTERS_IN_A_CODE`): the reader refuses a longer
one in a slab and in a Save alike, and the box itself takes whatever is typed so nothing is cut short unseen, a
cell the reader refuses when blank is marked with an asterisk and Save highlights each one left
empty and saves nothing (`choices` and `needed` in `editable-tab.js` say the reader's rules again,
and a test holds every choice to reading and every needed cell to being refused when blank), a
formula cell is shown and not offered, a row can be marked for
removal or added, and the days tab takes neither. **The days take turns in a rhythm column**
(M, 2026-12-28, ruling 113; `rhythmIn()` in `tab-types.js`): a header of the days tab that starts
with `/` and names two kinds of day, as `/MEAL/TASK/` does, is found by its shape, not listed in
`readWhenPresent`, and is in no `roles`. The reader refuses any other header there that starts with
`/`, and holds the fourteen cells to the two names alternating from day 1; a page finds the column
with `rhythmIn`, which never throws, because a keep was never held to that. A day's card says its
kind with its `Day Type`, or with its weekday where it has none on the screen (`dayKindOf` in
`fortnight-plan.js`). On the options page the column's cells are shown and not offered and one
button, **Swap MEAL and TASK**, changes all fourteen, coming out of the editor's `edits()` as
fourteen ordinary edits (`swap` in `editable-tab.js`); a column that holds a formula, a number or
a checkbox is swapped in the spreadsheet. A saved swap is not offered to a newer slab
(`withoutTheSwap` in `take-changes.js`). **Save** patches the working slab with
`patchSlab` and reads the result with `readSlab`; a refusal changes nothing, leaves what was typed
and is said beside the tab. What is saved is the **saved slab**, stored as a file under
`beinsiculous.fort-knight-saved-slab.<profileId>` only while its rows differ from the profile's
slab's (`saved-slab.js`). **A Champion's pages draw the saved slab while there is one** (M,
2026-12-27): the Overview, the day pages and the stone pages make the keep again from it
(`saved-view.js`) and mark each change (`saved-marks.js`, under symbols, never in a file): a changed
or added row is tinted and tagged in words, what the profile's slab says goes under each changed
cell, and a removed row is listed under its tab as the profile's slab still has it. Above them
are **Accept changes**, which makes the saved slab the profile's, and **Delete all changes**
(`saved-changes-bar.js`), the same two actions as the Slabs and Keeps panel's; each redraws the page in place
and is refused when another tab has changed what the page shows. The stored keep,
a downloaded profile and the keeps a slab makes are still the profile's slab's. A change is the
difference between the two files' rows, paired by slab row number (`changes.js`); nothing keeps a
list of edits. Leaving an options page with changes saved opens a pop-up (make the saved slab the
profile's, leave it saved, or stay), and the Slabs and Keeps panel of `/profile/` carries the same two actions
as buttons, darkened while the two slabs match. Making the saved slab the profile's makes the stored
fort or keep again when it is the same person's. A newer slab chosen on `/fortknight/keep/`, or a
profile imported over this one, while changes are saved first offers each change to the new slab
(`take-changes.js`, `changes-dialog.js`): a change whose row is not as it was is rejected with its
reason, and what is not taken is listed with a button that copies it. **Every write that touches more
than one key goes through `writeTogether`** in `profile-keeps.js`: it checks the profile is still
there and that what it read is still what is stored, removes before it adds so a full store has room,
and puts everything back if a write is refused. Rename and delete move and forget the saved slab with
the profile, and no new profile takes a name one is stored under.

**A knight edits their keep on the same options pages** (2026-12-27). Any profile whose stored file is
not a Champion's changes that file, never a slab (`src/lib/keeps/knights-keep.js`). The rows a knight
changes are the ones handed out as theirs (`handedOut`: their own and those of the royals and guests
they are responsible for) on the people tab, `Events` and `Tasks`, every column the keep carries,
the off-screen ones included, apart from a formula and `Code`, `Keep` and `Responsibility`, which are
shown and not offered. Tasks and events are added, with a `Category` chosen among the knight's
people, the knight first, and removed; a changed or removed row can be put back as it was handed
out. A row the keep carries only because the fort gives it to every keep is shown and not changed,
and a tab that is the fort's (the days, the blocks, a plain tab such as `Shopping`) is a sentence. The **Options** button
shows to a knight on the Overview and Folk Knowledge, the two stones with rows of their own
(`hasRowsToChange`). **Save** is checked first: the changed keep has to pass `readKeep`, and each
changed task or event has a day from 1 to 14 and a `Category` naming one of the knight's people.
**A knight's keep has a saved keep, which works the way the saved slab does** (M, 2026-12-28;
`src/lib/keeps/saved-keep.js`). Save writes it under
`beinsiculous.fort-knight-saved-keep.<profileId>`, through `writeTogether`, only while its rows
differ from the profile's keep's. The knight's pages draw it with each change marked and the same
**Accept changes** and **Delete all changes** above (`saved-view.js` hands either kind to
`saved-changes-bar.js`, and a mark says which under `SAVED_OVER`), leaving an options page opens
the same pop-up, and the Slabs and Keeps panel of `/profile/` has the same two buttons. A change between the
two keeps is paired by slab row number, and a row the knight added, which has none, by what it
holds. A downloaded keep and a downloaded profile carry the profile's keep, so the Champion gets a
change only once it is accepted. The saved keep does not outlive the keep it was saved over:
saving another keep to the profile, removing the keep or importing a profile with a keep removes
it, and the page asks first; and a slab that would make the keep again (`storeSlabWithItsFile`) is
refused while changes are saved to it. Nothing
lists what a keep asks of its Champion: that is what differs between `handedOut` and the keep's
rows (`knightsChanges`), so a change made in the file reads the same.

**A keep comes back to its Champion** (2026-12-27). On a Champion's profile each Knight's keep in the
Slabs and Keeps panel of `/profile/`, and on the Keep page (`/fortknight/keep/`), has **Upload** beside Download, which takes the file a knight sent back
(`src/lib/keeps/returned-keep.js`, `takeReturnedKeep`). The file is read and checked first: one that
is not a keep, is another fort's (both names said) or is not that person's keep is refused in a
sentence. A keep is taken in only while no changes are saved on the site, so with some saved a pop-up
offers to make the saved slab the profile's or delete every change. Everything in the file is a
request: who the knight is comes from the row Upload was pressed on, and which rows are theirs is
worked out again from the slab (`knights-rows.js`), never from what the file says. Each change is
sorted (`sortKnightsChanges`, on `take-changes.js`): rejected with its reason when the slab's row is
not as it was handed out, is not the knight's, or the change writes `Code`, `Keep`,
`Responsibility` or a formula, adds or removes a row anywhere but `Tasks` and `Events`, touches a
tab that is the fort's, or leaves a row naming nobody of the knight's; and otherwise shown with a
tick box, unticked, since each needs the Champion's approval. A removed row that names several
people has three answers in place of the box: keep it for everyone, keep it for the others only
(the `Category` cell loses the knight's code), or remove it. The approved changes are patched into
the profile's slab and the stored keep is made again, in one `writeTogether`
(`storeSlabWithItsFile` in `saved-slab.js`), and what was left or rejected is listed after with a
button that copies it. The page then says to send the knight a new keep.

**The stones** are what `chisel.js` cuts from those tabs: eight JSON documents
(`meta.format: "stone"`), each holding the rows of its tabs keyed by header, uninterpreted, and
`headers`, each tab's headers in the slab's order, which is what a page draws a table's columns from
(a row's own keys lose that order when a header is a whole number). A stone says what each of its
tabs is under `types`, and under `roles` which header is a season tab's season column and which the
season-start column, as the fort headed it. The stone that holds the days tab also carries
`fortnight.startWeekday`, the weekday of day 1: Fix Knit when the fort keeps its days on
`Operations`, and whichever stone holds them otherwise.

**Every such file is a keep: a Commander's keep, a Champion's keep, a Knight's keep or a Guest keep** (M, 2026-12-29,
rulings 119 and 120; it was "home file", and a Champion's was called a fort, from 2026-12-26). A fort is the
household and what its slab builds, never a file. The format is one
(`meta.format: "fort-knight-keep"`), and `keepOfType()` and `whoseKeep()` in
`src/lib/keeps/keep-words.js` are where a page gets the words: a person's keep is "[CODE]’s keep" whatever its type
("RV’s keep"), the shared one "the Guest keep", and a type "a Champion’s keep". A Commander's keep
and the castle a fort lives in (ruling 120) are not built.

**The keep** is made from the stones for one person by `src/lib/keeps/make-keep.js`:
`{ meta: { format: "fort-knight-keep", version, type, person, fort }, stones }`. `fort` is the fort's
name, which is its slab's file name without `.xlsx` (`src/lib/slab/fort-name.js`) and is passed to
`readSlab`, `keepsOfSlab` and `makeKeep`, since it is not inside the file. A keep downloads as
`[CODE]_[Fort Name].json` and a slab as `[Fort Name].xlsx` (`src/lib/download.js`). Who receives which type
is the `Keep` column of the slab's people tab. Three types are made today. **The Guest's** keep is
the one file every guest of a fort is handed (M, 2026-12-28, ruling 115): it is made for the one row
of the people tab whose `Name` and `Keep` cells both say Guest (`src/lib/slab/guests-row.js`, the one
rule; `Name` is in `readWhenPresent` for this alone), and any other row that says Guest is a guest
file the fort received, with no keep. The reader refuses a second such row and asks for none. The
row is nobody of the fort: no knight looks after it (`isLookedAfter`), and a knight's change that
names a person Guest is refused on Save and when the keep comes back. It
holds that row as the screen shows it (no cell of a column the fort keeps off the screen, but for
one that ends in the mark), and what every keep is given
below; no task or event is anybody's in it, and its one row is handed out. It downloads as
`Guest_[Fort Name].json`. **A Guest keep comes back by its name** (M, 2026-12-28, ruling 117).
A guest changes that one row on the options page of the stone that holds the people tab, `Code`
included and `Keep` and `Responsibility` not, and adds no task or event (`knights-keep.js`): a
name of their own needs a code of their own, and under the name Guest the row keeps its code. On a
Champion's profile **Upload** under the guests' count takes the file (`takeReturnedGuestsKeep` in
`returned-keep.js`). Every keep that comes back is asked about in the one pop-up of differences (M, 2026-12-29,
ruling 118; `askAboutChanges` in `changes-dialog.js`). With a name other than Guest the row is
saved as a guest on the slab once the Champion ticks it: the row whose `Name` and `Code` match
is brought up to the file, and a row is added when none does. A new guest whose code someone of
the fort already has, or who sent none, has a **Code** box under the tick box, the one thing a
Champion types in the pop-up, and the pop-up stays open until the code is one nobody has. With
the name Guest the file is the Guest keep itself, and what differs in its row from what was
handed out is asked about there too, each with a tick box; anything beyond that row,
and `Code`, `Keep` and `Responsibility`, is rejected. Either way the saved changes are settled
first and the stored keep is made again, as for a knight's keep. A **Champion's**
keep is every stone whole. A **Knight's** keep holds the people tab's row of each of their people, the `Events`
and `Tasks` rows whose `Category` cell names one of them (a knight's people are the knight and the
royals and guests their `Responsibility` cell names, by code or by the fort's name for all of them;
`src/lib/keeps/knights-rows.js` is the one rule), the days tab and the blocks tab whole
(`TYPES_EVERY_KNIGHT_CARRIES_WHOLE`), of the season-start tab, a tab kept by season and the rooms tab
the columns the site reads (`headersReadOnTab()`; the season starts are what give a knight's days
their dates), and of a plain tab nothing, so `Shopping` travels only when its fort marks it
`Shopping@`. A fort
adds to that with `@` (`SHARED_MARK`): a column whose header ends in it travels in every keep with
every row of its tab, and a tab whose name ends in it travels whole. The mark is never part of the
name, and a stone lists what was marked under `shared` and `sharedTabs`. A tab or a column whose
name starts with `000` (`SLAB_ONLY_PREFIX`) is the fort's own: `read-slab.js` does not read it, so it
is in no stone, no keep and on no page, and a slab may carry any number of such tabs beside its ten.
A fort may say the same three rules in words: a rules row, the row directly under a tab's headers,
holds `Slab only`, `Off screen`, `Every keep` or `Off screen and every keep` under a column
(`RULES_ROW_WORDS`), and counts as the marks do. A row with one of those in it and anything else
beside it is refused;
a stone none of whose tabs a knight receives does not travel at all. `read-keep.js` is the one
check a loaded or stored keep gets before a page draws it, and it is looser than the schema on
purpose: it ignores a field, stone or tab it does not know, and it refuses a `meta.version`
higher than its own. A keep is saved under the `localStorage` key
`beinsiculous.fort-knight-keep.<profileId>` (`keep-store.js`), one per profile, deletable from
`/profile/`, and never uploaded. `profile-keeps.js` keeps a profile and its keep together: a keep
moves with its profile on rename and is deleted with it, and no new profile can take a name a keep
is stored under. Every page that draws a keep boots from `readActiveKeep()` and draws with
`keep-view.js`, which builds with `createElement` and `textContent` only, because a keep is a file
someone was handed. `docs/keep-format.md` is the spec of both formats.

**The moss** (2026-12-29, rulings 121 to 126) is a third file, a profile's own and no part of a
keep: which tasks and events are checked off, and its temporary tasks and events, under
`beinsiculous.fort-knight-moss.<profileId>`. `moss.js` is pure, with the one reader every path
goes through (`readMossText`). `changeMoss` in `moss-store.js` is the only way a moss is changed:
it holds the profiles' lock, so **never call it from inside `withProfilesLock`**, and removing a
moss's key (`deleteMoss`, `profile-keeps.js`, `profile-import.js`) always happens under that lock.
A check finds its row by `rowMark`, what the row says on the screen, never by a tab's order.
Every count and every list of `Tasks` and `Events` comes from `listOn` in `fortnight-plan.js`,
which takes the moss; nothing reads `rowsOn` for those two. A page makes one controller for each
drawing of its lists (`mossOnPage` in `moss-view.js`): a check updates in place, and only a
temporary one added, changed or erased draws the lists again. A date in a moss is `YYYY-MM-DD`
text made with `formatIsoDate`, never the local clock's. `docs/app.md` § *The moss* says what a
visitor sees, and `docs/keep-format.md` § *The moss* is the format.

**The old web keep is not read.** The key `beinsiculous.keep` is only ever removed: `/profile/`
says when one is still stored and offers to delete it, and a file with `meta.format` `"keep"` or
`"myfort"` chosen on `/fortknight/keep/` is refused with a sentence saying so.

**The face resolves no dates.** `fk_core/dates.py` and `src/lib/shared/fortknight-rules.js` still
evaluate the archived season rules, and no face page imports them. Do not run this repository's
date evaluator over a keep.

**A slab, a stone or a keep is somebody's real schedule, so none is ever committed here.**
`scripts/fk_core/no_schedules.py` enforces that: it refuses any JSON whose `meta.format` is
`"keep"`, `"myfort"`, `"stone"`, `"fort-knight-keep"` or `"beinsiculous-profile"`, or which carries `meta`, `calendar`,
`days` and `tasks` together, and it reports files it cannot read instead of skipping them.
`validate.py` runs it, and `npm run verify` runs `validate.py`. **It exempts no file.** The gates
that need a keep (`scripts/lib/a11y-scenarios.mjs`) make one at run time from the invented slab,
with the site's own reader, chisel and keep maker: a Champion's for all four, and a Knight's for a
second pass of the accessibility gate only.

**The offline gate** (`scripts/offline-check.mjs`, `npm run offline`, in `npm run verify` and the
deploy workflow) is "never an Insiculous database" as a check. With the network cut it uploads the
invented slab, saves the Champion's keep, downloads a Knight's keep, loads that file back and opens
the pages that draw the saved keep, then changes a cell on an options page, saves it, makes the saved
slab the profile's, downloads that slab and reads it back, then changes a Knight's keep on an options
page, makes the saved keep the profile's, downloads it, replaces that knight's keep with the file on the Champion's profile, approves one
change and leaves the other, and reads the slab downloaded after, and it fails on any request made
while a page holds a household's file.

## Achievements

Three types, two stores. **Game** achievements are written by the games' browser builds — one
localStorage key per game, `beinsiculous.games.<slug>.achievements`, holding the engine's native
save file byte for byte; `src/lib/games-achievements.js` reads them. A renamed game's unlocks may
also sit under its **former key**, `beinsiculous.games.<formerSlug>.achievements` (the entry's
`formerSlug`), which its old bundles wrote: the engine reads that former slot at boot, folds it into
memory and never writes it — the next save lands in the new key only — and the boards show the
**union** of the two keys (an id in both keeps its earliest date), so progress shows before the
renamed game is opened; clearing removes both. Display reads these keys; the Profile's versioned
backup restore writes only the native shapes under the Web Lock contract in the engine's
`docs/WEB_SAVES.md`, with bidirectional parser fixtures pinned in both repos. **Insiculous** (site-wide) and
**FortKnight** achievements are written by the site itself into one store,
`beinsiculous.achievements`, with the same `{"unlocks": {"<id>": {"unlocked_at": <unix seconds>}}}`
shape; the registry of ids, titles, descriptions and types lives in `src/lib/achievements.js`. Two stores because
the writers are different programs: a wasm build persists exactly what its engine writes on desktop,
and sharing a key with the site's own unlocks would let one migrate into the other (the
same reason a keep has a key of its own, `src/lib/keeps/keep-store.js`). Initial achievements: `player` (insiculous — opened `/games/`) and
`moved-in` (fortknight: saved a keep). `bump-in-the-road` (fortknight) is earned when a page finds the
saved keep was made before the site's last change to the format: `read-keep.js` reads only today's
version, by M's ruling that an update bumps old keeps out, and `readActiveKeep()` unlocks it.

The board of all three types is the Achievements panel of `/profile/` (`#achievements`). It was
its own studio page with a nav entry, `/achievements/`, until 2026-11-13; that route is now a
redirect stub, because the board moved rather than went. Every game’s full list comes from its
bundle’s `achievements.json`, the engine’s own registry
exported by the game’s native binary (`--achievements-manifest`, written by the engine repo’s
`scripts/build_wasm.sh`) and read
at build time; a playable game without a manifest fails the build. The profile board lists only what
was unlocked, of all three types (M, 2026-12-25): each row carries its description (`includeDescriptions`), a group with nothing unlocked is not drawn, and a
locked achievement is seen only on its game’s play page. A game’s title in a heading there is a link to its play page, in the board and in the per-game progress under it, and the word FortKnight a link to the Overview (`linkHeadings`). It runs the page’s length, with no scroll box, and one button under it deletes every achievement, the games’ and the site’s. A game’s play page (`/games/<slug>/`) carries that one game’s
full list beside the embed, together with default controls, win conditions and best-per-mode scores;
it redraws achievements and scores immediately from the engine’s `insiculous-save` event (polling is
only the fallback for older bundles). `/profile/` also has a compact per-game progress rollup; the games’
achievements and high scores are exported and imported with the profile’s file only. Scores use the engine’s
`beinsiculous.games.<slug>.scores` documents, merged across current and former keys with the native
dedupe/order/ten-entry cap (`src/lib/games-scores.js`). `/games/` stays unlocked-only,
using the manifests’ names instead of prettified ids;
`/fortknight/achievements/` narrows to the active profile’s unlocked fortnight achievements, and sits
in the face nav as the final entry. `/games/` shows the games as a grid in play order — one
tile per game, its name plate, drawn in its title’s lettering, over its capsule art, the whole tile one link to the game’s play
page, with the game’s achievement count under it (this device’s progress once it has an unlock
there; `gameAchievementProgress` counts it the way the board’s heading does); the “edit on the playground” button is on the play page of a game whose rules are scripts on
the playground (`playgroundProject` in its frontmatter; Tong today) — and carries a
game-achievements board under it. A visitor with no profile is offered one where
achievements happen: `/` carries a Create-a-profile button, and the first time an
achievement exists with no profile saved, the naming dialog (`askProfileName` in
`src/lib/profile-name-dialog.js`) opens — once ever, the settled flag riding beside the store under
`beinsiculous.achievements.profile-prompt`.

## Local arcade players

A site profile holds its player: a code, a color and a look for each game,
under `player`. Save one with `savePlayer` (`src/lib/save-player.js`), which
changes only the fields it is given on the profile it is given, whichever is
active. Anything that changes the profiles reads them with
`loadSettingsToChange` and saves them inside `withProfilesLock`
(`src/lib/shared/profiles-lock.js`). `saveSettings` then rebuilds `beinsiculous.player`, the copy a game
reads as it starts: **the site writes it and the engine only reads it**. A
running game saves through the function `GameEmbed` hands to the bundle's
`set_profile_saver`. A bundle without that export ignores all of this.
`/profile/` (`src/lib/player-page.js`) edits the active profile's player
without loading a game (`/profile/player/`, its page until 2026-12-28, is a
stub pointing at `/profile/#profileOptions`, an address that opens Edit profile): code and color
behind **Edit profile**, and each game's look behind the **Edit** button of its
row in Achievements, which shows what is worn. A profile's `picture` names the
game whose look is drawn beside its name; it is the profile's own, outside
`player`, so the copy the games read never carries it. The profile-name dialog offers one
wherever it creates a profile, from the choices `ProfilePictureChoices.astro`
writes into both layouts. Every look on it is read at build time from the
`wardrobe.json` in a game's bundle, never listed on the site.
The code rule in `src/lib/shared/player-code.js` is a twin of the engine's.
`scripts/check-game-progress-fixtures.sh` in the working set compares the
fixtures both are tested on.

The engine owns `beinsiculous.games.<slug>.players`, the players saved in one
game before profiles held them. The site never writes it. Keep it out of
progress backups, reset controls and Party Room messages.
The achievement prompt asks for a site name and a code. Wait until focus has left the
game and the Players dialog is closed before offering it. Game achievements
and high scores belong to everyone using this browser.

The game page imports `src/styles/game-players.css` for the engine's DOM
controls and preview. `scripts/lib/players-boot.mjs` exercises focus and the
site name prompt in the actual bundles. Keep current game screenshots and
the earlier editor still separate when the two builds show different casts.
See README for the controls, screenshot fields and versioning checks.

## Work tracking

Open work lives on the **Studio Board** (https://github.com/orgs/beinsiculous/projects/1)
as issues in this repo. **Always pass `-R beinsiculous/insiculous_web`** — a bare `gh` command
resolves against the session's working directory, which is often the working-set root, so
it lists and files against the wrong repository.

```sh
gh issue list -R beinsiculous/insiculous_web
gh api repos/beinsiculous/insiculous_web/milestones --jq '.[] | "\(.title): \(.description)"'
```

Issues are grouped into **sprint milestones**; each description records the batch's
internal order and its gates. Take the next unblocked issue in a sprint, not an arbitrary
one. Claim by assigning yourself; close with `fixes beinsiculous/insiculous_web#N` in the commit.

**Unfinished work becomes an issue.** Anything you don't finish — work you deferred, debt
you created, a follow-up you spotted — is filed before you report done. Never buried in a
doc, never left as a bare `TODO:`, never dropped. The `file-issue` skill carries the shape;
`sprint-planning` groups issues into shippable batches.

## Review convention: adversarial review (a different vendor's CLI reviews)
Plans and large diffs get an adversarial review by another vendor's CLI, adjudicated with the user —
see `.claude/skills/adversarial-review/SKILL.md` (Claude side), `.kimi-code/skills/adversarial-review/SKILL.md`
(kimi side) and `.agents/skills/adversarial-review/SKILL.md` (Codex side; same workflow, each
written from its own harness's point of view). The roster — Claude plans, Astra (`codex`) is the
artist and UI reviewer for anything with a screen in it, Kimi is the quality reviewer, Gemini or
Claude Opus builds — is the `roles` skill, and the rule above it is that a vendor never reviews its
own vendor's work. Two hooks make it the default in Claude Code and Kimi Code — approved plans are routed through
plan mode, and `git commit` with ≥100 changed lines is denied until code mode has run (retry
with the `ADV_REVIEWED=1` prefix, which asserts the review *happened* — it is not a way to skip
one). **Skipping is the developer's call**, made in the last lines of the commit message where
the world can read it: `Adversarial-Review-Skipped: <reason over 10 characters>` plus
`Skip-Signed-Off-By: <name>`. Any reason qualifies — "just because" is a reason. That buys
friction and a paper trail, **not** proof of authorship: the hook cannot tell who typed the
trailers, so an agent writing them forges a person's name onto a review that never happened.
An agent never writes them — it asks.
Claude's hooks are
registered in `.claude/settings.json`; kimi's live in the global `~/.kimi-code/config.toml`
and both hook scripts (`scripts/plan-review-hook.sh`, `scripts/commit-review-hook.sh`) take a
`--harness=claude|kimi` flag and stay silent in repos that don't carry the skill marker.
Artifacts live in `review/` (gitignored); reviewer prompts in `prompts/` are fixed.
`scripts/adversarial-review.sh` is the fully-headless variant, not for interactive use.
Hook behavior is covered by `tests/test_hooks.py`.

## Where to look
| need | file |
|------|------|
| why any of this exists — the studio's banner, the two registers (studio professional / the four projects quirky), what each surface argues, and the art policy's wording | `insiculous/docs/thesis.md` |
| concepts and vocabulary | `docs/domain.md` |
| every JSON file and field | `docs/data-model.md`, `data/schema/*.schema.json` |
| how the workbook mapped to JSON, known quirks | `docs/workbook-mapping.md` |
| what the surviving Python scripts do (and the six CLIs that are gone) | `docs/scripts.md` |
| weights / questionnaire contract — *parked design* | `docs/weights.md` |
| the generator — *parked design, code removed 2026-08-30* | `docs/generator.md`; the code is at `git show creation-chain-parked:scripts/fk_core/generator.py` |
| questionnaire questions, answers → weights mapping — *parked design; nothing renders it* | `docs/questionnaire.md`, `data/questionnaire.json` |
| import document contract — *parked design; the schema is still validated* | `docs/importers.md`, `data/schema/import.schema.json` |
| the meal plan / Fork Knife (menu, prep + cooking tasks) | `docs/meal-plan.md`, `data/schema/meal-plan.schema.json`, `scripts/fk_core/meal_plan.py` |
| what Fort Knight is: the words, the slab's ten tabs, the rulings, the open questions | `insiculous/docs/fort-knight.md` in the working set |
| the slab reader: the contract, the spreadsheet reading, the refusals | `src/lib/slab/contract.js`, `src/lib/slab/read-slab.js`, `src/lib/slab/xlsx.js`, `tests/slab.test.mjs`, `tests/slab_fixture.mjs` |
| changing a slab: the patcher, where a sheet's rows are, the kinds of cell, the archive writer | `src/lib/slab/patch-slab.js`, `src/lib/slab/sheet-spans.js`, `src/lib/slab/cell-kinds.js`, `src/lib/slab/write-zip.js`, `tests/patch-slab.test.mjs`, `tests/test_patched_slab.py` |
| editing a slab on the site: the options page, the row editor, the saved slab, changes and the two pop-ups, writing several keys together | `src/components/StoneOptions.astro`, `src/lib/keeps/editable-tab.js`, `row-editor.js`, `saved-slab.js`, `changes.js`, `take-changes.js`, `changes-dialog.js`, `profile-keeps.js` (`writeTogether`), `tests/slab-editing.test.mjs` |
| a knight editing their keep: whose rows, what a save writes, the saved keep and how it is settled, the changes since it was handed out | `src/lib/keeps/knights-keep.js`, `src/lib/keeps/saved-keep.js`, `src/lib/keeps/knights-rows.js`, `src/components/StoneOptions.astro`, `tests/knights-keep.test.mjs`, `tests/saved-keep.test.mjs` |
| a keep coming back to its Champion: the file's check, the sorting of what it asks, the shared row's answers, the write | `src/lib/keeps/returned-keep.js`, `saved-changes-questions.js`, `changes-dialog.js`, `src/pages/profile.astro`, `tests/returned-keep.test.mjs` |
| the stones: the chisel and the stone schema | `src/lib/slab/chisel.js`, `data/schema/stone.schema.json`, `tests/stones.test.mjs`, `tests/test_stones.py` |
| the keeps: making, reading, storing, drawing, and the two formats' spec | `src/lib/keeps/`, `data/schema/fort-knight-keep.schema.json`, `docs/keep-format.md`, `tests/keeps.test.mjs`, `tests/test_fort_knight_keep.py` |
| the offline gate: no request while a page holds a household's file | `scripts/offline-check.mjs` |
| how an assistant reads a spreadsheet into an import document — *parked design* | `docs/import-from-spreadsheet.md` |
| what the site actually is now: the face, page by page | `docs/app.md` |
| the studio site, games/devlog content, WASM drop-in convention, deploy | `README.md` |
| devlog posts — Jesse’s and M’s only; an agent never drafts, edits or comments on one | `README.md` § "Content" |
| accessibility target, the four gates, the manual pass | `README.md`, `scripts/a11y-check.mjs`, `scripts/announce-check.mjs`, `scripts/postbuild-check.mjs` |
| the face registry (labels, skins, nav, favicons) | `src/lib/faces.js`, `src/layouts/FaceLayout.astro` |
| achievements — the three types, the two stores, the registry | `src/lib/achievements.js`, `src/lib/games-achievements.js` |
| how an assistant should propose changes | `docs/llm-guide.md` |
| assistant workspace (file set, reply contract) | `docs/assistant-workspace.md` |
| what comes next for Fort Knight — the one app and the eight stones | `insiculous/docs/roadmap-fortnight-apps.md` in the working set |
| what comes next that is web-specific, and the studio | `docs/roadmap.md` |
| Fork Knife's full chain: questions → the agent interviewing back → menu, recipes, prep, cooking, shopping (design, not built) | `docs/fork-knife-chain.md` |
| forts, the five roles, boards, a real login — the household/community direction (design, not built) | `docs/fortress.md` |
| adversarial review workflow, and who reviews what | `.claude/skills/adversarial-review/SKILL.md` (and its `.kimi-code/`, `.agents/` twins), `.claude/skills/roles/SKILL.md`, `scripts/request-review.sh`, `prompts/` |
