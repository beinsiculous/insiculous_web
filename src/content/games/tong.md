---
title: 'Tong'
formerSlug: 'pong'
blurb: 'Tongs for paddles, a meatball for a ball, grills for goals, all of it from the Deion world — and you work the jaws yourself.'
controls:
  - 'Single player: W/A/S/D or the arrow keys move and work your tong; the CPU controls the other.'
  - 'Two player: P1 uses W/A/S/D and P2 uses the arrow keys.'
  - 'Up/down moves; left/right works the jaw. Push toward the court to bite and pull away to open.'
winConditions:
  - 'First tong to seven goals wins the match.'
status: 'playable'
wasm: '/games/tong/v12/game.js'
editor: '/playground/pong/v9/game.js'
playgroundProject: 'tong'
controller:
  maxPlayers: 2
  hostPlaysLocally: true
  layout: 'vertical-paddle'
  actions:
    - action: 'move-left'
      label: 'Bite'
    - action: 'move-right'
      label: 'Open'
    - action: 'action-1'
      label: 'Serve'
screenshots: ['/images/tong-rally-2026-09.png']
capsule: '/images/capsules/ai_tong_capsule_256x256.png'
namePlate: '/images/capsules/ai_tong_name_256x64.png'
order: 1
---

Game 1 of the 20 Games Challenge run, and the first of the Deion re-skins:
the paddles are **living tongs**, the ball is a **meatball with eyes**, the
goals are **grills** behind them, the floor is countertop tile and the walls
are rails.

Play against the CPU on three difficulties or grab a second player locally.
Up and down move a tong, and left and right work its jaw — pushing it toward
the court shuts it and pulling it away opens it. A meatball off an open arm
leaves at an angle, off a shut face flat, and the CPU works its jaw too.
Power-ups drop mid-rally — a flame toasts the meatball, a knife splits it in
two — and the whole match plays out over a spring-mass grid background that
deforms with the action.

Like every game in the series, it ships with the engine's signature **chaos
modes**: Normal, Insane, Ridiculous, and *Insiculous* — all of it at once.
Twelve achievements to chase, and the whole thing is localized in English and
Pirate.

*Countertop Circuit*, an original electro-funk score made in MIDI Evil, drives
the match. Metallic hits and punchy goals answer the tune, with quiet ticks when
the tongs start moving or reverse direction.

Built on Insiculous 2D. Playable right here in the browser (WebGPU —
Chrome/Edge, or Firefox with `dom.webgpu.enabled`); desktop builds
(Vulkan / Metal / DX12) run the same code natively.
