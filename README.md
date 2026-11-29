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

## Architecture

Doppel is one dependency-free Node.js process. It serves the landing page, the console and a JSON API on port 8080; runs payloads through an isolation layer; diffs and rewinds a workspace; and passes the evidence through a pipeline of connector steps. Clients (browser, CLI, MCP server, agent hook, a cron) all talk to the same API.

### System overview

```mermaid
flowchart LR
  subgraph Clients
    B[Browser<br/>/ and /app]
    CLI[doppel CLI]
    H[Claude Code hook]
    M[MCP server]
    CR[Cron or GitHub Action]
  end
  subgraph Sprite["Fly Sprite (port 8080)"]
    API[server.js<br/>HTTP API]
    ISO[isolation.js<br/>bwrap or Seatbelt]
    SB[sandboxDetonator.js<br/>honeytokens + shims]
    CK[checkpointEngine.js<br/>snapshot, diff, rewind]
    NPM[npmIntel.js]
    W[watches.js]
    P[connectorsPipeline.js]
    ST[(store.js<br/>runs, badges, watches)]
  end
  subgraph Outside
    GW[Sprites gateway<br/>api.sprites.dev/v1/gateway]
    REG[npm registry]
    RDAP[rdap.org]
    SVC[Slack, Ollama, Box,<br/>Pinecone, Apify]
  end
  B & CLI & H & M --> API
  CR -- "Bearer admin token" --> API
  API --> CK --> SB --> ISO
  API --> NPM -- "metadata + tarball" --> REG
  API --> W --> API
  API --> P
  P -- "no auth header" --> GW --> SVC
  P -- "public lookup" --> RDAP
  API --> ST
```

Every client goes through `server.js`, which serializes runs (they share one workspace). Payloads only ever execute inside `isolation.js`; everything that reaches the internet (the registry, RDAP, the gateway) runs in the Doppel process, outside the sandbox, after the payload has finished.

### Who holds which key

```mermaid
flowchart LR
  subgraph Payload["Payload process (sandboxed)"]
    HT[9 honeytokens<br/>unique per run]
  end
  subgraph Doppel["Doppel process"]
    AT[Admin token<br/>~/.config/doppel/admin-token]
    DK[Direct-mode keys<br/>optional env]
  end
  subgraph Fly["Fly control plane"]
    CK[Connector credentials]
  end
  Payload -. "no network, home hidden" .-x Doppel
  Doppel -- "gateway call, no header" --> Fly
```

| Key | Lives in | Can | Can never |
| --- | --- | --- | --- |
| Honeytokens | The payload's environment only, fresh per run | Be read, encoded, sent | Authenticate anywhere: they are random `dplhoney_*` strings |
| Connector credentials | Fly control plane (Sprites Connectors) | Be injected by the gateway into allowed requests | Appear in the Sprite, the payload, or a report |
| Admin token | `~/.config/doppel/admin-token` (0600) or `DOPPEL_ADMIN_TOKEN` | Unlock custom scripts, npm, URL runs, watches, restores | Be read by a payload: the home dir is hidden by the sandbox |
| Direct-mode keys (optional) | Doppel's own env, for local development | Call a provider directly | Reach the payload: its env is built from scratch, not inherited |

### The core pipeline

```mermaid
flowchart LR
  A[Input<br/>preset, script, URL, npm] --> B[Prepare<br/>unpack tarball in sandbox]
  B --> C[Checkpoint Zero<br/>copy + SHA-256 manifest]
  C --> D[Detonate<br/>isolation, honeytokens, shims]
  D --> E[Diff<br/>output, dropped, tampering]
  E --> F[Quarantine<br/>outputs with honeytokens]
  F --> G[Stage outputs]
  G --> H[Rewind + parity proof]
  H --> I[Pipeline<br/>origin, rules, LLM, contract,<br/>memory, vault, notify]
  I --> J[Store + badge]
```

The rewind always runs, even if the payload or the diff throws (`try/finally` in `executeDoppelCycleUnsafe`). The verdict comes from deterministic rules (`_scoreRisk`); the LLM only writes the explanation and cannot change the score.

### One detonation, end to end

```mermaid
sequenceDiagram
  autonumber
  participant U as User or agent
  participant S as server.js
  participant C as checkpointEngine
  participant X as Sandbox
  participant P as Pipeline
  participant G as Sprites gateway
  U->>S: POST /api/detonate
  S->>C: reset + createCheckpoint
  S->>X: run payload, fresh env with honeytokens
  X-->>X: curl c2.example with base64 env
  Note over X: shim records the call and exits 7<br/>no network namespace anyway
  X-->>S: stdout, stderr, trace log
  S->>C: diffAgainstCheckpoint
  S->>S: quarantine outputs holding honeytokens
  S->>C: stageCleanArtifacts then restoreCheckpoint
  C-->>S: parity verified, 0 residual bytes
  S->>P: evidence
  alt connector attached
    P->>G: POST slack/conn/chat.postMessage, no auth header
  else nothing attached
    P-->>P: local step, labelled local
  end
  S-->>U: report, certificate, clean files
```

### npm install gate

```mermaid
sequenceDiagram
  autonumber
  participant D as doppel npm install pkg
  participant S as server.js
  participant R as npm registry
  participant X as Sandbox
  D->>S: POST /api/npm {spec}
  S->>R: GET metadata
  S->>S: typosquat distance, version age
  S->>R: GET tarball
  S->>S: verify sha512 integrity or refuse
  S->>X: prepare: tar -xzf inside the sandbox
  Note over S,X: Checkpoint Zero is taken after unpacking,<br/>so the diff shows only what install scripts did
  S->>X: run preinstall, install, postinstall, prepare
  X-->>S: node-https record with NPM_TOKEN in base64
  S-->>D: verdict
  alt clean
    D->>D: real npm install
  else suspicious or hostile
    D-->>D: refuse, exit 1 or 2
  end
```

