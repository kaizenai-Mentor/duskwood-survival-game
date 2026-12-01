# Duskwood — Survive the Night: build notes

## What it is

A complete 2D top-down survival game for the make.fun
best-survival-game-20261130-2200 bounty ($100, 50 paid places, deadline Tue
2026-12-01 23:00 WAT). One keyboard + mouse, offline, desktop browser.

## The loop

- **Day (0–55s of a 90s cycle):** gather wood (trees, logs), berries (bushes)
  and stone (rocks) with E. Hunger drains slowly; birdsong plays.
- **Dusk:** light fades over ~10s. Get a campfire lit (B, 3 wood + 2 stone).
- **Night:** wolves spawn (2 on day 1, up to 4 on day 3) and hunt the player.
  They circle campfire light instead of charging through it. Swing the spear
  with Space (3 hits kills a wolf). Rest near a shelter (B, 6 wood) to recover
  health at night.
- **Dawn:** wolves flee. Survive to the end of day 3 to win; health 0 is game
  over. Eating berries (F) restores 30 hunger and 4 health.

## Files

- `game/index.html` — canvas page (1280×720 logical, letterboxed)
- `game/src/main.js` — the whole game in one fresh module (~700 lines):
  deterministic seeded RNG, world gen, day/night cycle, wolves, gathering,
  building, hunger/health, procedural Canvas art, synthesized WebAudio
  (birds, crickets, chops, howls, fire). No libraries, no network requests.
- `main.ts` — fresh authored entrypoint: refuses to run without
  `game/index.html`, copies `game/` + `screenshots/`, writes `dossier.json`.
- `vendor/makefun-game.ts` — copied unchanged from the kit (sha256 verified).
- `shots.json` — 4 shots: title, day gathering, night with campfire + wolves,
  built camp (campfire + shelter).
- `tools/shoot.mjs` — headless-Chrome CDP driver (screenshots + live-play
  smoke test), written for this entry.

## Verification (2026-12-01 ~21:15–21:25 WAT)

- `node --check` clean on `game/src/main.js`, `main.ts`, `tools/shoot.mjs`.
- 4 real Chromium screenshots (1280×800 JPEG, 43–55 KiB each), all viewed:
  title, day (player in open ground, HUD, inventory Wood 4 / Stone 2 /
  Berries 3), night (campfire glow, 4 wolves with red eyes, HP 78 / Food 63),
  built camp (campfire + shelter, inventory Wood 8 / Stone 5 / Berries 6).
- Phone render (390×844): game scales and stays readable (letterboxed).
- Live-play smoke test via CDP: title → Enter → play phase, player walked
  1200→1430, held E and gathered 4 stone, zero JS errors.
- `main.ts` run twice into fresh dirs: byte-identical output (`diff -r`
  clean); dossier.json 284,473 bytes.
- Kit pre-submit check: see SESSION_LOG.md for the result.

## Bugs found and fixed during this session

1. Shot scenes placed the player behind a tree canopy, hiding them — shots
   now nudge crowding nodes 175px away from the player.
2. Bottom controls hint was clipped at the canvas edge — moved between the
   two bottom HUD boxes and shortened.
