import React from "react";
import { AbsoluteFill } from "remotion";
import { C, mono, sans, serif } from "./theme";
import { DoubleMark } from "./ui/Double";
import { Logo } from "./scenes/common";
import honey from "../data/honey.json";

/** YouTube thumbnail: big words, one hero visual (the double), the mark. */
export const Poster: React.FC = () => (
  <AbsoluteFill style={{ background: C.canvas, fontFamily: sans, color: C.ink, overflow: "hidden" }}>
    <div style={{ position: "absolute", right: -120, top: 120, width: 900, height: 900, borderRadius: "50%", background: "radial-gradient(circle, rgba(255,106,43,0.35), transparent 65%)" }} />
    <div style={{ position: "absolute", left: 110, top: 120, display: "flex", alignItems: "center", gap: 22 }}>
      <DoubleMark size={110} split={0.5} />
      <div style={{ fontFamily: mono, fontSize: 40, letterSpacing: "0.2em", fontWeight: 600 }}>DOPPEL</div>
    </div>
    <div style={{ position: "absolute", left: 110, top: 300, fontFamily: serif, fontSize: 200, lineHeight: 0.92, letterSpacing: "-0.02em" }}>
      Don't run it.<br /><span style={{ fontStyle: "italic", color: C.accent }}>Send the double.</span>
    </div>
    <div style={{ position: "absolute", left: 110, bottom: 110, display: "flex", alignItems: "center", gap: 20, fontFamily: mono, fontSize: 34, color: C.ink2 }}>
      <Logo name="flydotio" size={64} /> on Fly Sprites · {honey.exfil} stolen keys caught · 0 bytes left behind
    </div>
  </AbsoluteFill>
);
