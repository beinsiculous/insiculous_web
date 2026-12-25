import { parseFrontmatter } from 'astro/markdown';

/** Use Astro’s parser so the gate sees the same assets in inline and block collections. */
export function gameAssets(source) {
  const { frontmatter } = parseFrontmatter(source);
  const { wasm, editor, formerSlug, playgroundProject, capsule, namePlate, screenshots = [], editorScreenshot } = frontmatter;
  const images = [capsule, namePlate, editorScreenshot?.src, ...screenshots.map(shot => shot.src)].filter(Boolean);
  return { wasm, editor, formerSlug, playgroundProject, images };
}
