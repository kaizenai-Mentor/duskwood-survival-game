# Duskwood — Survive the Night

[![make.fun · best-survival-game-20261130-2200](https://make.fun/badge/best-survival-game-20261130-2200.svg)](https://make.fun/bounty/best-survival-game-20261130-2200?utm_source=github&utm_medium=readme&utm_campaign=best-survival-game-20261130-2200)
[![rank](https://make.fun/badge/best-survival-game-20261130-2200/kaizenai-Mentor/duskwood-survival-game/rank.svg)](https://make.fun/bounty/best-survival-game-20261130-2200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-survival-game-20261130-2200)
[![reward](https://make.fun/badge/best-survival-game-20261130-2200/kaizenai-Mentor/duskwood-survival-game/reward.svg)](https://make.fun/bounty/best-survival-game-20261130-2200?utm_source=github&utm_medium=readme&utm_campaign=best-survival-game-20261130-2200)

A complete 2D survival game that runs offline in a desktop browser from its own
static files. Gather wood, stone and berries by day, build a campfire and a
shelter, eat to keep hunger up — and survive the wolves that hunt at night.
Last all 3 days to win. All art is procedural Canvas 2D, all sound is
synthesized WebAudio, no libraries, no network requests.

## Play

Open `game/index.html` from any static server (`node serve.ts`, then
http://localhost:8080).

- **WASD / arrows:** move
- **E:** gather (wood from trees and logs, berries from bushes, stone from rocks)
- **B:** build — campfire first (3 wood + 2 stone), then shelter (6 wood)
- **F:** eat berries (+30 hunger)
- **Space:** swing your spear at wolves
- **P:** pause · **M:** mute · **R:** restart after game over / win

## The loop

- **Day:** sunlight, birdsong, resources to gather. Hunger drains slowly.
- **Dusk:** the light fades — get your campfire lit.
- **Night:** wolves spawn and hunt you. They will not charge through campfire
  light; rest near your shelter to recover health.
- **Dawn:** the wolves flee. Survive to the end of day 3 and dawn breaks for good.

## Files

- `game/index.html` + `game/src/main.js` — the whole game (one module)
- `main.ts` — the entrypoint that hands the game in (copies `game/` and
  `screenshots/`, writes `dossier.json`)
- `vendor/makefun-game.ts` — copied unchanged from the kit
- `screenshots/` — 4 real renders of the game (title, day gathering, night
  with campfire and wolves, built camp)
