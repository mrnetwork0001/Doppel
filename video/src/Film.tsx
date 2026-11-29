import React from "react";
import { AbsoluteFill, Audio, Freeze, Sequence, interpolate, staticFile, useCurrentFrame } from "remotion";
import { T, scene, wordAt } from "./timing";
import { C } from "./theme";
import { Captions } from "./ui/Captions";
import { Grain } from "./ui/Grain";
import { clamp } from "./ui/motion";
import { Open, Problem, Turn, Close } from "./scenes/Intro";
import { Sprite, Honey, Npm, Drift } from "./scenes/Product";
import { Keys, Agent } from "./scenes/Edge";

const SCENES: Record<string, React.FC> = {
  open: Open, problem: Problem, turn: Turn, sprite: Sprite, honey: Honey, npm: Npm, drift: Drift, keys: Keys, agent: Agent, close: Close,
};
const OVERLAP = 12; // frames each scene starts early, to dissolve over the last

/** Each scene eases in (a short rise, un-blur and settle) over the tail of the previous one, holding its first frame. */
const SceneIn: React.FC<{ S: React.FC; first: boolean }> = ({ S, first }) => {
  const f = useCurrentFrame();
  if (first) return <S />;
  const p = interpolate(f, [0, OVERLAP], [0, 1], { ...clamp, easing: (t) => 1 - Math.pow(1 - t, 3) });
  const body = f < OVERLAP ? <Freeze frame={0}><S /></Freeze> : <Sequence from={OVERLAP} layout="none"><S /></Sequence>;
  return <AbsoluteFill style={{ opacity: p, transform: `scale(${1.04 - 0.04 * p})`, filter: p < 1 ? `blur(${(1 - p) * 12}px)` : undefined }}>{body}</AbsoluteFill>;
};

// Music, ducked under every spoken line.
const LINES = T.scenes.flatMap((s) => s.lines.map((l) => [l.startFrame, l.words[l.words.length - 1].end] as const));
const DUCK: number[] = (() => {
  const v = new Array<number>(T.totalFrames + 1).fill(0);
  for (let f = 0; f <= T.totalFrames; f++) {
    let d = 0;
    for (const [a, b] of LINES) d = Math.max(d, interpolate(f, [a - 10, a, b, b + 14], [0, 1, 1, 0], clamp));
    v[f] = d;
  }
  return v;
})();
const musicVolume = (f: number) => {
  const end = T.totalFrames;
  const fadeIn = interpolate(f, [0, 20], [0, 1], clamp);
  const fadeOut = interpolate(f, [end - 50, end], [1, 0], clamp);
  return (0.62 - 0.42 * DUCK[Math.min(end, Math.max(0, f))]) * fadeIn * fadeOut;
};

