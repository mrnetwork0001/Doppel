import React from "react";
import { interpolate } from "remotion";
import { C, TONE, mono, serif } from "../theme";
import { clamp, expo, pop } from "../ui/motion";
import { Words } from "../ui/Words";
import { Double } from "../ui/Double";
import { Count } from "../ui/Count";
import { Fill, Head, In, Kicker, Logo, Term, Typed, useCue } from "./common";
import conn from "../../data/connectors.json";
import agent from "../../data/agent.json";

type Step = { id: string; partner: string; mode: string; http: number | null; ms: number };
const TRACE = conn.trace as Step[];
const stepOf = (id: string) => TRACE.find((s) => s.id === id);
const fmtMs = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`);

/** Keys stay in the control plane: the Sprite, the gateway, five partners lighting up with their real calls. */
export const Keys: React.FC = () => {
  const { f, rel } = useCue("keys");
  const cx = 960, cy = 470;
  const partners = [
    { name: "apify", label: "Apify", word: "Apify,", step: "apify", role: "origin crawl", x: 380, y: 300 },
    { name: "googlegemini", label: "Gemini", word: "Gemini,", step: "ollama", role: "AI summary", x: 380, y: 600 },
    { name: "pinecone", label: "Pinecone", word: "Pinecone,", step: "pinecone", role: "behavior memory", x: 960, y: 210 },
    { name: "box", label: "Box", word: "Box", step: "box", role: "clean-file vault", x: 1540, y: 300 },
    { name: "slack", label: "Slack", word: "Slack,", step: "slack", role: "alerts", x: 1540, y: 600 },
  ];
  const tZero = rel("zero");
  const gw = interpolate(f, [rel("Sprites") - 8, rel("Sprites") + 10], [0, 1], { ...clamp, easing: expo });
  return (
    <Fill bg={TONE.dark.bg}>
      <In at={0} style={{ position: "absolute", left: 120, top: 92 }}><Kicker>sprites connectors · live in the latest run</Kicker></In>
      <svg width={1920} height={1080} style={{ position: "absolute", inset: 0 }}>
        {partners.map((p, i) => {
          const { x, y } = p;
          const t = interpolate(f, [rel(p.word) - 6, rel(p.word) + 14], [0, 1], { ...clamp, easing: expo });
          return <line key={i} x1={cx} y1={cy} x2={cx + (x - cx) * t} y2={cy + (y - cy) * t} stroke={C.accent} strokeOpacity={0.55} strokeWidth={2} strokeDasharray="6 8" />;
        })}
      </svg>
      <div style={{ position: "absolute", left: cx - 260, top: cy - 70, width: 520, height: 140, borderRadius: 24, background: "#121210", boxShadow: `0 0 0 1.5px ${C.accent}, 0 0 ${80 * gw}px rgba(255,106,43,${0.25 * gw})`, opacity: gw, display: "flex", alignItems: "center", gap: 20, padding: "0 28px" }}>
        <Logo name="flydotio" size={72} />
        <div>
          <div style={{ fontFamily: serif, fontSize: 40, lineHeight: 1 }}>Sprites gateway</div>
          <div style={{ fontFamily: mono, fontSize: 16, color: C.ink3, marginTop: 6 }}>api.sprites.dev/v1/gateway</div>
        </div>
      </div>
      {partners.map((p, i) => {
        const { x, y } = p;
        const at = rel(p.word);
        const s = pop(f, at);
        const o = interpolate(f, [at - 4, at + 6], [0, 1], clamp);
        const st = stepOf(p.step);
        return (
          <div key={p.name} style={{ position: "absolute", left: x - 120, top: y - 70, width: 240, textAlign: "center", opacity: o, transform: `scale(${0.7 + 0.3 * s})` }}>
            <div style={{ display: "flex", justifyContent: "center" }}><Logo name={p.name} size={86} /></div>
            <div style={{ fontFamily: serif, fontSize: 34, marginTop: 10 }}>{p.label}</div>
            <div style={{ fontFamily: mono, fontSize: 15, color: C.ok }}>{st && st.http ? `HTTP ${st.http} · ${st.ms ? fmtMs(st.ms) : "cached"}` : st?.mode}</div>
            <div style={{ fontFamily: mono, fontSize: 14, color: C.ink3 }}>{p.role}</div>
          </div>
        );
      })}
      <div style={{ position: "absolute", left: 0, right: 0, top: 820, textAlign: "center", opacity: interpolate(f, [tZero - 6, tZero + 8], [0, 1], clamp) }}>
        <Head size={92}>
          <span style={{ color: C.accent }}><Count to={0} at={tZero} dur={1} /></span> <Words text="API keys inside the machine." at={tZero + 4} every={3} accent={{ "keys": C.accent }} />
        </Head>
      </div>
    </Fill>
  );
};

/** The AI-agent guard: the real hook output, blocked with exit 2. */
export const Agent: React.FC = () => {
  const { f, rel } = useCue("agent");
  const out = (agent.stderr as string).split("\n").filter((l) => l.trim()).slice(0, 10);
  const tSend = rel("sends");
  const tDop = rel("Doppel");
  const tBlock = rel("blocked.");
  const stamp = pop(f, tBlock - 2);
  const shown = Math.max(0, Math.floor((f - tDop) / 4));
  return (
    <Fill bg={TONE.dark.bg}>
      <In at={0} style={{ position: "absolute", left: 120, top: 92 }}><Kicker>claude code · PreToolUse hook · real output</Kicker></In>
      <div style={{ position: "absolute", left: 120, top: 140, width: 1680 }}>
        <Double splitAt={tSend} hitAt={rel("Hostile")} dx={30} dy={-22} label="sent to doppel first">
          <div style={{ borderRadius: 16, background: "#121210", boxShadow: "0 0 0 1px rgba(236,233,226,0.12)", padding: "18px 24px", fontFamily: mono, fontSize: 22, color: C.ink }}>
            <span style={{ color: C.accent }}>⏺ </span>Bash(<Typed text={agent.command} at={rel("Claude")} cps={60} caret={f < tSend} />)
          </div>
        </Double>
      </div>
      <In at={tDop - 6} style={{ position: "absolute", left: 120, top: 290 }}>
        <Term title={`hook · exit ${agent.exitCode}`} width={1680}>
          <div style={{ fontSize: 18, lineHeight: 1.6 }}>
            {out.slice(0, shown).map((l, i) => (
              <div key={i} style={{ whiteSpace: "pre", overflow: "hidden", textOverflow: "ellipsis", color: /HOSTILE|caught|discarded/.test(l) ? C.accent : i === 0 ? C.ink : C.ink2 }}>{l}</div>
            ))}
          </div>
        </Term>
      </In>
      <div style={{ position: "absolute", right: 150, top: 760, opacity: interpolate(f, [tBlock - 2, tBlock + 4], [0, 1], clamp), transform: `rotate(-5deg) scale(${1.6 - 0.6 * stamp})` }}>
        <div style={{ fontFamily: mono, fontWeight: 600, fontSize: 52, letterSpacing: "0.1em", color: C.err, padding: "12px 28px", border: `4px solid ${C.err}`, borderRadius: 14, background: "rgba(11,11,10,0.9)" }}>BLOCKED · exit {agent.exitCode}</div>
      </div>
    </Fill>
  );
};

export { serif };
