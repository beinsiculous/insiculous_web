# Be Insiculous

Everything behind [beinsiculous.com](https://beinsiculous.com), in one repository. Built with
[Astro](https://astro.build), deployed to Cloudflare as a static-assets Worker. Two surfaces that
deliberately read as two different websites:

- **The studio** (`/`, `/games/`, `/devlog/`, `/engine/`) — the game studio. All six games are
  playable in the browser through embedded WebAssembly builds from the Insiculous 2D engine
  (Rust); desktop builds run the same code natively. `/profile/` boards what this device has unlocked —
  of the site’s own registry and of each game’s manifest, each with its description;
  each game’s play page boards that game’s full list, and `/games/` shows each tile’s progress and
  the unlocked game achievements by name (`/achievements/`, the board’s old page, is a stub pointing at `/profile/#achievements`). The games listed on this site are free and may use AI art; the
  games we sell carry none, live in their own repositories, and ship on Steam and/or Android and
  iOS rather than here (`insiculous/docs/thesis.md` is the source of that policy’s wording).
- **FortKnight** (`/fortknight/`): the household planner's web face. A fort plans its fortnight,
  fourteen days, in one spreadsheet with ten tabs, the **slab**. Its Champion chooses that file on
  **Slabs to keep** (`/fortknight/keep/`); the browser reads it, chisels it into eight **stones**
  and makes a **keep**, a JSON file, for each person the slab names one for. A keep is saved onto
  the profile in that browser or downloaded and handed to someone. With a keep saved, the Overview
  (`/fortknight/`) shows the fortnight on real dates with today in the middle, each day has a page
  (`/fortknight/days/1/` to `/fortknight/days/14/`), and each stone has a page
  (`/fortknight/fixknit/` and seven more). **Achievements** (`/fortknight/achievements/`) shows the
  active profile's unlocked fortnight achievements (`/profile/` holds the board of every kind).

Nothing a household plans is uploaded or stored server-side: the slab, the stones and the keeps
stay in the visitor's browser, and `npm run offline` fails the deploy if a page holding one makes
any request. The on-device profile at `/profile/` is live. The planner's `data/` directory is a
validated, person-neutral vocabulary with light Python tooling beside it. **Fork Knife**, once a
second face (the fortnight menu), was removed from the live site on 2026-08-28; its chain stays as
design documents under `docs/`, and Fork Knife is now one of the eight stones, with its page at
`/fortknight/forkknife/`. See `CLAUDE.md` for the map and `docs/` for the contracts.

## Setup

Requires Node 24 (see `.nvmrc`) and Python 3 (stdlib only — nothing to install for the data tooling).

```sh
npm ci        # reproducible install from package-lock.json
npm run dev   # dev server at http://localhost:4321
```

## Commands

| Command             | Action                                                        |
| ------------------- | ------------------------------------------------------------- |
| `npm run dev`       | Dev server with hot reload                                    |
| `npm run validate`  | `validate.py` — run after any change under `data/`             |
| `npm run test:data` | The Python suite, including the JavaScript parity tests       |
| `npm run test:scripts` | The JavaScript unit tests (`tests/*.test.mjs`): the slab reader, the stones, the keeps |
| `npm run build`     | Build to `dist/` + postbuild checks (see below)               |
| `npm run preview`   | Serve the production build locally                            |
| `npm run check`     | Type-check `.astro` files and content schemas                 |
| `npm run a11y`      | Accessibility audit of every built page (axe-core; see below) |
| `npm run announce`  | Screen-reader structure gate across every page (landmarks, heading levels, named controls/regions) |
| `npm run keyboard`  | Keyboard walkthrough gate across every page (DOM Tab order, `:focus-visible`, Escape handling) |
| `npm run offline`   | Offline gate: an invented slab becomes keeps with the network cut, and any request fails it |
| `npm run boot`      | Boot the built games, their editors, and the standalone playground in Chromium. |
| `npm run test:windows` | Exercise editor window moves, refusals, and recovery over the built site. |
| `npm run verify`    | Everything before pushing: `validate`, `test:data`, `test:scripts`, `check`, `build`, `a11y`, `announce`, `keyboard`, `offline`, `LARGE_TEXT=1 shots`, `boot`, `touch`, `party-room`, `test:migrations`, `test:windows`. |
| `npm run deploy`    | Verify, reserve bundle versions, and deploy with Wrangler. |

The boot check runs the game and editor canvases with software Vulkan on Linux CI. On Ubuntu,
install `mesa-vulkan-drivers` to use the same driver locally. Set `VK_DRIVER_FILES` if its
manifest is installed outside the default Vulkan driver directory.

## The planner's data and tooling

```
data/       canonical, person-neutral JSON (+ schema/) — the vocabulary and nobody's schedule
examples/workbook/   the original workbook as a sample data set (an overlay)
scripts/    *.py tooling (fk_core/ is the shared library) beside the site's own .mjs gates
tests/      the Python suite (several tests drive src/lib/shared/*.js through node) and the JavaScript unit tests, *.test.mjs
docs/       domain, data model, weights, generator, questionnaire, importers, app, roadmap
src/lib/shared/   the surviving browser modules (three have a Python twin in scripts/fk_core/)
src/lib/slab/     reads a slab (.xlsx) in the browser and chisels it into stones
src/lib/keeps/    makes, reads, stores and draws keeps
```

The edit loop is: change `data/` → `npm run validate` → `npm run test:data`. Nothing to regenerate
and nothing to commit alongside. The committed bundle and its `/bundle.json` endpoint were deleted
on 2026-08-30 with the creation chain, and with them the only path from `data/` to a rendered page —
nothing under `src/` reads `data/` now, so a data edit changes what `validate.py` checks and nothing
a visitor sees.

**Three twin pairs survive:** `clock.js`/`timeconv.py`, `astronomy.js`/`astronomy.py` and
`fortknight-rules.js`/`dates.py`. The file headers name each pair; change one, change the other. The other
twins named in older docs (weights, the generator, the meal plan, import documents, allocations) are
gone, preserved at `creation-chain-parked`.

This repository is public and holds nobody's schedule. The archived workbook and the owner's own
import document live outside it, in a gitignored `source/`.

## Content

- **Games** live in `src/content/games/*.md`. The filename (minus `.md`) is the
  URL slug. Each entry gives a `title`, `blurb`, `status`, optional `wasm` path
  and `order`. Give each item in `screenshots` a `src` path under `public/`
  and an `alt` description of the actual game frame. The first shot doubles
  as the WebGPU fallback. If the editor has an older cast, keep its own
  `editorScreenshot` with the same fields until the editor bundle changes.
- **Status values**:
  - `playable` — runs in the browser on this site. Requires a `wasm` path
    (enforced at build time).
  - `alpha` — full gameplay loop in a desktop build, polish ongoing. Switch
    to `playable` when the game's browser build lands.
  - `in-development` / `prototype` — earlier stages.
- **Devlog posts** live in `src/content/devlog/*.md`. Frontmatter: `title`,
  `description`, `pubDate`, `author` (`Jesse` or `M` — the byline is the
  value), `tags`, optional `game` (a game slug — validated at build time, so
  typos fail the build instead of shipping 404 links), and optional `draft`.
  **Only Jesse and M write here**; an agent never drafts, edits or comments on
  a post. A publication date in the future fails the build; a `YYYY-MM-DD`
  date is UTC midnight, so "today" is valid once it is today in UTC.
- **`draft: true` holds a post back** — no listing entry, no page of its own,
  no feed item. The file stays put; releasing it is dropping that line (the
  date stays the day it was written). One function (`src/lib/devlog-posts.js`)
  is what every query goes through, because a partial hide would leave the
  listing linking a page that was never built. A draft is **unlisted, not
  private** — this repository is public, so a held post is readable on GitHub,
  title and body. Hold a post to give it a better turn on the listing, not to
  embargo it.

The six game entries are real, and so is every devlog post — the scaffold's
placeholder is gone.

## Arcade players

Toast Busters makes a player with pictures, one question at a time, before
a profile's first match: letters, color, look, then a screen for each place
gear is worn. **Profile** at the title or in the pause menu opens the same
screens. The rest of this section is about the other games' **Players**
window, until each of them gets the pictures too.

Choose **Players** on a game’s title screen to create a nickname, edit an
outfit or swap seats. Each game saves its own roster in this browser. Start
a match directly to play as a guest on a fresh device. On a device with
saved players, choose **Guest** for a seat to play without changing a saved
outfit. Pause and open **Players** to change gear during a match.

Everyone who plays in this browser shares scores and achievements. The
site profile holds a code
of 1 to 3 characters, a color and a look for each game. The site writes
them and the game reads them (`src/lib/save-player.js`). A profile’s file carries them with the games’
high scores and achievements, never the players a game saved on its own. If storage is blocked, outfits
work for the session.
Clearing site data removes saved players along with other local data.

`/profile/player/` changes the active profile's name, code, color and looks
without loading a game. Its choices come from the `wardrobe.json` in each
bundle. A game whose bundle has none is not listed.

On the play page, Tab reaches the game. When Players is open, Tab moves
between its controls. Close it with Cancel or Escape to return to the game,
then Tab out. Test keyboard focus in both directions and make sure the
site name prompt waits while Players is in use.

On a phone, tap the arrows above the preview to change pages or scroll
below the game for the same controls. **Menu** pauses the match. In
Players, **Menu** discards a draft. Choose **Apply** to keep it. The
on-screen pad controls P1. P2 needs a keyboard, a controller or another
device in a Party Room. To pair touch with a single controller, press a
button so the browser can detect it. In **Settings → Controls**, choose **P2** on the
**Player** row and cycle **Gamepad** to **Pad 1**. This assigns the
controller to P2 while P1 keeps the touch controls. Swapping names in
Players leaves these controls with their seats.

Before publishing changed game pages or bundles, run the local touch
check in both orientations. It runs in `npm run verify`. The deployment
workflow does not yet run it. Use `npm run touch` after the site build
to repeat it and `SCREENSHOTS=<directory>` to keep the frames.

If Chromium’s software adapter produces black WebGPU frames, run
`TOUCH_NATIVE_GPU=1 npm run verify` on a machine with a working GPU.
This selects Chromium’s native adapter without forcing a Vulkan backend.
Both paths check the same pixels. Verify that Menu discards a draft by
reopening Players and checking Gear.

## WASM builds

Convention for shipping a playable game:

1. Build with wasm-bindgen for the web target (e.g.
   `wasm-pack build --target web` or your engine's equivalent). Output is a JS
   glue module + `.wasm` binary.
2. Drop the output into a **versioned folder**:
   `public/games/<slug>/v1/` → `game.js`, `game_bg.wasm`, `achievements.json`, assets.
   The engine repo’s `insiculous_2d/scripts/build_wasm.sh` writes `achievements.json` from the
   game’s own binary (`--achievements-manifest`), which needs the host libraries `pkg-config`,
   `libasound2-dev` and `libudev-dev`. A game that lists what its players wear also gets
   `wardrobe.json` and a `wardrobe/` folder of pictures, which `/profile/player/` offers. The manifest describes the wasm beside it: regenerate the
   two together, never one without the other.
3. Stage the version directory and run `npm run bundles:record -- games/<slug>/v1`.
   Use `playground/<slug>/vN` for a game editor or `playground/vN` for the standalone
   playground. MIDI Evil's bundle is `midi-evil/vN`, written by that repository's
   `scripts/sync_web_bundle.sh` together with the shell `/midi-evil/play/` imports from it. Commit `bundle-versions.json` with the staged bundle. The command checks the
   shared reservation branch before choosing whether a staged version can be recorded.
4. Set the game's frontmatter: `wasm: '/games/<slug>/v1/game.js'` and flip
   its `status` to `playable`.
5. Wire up `src/components/GameEmbed.astro` by passing `src` to the
   component.

Rules (`scripts/postbuild-check.mjs` enforces the file-layout, size and reference subset on every build):

- **Never put an `index.html` inside `public/games/<slug>/` or `public/playground/`** —
  `public/` is copied over the generated routes, so it would silently replace that
  page. Only drop in the wasm-bindgen output files.
- **Keep every file under 25 MiB** — Cloudflare Pages rejects larger assets at
  deploy time. If a `.wasm` is too big: `wasm-opt -Oz`, plus a release profile
  with `opt-level = "z"`, `lto = true`, `strip = true`.
- **Don't overwrite builds in place** — bump the version folder
  (`v1/` → `v2/`) and update the `wasm` frontmatter path, so CDN and browser
  caches can't serve a stale `.wasm` against new JS glue.
- **Keep the current and previous bundles for each game, each editor and the standalone playground** —
  the previous version covers pages opened before the latest deploy and gives a bad release a fast
  rollback target. On the following release, remove the directory that has fallen out of that window;
  older releases remain in Git history. Keep the fingerprint records when pruning a directory.
- **Reserve before uploading**. Staging and production share the `bundle-reservations` Git branch.
  Once a version is reserved its bytes are fixed, including when an upload fails. For a rollback,
  restore the original files and point the site to their recorded version in a forward commit
  that keeps the current deploy workflow, or restore the older Cloudflare deployment. For the next release, choose a version above the shared maximum for that
  game or editor.
- **A renamed game keeps its old page redirects** — its entry (renamed to `<new>.md`) sets
  `formerSlug: '<old>'`, and `public/_redirects` carries its lines —
  `/games/<old>/` and `/games/<old>`, plus `/playground/<old>/` and `/playground/<old>`
  when the entry has an `editor` bundle — each to the new page with check 9's one
  code, 301 now that the first renames have stuck. Check 9 holds them: a missing line, the wrong code, a destination with no page
  in `dist/`, or a splat under the old slug fails the build. No splat, because the
  editor bundle under `/playground/<old>/` is still what the new playground page
  loads.

If a game ever needs threads/SharedArrayBuffer, uncomment the COOP/COEP block
in `public/_headers`.

### The editor bundle

The Web Playground (`/playground/`) runs the engine’s editor in the browser:

- Built into a versioned directory: `public/playground/<version>/`
  (`game.js`, `game_bg.wasm`, `assets/`).
- **The six Rust games have editor bundles of their own**, each the same game compiled
  with the engine's `editor` feature: `public/playground/<slug>/<version>/`
  (`game.js`, `game_bg.wasm`, `assets/`, no `achievements.json` — an editor session
  records nothing). A games entry's `editor:` path points at its glue, and that field
  is what builds the game a `/playground/<slug>/` page. Built by the engine's
  `scripts/build_wasm.sh ../games/<crate> <slug> --kind editor --version v2 --sync
  ../insiculous_web/public`; the invocations of record are in the engine's
  `docs/WEB_PLAYGROUND.md` § The game bundles.
- A games entry’s `playgroundProject:` names a bundled *data* project (`assets/projects.json`)
  whose rules are that game’s, as scripts; it puts an “edit on the playground” button on the
  game’s play page, and `postbuild-check.mjs` fails the build if the slug is not in the
  synced bundle.
- Project layout: `assets/manifest.json` catalogs all bundle assets, `assets/projects.json`
  lists bundled project manifests, and each project’s data lives under
  `assets/projects/<slug>/assets/`.
- **The canvas carries no padding and no border**: the engine reads `#game-canvas`’s client box (the editor sizes its surface from it; a game keeps its 800×600 surface, lets the page scale the canvas, and maps the pointer from the box to the surface) and winit reads the pointer from its padding edge, so a padded or bordered canvas would draw blurred and hit-test off by the padding; style the wrapper, never the canvas.
- **The editor pages are an application shell, not a document**: `/playground/` and
  `/playground/<slug>/` render on `src/layouts/AppLayout.astro` rather than `BaseLayout.astro` — a
  three-row body grid whose middle row is the workspace, an app bar carrying the wordmark, the
  accessibility controls, the page’s `<h1>` and `PlaygroundToolbar.astro`, and a one-line footer.
  The canvas fills a `.stage` grid cell (the one `!important` rule on the site, because winit
  writes the canvas’s width and height inline at creation), the Scripts and Command panels sit in
  the `#dock` disclosure below it, and the page’s prose lives in `PlaygroundHelp.astro`, a native
  `<dialog>` opened from the bar. A browser that fails the WebGPU probe in
  `src/scripts/webgpu-gate.ts` gets `CompatibilityPanel.astro` instead: what failed, a Try again
  the engine can honour only before its event loop started, a screenshot of the real thing, and
  the game template as the native way to run it.
- **One embed per page**: the engine finds `#game-canvas` and uses module-level singletons,
  so the route hosts exactly one embed — and that includes the preview route, which boots the
  same bundle with a different mode rather than a second embed beside the editor.
- **Play ↗ opens `/playground/preview/`**, a window of its own running the same playground
  bundle with `?mode=preview`: the game alone, no editor, no store, nothing persisted. The
  editor hands it the live scene as a zip over `postMessage`, and every message carries the
  launch’s generation so a late answer from a window the visitor already closed is dropped.
  Only one preview per editor tab, named `playground-preview-<tabId>`, and while one is open
  the editor refuses its own Play. The editor remembers it in `sessionStorage` under
  `beinsiculous.playground.preview` so a reload re-takes the running window instead of
  starting a second simulation beside it; a preview reached with no opener says so and boots
  nothing, which is what the audits see. `src/scripts/playground-preview-protocol.ts` is the
  message contract both sides import. The first-run hint above the stage
  (`PlaygroundHint.astro`, `/playground/` only) remembers its Dismiss in `localStorage` under
  `beinsiculous.playground.hint`.
- **One project in one page; *Open in a window ↗* is a navigation.** Every Playground editor boot
  takes the Web Lock `beinsiculous.playground:<slug>` with `ifAvailable`, before the engine starts
  (`src/scripts/playground-project-lock.ts`), and a page that cannot have it shows the owner card.
  The window button (`src/scripts/playground-window.ts`) needs everything saved, drains, sends the
  window to `/playground/window/` and the page to `/playground/parked/`, whose *Bring the editor
  back here* boots the editor on that tab again once the window is closed; a Rust game’s page opens
  `/playground/<slug>/window/` as a second, independent editor. The engine’s
  `docs/WEB_PLAYGROUND.md` § The editor window is the contract.
- **The picker is read before it is shown; everything else starts at once.** Rows come from the
  engine’s `playground_refresh_project_list()` promise
  (`src/scripts/playground-project-transitions.ts`), so fresh Tong, Pong Classic and every
  `pong-recovered[-N]` copy carry the store’s real state (migrate-on-open, recovery, a reset’s
  suppression, an unreadable source) rather than descriptor placeholders. Only the Project
  select, Reset/Delete and recovery wait for that scan: Export, Import, Play ↗, *Open in a window*,
  the Scripts panel, the Command panel and status polling start immediately on the active
  project the URL names, and `#game-loading` reads “Reading projects…” until the scan settles.
  A failed scan reports on the banner and leaves the picker, Reset/Delete and recovery disabled while
  the editor and Export stay usable; a failed transition restores only the controls the scan
  proved. **Recover as a copy** refuses while another operation is in flight, freezes the stage,
  dock, Save and asset import, settles queued commands and asks before discarding unsaved edits,
  announces progress in its always-rendered live region, calls `playground_recover_source(target)`
  and navigates after the copy commits (restoring controls and focus on abort or failure). An archive import awaits `playground_archive_slug()` —
  the engine’s exact destination — before taking that project’s lock. The detailed rules are the
  engine’s `docs/WEB_MIGRATIONS.md`; `npm run test:migrations` gates the deploy alongside the
  boot and window suites.
- **Assets land before the embed’s `src` moves**: `postbuild-check.mjs` resolves every
  `data-wasm-src` against `dist/`, so a bumped version dir must be in `public/` before
  `PlaygroundEmbed.astro`’s default changes.
- **Project export and import**: projects export and import as zip, layout in the engine’s
  `docs/WEB_PLAYGROUND.md` § "Export and import". An export drops onto a clone of
  `https://github.com/beinsiculous/game-template` — `rm -rf assets/scenes assets/scripts && unzip -o <slug>.zip -x README.md -d .`
  from the clone’s root, the template’s own scene and scripts cleared first because the game
  loads whichever scene sorts first — and `cargo run` plays it natively.
- **Script editing**: the Scripts panel in the dock below the canvas opens any of the project’s `.rhai`
  files; Save runs the syntax check and refuses a broken file, and runtime errors from Play
  appear beneath the textarea. `docs/SCRIPTING.md` is the author contract.

**Playable-game accessibility requirements** (part of the convention): keyboard controls
listed next to the embed, remappable keys, a pause, and no timing-only inputs. The canvas
itself ships with an accessible name, focusability and fallback text — the marked-up example
in `src/components/GameEmbed.astro` is the baseline to copy.

## Accessibility

Target: **WCAG 2.2 AA** (statement for visitors: `/accessibility/`). The principles, then
the machinery:

- **No separate "blind mode".** One codebase, properly semantic — landmarks, one `<h1>` per
  page, ordered headings, labelled controls, alt text — so screen readers work natively. A
  parallel accessible site would rot.
- **Text size & contrast**: the `Aa` header control (both layouts) scales the root font
  (87.5%–125%) and toggles a high-contrast palette; persisted in `localStorage` under
  `beinsiculous.a11y` and applied before first paint by
  `src/components/AccessibilityBootScript.astro`. All CSS is `rem`/`clamp`-based so large
  text reflows; breakpoints that must track the reader's font size are in `rem` (see the
  40rem/24rem blocks in `src/styles/faces.css`).
- **Face themes**: each face's identity (palette, textures, fonts) lives in
  `public/app/shared/themes.css`, which `FaceLayout.astro` links *after* `src/styles/faces.css`.
  Accessibility overrides therefore live in `faces.css`, where the high-contrast block carries one
  extra attribute per selector to out-specify the skin on purpose.

Gates that keep it true (a regression blocks the deploy, like a broken build):

- `scripts/postbuild-check.mjs` (every build): `<html lang>`, exactly one `<h1>`, `alt` on
  every `<img>`, no positive `tabindex`, no duplicate ids. It also gates the prose
  (`scripts/lib/prose-check.mjs`): no word glued to an inline tag, and no straight apostrophe
  in rendered text.
- `scripts/a11y-check.mjs` (`npm run verify`, and CI between Build and Deploy): serves
  `dist/`, runs axe-core (wcag2a/2aa/22aa) on **every** route, exits 1 on any violation.
  `A11Y_ONLY=<substring>` filters routes while iterating.
- `scripts/announce-check.mjs` (`npm run announce`, and CI between Accessibility audit and Keyboard walkthrough audit):
  captures the browser’s accessibility tree (Playwright `ariaSnapshot`) across every route and scenario,
  verifying landmarks, a single `<h1>` with no skipped levels, named interactive controls, and named
  regions and dialogs. It cannot hear pronunciation, verbosity, or live-region timing; a real listen
  is still asked for when a new interaction lands.
- `scripts/keyboard-check.mjs` (`npm run keyboard`, and CI between Announce audit and Layout gate):
  walks every route and scenario by Tab in Chromium, asserting DOM order, `:focus-visible` at every
  step, Escape handling on disclosures and modal dialogs, and that MIDI Evil's canvas keeps one
  height across its stops however long the description under it, with each stop's name, role and
  state in sight, at the sweep's window and again at 320 CSS px. Focus-ring contrast stays a visual check.
- `scripts/screenshot-pages.mjs` (`npm run verify` as `LARGE_TEXT=1 npm run shots`, and CI between
  the keyboard audit and Deploy): serves `dist/` itself, proves every page answers 200 and
  none scrolls sideways — desktop, phone, 641px, and the extra passes under `LARGE_TEXT=1`:
  125% text on a phone, root-font 200% on 320px and 390px Studio viewports, 320 CSS px reflow
  (WCAG 1.4.10), and 200% zoom on a 160px Studio viewport. The opened Studio menu and Aa panel
  are bounded at both extreme settings as well as measured for overflow.

axe finds about half of real-world issues. For changes to layouts or interactive
components, also do the manual pass: visual check of focus-ring contrast against new
backgrounds, one screen-reader run (VoiceOver/NVDA) for new interactions, and a look at 200% text
size on a phone. The PR template lists this.

## Deploying to Cloudflare (Workers static assets)

`wrangler.toml` declares a static-assets Worker serving `dist/` at
`beinsiculous.com`; `404-page` handling serves the Astro 404 page, and
`public/_headers` rules apply to the served assets.

**Deploys happen in GitHub Actions, on every push to `main` (production) or `dev` (staging)**
(`.github/workflows/deploy.yml`): install → `python3 scripts/validate.py` → the Python suite → `npm run test:scripts` →
`npm run check` → `npm run build` → `npm run a11y` → `npm run announce` → `npm run keyboard` → `npm run offline` → `LARGE_TEXT=1 npm run shots` →
the boot, Party Room, migration and editor-window gates → `npx wrangler deploy` → a request to the live
domain to confirm it serves. The deploy step only runs if every gate passes, so a broken build, a
broken data rule, an accessibility regression, a page that scrolls sideways, or a Fort Knight page
that makes a request while it holds a household's file cannot reach the site. The workflow can also be run by hand from the Actions
tab (`workflow_dispatch`) to deploy the current branch.

The branch model behind that: `main` is production and only ever receives merges — `dev` is the
integration branch, and a `dev → main` pull request **is** the production deploy. The creation chain
the face apps were built around (questionnaire → weights → generator → import) was re-ruled on
2026-08-28: its branches, `fortknightdev` and `forknifedev`, are playgrounds that never merge, and
its replacement was built fresh in the `main` lineage. Both
branches are local-only as of 2026-08-29: deleted from origin and kept off it by tracked `hooks/pre-push`
(installed by working-set setup),
they exist on the maintainer's machine alone. The annotated tag `creation-chain-parked` names the
same commit on origin, so the parked work survives a fresh clone even though the branches do not.
Ten files were deleted from `main` with the chain — `ApplyFromAssistant.astro`,
`MealPlanEditor.astro`, `meal-plan-editor.js`, `forkknife.js` and the `/forkknife/` pages — and each
is recoverable with `git show creation-chain-parked:PATH`.
`/fortknight/{build,questionnaire,assistant,ask}/` were deleted outright on 2026-08-30 and hard-404
by ruling — a redirect stub records a move, and these were removals. Fork Knife's routes
(`/forkknife/*`) were removed from the live site on 2026-08-28.

FortKnight's face was rebuilt on 2026-12-24 around slabs (`docs/app.md` has it page by page). The
keep the site read before that, its day pages keyed `sun-a` to `sat-b`, its writer and its schema
are gone from the code and preserved at the git tag `web-keep-parked`; a keep in that format still
stored in a browser is never read, and `/profile/` offers to delete it.

The face's menu is Slabs to keep, a Stones dropdown of the seven stones that have a page, and Achievements
(`faceNav()` in `src/lib/faces.js`). Every entry has a page, and `scripts/postbuild-check.mjs`
fails the build if that stops being true.

It needs two repository secrets (Settings → Secrets and variables → Actions):

| secret | what |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | an "Edit Cloudflare Workers" token, scoped to the account **and** to the `beinsiculous.com` zone (it owns the custom-domain route) |
| `CLOUDFLARE_ACCOUNT_ID` | the account the `insiculous-web` Worker lives in |

The Cloudflare dashboard's own Workers Builds Git integration must stay
disconnected — with both wired up, one commit would deploy twice from two
places. (It was connected once and stopped firing; Actions replaced it.)

Deploying by hand requires Wrangler auth (`npx wrangler login`) and Git access that can advance
the shared reservation branch. The verified build reserves its versioned directories before upload.

```sh
npm run deploy
```

Use this command or the GitHub deploy workflow for site uploads. Both verify `dist/` against the
committed fingerprints and advance the shared reservation branch before calling Wrangler.

Before enabling these deploys on a new Git remote, create `bundle-reservations` with the full
published fingerprint history in a root-level `bundle-versions.json`. The initial Studio seed
was checked against both live destinations. When migrating an existing remote, copy its current
reservation branch. Protect the branch from deletion and force-pushes while allowing the deploy
workflow to advance it with normal fast-forward pushes.
