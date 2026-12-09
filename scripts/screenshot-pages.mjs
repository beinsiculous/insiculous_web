// Layout gate (and dev utility): fail loudly on any page that answers anything but 200 or scrolls
// sideways, and screenshot the named surfaces so the identities can be compared. Runs in
// `npm run verify` and in CI with LARGE_TEXT=1, so a regression blocks the deploy exactly like a
// type error does.
//
// The routes are every page of the built site — walked from dist/ exactly like the a11y gate
// (scripts/lib/serve-dist.mjs), so a new page is covered the moment it builds. Standard passes run
// on every route; the two extreme Studio-layout passes are marked below. The curated names only
// decide which routes get a PNG in shots/.
//
// The studio pages wear BaseLayout's dark mono look (the Profile page among them); FortKnight brings
// its own skin from public/app/shared/themes.css (the page's face picks it — see src/lib/faces.js).
// The keep-fed pages render from the invented keep fixture seeded below (the same one the a11y
// gate uses) — without it they would all measure the empty file-picker state instead of the
// fourteen panels.
//
// Every pass measures the document's horizontal overflow: a viewport that scrolls sideways is a
// layout bug at any size, not a preference, so a non-zero reading is reported per page and makes
// the run exit non-zero. The phone is where it actually bites, but a desktop reading is a bug too
// and this will fail on it. Keep both at zero.
//
// Usage:
//   npm run build, then `npm run shots` — dist/ is served on an ephemeral port
//   PREVIEW_URL=http://localhost:4321 npm run shots   (audit a running dev/preview server; the
//                                                      route list still comes from dist/)
//   ONLY=mobile node scripts/screenshot-pages.mjs      (one viewport)
//   FULL_PAGE=1 node scripts/screenshot-pages.mjs      (whole scroll height, not just the fold)
//   LARGE_TEXT=1 node scripts/screenshot-pages.mjs     (125% text, root 200% at 320/390px, reflow, 200% zoom)
// Output: shots/<name>.png and shots/<name>-mobile.png (gitignored).
import { chromium } from "playwright";
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { distRoutes, serveDist } from "./lib/serve-dist.mjs";
import { addPopulatedStateInitScript, OPENED_ELEMENT_ROUTES, STUDIO_MAIN_MENU_SCENARIO } from "./lib/a11y-scenarios.mjs";

const DIST = resolve(import.meta.dirname, "..", "dist");
if (!existsSync(join(DIST, "index.html"))) {
  console.error("dist/ is not built — run `npm run build` first.");
  process.exit(1);
}
const routes = distRoutes(DIST);
// The 200% text and 160px zoom passes hold the Studio layout; face routes keep the all-route
// phone, 125% text and 320px reflow passes.
const studioRoutes = routes.filter((route) => !route.startsWith("/fortknight/"));

// Only published entries build a devlog post page — so an all-drafts devlog would silently drop
// that surface from the gate.
// Fail loudly instead: that state is a decision to make on purpose, not a coverage hole.
const devlogPostRoutes = routes.filter((route) => /^\/devlog\/.+\/$/.test(route));
if (devlogPostRoutes.length === 0) {
  console.error(
    "No devlog post page in dist/ (every entry under src/content/devlog/ is a draft?) — the post page would go untested. Release an entry, or change this gate on purpose."
  );
  process.exit(1);
}

// Which routes get a PNG, and under what name. "" is the desktop suffix so the existing shot
// names keep working; -mobile is the phone. Every other route is measured but not shot.
const shotNames = {
  "/": "studio-home",
  "/games/": "studio-games",
  "/games/tong/": "studio-game",
  "/devlog/": "studio-devlog",
  [devlogPostRoutes[0]]: "studio-devlog-post",
  "/engine/": "studio-engine",
  "/midi-evil/": "studio-midi-evil",
  "/playground/": "studio-playground",
  "/profile/": "profile",
  "/fortknight/": "fortknight-overview",
  "/fortknight/days/wed-b/": "fortknight-day",
  "/fortknight/achievements/": "fortknight-achievements",
  "/fortknight/folkknowledge/": "fortknight-folkknowledge",
  "/fortknight/forkknife/": "fortknight-forkknife",
};

const rootText200 = () => localStorage.setItem("beinsiculous.a11y", JSON.stringify({ fontScale: 2 }));

