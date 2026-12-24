# Roadmap

Why these choices and what each surface argues: `insiculous/docs/thesis.md`.

**Scope.** This file tracks only what is specific to *this repository* — FortKnight's web surface
and the parked Fork Knife chain's documents, and the studio pages. The Fort Knight plan itself
lives in the working set (below).
Insiculous 2D and the games are separate repositories and are tracked there; the game-studio section
at the foot records only what touches beinsiculous.com.

Done (this pass): workbook → canonical JSON, schemas, validator, builder, allocations/baseline
weights, date resolver, the web app, questionnaire-as-settings, assistant workspace (files for the
person's own AI workspace + apply-back), docs, tests.

**Shipping status.** `main` is production. FortKnight's keep-fed pages are live — the Overview
(`/fortknight/`), Keep (`/fortknight/keep/`) and the fourteen day pages
(`/fortknight/days/<dayKey>/`), all reading a visitor-loaded keep — as are the achievements boards:
the Achievements panel of `/profile/`, listing every achievement the site knows, and the face's
`/fortknight/achievements/`, the active profile's unlocked fortnight achievements. **The face is display-only as of 2026-08-30** (`docs/megaseed/display-only-face.md` in the working
set): `/fortknight/{build,questionnaire,assistant,ask}/` were deleted outright rather than left as
placeholders, along with the builder JavaScript, six Python CLIs, half of `fk_core` and the
committed bundle — all preserved at `creation-chain-parked`. The `/forkknife/` routes had gone on
2026-08-28. The nav is now six pills, one per Name Drop stone with a page, and three of them 404
until issues #18, #19 and #20 land — so `dev` → `main` is held until they do. The face
pages built on `fortknightdev` and `forknifedev` belong to the back-burnered creation chain, and
those branches are its playgrounds — it no longer ships by merging (re-ruled 2026-08-28; the folded
roadmap in the working set carries the ruling). Keep-fed replacements are built fresh in the `main`
lineage. Both branches are local-only as of 2026-08-29: deleted from origin and kept off it by
tracked `hooks/pre-push`, installed by working-set setup; they exist on the maintainer's machine alone. The annotated tag
`creation-chain-parked` names the same commit on origin, so the parked work survives a fresh clone
even though the branches do not. Ten files were deleted from `main` with the chain —
`ApplyFromAssistant.astro`, `MealPlanEditor.astro`, `meal-plan-editor.js`, `forkknife.js` and the
`/forkknife/` pages — and each is recoverable with `git show creation-chain-parked:PATH`.

**Fort Knight is planned in the working set, not here.** The system, the phone app **Fort Knight** (deleted 2026-09-02; the next one is derived from this site)
(Keep until 2026-08-27, Focus Key until 2026-08-28, now Fort Knight), and the keep that joins
them are one system with one plan:
`insiculous/docs/roadmap-fortnight-apps.md` in the admin repo. That file was folded together on
2026-08-27, **re-ordered around the keep** — responding to the schedule that exists comes before
authoring new ones — and on 2026-08-28 given a project spine.

