// Post-build guardrails for the WASM drop-in convention and Cloudflare Pages limits.
// Run automatically via `npm run build` (astro build && node scripts/postbuild-check.mjs).
//
// 1. `public/games/<slug>/.../index.html` is forbidden: Astro copies `public/`
//    over the generated routes, so such a file would silently replace the
//    generated /games/<slug>/ page in dist/.
// 2. Cloudflare Pages rejects any single asset over 25 MiB. Catch oversized
//    files (usually .wasm) locally instead of at deploy time.
// 3. Every `wasm`/`editor`/`capsule`/`namePlate`/`screenshots`/`editorScreenshot` path in games frontmatter must
//    exist as a file in dist/ — a typo'd path should fail the build, not
//    surface when a visitor hits Play.
// 4. Static accessibility checks on every built page: <html lang>, exactly one <h1>, alt on
//    every <img>, no positive tabindex, no duplicate ids. (The deep audit is
//    scripts/a11y-check.mjs, run by `npm run verify`.)
// 5. No word glued to an inline tag ("it is a<a>proving ground</a>"): Astro drops the newline
//    between a word and an inline tag that sit on different source lines, so correct-looking
//    copy can ship without the space. The rule lives in scripts/lib/glue-check.mjs; its three
//    exclusions (aria-hidden, .visually-hidden, empty elements) are the false-positive budget —
//    widen that list rather than loosening the patterns, and add the case to
//    tests/test_postbuild_check.py.
// 6. No straight apostrophe in rendered prose: the site's copy uses ’, which Markdown content gets
//    from smartypants — without this the .astro pages drift the other way and the two spellings sit
//    side by side on one page.
// 7. Every entry in a face's nav (src/lib/faces.js faceNav) resolves to a real page in dist/. Nothing
//    else notices a dead nav link: the visual gates walk dist/, so a route that does not exist is
//    simply absent from what they check. The same for a stone's Options button: every stone has an
//    options page in dist/, and the page that draws the stone links to it.
// 8. Every internal link in built devlog pages (dist/devlog/**/index.html) must resolve to a real
//    page or asset in dist/. Post bodies link to games, stones, other posts and faces; a dead link
//    otherwise ships as a silent 404.
// 9. dist/_redirects (copied from public/_redirects) holds, for every games entry that carries
//    `formerSlug`, its redirect lines (two for its page, two more for its playground page when it
//    has an editor bundle) with the one expected code, no splat under its former slug, and every rule in the file
//    sends its visitors to a page or file that exists in dist/. A renamed game's old links are
//    otherwise a silent 404, and a typo'd destination a redirect to one. The rule lives in
//    scripts/lib/redirects-check.mjs, pinned by tests/test_postbuild_check.py.
// 10. Every category key in data/categories.json's order (plus --flexible) is defined as a CSS
//     custom property (--<key>) in the built FaceLayout stylesheet and dist/app/shared/themes.css.
// 11. Versioned bundle directories match their recorded content fingerprints, and each embed
//     points at one of those directories.
// 12. `public/midi-evil/` holds no index.html, as check 1 for the games, and every page that names
//     MIDI Evil's bundle in its `midi-evil-bundle` meta names a recorded version, as
//     `/midi-evil/vN/`, whose shell.json says it is that version: the page's markup and the bundle
//     it loads are of one release.
// 13. Every built rule that stops text being selected says so for an iPhone as well: its browsers read
//     only -webkit-user-select, and a build aimed at newer browsers strips it from correct source.
// 14. /grey-sloan/ is hidden: every page of it says noindex, no sitemap or feed names it, and no page
//     outside it links into it. Checks 4 to 6 skip those pages, which by ruling run under no gate;
//     this one is not a gate on them but the promise that nothing leads to them.

import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { gameAssets } from './lib/game-assets.mjs';
import { findGluedBoundaries, findStraightApostrophes } from './lib/prose-check.mjs';
import { findRedirectProblems } from './lib/redirects-check.mjs';
import { UNGATED_ROUTE } from './lib/serve-dist.mjs';
import {
  bundleKind, checkBuiltBundles, isBundleFile, MANIFEST, parseVersions, readBundles,
} from './lib/bundle-versions.mjs';