// The phone pass emulates touch, so `@media (pointer: coarse)` — where the 44px tap targets live — is
// actually exercised rather than silently skipped.
const viewports = {
  desktop: { suffix: "", context: { viewport: { width: 1440, height: 900 } } },
  mobile: { suffix: "-mobile", context: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
  // 641px: the first pixel above the 40rem phone breakpoint, where the wide layout has to stand on its
  // own. It is the worst case, and the only one worth gating — a panel pinned to its min-content width
  // stays that wide at every larger size, so a friendlier 768 or 1024 "tablet" passes while the bug is
  // still there (that is exactly how a 739px panel went unnoticed until it was measured here).
  tablet: { suffix: "-tablet", shots: false, context: { viewport: { width: 641, height: 900 } } },
  // LARGE_TEXT=1 only: the site at its largest Aa setting (125% root font), phone width. No shots —
  // this pass exists purely to prove big text reflows instead of breaking the layout (WCAG 1.4.4/1.4.10).
  largetext: {
    suffix: "-largetext",
    shots: false,
    context: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
    initScript: () => localStorage.setItem("beinsiculous.a11y", JSON.stringify({ fontScale: 1.25 })),
  },
  // LARGE_TEXT=1 only: root font at 200%, beyond the Aa control's own 125% cap (WCAG 1.4.4).
  // Test both phone widths: the header must adapt to its enlarged content at either one.
  text200: {
    suffix: "-text200",
    shots: false,
    context: { viewport: { width: 320, height: 640 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
    initScript: rootText200,
    minimumRootFontSize: 32,
    studioOnly: true,
  },
  text200390: {
    suffix: "-text200390",
    shots: false,
    context: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
    initScript: rootText200,
    minimumRootFontSize: 32,
    studioOnly: true,
  },
  // LARGE_TEXT=1 only: 320 CSS px reflow pass (WCAG 1.4.10: 200% zoom on a 640px window).
  // No shots — measures overflow across all routes at 320px width.
  reflow: {
    suffix: "-reflow",
    shots: false,
    context: { viewport: { width: 320, height: 480 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
  },
  // LARGE_TEXT=1 only: 200% zoom on the narrowest phone's 320 CSS px viewport.
  zoom200: {
    suffix: "-zoom200",
    shots: false,
    context: { viewport: { width: 160, height: 422 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
    studioOnly: true,
  },
};
const only = process.env.ONLY;
const OPT_IN_VIEWPORTS = new Set(["largetext", "text200", "text200390", "reflow", "zoom200"]);
const chosen = only
  ? { [only]: viewports[only] }
  : Object.fromEntries(
      // Text-scaling and zoom passes are opt-in (LARGE_TEXT=1); desktop, mobile and tablet always run.
      Object.entries(viewports).filter(([label]) => !OPT_IN_VIEWPORTS.has(label) || process.env.LARGE_TEXT)
    );
if (only && !viewports[only]) {
  console.error(`ONLY must be one of: ${Object.keys(viewports).join(", ")}`);
  process.exit(1);
}

// PREVIEW_URL audits a running server; otherwise dist/ is served here, like the a11y gate does.
let baseUrl = process.env.PREVIEW_URL;
let server;
if (!baseUrl) {
  ({ server } = await serveDist(DIST));
  baseUrl = `http://localhost:${server.address().port}`;
}

mkdirSync("shots", { recursive: true });
const browser = await chromium.launch();
const failures = [];
let routePassCount = 0;
for (const [label, { suffix, context: contextOptions, initScript, shots = true, studioOnly = false, minimumRootFontSize = null }] of Object.entries(chosen)) {
  const measuredRoutes = studioOnly ? studioRoutes : routes;
  routePassCount += measuredRoutes.length;
  const context = await browser.newContext(contextOptions);
  await addPopulatedStateInitScript(context);
  // The shared seed carries achievements and no profile, which opens the create-profile dialog
  // on three routes. A shot is of the page; the dialog has its own audited scenario.
  await context.addInitScript(() => {
    localStorage.setItem("beinsiculous.achievements.profile-prompt", "dismissed");
  });
  if (initScript) await context.addInitScript(initScript);
  const page = await context.newPage();
  for (const route of measuredRoutes) {
    const name = shotNames[route];
    const response = await page.goto(`${baseUrl}${route}`, { waitUntil: "networkidle" });
    // Anything but 200 must fail: the overflow reading of an error page proves nothing about the
    // page this route exists to serve.
    const status = response?.status();
    if (status !== 200) {
      failures.push(`${label} ${route}: answered ${status ?? "no response"}, not 200`);
      console.error(`${label} ${route} — NOT SERVED (${status ?? "no response"})`);
      continue;
    }
    if (minimumRootFontSize) {
      const rootFontSize = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
      if (rootFontSize < minimumRootFontSize) {
        failures.push(`${label} ${route}: root font is ${rootFontSize}px, expected at least ${minimumRootFontSize}px`);
      }
    }
    if (shots && name) {
      await page.screenshot({ path: `shots/${name}${suffix}.png`, fullPage: Boolean(process.env.FULL_PAGE) });
    }
    // scrollWidth beyond clientWidth is content the viewport cannot reach without scrolling sideways.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    if (overflow > 0) {
      failures.push(`${label} ${route}: scrolls sideways by ${overflow}px`);
      console.error(`${label} ${route} — OVERFLOW ${overflow}px`);
    } else if (name) {
      console.log(`shot ${name}${suffix}`);
    }
  }
  await context.close();
}

const labelSlug = (label) => label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
if (!only) {
  for (const entry of [...OPENED_ELEMENT_ROUTES, STUDIO_MAIN_MENU_SCENARIO].filter((candidate) => candidate.shots)) {
    const passes = [
      { passLabel: entry.label, takeShot: true, contextOptions: entry.viewport ? { viewport: entry.viewport, hasTouch: true, isMobile: true } : viewports.desktop.context, extraInit: null },
    ];
    if (process.env.LARGE_TEXT && !entry.viewport) {
      passes.push({ passLabel: `${entry.label} (largetext)`, takeShot: false, contextOptions: viewports.largetext.context, extraInit: viewports.largetext.initScript });
      passes.push({ passLabel: `${entry.label} (reflow)`, takeShot: false, contextOptions: viewports.reflow.context, extraInit: null });
      if (entry.route === "/" && ["a11y panel", "main menu panel"].includes(entry.label)) {
        for (const viewportName of ["text200", "text200390", "zoom200"]) {
          const viewport = viewports[viewportName];
          passes.push({ passLabel: `${entry.label} (${viewportName})`, takeShot: false, contextOptions: viewport.context, extraInit: viewport.initScript ?? null });
        }
      }
    }
    for (const pass of passes) {
      const scenarioContext = await browser.newContext(pass.contextOptions);
      await scenarioContext.addInitScript((records) => {
        for (const [key, value] of Object.entries(records)) localStorage.setItem(key, value);
        localStorage.setItem("beinsiculous.achievements.profile-prompt", "dismissed");
      }, entry.seed);
      if (entry.fontScale) {
        await scenarioContext.addInitScript((fontScale) => {
          localStorage.setItem("beinsiculous.a11y", JSON.stringify({ fontScale }));
        }, entry.fontScale);
      }
      if (pass.extraInit) await scenarioContext.addInitScript(pass.extraInit);
      const scenarioPage = await scenarioContext.newPage();
      try {
        const response = await scenarioPage.goto(`${baseUrl}${entry.route}`, { waitUntil: "networkidle" });
        const status = response?.status();
        if (status !== 200) {
          failures.push(`${entry.route} (${pass.passLabel}): answered ${status ?? "no response"}, not 200`);
          continue;
        }
        const openResult = await scenarioPage.evaluate(entry.open);
        if (openResult !== true) {
          failures.push(`${entry.route} (${pass.passLabel}): failed to open — ${openResult}`);
          continue;
        }
        await scenarioPage.waitForSelector(entry.waitFor, { timeout: 5000 });
        const routeKey = entry.route.replace(/^\/|\/$/g, "").replace(/\//g, "-") || "home";
        const shotName = `${shotNames[entry.route] ?? routeKey}-${labelSlug(entry.label)}`;
        if (pass.takeShot) await scenarioPage.screenshot({ path: `shots/${shotName}.png`, fullPage: Boolean(process.env.FULL_PAGE) });
        const panelBounds = await scenarioPage.evaluate(() => {
          const panel = document.querySelector(".a11y-controls[open] .a11y-panel, .menu[open] .menu-panel");
          if (!panel) return null;
          const bounds = panel.getBoundingClientRect();
          return { left: bounds.left, right: bounds.right, viewportWidth: document.documentElement.clientWidth };
        });
        if (panelBounds && (panelBounds.left < 0 || panelBounds.right > panelBounds.viewportWidth)) {
          failures.push(`${entry.route} (${pass.passLabel}): opened panel spans ${panelBounds.left}px…${panelBounds.right}px in a ${panelBounds.viewportWidth}px viewport`);
        }
        const overflow = await scenarioPage.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (overflow > 0) failures.push(`${entry.route} (${pass.passLabel}): scrolls sideways by ${overflow}px`);
        else if (pass.takeShot) console.log(`shot ${shotName}`);
      } finally {
        await scenarioContext.close();
      }
    }
  }
}

await browser.close();
server?.close();

if (failures.length) {
  console.error(`\n${failures.length} page(s) failed the layout gate:\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log(
  `\n${routePassCount} route pass(es): every measured page answered 200 and no page scrolls sideways.`
);
