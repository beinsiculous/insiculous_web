---
title: 'Meatieroids'
formerSlug: 'asteroids'
blurb: 'Pilot the Frying Saucer through a belt of flexing meatballs. Season to taste with peppercorns.'
controls:
  - 'P1 turns with A and D, thrusts with W and fires with Space.'
  - 'P2 turns with the left and right arrows, thrusts with the up arrow and fires with Enter.'
  - 'In solo flight, use either set of keys. On a gamepad, turn and thrust with the stick or D-pad and fire with A.'
winConditions:
  - 'Survive as many waves as you can. The last pan lost ends the run.'
status: 'playable'
wasm: '/games/meatieroids/v16/game.js'
editor: '/playground/asteroids/v9/game.js'
controller:
  maxPlayers: 2
  hostPlaysLocally: true
  layout: 'rotate-thrust-fire'
  actions:
    - action: 'move-up'
      label: 'Thrust'
    - action: 'action-1'
      label: 'Fire'
editorScreenshot:
  src: '/images/meatieroids-2026-10.png'
  alt: 'Two ships cross a belt of flexing meatballs while one meatball bursts into sparks.'
screenshots:
  - src: '/images/meatieroids-play.png'
    alt: 'Two Frying Saucers fly between meatballs. A striped mitt trails the skillet and a spotted mitt trails the wok.'
  - src: '/images/meatieroids-players.png'
    alt: 'Wokstar tries a polka-dot oven mitt on the handle of the dumpling wok.'
capsule: '/images/capsules/ai_meatieroids_capsule_256x256.png'
namePlate: '/images/capsules/ai_meatieroids_name_256x64.png'
order: 5
---

Fly a sunny-side-up skillet or take the dumpling wok for a spin. Pick a
striped or polka-dot mitt for the handle. The pouring lip points the way
your next shot will fly. In co-op, P1 fires black peppercorns and P2 fires
white. Each pilot has a separate score and set of lives.

A large meatieroid splits into two medium ones, and each of those splits
into two small ones. The smallest targets pay the most. In **Ridiculous**
and **Insiculous**, the large ones split three ways. You earn another ship
every 10,000 points.

Watch for burnt crumbs from Dr. Maxwell’s cake saucer. Shoot it down for
350 points and the UFO Hunter achievement.

The pans sizzle to *Meteor Sizzle*, an original five-beat space-rock score
made in MIDI Evil. Large rocks land heavier hits, small rocks sound brighter,
and quiet shots and thrust leave room for crashes and wave rewards.
