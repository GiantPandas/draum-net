# Quickstart — make multiplayer browser games with your AI agent

No git knowledge needed. No accounts. No server to rent. If you can install Node.js and talk to an
AI agent, you can make and play multiplayer web games from this folder.

## 1. Get the two things

- **Node.js** — install the LTS build from <https://nodejs.org> (any recent version works).
- **This folder** — whoever shared it with you gave you either a zip (unzip it anywhere) or a copy of
  the project. Everything it needs is already inside; there is nothing to install (`npm install` is
  never required — this project deliberately has zero dependencies).

## 2. Play the demo game on your machine

Open a terminal **in this folder** and run:

```bash
npm run play
```

It builds the site (a second or two) and prints an address. Open
<http://localhost:4173> in your browser, type a name, press **Create room**, and you're hosting —
your tab *is* the game server. Share the 6-letter code with anyone.

Two ways to play right away:

- **Solo test:** open the same address in a second browser tab, join with the code. Each tab is one player.
- **Same Wi-Fi:** the terminal printed extra addresses like `http://192.168.x.x:4173` — friends on
  your network open that with your room code. (Voice chat needs localhost or HTTPS; see caveats.)
- **Anywhere:** the demo is also published at <https://giantpandas.github.io/draum-net/> — send each
  other that link plus a room code, no local setup at all.

## 3. Make your own game with your agent

This repo is built to be driven by an AI agent (OpenCode, Claude Code, or similar):

1. Open **this folder** as your agent's working directory.
2. Tell it what you want: *"make me a 4-player party game where players collect stars"* — the folder
   contains the agent's own manual: `AGENTS.md` (rules that keep multiplayer honest) and
   `docs/new-game.md` (start here: how to scaffold a new game from the template).
3. The reference game lives in `games/coin-rally/` — a new game copies its shape and swaps the rules.
4. After any change, re-run `npm run play` (it rebuilds; then refresh your browser tab). Static sites
   don't hot-reload — that's the trade for shipping with zero infrastructure.

To publish your own game for friends: the project deploys as a static website (GitHub Pages) from the
same files — ask whoever set this repo up to enable it once, or host `dist-site/` on any static host.

## 4. Caveats we won't hide

- **The room dies when the host closes their tab.** The host player's browser is the authority; there
  is no server behind it. That's the design (friends first), not a bug to fix.
- **Voice needs a secure context:** browsers allow the microphone on `localhost` and HTTPS only.
  Plain-IP LAN play works for everything except voice.
- **NAT can block direct connections** between some player pairs; the site's `config.json` can point
  at a TURN relay when that happens (ask your setup person).
- The fancy dev loop (`draum dev`, hot reload, headless test gates) needs the draum engine checkout —
  that's the maintainer's toolbelt, not required for playing or agent-driven game-making here.

## Everything the commands do

| Command | What happens |
| --- | --- |
| `npm run play` | build the static site + serve it locally (the friend loop) |
| `npm run build:site` | rebuild `dist-site/` from your game files |
| `npm run serve` | just serve what's already built (`PORT=8080` changes the port) |
| `npm test` | protocol unit tests (plain Node, no tools) |
| `npm run check` | sanity-checks the game headers and vendored plugins |

Maintenance, deployment details and architecture live in `README.md`, `PLAN.md` and `AGENTS.md`.