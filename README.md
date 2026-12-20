# Raptor: Call of the Void

[![Lines of Code](https://sonarcloud.io/api/project_badges/measure?project=entorb_raptor&metric=ncloc)](https://sonarcloud.io/summary/overall?id=entorb_raptor)
[![Security issues](https://sonarcloud.io/api/project_badges/measure?project=entorb_raptor&metric=software_quality_security_issues)](https://sonarcloud.io/summary/overall?id=entorb_raptor)

A web remake of the 1994 MS-DOS vertical shooter [Raptor: Call of the Shadows](https://en.wikipedia.org/wiki/Raptor:_Call_of_the_Shadows) (Cygnus Studios / Apogee / Scott Host). Moved theme to space and redrawn with modern procedural art and sound. Logic, weapons, enemy formations, and flight paths are ported 1:1 from the released [DOS source code](https://github.com/skynettx/raptor).

- Play at [entorb.net/raptor/](https://entorb.net/raptor/)
- Play in web browser or install as (PWA) app
- Play by keyboard on desktop or by touch on phone
  (for gamepad support use a tool like [AntiMicroX](https://github.com/AntiMicroX/antimicrox))
- Local Coop: 2 players on one keyboard (desktop) and up to 4 players using Gamepads.

![raptor-promo](promo/raptor-promo.jpg)

## Share / Promote

If you like the game, please spread the word, see [promo/](promo/README.md) for posts in social media.

![missions flown](https://entorb.net/stats/stats-raptor.svg)

## Privacy

- All data on your device: no login, no database, no payment, no advertisement
- Anonymous usage stats are collected via global play counter and a local [Matomo](https://matomo.org/) instance

## Changes with respect to original game

- Moved theme form earth to space
- New graphics
- New sounds
- New easier first training wave
- Replay of each mission allowed
- No selling of basic weapon
- After mission accomplished: shield refilled to 50%
- Death and abort mission earn 50% of credits
- Critical low shield does not loose weapons
- Mission accomplished with 100% enemy kills: +25% credits bonus
- Co-op mode for up to 4 players (desktop): shared credits, shop and shield; enemies get more hit points (2P +50%, 3P +75%, 4P +100%), the shield lasts longer (2P +33% .. 4P +100%)
- 3rd sector "The Hive", inspired by Ender's Game

## Development

```sh
pnpm install
pnpm dev          # http://localhost:5173/raptor/
pnpm test
./scripts/run_checks.sh
```

Game data (maps, enemy tables) is inspired from the shareware release. Graphics and sound are newly generated (no original assets are shipped):

```sh
# download FILE0000/0001.GLB from https://archive.org/download/RaptorCallOfTheShadows/raptor.ZIP
# to original_game/shareware/ (see original_game/README.md)
node original_game/scripts/extract-glb.mjs    # regenerates src/game/data/ep1.ts (+ original audio archive)
node scripts/gen_audio.mjs                    # regenerates public/assets/{sfx,music}
```

Review pages (dev server only): <http://localhost:5173/raptor/review/art.html> (all sprites, enemies grouped by mission) and <http://localhost:5173/raptor/review/sounds.html> (new sounds next to the archived originals).

See [AGENTS.md](AGENTS.md), [original_game/docs/dos_src.md](original_game/docs/dos_src.md) and [original_game/docs/glb_format.md](original_game/docs/glb_format.md).

## Soundtrack

generated via [gen_audio.mjs](scripts/gen_audio.mjs)

- Training: [1](public/assets/music/train1.ogg), [2](public/assets/music/train2.ogg), [3](public/assets/music/train3.ogg), [4](public/assets/music/train4.ogg), [5](public/assets/music/train5.ogg)
- Bravo: [1](public/assets/music/bravo1.ogg), [2](public/assets/music/bravo2.ogg), [3](public/assets/music/bravo3.ogg), [4](public/assets/music/bravo4.ogg), [5](public/assets/music/bravo5.ogg), [6](public/assets/music/bravo6.ogg), [7](public/assets/music/bravo7.ogg), [8](public/assets/music/bravo8.ogg), [9](public/assets/music/bravo9.ogg)
- Bugger Nest: [1](public/assets/music/hive1.ogg), [2](public/assets/music/hive2.ogg), [3](public/assets/music/hive3.ogg), [4](public/assets/music/hive4.ogg), [5](public/assets/music/hive5.ogg), [6](public/assets/music/hive6.ogg), [7](public/assets/music/hive7.ogg), [8](public/assets/music/hive8.ogg), [9](public/assets/music/hive9.ogg)

## Code Checks

- `scripts/run_checks.sh` — biome, tsc, knip, vitest, package audit, prek/pre-commit (each a `scripts/chk_*.sh`)
- `scripts/run_spelling.sh` — cspell
- `scripts/get_sonar_issues.sh` — download SonarQube findings to `tmp/sonar.json`
- CI: [![Check Code](https://github.com/entorb/raptor/actions/workflows/check.yml/badge.svg)](https://github.com/entorb/raptor/actions/workflows/check.yml)
- [SonarQube](https://sonarcloud.io/summary/overall?id=entorb_raptor)
- [Sentry](https://sentry.io) for error alerting

## Developer tools

Hidden god mode (dev builds only): press **G** during a mission to become invulnerable and receive 10,000,000 CR (press again to turn invulnerability off). It stays on for the following missions. Aborting the mission resets the money, as in the original.

## License

Original game: Raptor: Call of the Shadows (c) 1994 Cygnus Studios, published by Apogee. DOS source code released under the GPL, taken from [skynettx/raptor](https://github.com/skynettx/raptor).

GPL-2.0-or-later, like the original DOS source this port is derived from (see [LICENSE](LICENSE)). The extracted game data remains (c) Cygnus Studios / Apogee. Original graphics and audio are not distributed; all shipped visuals are generated by procedural art in `src/game/art/`, and sounds and music are generated by `scripts/gen_audio.mjs`.

## Thanks

To Scott Host for creating the original game and publishing the source code. Looking forward for your [Raptor Remixed Release](https://www.mking.com/RaptorRemixed.html)!

## Links

- [Original Raptor source code](https://github.com/skynettx/raptor)
- [Raptor web with 60fps](https://arielkuzminski.github.io/raptor-web/)
- [Raptor Remixed](https://www.mking.com/RaptorRemixed.html) (not yet released)
