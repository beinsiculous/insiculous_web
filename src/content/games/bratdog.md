---
title: 'Bratdog'
formerSlug: 'snake'
blurb: 'Frank the bratwurst dachshund loose in the kitchen, growing longer with every snack — and a versus mode where two dogs share the floor. Or fill a party room with up to eight.'
controls:
  - 'P1 steers with WASD and P2 with the arrow keys; single player accepts both sets.'
  - 'Space/Enter confirms or restarts. Gamepads use stick/D-pad and A.'
  - 'Party: each phone in the party room steers its own dog with the D-pad.'
winConditions:
  - 'Solo: eat, grow and score without hitting the counter or yourself.'
  - 'Versus: the lone survivor wins; simultaneous deaths draw.'
  - 'Party, two to eight dogs: the last dog running wins. If the last ones fall together, it is a draw.'
status: 'playable'
wasm: '/games/bratdog/v16/game.js'
editor: '/playground/snake/v9/game.js'
controller:
  maxPlayers: 8
  hostPlaysLocally: true
  layout: 'dpad-action'
  actions:
    - action: 'action-1'
      label: 'Start'
screenshots: ['/images/bratdog-2026-09.png']
capsule: '/images/capsules/ai_bratdog_capsule_256x256.png'
namePlate: '/images/capsules/ai_bratdog_name_256x64.png'
order: 4
---

You are Frank, a bratwurst that is also a dachshund, loose on a kitchen
floor ringed by the counter's edge. Every snack he eats — a pretzel, a cheese
bite or a bacon bone — makes him one piece longer, and he bends round every
corner you steer him through. Run into the counter or bite your own tail and
he goes down in a daze.

Snake on a 24×15 grid with input buffering two turns ahead, so fast play
never eats your inputs. No physics engine underneath — the whole game is
pure grid math.

The twist is the **two-player versus mode**: Frank and a darker second dog
share one kitchen, and every death has a cause — the counter, a self-bite,
the other dog, or a head-on crash — so the game resolves a winner or a draw
accordingly. In **Ridiculous**, and its faster sibling **Insiculous**, the
counter's edge opens up and wraps around, with two snacks on the floor. Nine achievements, chaos modes included.

The **party mode** takes two to eight dogs on a finer 32×20 grid. Every player has
a color and a number, on the ground under their dog and on a badge over its head. A dog
that goes down leaves the floor to the rest, and after a minute everyone starts to grow,
so nobody can circle forever. Friends join from their phones through a party room.

Frank romps to *Snack Attack*, an original chip-funk score made in MIDI Evil.
Each dog's snacks have their own musical accent, turns make quiet ticks, and
a crash cuts through the backing.

Built on Insiculous 2D. Playable right here in the browser (WebGPU —
Chrome/Edge, or Firefox with `dom.webgpu.enabled`); desktop builds
(Vulkan / Metal / DX12) run the same code natively.
