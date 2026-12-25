import { defineCollection, reference, z } from 'astro:content';
import { glob } from 'astro/loaders';

// Slugs come from the entry `id`, which the glob loader derives from the
// filename (base + extension stripped): src/content/games/my-game.md -> "my-game".

const gameScreenshot = z.object({
  src: z.string().startsWith('/'),
  alt: z.string().trim().min(1),
});

const games = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/games' }),
  schema: z
    .object({
      title: z.string(),
      blurb: z.string(),
      controls: z.array(z.string()).min(1),
      winConditions: z.array(z.string()).min(1),
      // 'playable' = runs in the browser on this site (requires wasm).
      // 'alpha' = full gameplay loop on desktop, still getting polish.
      status: z.enum(['playable', 'alpha', 'in-development', 'prototype']),
      // Path to the wasm-bindgen JS glue under public/, e.g. "/games/my-game/v1/game.js".
      // Must be absolute (leading slash). Bump the version folder (v1 -> v2)
      // on every update instead of overwriting in place.
      wasm: z.string().startsWith('/').optional(),
      // Canvas pixel size for the playable embed — must match the game's
      // native window size. Omit for the 800x600 default.
      width: z.number().int().positive().default(800),
      height: z.number().int().positive().default(600),
      // Path to the EDITOR bundle's JS glue under public/, e.g.
      // "/playground/my-game/v1/game.js" — the same game compiled with the
      // engine's editor feature. Its version is independent of `wasm`'s, and
      // its presence is what builds the game a /playground/<slug>/ page.
      editor: z.string().startsWith('/').optional(),
      // Slug of a Web Playground project on /playground/ whose rules are this game's, as scripts
      // (tong's is 'tong', the playground project's own slug). Its presence puts an "edit on the
      // playground" button on the game's play page; a game whose rules are still compiled in
      // has none. postbuild-check.mjs holds the slug against the bundle's projects.json.
      playgroundProject: z.string().regex(/^[a-z0-9-]+$/).optional(),
      // The slug this entry was published under before it was renamed. Two readers depend on it:
      // scripts/postbuild-check.mjs check 9 holds its four redirect lines in _redirects, and
      // src/lib/games-achievements.js reads its old save key beside the new one. A slug is
      // retired to formerSlug, never dropped.
      formerSlug: z.string().regex(/^[a-z0-9-]+$/).optional(),
      screenshots: z.array(gameScreenshot).default([]),
      // An editor build may still have an earlier cast than the play page.
      editorScreenshot: gameScreenshot.optional(),
      // The square tile art the /games/ shelf shows for this game, under public/images/capsules/,
      // synced from deion_assets by that folder's sync.list. Required so a game without one fails
      // the build here at the schema; postbuild-check.mjs check 3 resolves the path in dist/, so a
      // typo fails too.
      capsule: z.string().startsWith('/'),
      // The game's name as drawn lettering, 256 by 64 and transparent, synced beside the capsule and
      // hung above it on the shelf, because the titles' lettering is art, not a font. Required for
      // the same reason capsule is.
      namePlate: z.string().startsWith('/'),
      // Optional browser party-room controller metadata. When declared on a playable game,
      // GameEmbed renders the Host Room drawer and /join/ adapts its touch/keyboard layout to match.
      controller: z
        .object({
          maxPlayers: z.number().int().min(2).max(8).default(2),
          hostPlaysLocally: z.boolean().default(true),
          layout: z.enum([
            'vertical-paddle',
            'horizontal-paddle',
            'dpad-action',
            'move-aim-action',
            'rotate-thrust-fire',
            'buttons-4',
          ]),
          actions: z
            .array(
              z.object({
                action: z.enum([
                  'move-up',
                  'move-down',
                  'move-left',
                  'move-right',
                  'action-1',
                  'action-2',
                  'action-3',
                  'action-4',
                  'menu',
                  'cancel',
                  'select',
                ]),
                label: z.string().min(1).max(24),
              })
            )
            .max(8)
            .default([]),
        })
        .optional(),
      order: z.number().default(0),
    })
    .refine((game) => game.status !== 'playable' || game.wasm !== undefined, {
      message: "status 'playable' requires a wasm path — a playable game must have a build to play",
      path: ['wasm'],
    }),
});

// The two people who write here. An agent never adds, edits or comments on a devlog post.
const devlogAuthor = z.enum(['Jesse', 'M']);

const devlog = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/devlog' }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    pubDate: z.coerce.date(),
    // Required, and rendered as written: the byline is the value.
    author: devlogAuthor,
    tags: z.array(z.string()).default([]),
    // Held back from the site: no listing entry, no page of its own, no feed item — the rule lives
    // in src/lib/devlog-posts.js and every query goes through it. Releasing a held post is dropping
    // this line (the date stays the day it was written).
    draft: z.boolean().default(false),
    // Validated reference: the build fails if this doesn't match a games entry id.
    game: reference('games').optional(),
  })
  // Strict: a field the site no longer reads (the old `comments:`) or a misspelt one (`pubdate:`)
  // fails the build instead of being stripped and silently not rendered.
  .strict(),
});

export const collections = { games, devlog };
