## What changed

<!-- a sentence or two -->

## Checks

- [ ] `npm run verify` passes (type-check + build + postbuild + axe accessibility audit + announce audit + keyboard audit + the layout gate: every page answers 200, none scrolls sideways, 125%/200% text, reflow and 200% Studio zoom included)

<!-- If you touched a layout, a component, styles, or anything interactive, also: -->
- [ ] Keyboard walkthrough: `npm run verify`'s keyboard gate is green on every page (Tab reaches every control in DOM order, `:focus-visible` matches at every step, Escape closes disclosures and dialogs); focus-ring contrast against new backgrounds is still a look
- [ ] Screen-reader pass: `npm run verify`'s announce gate is green on every page (landmarks, one h1 with no skipped levels, every control and region named) — and, for a **new** interaction, one VoiceOver or NVDA listen of it, named here
- [ ] Reflow: `npm run verify`'s reflow pass is green (no sideways scroll at 320 CSS px, WCAG 1.4.10); a look at 200% text size on a phone for clipped text is still yours
- [ ] New images have meaningful `alt` (or explicit `alt=""` if decorative); new form fields have labels
