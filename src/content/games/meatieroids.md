---
title: 'Meatieroids'
formerSlug: 'asteroids'
blurb: 'Deion flies the Flying Funk through a belt of roided-out meatballs that flex, tumble, and burst into smaller, angrier ones.'
controls:
  - 'P1: A/D rotates, W thrusts and Space fires. P2: arrows rotate/thrust and Enter fires.'
  - 'Single player accepts both control sets; gamepads use stick/D-pad and A.'
winConditions:
  - 'Survive endless waves and score as highly as you can before every ship is lost.'
status: 'playable'
wasm: '/games/meatieroids/v12/game.js'
editor: '/playground/asteroids/v8/game.js'
controller:
  maxPlayers: 2
  hostPlaysLocally: true
  layout: 'rotate-thrust-fire'
  actions:
    - action: 'move-up'
      label: 'Thrust'
    - action: 'action-1'
      label: 'Fire'
screenshots: ['/images/meatieroids-2026-10.png']
capsule: '/images/capsules/ai_meatieroids_capsule_256x256.png'
namePlate: '/images/capsules/ai_meatieroids_name_256x64.png'
order: 5
---

Deion pilots the **Flying Funk** — a gravy boat seen from above — through a
belt of **meatieroids**: roided-out meatballs that tumble, bounce off each
other, and flex at you. Fire icicles to bust them. A large one bursts into
two medium ones, a medium into two small, and the children come out flexing,
fanned out and faster than their parent. The small ones are the hardest to
hit, so they pay the most.

Thrust, turn, and drift: the Funk turns smoothly, and its thrust and its shots
follow the heading drawn. A lost ship plays the Funk's crash, and the respawn
blinks invincible for a moment. Extra ships arrive every 10,000 points, and
the run only ends when the ships do.

Co-op shares one belt: Cubert flies a second Funk firing ice chips, with his
own lives and score. In **Ridiculous** and **Insiculous** a large meatieroid
bursts into three. Twelve achievements, chaos modes included.

Dr. Maxwell’s cake saucer crosses the belt and fires burnt crumbs at the
Funks. Shoot it down for 350 points and the UFO Hunter achievement.

The Flying Funk brawls to *Meteor Sizzle*, an original five-beat space-rock score
made in MIDI Evil. Large rocks land heavier hits, small rocks sound brighter,
and quiet shots and thrust leave room for crashes and wave rewards.

Built on Insiculous 2D. Playable right here in the browser (WebGPU —
Chrome/Edge, or Firefox with `dom.webgpu.enabled`); desktop builds
(Vulkan / Metal / DX12) run the same code natively.
