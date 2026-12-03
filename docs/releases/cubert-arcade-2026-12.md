# Cubert arcade branding release

Prepared 2026-12-02 for the website's normal dev → staging and main → production workflow.
The six arcade games replace the Maxwell engine splash and window icon with Cubert. The
matching editor bundles carry the same synced branding assets. This record prepares and
verifies the release; it does not deploy it.

The site keeps the current and previous bundle for every game, every editor and the
standalone playground. The previous generation covers pages opened before the deploy and
is the immediate rollback target. On the following release, the directory that falls out
of that window is removed; older releases remain in Git history. A version that reached
`dev` or `main` is never reused.

## Source revisions

All builds used engine `af023e3eb8da1bb54d60b67e3dac17f565a9e563` and clean, committed
game checkouts. The game SHA below is the exact code/assets input for both its bundles;
later guide-only commits do not change those inputs.

The sprites pin `deion_assets` `de1390b67865d60137c2d43c9ecc09f417f84371`. Its Cubert
branding directory is byte-identical to the reviewed source-art commit
`de18b6a936bdc57e9648f4f8a24523fa040f8f16`.

| Game bundle | Game source SHA | Game WASM SHA-256 | Editor bundle | Editor WASM SHA-256 |
| --- | --- | --- | --- | --- |
| `games/tong/v9` | `6d6899fff6a260b5e5dc12e46098f824c8103c85` | `3a06c18bde3f40fa395ba51548263cfa874f8f0da5ccd8a64c35002efc879061` | `playground/pong/v8` | `75b55c098bd884bb2f5ab296ca0f08eef6e4be216604ca70b8e00c1ee82acb85` |
| `games/bratdog/v9` | `4a5cdcbc5952cae3da590b78aab2fa6bd69766a9` | `e9a29d4d17285e8ec149adfee167eebb097d34fbba570fae6e1f490702cc1458` | `playground/snake/v8` | `a8722fd21e32e51d97f891753cd96de49182567f50cdd41dfd92fb1a27ebd717` |
| `games/food-pyramid/v8` | `8e471c72bad241c03d928c8c3477b0c9caffaec6` | `5f47b0dac4883eda125d302d05a46eee8855943513344d09733fedda2ea329e4` | `playground/breakout/v7` | `1caf7f1e4bddbeee7621ffd814722401dec78dd3c42b277bd3200dc433d620d1` |
| `games/chicken-coop/v8` | `761c171fbebb5dfce8e3bbc704e4a35bf7d2bcb9` | `bac60047054be7690cbb7f69926645cb51de4626251b9733ad9e821e0b03c8f7` | `playground/frogger/v7` | `e10eb02f2dfd3ddb1fc375eff596762acf022535e0d31b684919a61323fb557d` |
| `games/meatieroids/v8` | `c27ffe3d1d9dc99ae489a72176887980d18aac49` | `96752b5a1698f62ddacd763b5aaa3ecdeeff6ade1be09bd6d8ae374b182875ed` | `playground/asteroids/v7` | `002840db0095ae04a209c8dd946dba950feaecc3d72d497468c44f890a63268f` |
| `games/toast-busters/v9` | `7deb1e441e4c15921fd3af03518f2eb1b5077ffe` | `61f5e31f29e67f71ce6dacbccdf49d6ce58a22bb53412834bbe66ea7487de88b` | `playground/invaders/v8` | `69d5aecc4bf2af4d6d109fc1389cabb6f84a20f2ed1bc7c8278b9f5d3ac26f7d` |

## Verification

- The engine workspace tests and clippy, plus every game's default/editor native tests,
  clippy and wasm checks, pass from fresh Cargo targets at the engine revision above.
- Every packaged asset matches the corresponding tracked game source byte for byte. Each
  old/new manifest differs only by replacing the four Maxwell engine-branding entries
  with their Cubert counterparts. Other character assets, including Maxwell's cake
  saucer, are intentionally unchanged.
- Every bundle embeds its correct game or editor asset base. Game achievement manifests
  are unchanged, editor bundles carry none, and every file is below 25 MiB.
- All six native games open the Cubert splash/icon assets. All twelve web bundles boot in
  headed Chromium with the real WebGPU adapter, without page, console or asset failures.
  All six captured Cubert cards and all six live-match captures were visually inspected;
  each editor opened its View menu through a real canvas click.
- The browser play-through covers menu navigation, gameplay input, pause/resume and
  scripted blur/focus recovery. Tong v8 wrote a real two-player completion achievement
  that v9 reloads unchanged; Meatieroids v7 wrote a real game-over score that v8 reloads
  unchanged. No save parse/decode failure occurred.
- The final pruned-tree `npm run verify` passes, including data tests, type checking,
  postbuild checks, WCAG 2.2 AA, announcement structure, all layout passes and the
  standalone playground boot.
