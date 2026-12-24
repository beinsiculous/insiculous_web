---
title: 'Toast Busters'
formerSlug: 'invaders'
blurb: 'Deion and Cubert hold the kitchen counter against four rows of haunted toast, behind butter bunkers that melt as they are chipped.'
controls:
  - 'P1: A/D to move, Space or mouse button to fire; P2: arrows and Enter.'
  - 'Single player accepts both control sets and mouse movement; gamepads use stick/D-pad and A.'
winConditions:
  - 'Bust the last Toasted to win. You lose if they reach your head height or every cannon runs out of lives.'
status: 'playable'
wasm: '/games/toast-busters/v14/game.js'
editor: '/playground/invaders/v10/game.js'
controller:
  maxPlayers: 2
  hostPlaysLocally: true
  layout: 'horizontal-paddle'
  actions:
    - action: 'action-1'
      label: 'Fire'
screenshots: ['/images/toast-busters-2026-10.png']
capsule: '/images/capsules/ai_toast_busters_capsule_256x256.png'
namePlate: '/images/capsules/ai_toast_busters_name_256x64.png'
order: 3
---

The Toasted are marching down the counter: four rows of haunted bread — the
two-hit Sour-Doom, Bagelgeist (fire through the hole in its ring and the shot
sails on), Rye.I.P. and Plain Wraith. Deion holds the line, firing icicles from
his mohawk, behind four butter bunkers that chip into holes and melt as they
take damage. Bust the last slice to win.

Maxwell crosses the top lane on his cake saucer for a mystery bonus — and now
and then it is **Jammer** instead, dropping jam that jams your shot for a
moment.

Co-op is the real draw: Cubert joins as a second cannon firing ice chips, with
his own lives and score, defending the same bunkers against the same
descending fleet. In **Ridiculous** and **Insiculous** each cannon fires a twin
volley. Eleven achievements, chaos modes included.

The Toasted march to *Midnight Toast*, an original spooky synth-disco score made
in MIDI Evil. Each kind of toast has its own voice; dry shots leave room for
punchy hits, saucer bonuses and the final clear chord.

Built on Insiculous 2D. Playable right here in the browser (WebGPU —
Chrome/Edge, or Firefox with `dom.webgpu.enabled`); desktop builds
(Vulkan / Metal / DX12) run the same code natively.
