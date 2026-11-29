// Sound effects via ElevenLabs /v1/sound-generation. Skips files that already exist.
//   node scripts/sfx.mjs                 all missing
//   ONLY=stamp,impact node scripts/sfx.mjs   force regenerate some
import { writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { ROOT, post, retry } from "./env.mjs";

const SFX = {
  typing: ["Fast soft mechanical keyboard typing on a laptop, close, dry, a few seconds, no music", 2.2],
  enter: ["Single firm keyboard enter key press, close, dry", 0.5],
  whoosh: ["Soft fast airy whoosh, smooth cinematic transition, no music", 1.0],
  swoosh_up: ["Quick rising digital swoosh, bright and clean, UI transition, no music", 0.9],
  click: ["Soft modern UI click, single, clean, short", 0.5],
  pop: ["Soft clean UI pop, single, short", 0.5],
  glitch: ["Short crisp digital glitch blip, single", 0.6],
  alarm: ["Short low digital warning pulse, two quick tones, subtle, clean", 1.0],
  riser: ["Tension riser, rising airy synth swell building to a peak, cinematic, no drums", 2.5],
  impact: ["Deep clean cinematic impact with a warm sub tail, modern, single hit", 2],
  rewind: ["Fast tape rewind zip, short, clean, slightly digital, single", 0.9],
  split: ["Soft magnetic swish as a shape splits into two, airy, clean, short", 0.7],
  caught: ["Firm digital lock clamp, a trap snapping shut, metallic but soft, single", 0.7],
  denied: ["Heavy digital access denied buzz, low and firm, single, clean", 0.9],
  chime: ["Bright clean confirmation chime, two soft ascending notes, modern, short tail", 1.4],
  notify: ["Short pleasant chat app notification knock, soft and clean, single", 0.6],
  stamp: ["Firm soft rubber stamp hit on paper, single, close, dry", 0.6],
};

const dir = join(ROOT, "public/audio/sfx");
mkdirSync(dir, { recursive: true });
const only = process.env.ONLY ? process.env.ONLY.split(",") : null;

for (const [name, [text, dur]] of Object.entries(SFX)) {
  const f = join(dir, `${name}.mp3`);
  if (only ? !only.includes(name) : existsSync(f)) { console.log(`${name}: skip`); continue; }
  try {
    const buf = await retry(async () => {
      const res = await post("/sound-generation?output_format=mp3_44100_128", { text, duration_seconds: dur, prompt_influence: 0.5 });
      return Buffer.from(await res.arrayBuffer());
    });
    writeFileSync(f, buf);
    console.log(`${name}: ${(buf.length / 1024).toFixed(0)}kb`);
  } catch (e) { console.error(`${name}: FAILED ${e.message}`); }
}
