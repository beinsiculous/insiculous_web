// Accessibility gate: serve dist/ locally, run axe-core (WCAG 2.0/2.2 A+AA) on every page, and
// fail the build on any violation. Runs as part of `npm run verify`, so a regression blocks a
// deploy exactly like a type error does. The keep-fed pages are audited twice: with the
// invented household's Champion's keep saved, and again with a Knight's (./lib/a11y-scenarios.mjs).
//
// axe finds roughly half of real-world issues — the rest is the manual checklist in README
// (keyboard pass, screen-reader pass, zoom/reflow). Zero violations here is necessary, not
// sufficient.
//
// Usage:
//   npm run build, then `npm run a11y`
//   A11Y_ONLY=games node scripts/a11y-check.mjs   (substring filter, for iterating)
import { resolve } from "node:path";
import { chromium } from "playwright";
import { AxeBuilder } from "@axe-core/playwright";
import { distRoutes, serveDist } from "./lib/serve-dist.mjs";
import {
  addPopulatedStateInitScript,
  knightKeepSeed, SEEDED_KEEP_KEY, SEEDED_PROFILE,
  KNIGHT_KEEP_ROUTES,
  MOVED_TABS_ROUTES, PROFILE_WITH_MOVED_TABS_SEED,
  OPENED_ELEMENT_ROUTES,
} from "./lib/a11y-scenarios.mjs";
const DIST = resolve(import.meta.dirname, "..", "dist");

// Every route the site serves: each index.html, plus standalone pages like 404.html.
const routes = distRoutes(DIST);

const only = process.env.A11Y_ONLY;
const chosen = only ? routes.filter((r) => r.includes(only)) : routes;
if (only && chosen.length === 0) {
  console.error(`A11Y_ONLY='${only}' matched no route. Routes:\n  ${routes.join("\n  ")}`);
  process.exit(1);
}

// Minimal static server mirroring wrangler's assets behavior (scripts/lib/serve-dist.mjs).
const { server, port } = await serveDist(DIST);

const failures = [];
let analyzed = 0;
const browser = await chromium.launch();
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  await addPopulatedStateInitScript(page);
  for (const route of chosen) {
    await page.goto(`http://localhost:${port}${route}`, { waitUntil: "networkidle" });
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
      .analyze();
    analyzed++;
    for (const violation of results.violations) {
      const targets = violation.nodes.map((node) => node.target.join(" ")).join("; ");
      failures.push(`${route}  [${violation.id}] ${violation.help}\n    ${targets}`);
    }
  }

  // The pages that draw the saved keep are the only output that changes with it, so only they get a
  // second pass, with a Knight's keep saved: a stone the keep does not carry, and tabs of one row.
  const keepFed = chosen.filter((route) => KNIGHT_KEEP_ROUTES.has(route) || route.startsWith("/fortknight/days/"));
  const knightContext = await browser.newContext();
  await knightContext.addInitScript(([settings, keepStorageKey, seed]) => {
    localStorage.setItem("fortknight.user-settings", settings);
    localStorage.setItem(keepStorageKey, seed);
  }, [JSON.stringify(SEEDED_PROFILE), SEEDED_KEEP_KEY, knightKeepSeed]);
  const knightPage = await knightContext.newPage();
  for (const route of keepFed) {
    await knightPage.goto(`http://localhost:${port}${route}`, { waitUntil: "networkidle" });
    const results = await new AxeBuilder({ page: knightPage })
      .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
      .analyze();
    analyzed++;
    for (const violation of results.violations) {
      const targets = violation.nodes.map((node) => node.target.join(" ")).join("; ");
      failures.push(`${route} (keep: a Knight's)  [${violation.id}] ${violation.help}\n    ${targets}`);
    }
  }
  await knightContext.close();

  // A third pass, with the fort of a slab laid out another way: the people and the days on other tabs.
  const movedContext = await browser.newContext();
  await movedContext.addInitScript((records) => {
    for (const [key, value] of Object.entries(records)) localStorage.setItem(key, value);
  }, PROFILE_WITH_MOVED_TABS_SEED);
  const movedPage = await movedContext.newPage();
  for (const route of chosen.filter((candidate) => MOVED_TABS_ROUTES.has(candidate))) {
    await movedPage.goto(`http://localhost:${port}${route}`, { waitUntil: "networkidle" });
    // A page that never drew the keep is a shell with nothing in it to fail an audit.
    const drew = await movedPage.waitForSelector(MOVED_TABS_ROUTES.get(route).waitFor, { timeout: 5000 }).then(() => true, () => false);
    if (!drew) failures.push(`${route} (slab: tabs moved)  the page did not draw the keep`);
    const results = await new AxeBuilder({ page: movedPage })
      .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
      .analyze();
    analyzed++;
    for (const violation of results.violations) {
      const targets = violation.nodes.map((node) => node.target.join(" ")).join("; ");
      failures.push(`${route} (slab: tabs moved)  [${violation.id}] ${violation.help}\n    ${targets}`);
    }
  }
  await movedContext.close();

  // What the page sweep cannot see, opened first (OPENED_ELEMENT_ROUTES says what and why). Each entry
  // gets its own context, because the entries want different storage and, for the phone, a viewport.
  for (const { route, seed, label, viewport, fontScale, open, waitFor } of OPENED_ELEMENT_ROUTES) {
    const openedContext = await browser.newContext(viewport ? { viewport } : {});
    await openedContext.addInitScript((records) => {
      for (const [key, value] of Object.entries(records)) localStorage.setItem(key, value);
    }, seed);
    if (fontScale) {
      await openedContext.addInitScript((scale) => {
        localStorage.setItem("beinsiculous.a11y", JSON.stringify({ fontScale: scale }));
      }, fontScale);
    }
    const openedPage = await openedContext.newPage();
    try {
      await openedPage.goto(`http://localhost:${port}${route}`, { waitUntil: "networkidle" });
      const openResult = await openedPage.evaluate(open);
      if (openResult !== true) {
        failures.push(`${route} [${label}] ${openResult}`);
        continue;
      }
      await openedPage.waitForSelector(waitFor, { timeout: 5000 });
      const results = await new AxeBuilder({ page: openedPage })
        .withTags(["wcag2a", "wcag2aa", "wcag22aa"])
        .analyze();
      analyzed++;
      for (const violation of results.violations) {
        const targets = violation.nodes.map((node) => node.target.join(" ")).join("; ");
        failures.push(`${route} (${label} open)  [${violation.id}] ${violation.help}\n    ${targets}`);
      }
    } finally {
      await openedContext.close();
    }
  }
} finally {
  await browser.close();
  server.close();
}

if (failures.length > 0) {
  console.error(`a11y-check FAILED — ${failures.length} violation(s) across ${analyzed} page(s):\n`);
  for (const failure of failures) console.error(`  - ${failure}\n`);
  process.exit(1);
}
console.log(`a11y-check: OK — ${analyzed} page(s), no WCAG 2.0/2.2 A+AA violations`);
