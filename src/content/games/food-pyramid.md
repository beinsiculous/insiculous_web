---
title: 'The Food Pyramid'
formerSlug: 'breakout'
blurb: 'Snap your tongs shut to send Deion smashing through six rows of food bricks.'
controls:
  - 'P1 moves with A and D or the mouse. Use W or the right mouse button to bite, S to open and Space or a left click to serve.'
  - 'P2 guards the top. Use the left and right arrows to move, down to bite, up to open and Enter to serve.'
  - 'In solo play, either set of keys works. On a gamepad, move with the stick or D-pad, push toward the bricks to bite and press A to serve.'
winConditions:
  - 'Clear every brick before your three shared lives run out.'
status: 'playable'
wasm: '/games/food-pyramid/v16/game.js'
editor: '/playground/breakout/v9/game.js'
controller:
  maxPlayers: 2
  hostPlaysLocally: true
  layout: 'horizontal-paddle'
  actions:
    - action: 'move-down'
      label: 'Bite'
    - action: 'move-up'
      label: 'Open'
    - action: 'action-1'
      label: 'Launch'
editorScreenshot:
  src: '/images/food-pyramid-2026-09.png'
  alt: 'Deion bounces above a pair of tongs toward six rows of food bricks.'
screenshots:
  - src: '/images/food-pyramid-play.png'
    alt: 'Deion breaks a watermelon slice between two pairs of tongs. Nori guards the bottom with a berry bow.'
  - src: '/images/food-pyramid-players.png'
    alt: 'Nori tries ice checks and a berry bow on the bottom tongs.'
capsule: '/images/capsules/ai_food_pyramid_capsule_256x256.png'
namePlate: '/images/capsules/ai_food_pyramid_name_256x64.png'
order: 2
---

Fit your tongs with candy stripes or ice checks and a bow tie. Your outfit
here is saved separately from the one you wear in **Tong**.

Deion is the ball, a little drop of water the size of a meatball. Aim
with the edge of the jaws. Bite just as he lands for a chomp shot that
sends him off faster and steeper. In co-op you share a score, and whoever
misses serves next.

Six rows of food run from watermelon to donuts. Foil tears away with each
hit. Catch a falling candy to add a second Deion, freeze him into a
wrecking ball for ten seconds, or do both.

Choose **Classic**, **The Vault**, **Pinata** or **The Gauntlet**. Each
has a solo board and a board for two.

*Shelf Breaker*, an original electronic score made in MIDI Evil, drives the
counter. Bricks, foil and paddle hits have distinct sounds that fit the tune;
clearing the board gets a bright reward, and tong movement stays quiet.