**Fort Knight is the app and the system** (Operation Name Drop, 2026-08-30, reversing 2026-08-28's system-not-an-app ruling). `/fortknight/` on this site is the
system's own web face, and through the current phase it is the only agenda surface there is. The work
runs in gated projects, in order; the two that concern this repository are:

1. **Project Mega Seed — the current project, in Operation MVP** (2026-09-02, the working set's
   `docs/megaseed/mvp.md`). Build keeps to flesh out the receiver, which is this site — the phone
   app is parked until Operation Phoney Bologna: the Keep
   format gets a public spec and machine schema, both canonical *here* because a person hand-making a
   keep cannot see the private repo. Nothing new consumes the format until it is written down.
2. **Project Ant Hill.** Reverse-engineer a keep builder from the hand-made keeps. The creation chain
   below belongs to it. **It is gated**: nothing in it starts before Mega Keep is done, so the
   per-item conditions that used to say "returns when" are now ordering inside that project.

Later projects exist and are planned in the working set.

What that means for the items this file used to number 1–9:

- **Items 1, 2, 4, 5 and 6** — questionnaire → weights, the generator, season menus, importers and
  exporters, and assistant-workspace follow-ups — are **Project Ant Hill** in the folded roadmap.
  Their contracts (`docs/questionnaire.md`, `docs/generator.md`, `docs/importers.md`,
  `docs/weights.md`, `docs/assistant-workspace.md`) are unchanged and still shipped; nothing is deleted.
- **Item 8, Forts and the Fortress** — no longer part of that queue. It was never keep-creation work,
  and it is planned separately in the working set. `docs/fortress.md` is unchanged and still says at
  its head that none of it exists.
- **Item 3, Fork Knife's full chain** (`docs/fork-knife-chain.md`) — **no longer "the next thing being
  built."** Its stage 3 does not exist at all, and it authors a menu from nothing while a real menu
  sits unread in the keep. What comes first is carrying the workbook's menu across in the Keep
  keep and rendering it under `/fortknight/` — the `/forkknife/` routes that design assumed are
  removed.
- **Item 7, "native clients reading the same bundle"** — **obsolete, not deferred**, and now doubly
  so: the phone app renders its own keep, and the bundle itself was deleted on 2026-08-30. The two
  meet at the keep, and there is no bundle for anything to read.
- **Item 9**, the "Open for Appointments (Tuesday A, early)" vs week-1-midday question, is a data
  question for the owner and stays open.

## What is web-specific, and stays here

- **The keep-fed pages** are live on `main`. `/fortknight/keep` renders a keep the
  visitor loads from their own device, resolving nothing and never uploading it; the Overview
  (`/fortknight/`) keeps its thesis front-door content as the no-keep state — its primary action is
  **Open your keep** — and renders a compact fortnight grid once a keep is stored; the fourteen
  `/fortknight/days/<dayKey>/` pages render the keep's blocks, meals and appointments by day key,
  falling back to the load-your-keep message. Keep is in the face nav (`src/lib/faces.js`), and
  the rendering is factored into `src/lib/keep-view.js` with a positional season palette. All of
  it is documented in `docs/app.md`.
- **The face branches are playgrounds (re-ruled 2026-08-28).** They belong to the back-burnered
  creation chain and are not absorbed or merged; keep-fed pages are built fresh in the `main`
  lineage. The earlier rule here — absorb `main` before keep-fed work — guarded a merge that no
  longer happens. `keep.astro`, `src/lib/keep.js`, `src/lib/keep-store.js`,
  `src/lib/keep-view.js` and `tests/fixtures/keep.sample.json` exist only on `main` and stay
  the live copies.
- **Achievements.** Shipped on this branch: three types, two stores. The games write one key each
  (`beinsiculous.games.<slug>.achievements`, the engine's save file byte for byte); the site writes
  its own insiculous and fortknight unlocks into one store, `beinsiculous.achievements`, with the
  registry in `src/lib/achievements.js` — initial achievements `player` (opened `/games/`) and
  `moved-in` (loaded a keep). The Achievements panel of `/profile/` (the studio page `/achievements/` until 2026-11-13,
  when its nav entry went and the route became a stub pointing at `/profile/#achievements`) lists
  every achievement the site knows: the registry entries render locked and unlocked with their
  descriptions, unlocked above locked within each group, and each game group shows its full
  manifest from `achievements.json` exported by the native game (hidden entries masked until
  unlocked). A game’s play page boards that game’s full list the same way, redrawn as unlocks
  arrive mid-play. `/games/` stays unlocked-only, displaying real names from the
  manifests instead of prettified ids, and each tile carries the game’s achievement count, which
  becomes this device’s progress once it has an unlock there. `/fortknight/achievements/` narrows to the active
  profile’s unlocked fortnight achievements and joined the face nav (six pills); `/games/` shows
  the games as a grid in play order — one tile per game, its name plate, drawn in its title’s lettering, over
  its capsule art, the whole tile one link to the game’s play page; the “edit on the playground” button is on the play
  page of a game whose rules are scripts on the playground (`playgroundProject` in its frontmatter;
  Tong today) — and carries a game-achievements board under it. A visitor with achievements and no profile is offered one — the
  naming dialog opens once ever, and `/` and `/fortknight/` carry Create-a-profile buttons.
- **The `sun-b` starts for `ostara` and `fimbulsumar`** in `data/seasons.json` disagree with Focus
  Key's `sun-a` ruling. Porting it touches `seasons.json`, `docs/domain.md` and the test
  expectations here — which is why it is deferred and why every keep-fed page looks up rather than
  resolves.

## Open, not tied to an item

- **Getting files on and off a phone (Cowork).** The assistant flow assumes a person can move files
  between the app and their AI workspace, which is awkward on a phone. Claude's Cowork is a candidate
  answer and a Cowork-centred flagship is one option on the table — weighed against the
  bring-your-own-model position in `insiculous/docs/thesis.md`, since it would tie the flow to one vendor.
  Nothing is designed around it. See `docs/fork-knife-chain.md` (Delivery) and `docs/fortress.md`.

## The game studio (tracked in its own repositories)

- **Web export.** Shipped — all six games are playable in the browser (WebGPU) through the embeds
  on `/games/`. All six games write `beinsiculous.games.<slug>.achievements` and export an
  `achievements.json` manifest read at build time, which the boards on `/profile/`,
  `/games/` and each game’s play page read (`/fortknight/achievements/` narrows to the site’s fortnight
  achievements). What remains is engine-side and tracked over
  there: high scores, and gesture-gated audio.
- **The browser editor.** Shipped, route `/playground/`: the engine’s editor compiled to
  WebAssembly on WebGPU and served as a playground — open a tab, build a scene, press play,
  and work with projects saved in this browser, exported and imported as zip.
  The **Playground UX** sprint (milestone here and in `insiculous_2d`, from Astra’s
  review of Sep 8 2026) shipped Sep 12 2026: the editor got the window, Play opens a reusable
  game-only preview, the first interaction is obvious, and loading, saving and failure feel
  finished — this site’s half was the application shell, the preview window, the compatibility
  panel and the save status; the sprint’s last batches (inspector polish, tooltips and
  resizing, save state, browser usability and a performance budget) were engine-side and
  carry no site changes. The application shell, the compatibility panel, Play ↗’s preview
  window (`/playground/preview/`, on the `v2` bundles), the first run and the save status are
  all in. Follow-up: insiculous_2d#144 (keyboard-only entry into the inspector, scroll-into-view
  for an off-panel traversal target — engine-side, no site work). Scripts are Rhai, edited on
  the page and run on Play, and an export drops onto the game
  template (`https://github.com/beinsiculous/game-template`) to run natively as a desktop
  build. Each of the six Rust games also opens inside that editor at
  `/playground/<slug>/`, as a second bundle of the same game: the entities are live and
  editable, the rules stay compiled in, and nothing there persists.
  The editor opens in a window of its own (*Open in a window ↗*, the `v6` bundle, Editor UX batch 5): one project in one page by a Web Lock, the move a navigation, the way back the parked page’s *Bring the editor back here*.
- **The two tracks and the art policy** (`insiculous/docs/thesis.md` is the source of the wording). The games
  listed on this site are free and may use AI art. The games we **sell** are not on this site at all —
  each has its own repository and ships on Steam and/or Android and iOS — and they carry no AI art.
  The free-games half says *may* because the free track is not uniform, so no listing can falsify
  it; what it no longer tells a visitor is *which*, and per-game labelling on `/games/` is the open
  piece it used to stand in for.
- **Store links.** When the first paid game ships, this site needs somewhere to point at it — the
  games page is currently built around on-site listings only.
- **MIDI Evil.** Shipped, route `/midi-evil/`: the studio page about the music workstation the
  engine’s songs are composed in, desktop-only today. The browser build is tracked in
  `beinsiculous/midi-evil`; it opens with an accessibility spike and ships only when it is
  keyboard and screen-reader operable — every editing workflow, not just the page around it.
- **Party Rooms (Phase L).** Stage 1 implemented across all six playable arcade games on `jesse`
  (Dec 17 2026; `insiculous/wiki/games/multiplayer.md`): privacy-first, browser-hosted multiplayer
  rooms with **zero persistent storage and zero accounts**. Ships an ephemeral RAM-only Cloudflare
  Durable Object (`PartyRoom`, WebRTC DataChannel with RAM-only WebSocket fallback for corporate
  VPNs — `#119`), a **Host Room** panel on every playable game page, and an accessible `/join/`
  phone/keyboard web controller driven by game-declared `controller` metadata (`#120`), paired with
  the engine’s remote-input WASM bridge (`insiculous_2d#309`) and proved end-to-end on Tong
  (`pong#12`). Open follow-ups on the Studio Board: live deploy & real-phone smoke test (`#121`),
  promoting connected-pad & Wrangler E2E checks into site scripts (`#122`), 4–8 player game modes
  (`pong#13`, `snake#8`), and private per-player screens (`insiculous_2d#312`). Guests on a direct
  connection see and hear the host’s game live on `/join/` (Dec 23 2026), so nobody has to share a
  screen. Where two networks refuse a direct connection, Cloudflare’s TURN service carries it once the
  Worker’s TURN secrets are set (`#130`); a guest on the WebSocket relay gets the controller alone.
