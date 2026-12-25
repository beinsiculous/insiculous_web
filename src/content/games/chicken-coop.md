---
title: 'Chicken Coop'
formerSlug: 'frogger'
blurb: 'Five conveyor lanes of carts, a soup river of rafts and sinking crackers, and a bun in a nest. Or race up to eight friends for one basket too few.'
controls:
  - 'P1 hops with WASD and P2 with the arrow keys; single player accepts both sets.'
  - 'Gamepads use stick/D-pad. Space/Enter confirms and Escape pauses.'
  - 'Rotten Egg: each phone in the party room hops its own chicken. As an egg, up and down change lanes and left and right roll.'
winConditions:
  - 'Fill all five nests to clear the round, then keep going as the board speeds up.'
  - 'Rotten Egg, three to eight players: reach a basket before they run out. The last chicken left wins.'
status: 'playable'
wasm: '/games/chicken-coop/v16/game.js'
editor: '/playground/frogger/v9/game.js'
controller:
  maxPlayers: 8
  hostPlaysLocally: true
  layout: 'dpad-action'
  actions:
    - action: 'action-1'
      label: 'Start'
width: 720
height: 768
screenshots: ['/images/chicken-coop-2026-12.png']
capsule: '/images/capsules/ai_chicken_coop_capsule_256x256.png'
namePlate: '/images/capsules/ai_chicken_coop_name_256x64.png'
order: 6
---

A 13-row gauntlet: five conveyor lanes of carts, a sidewalk median, five soup
lanes ridden on celery and baguette rafts and crackers, and five nests.
Crackers sink after a warning; beat the timer, fill all five nests to clear
the round, then a one-second beat and everything speeds up. In Ridiculous mode the crackers sink
on staggered cycles and a bun periodically waits in a nest; enter while it's
there and you're lunch.

Game 6 of the series and the first built on the engine's tilemap component
— the board is four tilemap entities, one per tile sheet: the floor, the coop
wall, the soup and the conveyor belt. Two-chicken co-op, localized in English
and Pirate, chaos modes included.

**Rotten Egg** is a prototype for three to eight players: there is always one basket
fewer than there are chickens, and the last one there is a rotten egg. Dying only costs
time. An egg spends the rest of the match rolling along the lanes, knocking chickens
back a row. Friends join from their phones through a party room.

The chickens hop to *Crosswalk Carnival*, an original electro-swing score made
in MIDI Evil. Each chicken has its own hop sound, while filled nests and cleared
rounds get bright rewards that fit the melody.

Built on Insiculous 2D. Playable right here in the browser (WebGPU —
Chrome/Edge, or Firefox with `dom.webgpu.enabled`); desktop builds
(Vulkan / Metal / DX12) run the same code natively.
