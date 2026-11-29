import { loadFont as loadSans } from "@remotion/google-fonts/IBMPlexSans";
import { loadFont as loadMono } from "@remotion/google-fonts/IBMPlexMono";
import { loadFont as loadSerif } from "@remotion/google-fonts/InstrumentSerif";

/** Doppel's own families (public/styles.css): Instrument Serif display, IBM Plex Sans text, IBM Plex Mono labels. */
export const sans = loadSans("normal", { weights: ["400", "500", "600"], subsets: ["latin"] }).fontFamily;
export const mono = loadMono("normal", { weights: ["400", "500", "600"], subsets: ["latin"] }).fontFamily;
export const serif = loadSerif("normal", { weights: ["400"], subsets: ["latin"] }).fontFamily;
loadSerif("italic", { weights: ["400"], subsets: ["latin"] });

/** Doppel's palette, from public/styles.css :root. */
export const C = {
  canvas: "#0b0b0a",
  surface: "#121210",
  raised: "#1a1a17",
  line: "#2a2925",
  lineStrong: "#3b3a35",
  ink: "#ece9e2",
  ink2: "#a9a59b",
  ink3: "#7d7a71",
  accent: "#ff6a2b",
  accentInk: "#1a0b03",
  ok: "#8dbf8b",
  warn: "#e2b54a",
  err: "#e5574f",
};

export type Tone = "dark" | "light" | "brand";
export const TONE: Record<Tone, { bg: string; ink: string; muted: string; line: string; pill: string; accent: string }> = {
  dark: { bg: C.canvas, ink: C.ink, muted: C.ink2, line: "rgba(236,233,226,0.14)", pill: "rgba(11,11,10,0.72)", accent: C.accent },
  light: { bg: C.ink, ink: C.canvas, muted: "#5b5850", line: "rgba(11,11,10,0.14)", pill: "rgba(255,255,255,0.82)", accent: "#d9480f" },
  brand: { bg: C.accent, ink: C.accentInk, muted: "rgba(26,11,3,0.7)", line: "rgba(26,11,3,0.22)", pill: "rgba(255,255,255,0.35)", accent: C.ink },
};

export const SCENE_TONE: Record<string, Tone> = {
  open: "dark", problem: "light", turn: "brand", sprite: "dark", honey: "dark", npm: "dark",
  drift: "light", keys: "dark", agent: "dark", close: "dark",
};
