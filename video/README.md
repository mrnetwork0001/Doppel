# Doppel demo film

A 1:47 film for the Fly.io Hacksgiving 2026 judges: the problem (one pasted install line, trusted completely), Doppel on a Fly Sprite, and the product working for real on the live Sprite.

- Composition: `Doppel`, 1920×1080 at 30 fps (rendered at 2× for the 4K master), Remotion 4.0.530.
- Narrator: ElevenLabs "Brian" (`nPczCjzI2devNBz1zQrb`), model `eleven_multilingual_v2`, each line normalised to -16 LUFS.
- Motif: **the double**. An orange dashed copy of a thing splits away, takes the hit in its place, and rewinds back (`src/ui/Double.tsx`), echoing Doppel's two-dot mark.

## What is real

Everything on screen comes from the live app at https://doppel-b64ts.sprites.app (Fly Sprite `doppel`, isolation `linux-bwrap-sudo`), recorded on 2026-11-29 between 10:03 and 10:06 UTC.

| On screen | Source |
| --- | --- |
| Console footage (scenes honey, npm, drift) | `scripts/capture.mjs`: headless Chrome recording the live site at 1600×900, device scale 2, real clicks. Clips in `public/footage/` (not committed). |
| "6 honeytokens caught", hashes `728205cb…72aba7` before and after, "0 bytes left", restore ms | Run `run_mx1o8tky_c12a` (10:03:42 UTC), preset `hn-curl-bash-invoice-cli`, read back into `data/honey.json`. |
| Quarantined `expresss_build_report.json`, NPM_TOKEN caught | Run `run_mx1o9fo5_9b76` (10:04:17 UTC), preset `npm-postinstall-typosquat`, `data/npm.json`. |
| Drift: fingerprints `90009c8ff33a6c35` → `44dcf50c576750fc`, risk 10 → 75 | Watch `w_37a064b8` on `/demo/install.sh`, DRIFT at 10:05:09 UTC, `data/drift.json`. |
| The Slack message | Read back from `#doppel` in the "Doppel Alerts" workspace through the Sprites Slack connector (`conversations.history`), posted 10:05:09 UTC by Sprites Bot, `data/slack.json`. |
| Connector HTTP codes and timings | The connector trace of the run shown in the trace clip, `data/connectors.json` (Apify's crawl was a 6-hour cache hit, shown as "cached"). |
| Claude Code hook output, "exit 2" | `integrations/claude-code-guard.js` run for real against the compromised demo installer, stderr verbatim in `data/agent.json` (run `run_mx1obrz9_e521`). |
| Problem-scene code lines | Lines from the bundled sample payload (the `pdf2md-turbo` preset in `src/sandboxDetonator.js`), labelled on screen. The C2 hosts in the presets are fake and unregistered. |
| The demo upstream that "turns malicious" | `/demo/install.sh` is hosted by Doppel itself so a compromise can be shown on demand; this is stated in the app. |
| Logos | Box, Google Gemini, Ollama and Fly.io from Simple Icons (CC0) in their brand colours; Slack's mark from Simple Icons with its brand colour `#4A154B`; Apify's own favicon from apify.com; Pinecone's own favicon from pinecone.io. Paths are re-extracted and validated as SVG path data. Trademarks belong to their owners. |
| Voice, music, sound effects | ElevenLabs: text-to-speech with timestamps, `/v1/music` (instrumental, timed to the scenes), `/v1/sound-generation`. |

Writes made while recording (all on our own Sprite, no money): two preset detonations, one drift watch with two checks and two upstream toggles, one hook run. Each run posted to Slack and uploaded files to Box; Apify and Gemini calls stayed in their free tiers.

## Build it

```bash
npm install
node scripts/voiceover.mjs        # narration (needs ELEVENLABS_API_KEY or ~/.config/elevenlabs/.env)
node scripts/vocheck.mjs turn_0   # optional: transcribe a line to check pronunciation
node scripts/sfx.mjs && node scripts/music.mjs
node scripts/timing.mjs           # every word on a frame -> src/timing.json
DOPPEL_TOKEN=… ONLY=landing,honey,npm,drift,trace,agent node scripts/capture.mjs   # writes to the live Sprite
node scripts/encode.mjs           # footage -> public/footage/*.mp4 + src/footage.json
node scripts/stills.mjs 250 1370 2300   # check stills (half scale)
npm run draft                     # half-scale draft
npm run render4k && npm run finish   # 4K master, -14 LUFS / -1 dBTP
npm run poster                    # thumbnail
```
