---
title: 'The Food Pyramid'
formerSlug: 'breakout'
blurb: 'A tong that bites, Deion as the ball, and six tiers of food bricks on the kitchen counter.'
controls:
  - 'Move: A/D or left/right arrows; P1 can also use the mouse.'
  - 'Bite: W or up arrow, or hold the right mouse button; pull back to open.'
  - 'Launch: Space, Enter, left click or gamepad A. Co-op P2 uses arrows and Enter.'
winConditions:
  - 'Clear every brick before your three shared lives run out.'
status: 'playable'
wasm: '/games/food-pyramid/v10/game.js'
editor: '/playground/breakout/v8/game.js'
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
screenshots: ['/images/food-pyramid-2026-09.png']
capsule: '/images/capsules/ai_food_pyramid_capsule_256x256.png'
namePlate: '/images/capsules/ai_food_pyramid_name_256x64.png'
order: 2
---

The paddle is a tong lying on the kitchen counter and the ball is Deion, a
water ball the size of a meatball. Where he meets the tong aims him, up to
60°, with mouse or keyboard control — and the tong bites: push toward the
wall (W or ↑, or hold the right mouse button) to close it, pull back to open.
Bite just as he lands and it's a chomp shot: he leaves steeper and faster.

The wall is six tiers of food, watermelon at the base up to donuts at the
top. Armored bricks come foil-wrapped and tear a little with each hit, and
some bricks drop wrapped candies: an extra Deion, a frozen Deion who breaks
any brick in one hit for ten seconds, or both.

Eight levels, all hand-authored in the engine's scene editor — **CLASSIC**,
**THE VAULT**, **PINATA**, and **THE GAUNTLET**, each with a two-player
co-op variant. Ten achievements, chaos modes included.

*Shelf Breaker*, an original electronic score made in MIDI Evil, drives the
counter. Bricks, foil and paddle hits have distinct sounds that fit the tune;
clearing the board gets a bright reward, and tong movement stays quiet.

Built on Insiculous 2D. Playable right here in the browser (WebGPU —
Chrome/Edge, or Firefox with `dom.webgpu.enabled`); desktop builds
(Vulkan / Metal / DX12) run the same code natively.
