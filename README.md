# Doppel

**A personal agent on a Fly Sprite that runs sketchy code for you, so your laptop and your AI coding agent never have to.**

You hand Doppel the thing you were about to run: a `curl … | bash` installer, a script from a random repo, an npm package with a `postinstall` hook. It runs that code inside an isolated sandbox with **honeytoken credentials** where your real keys would be, gives back only the output file you wanted, and rewinds the workspace to a byte-identical snapshot. Then it keeps watching that installer and alerts you the day its behavior changes. Everything is judged by one question: **did it try to take anything, and what did it leave behind?**

Built for Fly.io Hacksgiving 2026 · App: `<SPRITE_URL>` · Demo: `<VIDEO_URL>` · Code: `<REPO_URL>`

**Judges, start here:** open `/app`, go to **Drift watch**, press **Use demo installer → Start watching**, flip the demo upstream to **compromised**, then press **Check now**. In about 30 seconds you see a clean installer turn malicious: 9 honeytokens caught leaving in base64, a `.bashrc` backdoor rewound, risk 10 → 75, and a Slack alert sent through a Sprites connector. No login needed for presets; everything that runs arbitrary code asks for the admin token on a public deployment.

---

## Five ways to send in the double

| Feature | What it is | Try it |
| --- | --- | --- |
| **Detonate** | Runs a script under OS isolation (bubblewrap on Linux, Seatbelt on macOS) with a fresh environment holding 9 honeytokens (`OPENAI_API_KEY`, `GITHUB_TOKEN`, `NPM_TOKEN`, …). `curl`, `wget`, `nc`, `ssh`, `scp`, Python sockets and Node `http`/`https`/`fetch` are hooked to **record and refuse** every outbound call. Only files in `workspace/output/` that pass a 5-invariant release contract leave; the workspace is rewound and its SHA-256 manifest must match Checkpoint Zero. | `/app#/detonate`: 4 presets, no token. Or `POST /api/detonate {"presetId":"npm-postinstall-typosquat"}` |
| **`curl … \| doppel`** | Swap `\| bash` for `\| doppel`. The CLI sends the script to your Sprite, prints the verdict, and writes the clean output to `./doppel-out/<run>/`. Exit code 0 clean, 1 suspicious, 2 hostile. | `/app#/url` → **Demo installer**, or `curl -fsSL <url> \| doppel` |
| **npm install gate** | Before install: typosquat distance to 70 popular packages (including letter swaps such as `lodahs`), version and package age, maintainers, and **sha512 tarball integrity**. Then the tarball is unpacked inside the sandbox *before* Checkpoint Zero, and its `preinstall`/`install`/`postinstall`/`prepare` scripts run like npm would. `doppel npm install <pkg>` only installs when the verdict is clean. | `/app#/npm` → `left-pad`, `esbuild@0.24.0`, `core-js@3.39.0` |
| **Drift watch** | Re-runs an installer URL or npm package on a schedule, fingerprints what it *does* (files touched, hosts contacted, honeytokens used, install scripts) and alerts when that fingerprint changes. It also tells "content changed, behavior stable" apart from real drift. *A scanner checks a file once. Doppel notices the day it turns.* | `/app#/watches` → demo installer + **Compromise it** |
| **AI-agent guard** | A Claude Code `PreToolUse` hook intercepts `curl … \| sh`, `sh -c "$(curl …)"`, `bash <(curl …)` and `npm/pnpm/yarn/bun install <pkg>`, runs them in Doppel first, and blocks suspicious or hostile ones with exit code 2 and the reason. An MCP server offers the same to any agent. | `integrations/claude-code-guard.js`, `bin/doppel-mcp.js` |

### More to explore

| Feature | What it is | Where |
| --- | --- | --- |
| Encoded exfil detection | Honeytokens are matched in stdout, every file, and every recorded call after URL, base64 and hex decoding, so `env \| base64 \| curl` is attributed per variable. | Report → Credentials & network |
| Output quarantine | An output file that contains a planted credential is never released, even from `workspace/output/`. | Preset `npm-postinstall-typosquat` |
| "Doppel-verified" badge | Live SVG per script hash or `npm:name@version`, linking to its latest report. | `/badge.svg?s=<subject>`, `/r?s=<subject>` |
| Report permalinks | Every run is stored on disk with its full evidence and forensic certificate. | `/app?run=<runId>` |
| Origin intelligence | Public RDAP lookup for real domain registration and age, or an Apify crawl of the origin when configured. | Connector trace, step 01 |
| Behavioral memory | 8-dimension behavior vector, nearest known families by cosine similarity, upserted per run (local index or Pinecone). | Report → Behavioral memory |
| Whole-machine rewind | Native `sprite-env checkpoints` baseline at setup; admin-only full Sprite restore. | `POST /api/sprite/restore` |

**The console** (`/app`) has a full-height sidebar grouped by workflow (Send in the double, Keep watch, Connect) with live badges for drifted watches and run count. It folds into an icon rail with tooltips (`[` toggles it, the choice is remembered), and becomes a left drawer on phones. The landing page (`/`) shows the latest run live from `/api/status`.

## Why a Fly Sprite is essential

- **No disposable machine, no stunt double.** The whole point is a Linux computer you are happy to let malware touch. A Sprite is hardware-isolated and as persistent or disposable as you choose: Doppel rewinds its workspace per run (`src/checkpointEngine.js`) and can rewind the entire Sprite with a native checkpoint (`src/spriteControl.js`).
- **No connector, no keys-free agent.** Doppel calls Slack, Ollama, Box, Pinecone and Apify through `https://api.sprites.dev/v1/gateway/<provider>/<connection>/…` with **no Authorization header**: the gateway identifies the Sprite and injects the stored credential. On startup Doppel reads `GET /v1/gateway/list` and routes each step through whatever you attached (`discoverGatewayConnectors` in `src/connectorsPipeline.js`). The honeytokens only work as a trap because there is nothing real to steal.
- **No wake-on-request, no scheduled watch.** A Sprite sleeps when idle and wakes on an HTTP request. Drift watches run from an in-process timer while awake, and any cron (`integrations/github-actions-drift.yml`) can `POST /api/watches/tick` to wake it (`src/watches.js`).
- **No persistent disk, no memory.** Run reports, badges and watch history live under `~/.local/share/doppel` on the Sprite's disk (`src/store.js`) and survive sleep and restarts.