interface Fx { file: string; at: number; vol: number; dur?: number }
function effects(): Fx[] {
  const sc = (id: string) => scene(id).from;
  const w = (id: string, word: string, n = 0) => wordAt(id, word, n);
  const fx: Fx[] = [
    { file: "typing", at: w("open", "One") - 6, vol: 0.32, dur: 50 },
    { file: "enter", at: w("open", "One") + 50, vol: 0.45 },
    { file: "typing", at: w("open", "agent") - 2, vol: 0.25, dur: 34 },
    { file: "whoosh", at: sc("problem") - 8, vol: 0.3 },
    ...["key", "backdoor", "home."].map((x) => ({ file: "pop", at: w("problem", x) - 4, vol: 0.42 })),
    { file: "glitch", at: w("problem", "never") - 2, vol: 0.38 },
    { file: "riser", at: sc("turn") - 70, vol: 0.38 },
    { file: "impact", at: w("turn", "Doppel.") - 4, vol: 0.55 },
    { file: "split", at: w("turn", "Doppel.") + 10, vol: 0.4 },
    { file: "whoosh", at: sc("sprite") - 8, vol: 0.3 },
    { file: "split", at: w("sprite", "runs") - 2, vol: 0.35 },
    ...["network.", "files.", "keys."].map((x) => ({ file: "click", at: w("sprite", x) - 4, vol: 0.45 })),
    { file: "rewind", at: w("sprite", "rewinds") - 2, vol: 0.5 },
    { file: "chime", at: w("sprite", "byte") + 2, vol: 0.32 },
    { file: "whoosh", at: sc("honey") - 8, vol: 0.3 },
    { file: "click", at: sc("honey") + 72, vol: 0.45 },
    { file: "caught", at: w("honey", "caught,") - 2, vol: 0.55 },
    { file: "rewind", at: w("honey", "rewound.") - 4, vol: 0.4 },
    { file: "whoosh", at: sc("npm") - 8, vol: 0.3 },
    { file: "click", at: sc("npm") + 76, vol: 0.45 },
    { file: "stamp", at: w("npm", "Quarantined,") - 2, vol: 0.6 },
    { file: "whoosh", at: sc("drift") - 8, vol: 0.3 },
    { file: "click", at: sc("drift") + 25, vol: 0.45 },
    { file: "click", at: sc("drift") + 110, vol: 0.45 },
    { file: "alarm", at: w("drift", "notices,") - 4, vol: 0.4 },
    { file: "notify", at: w("drift", "Slack.") - 4, vol: 0.55 },
    { file: "swoosh_up", at: sc("keys") - 8, vol: 0.32 },
    ...["Apify,", "Gemini,", "Pinecone,", "Box", "Slack,"].map((x) => ({ file: "pop", at: w("keys", x) - 4, vol: 0.4 })),
    { file: "impact", at: w("keys", "zero") - 4, vol: 0.3 },
    { file: "whoosh", at: sc("agent") - 8, vol: 0.3 },
    { file: "typing", at: w("agent", "Claude") - 2, vol: 0.22, dur: 40 },
    { file: "split", at: w("agent", "sends") - 2, vol: 0.35 },
    { file: "denied", at: w("agent", "blocked.") - 4, vol: 0.55 },
    { file: "whoosh", at: sc("close") - 8, vol: 0.3 },
    { file: "split", at: w("close", "double.") - 4, vol: 0.35 },
    { file: "chime", at: w("close", "Doppel,") - 2, vol: 0.42 },
  ];
  return fx.filter((x) => x.at >= 0 && x.at < T.totalFrames);
}

export const Film: React.FC = () => {
  // Captions sit out where big type already carries the words.
  const hideCaptions = (f: number) => {
    const s = T.scenes.find((x) => f >= x.from && f < x.from + x.durationInFrames);
    return !s || ["open", "problem", "turn", "close"].includes(s.id) || (s.id === "keys" && f >= wordAt("keys", "zero") - 8);
  };
  return (
    <AbsoluteFill style={{ background: C.canvas }}>
      {T.scenes.map((s, i) => {
        const S = SCENES[s.id];
        const from = i === 0 ? s.from : s.from - OVERLAP;
        const dur = s.durationInFrames + (i === 0 ? 0 : OVERLAP);
        return S ? (
          <Sequence key={s.id} from={from} durationInFrames={dur} name={s.id}>
            <SceneIn S={S} first={i === 0} />
          </Sequence>
        ) : null;
      })}
      <Grain opacity={0.06} />
      <Captions hidden={hideCaptions} />
      <Audio src={staticFile("audio/music.mp3")} volume={musicVolume} />
      {T.scenes.flatMap((s) => s.lines).map((l, i) => (
        <Sequence key={`vo${i}`} from={l.startFrame} durationInFrames={l.durationFrames} name={`vo ${l.text.slice(0, 18)}`}>
          <Audio src={staticFile(l.file)} volume={1} />
        </Sequence>
      ))}
      {effects().map((x, i) => (
        <Sequence key={`fx${i}`} from={x.at} durationInFrames={x.dur ?? 150} name={`fx ${x.file}`}>
          <Audio src={staticFile(`audio/sfx/${x.file}.mp3`)} volume={(f) => x.vol * (x.dur ? interpolate(f, [0, 6, x.dur - 10, x.dur], [0, 1, 1, 0], clamp) : 1)} />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
};
