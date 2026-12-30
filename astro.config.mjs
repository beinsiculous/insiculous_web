// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

export default defineConfig({
  // The custom domain; wrangler.toml routes it at the Worker. Canonical URLs and sitemaps
  // are built from this, so it must be the address visitors actually use.
  site: 'https://beinsiculous.com',
  // Astro aims its CSS at browsers that need no prefixes and strips them, but every browser on an
  // iPhone still reads only -webkit-user-select: without it a held button is selected as text.
  vite: { build: { cssTarget: ['chrome111', 'edge111', 'firefox114', 'safari16.4', 'ios16.4'] } },
  integrations: [
    // The planner face is an on-device app whose prerendered HTML is an empty no-JS shell,
    // the preview window is only ever reached from the editor that opens it, /join/ is an
    // interactive party-room controller reached by room code or QR link, and /achievements/
    // is a redirect stub for a board that moved into /profile/ — keep them out of the
    // sitemap so crawlers see only real content. /grey-sloan/ is hidden: nothing links to it and
    // nothing lists it, which scripts/postbuild-check.mjs check 14 holds.
    sitemap({
      filter: (page) => !/\/(fortknight|profile|achievements|join|playground\/preview|grey-sloan)\//.test(page),
    }),
  ],
});