// Anchor to the project root regardless of cwd.
const ROOT = resolve(import.meta.dirname, '..');
const DIST = join(ROOT, 'dist');
const PUBLIC_GAMES = join(ROOT, 'public', 'games');
const PUBLIC_PLAYGROUND = join(ROOT, 'public', 'playground');
const PUBLIC_MIDI_EVIL = join(ROOT, 'public', 'midi-evil');
const CONTENT_GAMES = join(ROOT, 'src', 'content', 'games');
// The default bundle PlaygroundEmbed.astro loads (`/playground/v11/game.js`): bump both together.
const PLAYGROUND_PROJECTS = join(DIST, 'playground', 'v11', 'assets', 'projects.json');
const REDIRECTS = join(DIST, '_redirects');
// Every renamed game's redirect lines carry this code. Permanent, because the renames have lived
// on main unreverted; from here a rollback of a rename is forward-fix only, since a browser that
// cached a 301 keeps following it and no purge reaches it. Change it only together with the lines
// in public/_redirects.
const REDIRECT_CODE = 301;

const SIZE_LIMIT = 25 * 1024 * 1024; // Cloudflare Pages per-file limit
const errors = [];
const bundleEntrypoints = new Set();
// Every recorded, built bundle, read by check 12.
let builtBundles = new Map();
// Filled by check 3's walk of the games entries, read by check 9.
const renamedGames = [];

function walk(dir, onFile) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path, onFile);
    else onFile(path);
  }
}

for (const [dir, label] of [
  [PUBLIC_GAMES, 'public/games/'],
  [PUBLIC_PLAYGROUND, 'public/playground/'],
  [PUBLIC_MIDI_EVIL, 'public/midi-evil/'],
]) {
  if (existsSync(dir)) {
    walk(dir, (path) => {
      // Case-insensitive: Index.html on a case-insensitive filesystem would
      // still be served as the directory index.
      if (basename(path).toLowerCase() === 'index.html') {
        errors.push(
          `${path}: index.html inside ${label} would overwrite the generated page in dist/. ` +
          `Drop in only the bundle's own files (wasm-bindgen's output and what its kind adds) — never index.html.`
        );
      }
    });
  }
}

if (existsSync(DIST)) {
  walk(DIST, (path) => {
    const { size } = statSync(path);
    if (size > SIZE_LIMIT) {
      errors.push(
        `${path}: ${(size / 1024 / 1024).toFixed(1)} MiB exceeds Cloudflare Pages' 25 MiB per-file limit. ` +
        `For .wasm files try wasm-opt -Oz and a release profile with opt-level = "z", lto = true, strip = true.`
      );
    }
  });
}

try {
  const versions = parseVersions(readFileSync(join(ROOT, MANIFEST), 'utf8'));
  const bundles = readBundles(DIST);
  checkBuiltBundles(versions, bundles);
  builtBundles = bundles;
  for (const path of bundles.keys()) {
    if (bundleKind(path).entrypoints.includes('game.js')) bundleEntrypoints.add(`/${path}/game.js`);
  }
} catch (error) {
  errors.push(error.message);
}