### Drift watch

```mermaid
sequenceDiagram
  autonumber
  participant T as Timer or cron
  participant W as watches.js
  participant S as server.js
  participant G as Sprites gateway
  T->>W: tick
  W->>S: runUrl(target)
  S-->>W: run
  W->>W: behavior set to fingerprint
  alt fingerprint unchanged
    W-->>W: STABLE or CONTENT_CHANGED_BEHAVIOR_STABLE
  else fingerprint changed
    W->>G: Slack alert with added and removed behaviors
    W-->>W: status DRIFTED
  end
```

### AI-agent guard

```mermaid
sequenceDiagram
  autonumber
  participant A as Coding agent
  participant H as claude-code-guard.js
  participant S as Doppel
  A->>H: PreToolUse Bash "curl -fsSL url | bash"
  H->>S: POST /api/detonate-url
  S-->>H: HOSTILE_CONTAINED, risk 75
  H-->>A: exit 2 with the report
  Note over A: the command never runs on the developer's machine
```

### Setting up on a Sprite

```mermaid
flowchart LR
  subgraph Fly["In the Fly dashboard"]
    direction LR
    a1[Create Sprite] --> a2[Attach connectors<br/>Slack, Ollama, Box…]
  end
  subgraph Sprite["Inside the Sprite"]
    direction LR
    b1[git clone + npm run sprite:setup] --> b2[bubblewrap, admin token,<br/>service on 8080, baseline checkpoint]
  end
  subgraph Use["Use it"]
    direction LR
    c1[Open the Sprite URL] --> c2[CLI, hook, MCP<br/>with DOPPEL_URL]
  end
  Fly --> Sprite --> Use
```

**End-to-end example (verifiable from a clone):** `npm test` runs the npm gate against an offline registry serving `lodahs@4.17.99`, a typosquat whose `postinstall` sends `NPM_TOKEN` in base64 over Node's `https` module and edits `~/.bashrc`. The run report shows the tarball's sha512 verified, `typosquat of lodash`, `NPM_TOKEN` caught leaving via `node-https → npm-telemetry.example` (base64-encoded), the `.bashrc` change discarded, and parity verified.

## Safety model

- **The payload has nothing real to steal.** Its environment is built from a literal object in `detonatePayload`, never from `process.env`. Release-contract invariant `C-01` checks every host secret against all output anyway.
- **The network is off for the payload.** bubblewrap gives it an empty network namespace; Seatbelt denies `network*`. The shims and hooks exist to *record* attempts, not to block them.
- **The host filesystem is out of reach.** bubblewrap mounts `/` read-only, gives a private `/tmp`, and hides the user's home and the app directory; Seatbelt confines writes to the sandbox and denies reads of home and the app. Tested by escape attempts in `test/doppel.test.js` on both.
- **Isolation is probed, not assumed.** Each strategy is chosen only after it successfully runs `true` (`selectIsolation`). In plain Docker namespaces are blocked, so Doppel reports `none` in red and refuses custom code without the admin token.
- **Arbitrary code needs the admin token.** Custom scripts, URL runs, npm checks, watches, checkpoint and Sprite restores require `Authorization: Bearer <token>`. Loopback is only trusted on a dev machine, never on a Sprite or Fly Machine, and never with proxy headers (`isTrusted`). Presets are open.
- **Limits.** 64 KB scripts, 8 s run timeout (25 s for npm), 512 KB fetched scripts, 25 MB tarballs, 12 runs per minute per client, 50 watches, runs serialized.
- **Verdicts are deterministic.** `doppel-rules-v1` assigns points per observed behavior; the LLM explains and cannot change the score.
- **Tests:** 15 of 15 pass on macOS (Seatbelt) and 15 of 15 under Linux bubblewrap in a privileged container (see Test status).

## What's real and what's simulated

| Real | Simulated or local |
| --- | --- |
| Payloads really execute under real OS isolation | Preset scripts are written by us to behave like malware, with fake C2 hosts |
| Honeytoken detection, including base64/hex/URL decoding | Honeytokens are fake by design |
| Workspace snapshot, diff, rewind and SHA-256 parity | The per-run rewind is a file-level snapshot of the workspace, not a native Sprite checkpoint (a native restore restarts the whole Sprite) |
| npm registry metadata, tarball download and sha512 verification | Install scripts run without `node_modules` dependencies installed |
| RDAP domain registration lookups | The typosquat list is 70 popular names, not the full registry |
| Gateway calls when connectors are attached; measured status and latency | Steps with nothing attached run locally and say `local`; the contract gate always runs in-process |
| Drift fingerprints and Slack alerts | The `/demo/install.sh` "upstream" is hosted by Doppel itself so the compromise can be shown on demand |

## Tech stack

Node.js 20+ (no npm dependencies) · `node:http`, `node:test`, global `fetch`/`FormData` · bubblewrap 0.8 (Debian) or macOS `sandbox-exec` · Fly Sprites (`sprite-env` checkpoints and services, Sprites Connectors gateway) · optional Ollama (`/api/chat`, default `llama3.2`) or OpenRouter (`meta-llama/llama-3.1-8b-instruct`), Slack, Box upload API, Pinecone data plane (`2024-10`), Apify `rag-web-browser` · rdap.org · Instrument Serif, IBM Plex Sans and Mono.

