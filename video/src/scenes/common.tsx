import React from "react";
import { AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame } from "remotion";
import { scene, wordAt } from "../timing";
import { C, mono, sans, serif } from "../theme";
import { clamp, expo, pop } from "../ui/motion";

/** Scene-local frame and word cues: rel("word", n) is when the nth "word" is spoken, scene-local. */
export function useCue(id: string) {
  const s = scene(id);
  const f = useCurrentFrame();
  const rel = (w: string, n = 0) => wordAt(id, w, n) - s.from;
  return { s, f, rel, dur: s.durationInFrames };
}

export const Fill: React.FC<{ bg: string; children: React.ReactNode; color?: string }> = ({ bg, children, color = C.ink }) => (
  <AbsoluteFill style={{ background: bg, fontFamily: sans, color, overflow: "hidden" }}>{children}</AbsoluteFill>
);

/** Small mono kicker with Doppel's orange dot. */
export const Kicker: React.FC<{ children: React.ReactNode; color?: string; dot?: string; size?: number; style?: React.CSSProperties }> = ({ children, color = C.ink3, dot = C.accent, size = 17, style }) => (
  <div style={{ fontFamily: mono, fontSize: size, letterSpacing: "0.14em", textTransform: "uppercase", color, display: "flex", alignItems: "center", gap: 12, ...style }}>
    <span style={{ width: 8, height: 8, borderRadius: 4, background: dot, boxShadow: `0 0 12px ${dot}` }} />{children}
  </div>
);

/** Fade, rise and un-blur for any block. */
export const In: React.FC<{ at: number; dur?: number; y?: number; x?: number; children: React.ReactNode; style?: React.CSSProperties; out?: number }> = ({ at, dur = 16, y = 26, x = 0, children, style, out }) => {
  const f = useCurrentFrame();
  const p = interpolate(f, [at, at + dur], [0, 1], { ...clamp, easing: expo });
  const o = out != null ? interpolate(f, [out, out + 10], [1, 0], clamp) : 1;
  return <div style={{ opacity: p * o, transform: `translate(${(1 - p) * x}px, ${(1 - p) * y}px)`, filter: p < 1 ? `blur(${(1 - p) * 7}px)` : undefined, ...style }}>{children}</div>;
};

/** A card that pops in at `at`. */
export const Card: React.FC<{ at: number; left: number; top: number; width: number; light?: boolean; accent?: string; children: React.ReactNode; style?: React.CSSProperties; out?: number }> = ({ at, left, top, width, light, accent = C.accent, children, style, out }) => {
  const f = useCurrentFrame();
  const p = pop(f, at);
  const o = interpolate(f, [at, at + 8], [0, 1], clamp) * (out != null ? interpolate(f, [out, out + 10], [1, 0], clamp) : 1);
  return (
    <div style={{
      position: "absolute", left, top, width, opacity: o, transform: `translateY(${(1 - p) * 28}px) scale(${0.94 + 0.06 * p})`, transformOrigin: "50% 100%",
      background: light ? "rgba(255,255,255,0.92)" : "rgba(18,18,16,0.94)", color: light ? C.canvas : C.ink, padding: "22px 26px", borderRadius: 18,
      boxShadow: light ? "0 0 0 1px rgba(11,11,10,0.10), 0 26px 60px rgba(60,40,20,0.16)" : "0 0 0 1px rgba(236,233,226,0.12), 0 30px 70px rgba(0,0,0,0.55)",
      borderTop: `3px solid ${accent}`, fontFamily: sans, ...style,
    }}>{children}</div>
  );
};

/** A big serif headline, the brand's display face. */
export const Head: React.FC<{ children: React.ReactNode; size?: number; style?: React.CSSProperties }> = ({ children, size = 96, style }) => (
  <div style={{ fontFamily: serif, fontWeight: 400, fontSize: size, letterSpacing: "-0.015em", lineHeight: 1.0, ...style }}>{children}</div>
);

/** A partner logo on a white tile (the real mark, unaltered). */
export const Logo: React.FC<{ name: string; size?: number; style?: React.CSSProperties }> = ({ name, size = 72, style }) => {
  const src = name === "pinecone" ? "logos/pinecone.png" : `logos/${name}.svg`;
  const png = name === "pinecone";
  return (
    <div style={{ width: size, height: size, borderRadius: size * 0.24, background: png ? "#000" : "#fff", display: "grid", placeItems: "center", boxShadow: "0 0 0 1px rgba(236,233,226,0.18), 0 14px 34px rgba(0,0,0,0.35)", overflow: "hidden", ...style }}>
      <Img src={staticFile(src)} style={{ width: png ? "100%" : size * 0.58, height: png ? "100%" : size * 0.58 }} />
    </div>
  );
};

/** A terminal window. */
export const Term: React.FC<{ title?: string; width: number; children: React.ReactNode; style?: React.CSSProperties; light?: boolean; fontSize?: number }> = ({ title = "zsh", width, children, style, fontSize = 22 }) => (
  <div style={{ width, borderRadius: 16, background: "#070706", boxShadow: "0 0 0 1px rgba(236,233,226,0.14), 0 40px 90px rgba(0,0,0,0.55)", overflow: "hidden", ...style }}>
    <div style={{ height: 40, display: "flex", alignItems: "center", gap: 8, padding: "0 16px", borderBottom: "1px solid rgba(236,233,226,0.08)", background: "#121210" }}>
      {[0, 1, 2].map((i) => <span key={i} style={{ width: 11, height: 11, borderRadius: 6, background: "rgba(236,233,226,0.16)" }} />)}
      <span style={{ marginLeft: 12, fontFamily: mono, fontSize: 15, color: C.ink3 }}>{title}</span>
    </div>
    <div style={{ padding: "22px 26px", fontFamily: mono, fontSize, lineHeight: 1.55, color: C.ink }}>{children}</div>
  </div>
);

/** Types `text` from `at`, `cps` characters per second; returns the visible slice and a blinking caret. */
export const Typed: React.FC<{ text: string; at: number; cps?: number; caret?: boolean; color?: string }> = ({ text, at, cps = 34, caret = true, color }) => {
  const f = useCurrentFrame();
  const n = Math.max(0, Math.min(text.length, Math.floor(((f - at) / 30) * cps)));
  const blink = Math.floor(f / 15) % 2 === 0;
  return <span style={{ color, whiteSpace: "pre-wrap", wordBreak: "break-all" }}>{text.slice(0, n)}{caret && f >= at - 10 ? <span style={{ opacity: blink ? 1 : 0, color: C.accent }}>▌</span> : null}</span>;
};

export const short = (h: string, a = 10, b = 6) => `${h.slice(0, a)}…${h.slice(-b)}`;
export const appear = (f: number, at: number, dur = 14) => interpolate(f, [at, at + dur], [0, 1], { ...clamp, easing: expo });
