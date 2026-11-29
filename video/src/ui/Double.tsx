import React from "react";
import { interpolate, useCurrentFrame } from "remotion";
import { C, mono } from "../theme";
import { clamp, expo, soft } from "./motion";

/**
 * The film's motif: the double. An orange copy of a thing splits away from it (`splitAt`),
 * takes the hit in its place (`hitAt`: a flash and a shake), then rewinds back into it (`backAt`).
 * All frames are scene-local.
 */
export const Double: React.FC<{
  splitAt: number; hitAt?: number; backAt?: number; dx?: number; dy?: number; radius?: number;
  label?: string; children: React.ReactNode; style?: React.CSSProperties; dark?: boolean;
}> = ({ splitAt, hitAt, backAt, dx = 46, dy = -30, radius = 18, label = "double", children, style, dark = true }) => {
  const f = useCurrentFrame();
  const out = interpolate(f, [splitAt, splitAt + 20], [0, 1], { ...clamp, easing: expo });
  const back = backAt != null ? interpolate(f, [backAt, backAt + 16], [0, 1], { ...clamp, easing: soft }) : 0;
  const split = out * (1 - back);
  const hit = hitAt != null ? interpolate(f, [hitAt, hitAt + 3, hitAt + 18], [0, 1, 0], clamp) : 0;
  const shake = hit * Math.sin(f * 2.4) * 9;
  const streak = backAt != null ? interpolate(f, [backAt, backAt + 6, backAt + 16], [0, 1, 0], clamp) : 0;
  return (
    <div style={{ position: "relative", ...style }}>
      <div style={{
        position: "absolute", inset: 0, borderRadius: radius, border: `2px dashed ${C.accent}`,
        background: `rgba(255,106,43,${0.05 + 0.3 * hit})`,
        transform: `translate(${dx * split + shake}px, ${dy * split}px)`, opacity: split > 0.01 ? 0.35 + 0.65 * split : 0,
        boxShadow: hit > 0 ? `0 0 ${60 * hit}px rgba(229,87,79,${0.7 * hit})` : `0 0 40px rgba(255,106,43,${0.15 * split})`,
        filter: streak > 0 ? `blur(${streak * 3}px)` : undefined,
      }}>
        <div style={{ position: "absolute", right: 14, top: -13, fontFamily: mono, fontSize: 13, letterSpacing: "0.14em", textTransform: "uppercase", color: dark ? C.accentInk : C.ink, background: C.accent, padding: "3px 8px", borderRadius: 6, opacity: split }}>{label}</div>
      </div>
      <div style={{ position: "relative" }}>{children}</div>
    </div>
  );
};

/** Doppel's mark: two overlapping dots in a rounded tile; `split` 0..1 pulls the orange dot away (the double). */
export const DoubleMark: React.FC<{ size?: number; split?: number; p?: number; bg?: string; border?: string; style?: React.CSSProperties }> = ({ size = 120, split = 0, p = 1, bg = C.canvas, border = C.lineStrong, style }) => {
  const r = size * 0.27;
  const gap = size * 0.12 + split * size * 0.32;
  return (
    <div style={{ width: size, height: size, borderRadius: size * 0.27, background: bg, boxShadow: `inset 0 0 0 ${Math.max(1.5, size * 0.03)}px ${border}`, position: "relative", overflow: "visible", opacity: p, transform: `scale(${0.6 + 0.4 * p})`, ...style }}>
      <div style={{ position: "absolute", width: r * 1.5, height: r * 1.5, borderRadius: "50%", background: C.ink, left: size / 2 - gap / 2 - r * 0.75, top: size / 2 - r * 0.75 }} />
      <div style={{ position: "absolute", width: r * 1.5, height: r * 1.5, borderRadius: "50%", background: C.accent, opacity: 0.94, left: size / 2 + gap / 2 - r * 0.75, top: size / 2 - r * 0.75 }} />
    </div>
  );
};
