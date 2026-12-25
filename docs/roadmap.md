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

**Shipping status.** `main` is production. FortKnight's face was rebuilt on 2026-12-24: a Champion
chooses the fort's slab on Slabs to keep (`/fortknight/keep/`), the browser chisels it into eight
stones and makes Champion's and Knight's keeps, and a keep saved on the active profile is shown as
a fortnight on real dates, worked out from the fort's seasons, on the Overview (`/fortknight/`), on the fourteen day pages
(`/fortknight/days/1/` to `/fortknight/days/14/`) and on a page for each stone. The achievements
boards are live too: the Achievements panel of `/profile/`, listing every achievement the site
knows, and the face's `/fortknight/achievements/`, the active profile's unlocked fortnight
achievements. The menu is Slabs to keep, a Stones dropdown and Achievements, and every entry has a
page. `docs/app.md` describes all of it.

Two earlier designs are gone from the code and preserved at annotated tags. The creation chain
(`/fortknight/{build,questionnaire,assistant,ask}/`, the builder JavaScript, six Python CLIs, half
of `fk_core` and the committed bundle) left on 2026-08-30 and is at `creation-chain-parked`; the
`/forkknife/` routes had gone on 2026-08-28. The web keep the site read until 2026-12-24 is at
`web-keep-parked`. The face branches `fortknightdev` and `forknifedev` are the creation chain's
playgrounds and never merge. Both are local-only as of 2026-08-29: deleted from origin and kept off
it by tracked `hooks/pre-push`, installed by working-set setup.

**Fort Knight is planned in the working set, not here.** What the product is, its rulings and its
open questions are in `insiculous/docs/fort-knight.md`, and what comes next is in
`insiculous/docs/roadmap-fortnight-apps.md`. The planning that stood in this file before the
restart of 2026-12-21 (Operation Name Drop, Operation MVP and the nine numbered items) is
superseded by those two documents and remains in this file's git history. The parked chain's
contracts (`docs/questionnaire.md`, `docs/generator.md`, `docs/importers.md`, `docs/weights.md`,
`docs/assistant-workspace.md`, `docs/fork-knife-chain.md`, `docs/fortress.md`) are still shipped as
design documents; none of them is built.

**Not built yet on the face:** category slabs, Royal's, Guest's and Public keeps, real dates and
seasons, and defaults for an empty tab other than `Operations`.

## What is web-specific, and stays here

- **The keep-fed pages.** The Overview, the fourteen day pages and the eight stone pages draw the
  keep saved on the active profile, and say plainly when there is none. They resolve no dates and
  upload nothing. The reader, the chisel and the keeps are `src/lib/slab/` and `src/lib/keeps/`,
  the two JSON formats are specified in `docs/keep-format.md`, and `npm run offline` gates the
  deploy on the whole loop running with the network cut.
- **Achievements.** Shipped on this branch: three types, two stores. The games write one key each
  (`beinsiculous.games.<slug>.achievements`, the engine's save file byte for byte); the site writes
  its own insiculous and fortknight unlocks into one store, `beinsiculous.achievements`, with the
  registry in `src/lib/achievements.js` — initial achievements `player` (opened `/games/`) and
  `moved-in` (saved a keep). The Achievements panel of `/profile/` (the studio page `/achievements/` until 2026-11-13,
  when its nav entry went and the route became a stub pointing at `/profile/#achievements`) lists
  every achievement the site knows: the registry entries render locked and unlocked with their
  descriptions, unlocked above locked within each group, and each game group shows its full
  manifest from `achievements.json` exported by the native game (hidden entries masked until
  unlocked). A game’s play page boards that game’s full list the same way, redrawn as unlocks
  arrive mid-play. `/games/` stays unlocked-only, displaying real names from the
  manifests instead of prettified ids, and each tile carries the game’s achievement count, which
  becomes this device’s progress once it has an unlock there. `/fortknight/achievements/` narrows to the active
  profile’s unlocked fortnight achievements and sits in the face nav as its final entry; `/games/` shows
  the games as a grid in play order — one tile per game, its name plate, drawn in its title’s lettering, over
  its capsule art, the whole tile one link to the game’s play page; the “edit on the playground” button is on the play
  page of a game whose rules are scripts on the playground (`playgroundProject` in its frontmatter;
  Tong today) — and carries a game-achievements board under it. A visitor with achievements and no profile is offered one — the
  naming dialog opens once ever, and `/` and `/fortknight/` carry Create-a-profile buttons.
- **The season rules in `data/seasons.json`** and their evaluator (`fk_core/dates.py`,
  `src/lib/shared/fortknight-rules.js`) are the archived ones. The face shows no dates or seasons
  yet, so nothing a visitor sees depends on them. What a season start becomes for a fort that
  starts its fortnight on another weekday is an open question in the working set's
  `docs/fort-knight.md`.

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
