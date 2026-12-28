---
title: 'Tong'
formerSlug: 'pong'
blurb: 'Race to the patty. Steal it with a snap, then carry it or fling it onto your rival’s grill. Or fill a Party Room for the 4-Player Arena.'
controls:
  - 'Move to start. P1 moves with WASD, aims with the arrow keys and grips with Space or a left click.'
  - 'P2 moves with IJKL, aims with TFGH and grips with Enter.'
  - 'On a gamepad, move with the left stick, aim with the right and grip with A. On a phone or in a Party Room, floating twin sticks move on the left and aim and grip on the right, with a separate Grip button. Switch to D-pads in Settings or the controller toolbar.'
  - 'Hold to grab and release to throw. Choose Toggle in Settings to do both with separate presses. You can rebind movement, aim and grip.'
  - 'Run into a tong that carries the patty to knock it loose. It bounces around like a Pong ball until somebody grabs it.'
  - 'The 4-Player Arena uses the same controls. Your grill is across the court, marked with your color and number.'
winConditions:
  - 'Put the patty on the right grill for P1 or the left grill for P2. A single point ahead wins once you reach seven. If both sides reach seven together, keep playing until someone leads.'
  - 'In the 4-Player Arena the first player or team to seven points wins. Play free-for-all with a grill each, or 2v2 with a grill for each team.'
status: 'playable'
wasm: '/games/tong/v23/game.js'
editor: '/playground/pong/v11/game.js'
playgroundProject: 'tong'
controller:
  maxPlayers: 4
  hostPlaysLocally: true
  layout: 'move-aim-action'
  actions:
    - action: 'action-1'
      label: 'Grip'
screenshots:
  - src: '/images/tong-play-2026-12.png'
    alt: 'P1 in candy stripes and P2 in ice checks reach for the same patty, each with a bow tie under the hinge.'
  - src: '/images/tong-players-2026-12.png'
    alt: 'The guest in seat P1 closes its tips in the Snap pose, in candy stripes with a mustard bow.'
editorScreenshot:
  src: '/images/tong-play.png'
  alt: 'Snip and Flip reach for the same patty. Their striped and checked grips have different bow ties.'
capsule: '/images/capsules/ai_tong_capsule_256x256.png'
namePlate: '/images/capsules/ai_tong_name_256x64.png'
order: 1
---

Pick candy stripes or ice checks for your handles. Then hang something off
them: a bow tie, a bandana, a bell, a wind-up key or a pair of sweatbands.
Your tongs keep an eye on wherever you point them.

Close the tips around a patty and head for the grill across the counter. You
move more slowly with dinner in your jaws. If a rival gets there first, snatch
it back or run into them to knock it loose. A loose patty bounces off the rails
until somebody grabs it. You can also close early and bat it away.
Every point adds a dancing burger to your side.

Face the CPU on three difficulty settings or play against a friend locally or over a Party Room. **Insane** speeds up a batted patty.
**Ridiculous** puts two patties in play. **Insiculous** does both.
Play in English or Pirate.

The **4-Player Arena** puts four tongs and their grills on a square court, everyone
for themselves or in teams of two. Up to three friends
join from their phones through a Party Room, and the CPU plays any seat nobody takes.

*Countertop Circuit*, an original electro-funk score made in MIDI Evil, drives
the match. Metallic hits and punchy goals answer the tune, with quiet ticks when
the tongs start moving or reverse direction.
