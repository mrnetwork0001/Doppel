// Transcribes generated narration with ElevenLabs speech-to-text, to catch mispronunciations.
//   node scripts/vocheck.mjs turn_0 keys_0
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, key, API } from "./env.mjs";

for (const id of process.argv.slice(2)) {
  const form = new FormData();
  form.append("model_id", "scribe_v1");
  form.append("file", new Blob([readFileSync(join(ROOT, "public/audio/vo", `${id}.mp3`))], { type: "audio/mpeg" }), `${id}.mp3`);
  const res = await fetch(`${API}/speech-to-text`, { method: "POST", headers: { "xi-api-key": key }, body: form });
  const body = await res.json();
  console.log(`${id}: ${res.ok ? body.text : JSON.stringify(body).slice(0, 200)}`);
}