// Check every referenced asset in the built game pages.
if (existsSync(DIST) && existsSync(CONTENT_GAMES)) {
  walk(CONTENT_GAMES, (path) => {
    if (!path.endsWith('.md')) return;
    const assets = gameAssets(readFileSync(path, 'utf8'));
    for (const field of ['wasm', 'editor']) {
      const bundle = assets[field];
      if (bundle && !bundleEntrypoints.has(bundle)) {
        errors.push(`${path}: ${field} '${bundle}' must point to a recorded versioned bundle's game.js.`);
      }
    }

    if (assets.formerSlug) {
      // Only games with an editor bundle have a per-game playground page.
      const sections = assets.editor ? ['games', 'playground'] : ['games'];
      renamedGames.push({ entry: path, slug: basename(path, '.md'), formerSlug: assets.formerSlug, sections });
    }

    // An unknown project opens the first example instead of the intended game.
    const project = assets.playgroundProject;
    if (project) {
      const slugs = existsSync(PLAYGROUND_PROJECTS)
        ? JSON.parse(readFileSync(PLAYGROUND_PROJECTS, 'utf8')).map((entry) => entry.slug)
        : [];
      if (!slugs.includes(project)) {
        errors.push(
          `${path}: playgroundProject '${project}' is not in ${PLAYGROUND_PROJECTS} ` +
          `(${slugs.join(', ') || 'file missing'}).`
        );
      }
    }

    for (const ref of assets.images) {
      const target = join(DIST, ref.replace(/^\//, ''));
      if (!existsSync(target) || !statSync(target).isFile()) {
        errors.push(
          `${path}: references '${ref}' but ${target} does not exist. ` +
          `Asset paths must point at real files under public/ (copied to dist/ at build).`
        );
      }
    }
  });
}

// Cheap static accessibility checks on the built HTML. The deep audit is scripts/a11y-check.mjs
// (axe-core in a real browser, part of `npm run verify`); these run on every build with no browser
// at all, so the obvious regressions fail fast.
if (existsSync(DIST)) {
  walk(DIST, (path) => {
    if (!path.endsWith('.html') || isBundleFile(path.slice(DIST.length))) return;
    if (path.slice(DIST.length).replaceAll('\\', '/').startsWith(UNGATED_ROUTE)) return;
    const html = readFileSync(path, 'utf8');

    for (const meta of html.matchAll(/<meta\b[^>]*\bname="midi-evil-bundle"[^>]*>/g)) {
      const base = meta[0].match(/\bcontent="([^"]*)"/)?.[1] ?? '';
      const named = /^\/(midi-evil\/v[1-9][0-9]*)\/$/.exec(base)?.[1];
      if (!named || !builtBundles.has(named)) {
        errors.push(`${path}: the midi-evil-bundle meta '${base}' must name a recorded bundle as /midi-evil/vN/.`);
        continue;
      }
      const described = JSON.parse(readFileSync(join(DIST, named, 'shell.json'), 'utf8'));
      if (`midi-evil/${described.version}` !== named) {
        errors.push(`${path}: the page names ${named}, whose shell.json says it is ${described.version}.`);
      }
    }

    if (!/<html[^>]*\blang=/.test(html)) {
      errors.push(`${path}: <html> has no lang attribute — screen readers need it to pick a voice.`);
    }

    // Check the rendered reference too, including the standalone playground's default.
    for (const match of html.matchAll(/data-wasm-src="([^"]+)"/g)) {
      if (!bundleEntrypoints.has(match[1])) {
        errors.push(`${path}: embed '${match[1]}' must point to a recorded versioned bundle's game.js.`);
      }
    }

    const h1Count = (html.match(/<h1[\s>]/g) || []).length;
    if (h1Count !== 1) {
      errors.push(`${path}: expected exactly one <h1>, found ${h1Count}.`);
    }

    for (const img of html.matchAll(/<img\b[^>]*>/g)) {
      if (!/\balt=/.test(img[0])) {
        errors.push(`${path}: <img> without an alt attribute: ${img[0].slice(0, 120)}`);
      }
    }

    // Positive tabindex breaks the natural focus order; 0 and -1 are the only legal values here.
    const badTabindex = html.match(/tabindex="[1-9]/);
    if (badTabindex) {
      errors.push(`${path}: positive tabindex (${badTabindex[0]}) — use 0 or -1 only.`);
    }

    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    const duplicated = ids.filter((id, index) => ids.indexOf(id) !== index);
    if (duplicated.length > 0) {
      errors.push(`${path}: duplicate id(s): ${[...new Set(duplicated)].join(', ')}`);
    }

    // A lost space between a word and an inline tag — keep the tag on the same source line as
    // the word beside it, rather than letting a line break fall on the boundary.
    for (const boundary of findGluedBoundaries(html)) {
      errors.push(`${path}: word glued to an inline tag (${boundary.kind}): …${boundary.snippet}…`);
    }

    // The site's prose uses curly apostrophes; Markdown content gets them from smartypants, so a
    // straight one in an .astro page shows up next to a curly one on the same page.
    for (const apostrophe of findStraightApostrophes(html)) {
      errors.push(`${path}: straight apostrophe in prose (use ’): …${apostrophe.snippet}…`);
    }
  });
}

// 7. Every face nav entry points at a page that exists.
//
// This gate is here because its absence cost something real. The display-only removals landed the
// six-entry nav a day before three of those entries had pages, and for that day FortKnight's primary
// navigation carried dead links on every face page with nothing able to notice: this file had no link
// check, and a11y-check.mjs and screenshot-pages.mjs both walk dist/, where a route that does not exist
// simply is not there. The only thing standing in that spot was a written "dev → main is held" note —
// friction and a paper trail, not a check. So: a written hold is what you use while the pages are being
// built, and this is what makes forgetting to lift it impossible.
//
// Scoped to the face nav on purpose. A general internal-link crawler is a different, larger tool; this
// one checks the single list that is generated from code and rendered on every page of a face.
if (existsSync(DIST)) {
  // FACES and faceNav, not facePath: facePath goes through withBase(), which reads
  // import.meta.env.BASE_URL and exists only under Vite. Importing the module is fine — that value is
  // read when withBase is CALLED — so the route is composed from the face's own `home` instead, which
  // is the same string facePath would prefix. dist/ is laid out from the site root regardless of any
  // configured base path, so composing without it is also the correct thing to look up here.
  const { FACES, FACE_IDS, HIDDEN_OPTIONS, faceNav, optionsMenus, stoneOptionsPath, stonePath } = await import(new URL('../src/lib/faces.js', import.meta.url));
  const { STONES } = await import(new URL('../src/lib/slab/contract.js', import.meta.url));
  // An Options button is written hidden and shown by the page's script, so no walk of the built
  // pages ever follows it.
  for (const stone of STONES) {
    const home = FACES.fortknight.home;
    const optionsRoute = `${home}${stoneOptionsPath(stone.key)}`;
    if (!existsSync(join(DIST, optionsRoute, 'index.html'))) {
      errors.push(`the ${stone.name} stone has no options page in dist/ at /${optionsRoute}. Its Options button would open nothing.`);
    }
    const stonePage = join(DIST, home, stonePath(stone.key), 'index.html');
    if (existsSync(stonePage) && !readFileSync(stonePage, 'utf8').includes(`href="/${optionsRoute}"`)) {
      errors.push(`the page that draws the ${stone.name} stone, /${home}${stonePath(stone.key)}, has no link to its options page /${optionsRoute}.`);
    }
  }
  // Every options page lists the others, the Hidden menu among them, which is no stone and so is not
  // looked for above: each listed page is there, and each lists every other.
  for (const menu of optionsMenus()) {
    const page = join(DIST, FACES.fortknight.home, menu.path, 'index.html');
    if (!existsSync(page)) {
      if (menu.key === HIDDEN_OPTIONS.key) errors.push(`the ${menu.name} options menu has no page in dist/ at /${FACES.fortknight.home}${menu.path}, and every options page links to it.`);
      continue;
    }
    const html = readFileSync(page, 'utf8');
    for (const other of optionsMenus().filter((candidate) => candidate.key !== menu.key)) {
      if (!html.includes(`href="/${FACES.fortknight.home}${other.path}"`)) errors.push(`the ${menu.name} options page has no link to the ${other.name} options page.`);
    }
  }
  for (const faceId of FACE_IDS) {
    for (const item of faceNav()) {
      const route = `${FACES[faceId].home}${item.path}`;
      if (!existsSync(join(DIST, route, 'index.html'))) {
        errors.push(
          `face nav "${item.label}" points at /${route}, which has no page in dist/. ` +
          `Add the route, or take the entry out of faceNav() in src/lib/faces.js until it exists.`
        );
      }
    }
  }
}

// 8. Every internal link in built devlog pages must resolve.
//
// Devlog post bodies and listings link to other posts, games, faces, and studio pages. Nothing
// link-checks post bodies by default, so a link to a removed route (like keep-beta or a parked face)
// ships as a silent 404. Every href="/…" inside dist/devlog/**/index.html must resolve to a page
// or asset in dist/. Protocol-relative links (href="//…"), external links, anchors and mailto: are
// out of scope. The bare candidate join(DIST, cleanRoute) counts only if it is a regular file; a
// directory resolves only through its index.html.
const DEVLOG_DIST = join(DIST, 'devlog');
if (existsSync(DEVLOG_DIST)) {
  walk(DEVLOG_DIST, (htmlPath) => {
    if (!htmlPath.endsWith('.html')) return;
    const html = readFileSync(htmlPath, 'utf8');
    for (const match of html.matchAll(/\bhref="(\/(?!\/)[^"#? ]*)/g)) {
      const rawRoute = match[1];
      const cleanRoute = rawRoute.replace(/^\//, '').replace(/\/$/, '');
      const bareCandidate = join(DIST, cleanRoute);
      const resolves = cleanRoute === ''
        ? existsSync(join(DIST, 'index.html'))
        : existsSync(join(DIST, cleanRoute, 'index.html')) ||
          existsSync(join(DIST, `${cleanRoute}.html`)) ||
          (existsSync(bareCandidate) && statSync(bareCandidate).isFile());
      if (!resolves) {
        errors.push(
          `${htmlPath}: internal link href="${rawRoute}" has no matching page or asset in dist/.`
        );
      }
    }
  });
}

// 9. The redirects hold every renamed game's old paths, and every destination exists.
if (existsSync(DIST)) {
  if (!existsSync(REDIRECTS)) {
    errors.push(`${REDIRECTS} is missing: public/_redirects did not reach dist/, so no old game path redirects.`);
  } else {
    const problems = findRedirectProblems({
      text: readFileSync(REDIRECTS, 'utf8'),
      renamedGames,
      expectedCode: REDIRECT_CODE,
      isFile: (relativePath) => {
        const target = join(DIST, relativePath);
        return existsSync(target) && statSync(target).isFile();
      },
    });
    for (const problem of problems) errors.push(`${REDIRECTS}: ${problem}`);
  }
}

// 10. Category CSS custom properties match data/categories.json order (+ --flexible).
if (existsSync(DIST)) {
  const { order } = JSON.parse(readFileSync(join(ROOT, 'data', 'categories.json'), 'utf8'));
  const expectedProperties = [...order, 'flexible'].map((categoryKey) => `--${categoryKey}`);
  const astroDir = join(DIST, '_astro');
  const faceSheets = existsSync(astroDir)
    ? readdirSync(astroDir).filter((name) => /^FaceLayout\..*\.css$/.test(name)).map((name) => join(astroDir, name))
    : [];
  if (faceSheets.length === 0) errors.push(`${astroDir}: no built FaceLayout.*.css found for category property check.`);
  const faceCss = faceSheets.map((filePath) => readFileSync(filePath, 'utf8')).join('\n');
  const themesCssPath = join(DIST, 'app', 'shared', 'themes.css');
  const themesCss = existsSync(themesCssPath) ? readFileSync(themesCssPath, 'utf8') : null;
  if (themesCss === null) errors.push(`${themesCssPath}: missing built themes.css for category property check.`);
  for (const property of expectedProperties) {
    const pattern = new RegExp(`(?:^|[{;\\s])${property}\\s*:`);
    if (faceSheets.length > 0 && !pattern.test(faceCss)) errors.push(`FaceLayout CSS: missing category custom property ${property}.`);
    if (themesCss !== null && !pattern.test(themesCss)) errors.push(`${themesCssPath}: missing category custom property ${property}.`);
  }
}

// 13. A rule with user-select: none carries its -webkit- twin.
if (existsSync(DIST)) {
  walk(DIST, (path) => {
    if (!/\.(css|html)$/.test(path) || isBundleFile(path.slice(DIST.length))) return;
    for (const [rule] of readFileSync(path, 'utf8').matchAll(/\{[^{}]*\}/g)) {
      if (/[{;\s]user-select:\s*none/.test(rule) && !/-webkit-user-select:\s*none/.test(rule)) {
        errors.push(`${path}: user-select: none without -webkit-user-select: none, which is all an iPhone reads: ${rule.slice(0, 120)}`);
      }
    }
  });
}

// 14. Nothing leads to the hidden pages.
if (existsSync(DIST)) {
  const hiddenLink = new RegExp(`(?:href|src|action)="(?:https?://[^"/]*)?${UNGATED_ROUTE.slice(0, -1)}[/"?#]`);
  walk(DIST, (path) => {
    const relativePath = path.slice(DIST.length).replaceAll('\\', '/');
    if (isBundleFile(relativePath)) return;
    const isHidden = relativePath.startsWith(UNGATED_ROUTE);
    if (/\.(xml|txt)$/.test(path) && readFileSync(path, 'utf8').includes(UNGATED_ROUTE)) {
      errors.push(`${path}: names ${UNGATED_ROUTE}, which no sitemap, feed or robots file may.`);
    }
    if (!path.endsWith('.html')) return;
    const html = readFileSync(path, 'utf8');
    if (isHidden && !/<meta name="robots" content="noindex, nofollow"/.test(html)) {
      errors.push(`${path}: a page under ${UNGATED_ROUTE} must say noindex.`);
    }
    if (!isHidden && hiddenLink.test(html)) {
      errors.push(`${path}: links into ${UNGATED_ROUTE}, which nothing outside it may.`);
    }
  });
}

if (errors.length > 0) {
  console.error('postbuild-check FAILED:\n');
  for (const err of errors) console.error(`  - ${err}\n`);
  process.exit(1);
}

console.log('postbuild-check: OK');
