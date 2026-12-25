---
title: 'Tong'
formerSlug: 'pong'
blurb: 'Two living tongs, one hot patty, and a grill behind each of them. Move, aim, grab the patty and carry or throw it onto your own. Or fill a party room for the 4-Player Arena.'
controls:
  - 'Player 1: W/A/S/D move, the arrow keys aim, Space or a mouse click works the jaws.'
  - 'Player 2: I/J/K/L move, T/F/G/H aim, Enter works the jaws. In single player the CPU takes this tong.'
  - 'Gamepad: the left stick or D-pad moves, the right stick aims, A works the jaws.'
  - '4-Player Arena: slide along your own counter. Press the jaws just before a patty lands to catch it, and let go to throw.'
  - 'Hold to grip and release to throw, or choose Toggle in Settings. Every control can be changed there.'
winConditions:
  - 'A patty on your own grill is your point, whoever put it there. First to seven wins the match.'
  - '4-Player Arena: a patty past your tong costs one of your five lives. The last tong standing wins.'
status: 'playable'
wasm: '/games/tong/v16/game.js'
editor: '/playground/pong/v10/game.js'
playgroundProject: 'tong'
controller:
  maxPlayers: 4
  hostPlaysLocally: true
  layout: 'move-aim-action'
  actions:
    - action: 'action-1'
      label: 'Grip'
screenshots: ['/images/tong-scramble-2026-12.png']
capsule: '/images/capsules/ai_tong_capsule_256x256.png'
namePlate: '/images/capsules/ai_tong_name_256x64.png'
order: 1
---

Game 1 of the 20 Games Challenge run, and the first of the Deion re-skins:
the paddles are **living tongs**, the ball is a **burger patty with eyes**, and
the goals are **grills**, one behind each tong. The floor is countertop tile and
the walls are rails.

Play against the CPU on three difficulties, grab a second player on the same
machine, or open a party room and let friends play from their phones: one in a
two-player match, or three in the 4-Player Arena, where every tong guards a side
of a square and the CPU plays any seat nobody takes. In the other modes the patty
starts at midfield and either tong can go anywhere. Close your jaws with the
tips near the patty to grab it, or to steal it, and throw it where you aim.
Swing with the jaws already shut to bat it. Every point sends a burger dancing
along the winner's side of the floor. A flame toasts the patty, a knife splits
it in two, and the whole match plays out over a spring-mass grid that deforms
with the action.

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
