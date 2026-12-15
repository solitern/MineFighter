<div align="center">

<img src="public/icon-192.png" width="96" alt="MineFighter icon">

# MineFighter

**Real-time competitive Minesweeper for 2–3 players: on one screen, against bots, or online.**

[![CI](https://github.com/solitern/MineFighter/actions/workflows/ci.yml/badge.svg)](https://github.com/solitern/MineFighter/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node](https://img.shields.io/badge/node-%E2%89%A522.12-339933?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![PWA](https://img.shields.io/badge/PWA-offline-5A0FC8)

[**Play online**](https://mine.dsnode.online) · [Design doc](docs/DESIGN.md) · [Contributing](CONTRIBUTING.md)

**English** | [简体中文](README.zh-CN.md)

<img src="docs/images/home.jpg" alt="MineFighter title screen" width="720">

</div>

> [!NOTE]
> The game's interface is currently in Chinese only. The design doc is also in Chinese.

## Contents

- [Features](#features)
- [Game modes](#game-modes)
- [Controls](#controls)
- [Getting started](#getting-started)
- [Self-hosting](#self-hosting)
- [Development](#development)
- [Contributing](#contributing)
- [Credits](#credits)
- [License](#license)

## Features

- **Four modes**: Shift, Race, Turf and Survival. Each one plays differently and each has its own bot strategy.
- **Fair boards.** In every mode except Turf, each player gets the *same* map, rotated or mirrored. Nobody gets an easier board, and nobody can copy a neighbour.
- **No guessing.** Every starting board is generated so it can be solved by logic alone.
- **Play it your way**:
  - Local play for 2–3 players on keyboard, mouse or touch. Two players can also sit face to face and share one phone.
  - Bots at three levels.
  - Online rooms with invite links and automatic reconnects.
- **No cheating online.** The server is authoritative: clients only ever receive what their player can see, so mine positions never leave the server.
- **Installable and offline.** It installs as a PWA, and bot and local games work without a network.
- **Pixel art built in code.** All art and sound are generated at runtime; the board renders with Canvas 2D.
- **Stores nothing.** There are no accounts, no logs and no player data. Rooms live only in memory.

## Game modes

| Mode | How it works | Winner |
|---|---|---|
| **Shift** (移花接雷) | Defuse one of your mines and it blooms into a flower that flies into an opponent's field. You can block an incoming mine by defusing one of your own just before it lands. | First to clear all their own mines |
| **Race** (竞速) | Classic Minesweeper. Everyone sweeps the same map at the same time. | First to open every safe cell |
| **Turf** (抢地盘) | Everyone shares one large map and expands from their own corner. Cells you open become yours. | Largest territory |
| **Survival** (生存) | Mines rain from the sky in waves that keep speeding up. A full field means each new mine hits you instead. | Last player standing |

| Shift | Race |
|---|---|
| ![Shift mode](docs/images/bot.jpg) | ![Race mode](docs/images/race.jpg) |
| **Turf** | **Survival** |
| ![Turf mode](docs/images/turf.jpg) | ![Survival mode](docs/images/survive.jpg) |

| Stepping on a mine | Face to face on one phone |
|---|---|
| <img src="docs/images/boom.jpg" width="560" alt="Mine explosion"> | <img src="docs/images/m-duel.jpg" width="220" alt="Two players on one phone"> |

The full rules, the numbers behind them, and the reasons for each design choice are in the [design doc](docs/DESIGN.md).

## Controls

| | Move | Dig | Defuse (flag in Race) | Switch target (3-player Shift) |
|---|---|---|---|---|
| Blue | `W A S D` | `F` | `G` | `R` |
| Red | Arrow keys | `K` | `L` | `O` |
| Mouse | Point at a cell | Left click | Right click | Button below the board |
| Touch | – | Tap | Long press, or toggle the button and tap | Button below the board |

In local Turf on a computer, all players share one map and the mouse belongs to the last player.

## Getting started

You need [Node.js](https://nodejs.org) 22.12 or later.

```bash
git clone https://github.com/solitern/MineFighter.git
cd MineFighter
npm install
npm start
```

Open <http://localhost:8787>. The same program serves the web page and the online rooms. The terminal also prints addresses that phones on the same Wi-Fi can open.

> [!TIP]
> On WSL2, phones can't reach the server by default. Set `networkingMode=mirrored` in `%UserProfile%\.wslconfig` and allow port 8787 through the Windows firewall, or run the project directly on Windows.

## Self-hosting

MineFighter is a single Node.js process. It can run anywhere that runs Node.

```bash
npm ci
npm run build
PORT=8787 npm run server
```

- **Reverse proxy.** Put it behind any reverse proxy that supports WebSockets. Online play uses the `/ws` path.
- **HTTPS.** Serve over HTTPS so browsers allow installing the PWA and playing offline.
- **Separate hosting.** To host the static site separately from the room server, set `VITE_SERVER=wss://your-host/ws` before `npm run build`.
- **Restarts.** Rooms live in memory, so restarting the server ends any online games in progress.

## Development

| Command | What it does |
|---|---|
| `npm run dev` + `npm run dev:server` | Hot-reload dev setup: web page on 5173, room server on 8787 |
| `npm test` | Unit tests for the rules engine and the room server ([Vitest](https://vitest.dev)) |
| `npm run e2e` | End-to-end browser tests ([Playwright](https://playwright.dev)). Run `npm run build` first; screenshots go to `.shots/`. Add a URL to test a deployed site: `npm run e2e -- https://example.com/` |
| `npm run sim` | Bot-vs-bot batch games, used to check pacing and balance after changing numbers |
| `npm run fonts` | Re-subsets the pixel font after you add new UI text |
| `npm run icons` | Regenerates the app icons (needs `npm run dev` running) |

```text
src/core/     Rules engine, solver, bots and network protocol (pure TypeScript, no DOM)
              match.ts holds the shared rules; shift.ts, race.ts, turf.ts and survive.ts each add one mode
src/client/   Canvas rendering, effects, input, audio and menus
server/       Room logic (room.ts, peer.ts) plus a Node.js server shell (app.ts, index.ts)
scripts/      End-to-end tests, balance simulator, font and icon generators
tests/        Unit tests
docs/         Design doc and screenshots
```

**Adding a mode** takes these steps:

1. Subclass `Match` and register the class in `src/core/modes.ts`.
2. Teach the bot how to play it.
3. Add a "no guessing" check for its boards.
4. Add the menu text.

Rooms, rendering and input are shared by every mode.

## Contributing

Issues and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) first.

## Credits

The pixel font is [Fusion Pixel Font](https://github.com/TakWolf/fusion-pixel-font) (12px) by TakWolf, licensed under the [SIL Open Font License 1.1](src/client/fonts/LICENSE). `pixel.woff2` contains only the characters the UI uses. `pixel-full.woff2` is the complete font; browsers download it only when a player name needs a rare character.

## License

[MIT](LICENSE). The bundled font files keep their own license, the [OFL 1.1](src/client/fonts/LICENSE).
