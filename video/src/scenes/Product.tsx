import React from "react";
import { Sequence, interpolate } from "remotion";
import { C, TONE, mono, sans, serif } from "../theme";
import { clamp, expo, pop } from "../ui/motion";
import { Words } from "../ui/Words";
import { Double } from "../ui/Double";
import { Count } from "../ui/Count";
import { Browser, rectOf } from "../ui/Footage";
import { Card, Fill, Head, In, Kicker, Logo, useCue, short } from "./common";
import honey from "../../data/honey.json";
import npm from "../../data/npm.json";
import drift from "../../data/drift.json";
import slack from "../../data/slack.json";

const URL = "doppel-b64ts.sprites.app/app";

/** How it works: the Sprite, the sealed run, and the byte-for-byte rewind with the real hashes. */
export const Sprite: React.FC = () => {
  const { f, rel } = useCue("sprite");
  const files = ["home/.bashrc", "home/.ssh/authorized_keys", "home/.config/fly-connectors.json", "workspace/input/vendor_invoice_nov2026.txt", "workspace/input/black_friday_purchases.csv"];
  const rows = [
    { at: rel("network."), k: "network", v: "empty namespace", d: "egress refused" },
    { at: rel("files."), k: "your files", v: "hidden", d: "home + app dir unreadable" },
    { at: rel("keys."), k: "real keys", v: "0", d: `${honey.planted} honeytokens instead` },
  ];
  const tBack = rel("rewinds");
  const tByte = rel("byte");
  const dirty = interpolate(f, [rel("No") + 6, rel("No") + 20], [0, 1], clamp) * (1 - interpolate(f, [tBack, tBack + 14], [0, 1], clamp));
  return (
    <Fill bg={TONE.dark.bg}>
      <In at={0} style={{ position: "absolute", left: 120, top: 92 }}><Kicker>how it works</Kicker></In>
      <In at={4} style={{ position: "absolute", left: 120, top: 130 }}>
        <div style={{ width: 860, height: 700, borderRadius: 26, border: `1.5px solid ${C.lineStrong}`, background: "rgba(18,18,16,0.7)", padding: 34, position: "relative" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            <Logo name="flydotio" size={52} />
            <div>
              <div style={{ fontFamily: serif, fontSize: 44, lineHeight: 1 }}>Fly Sprite · doppel</div>
              <div style={{ fontFamily: mono, fontSize: 16, color: C.ink3, marginTop: 6 }}>hardware-isolated Linux · isolation {honey.isolation}</div>
            </div>
          </div>
          <div style={{ marginTop: 40 }}>
            <Double splitAt={rel("runs")} hitAt={rel("No") + 4} backAt={tBack} dx={60} dy={-26} label="the double runs it">
              <div style={{ borderRadius: 18, background: "#070706", boxShadow: "0 0 0 1px rgba(236,233,226,0.12)", padding: "22px 26px", fontFamily: mono, fontSize: 20, lineHeight: 1.75 }}>
                <div style={{ fontSize: 14, letterSpacing: "0.14em", color: C.ink3, textTransform: "uppercase", marginBottom: 8 }}>detonation workspace</div>
                {files.map((x, i) => (
                  <div key={x} style={{ color: i === 0 && dirty > 0.5 ? C.err : C.ink2 }}>{x}{i === 0 && dirty > 0.5 ? "  + alias sudo=…" : ""}</div>
                ))}
                <div style={{ color: C.err, opacity: dirty, height: 36 }}>tmp/.cron_persist_backdoor</div>
              </div>
            </Double>
          </div>
          <In at={tByte - 4} style={{ position: "absolute", left: 34, right: 34, bottom: 30 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 14, fontFamily: mono, fontSize: 19 }}>
              <span style={{ color: C.ink3 }}>before</span><span style={{ color: C.ok }}>{short(honey.before, 12, 6)}</span>
              <span style={{ color: C.ink3 }}>after rewind</span><span style={{ color: C.ok }}>{short(honey.after, 12, 6)}</span>
              <span style={{ marginLeft: "auto", color: C.canvas, background: C.ok, padding: "4px 12px", borderRadius: 999, fontWeight: 600 }}>✓ parity · {honey.residual} B residual</span>
            </div>
          </In>
        </div>
      </In>
      <div style={{ position: "absolute", left: 1060, top: 170, width: 740 }}>
        {rows.map((r) => {
          const p = pop(f, r.at);
          const o = interpolate(f, [r.at, r.at + 8], [0, 1], clamp);
          return (
            <div key={r.k} style={{ opacity: o, transform: `translateX(${(1 - p) * 40}px)`, display: "flex", alignItems: "center", gap: 24, padding: "26px 0", borderBottom: `1px solid ${C.line}` }}>
              <div style={{ width: 64, height: 64, borderRadius: 16, display: "grid", placeItems: "center", background: "rgba(229,87,79,0.12)", color: C.err, fontSize: 34, fontWeight: 600 }}>✕</div>
              <div>
                <div style={{ fontFamily: mono, fontSize: 18, letterSpacing: "0.12em", textTransform: "uppercase", color: C.ink3 }}>{r.k}</div>
                <div style={{ fontFamily: serif, fontSize: 54, lineHeight: 1.05 }}>{r.v}</div>
                <div style={{ fontFamily: mono, fontSize: 17, color: C.ink2 }}>{r.d}</div>
              </div>
            </div>
          );
        })}
        <div style={{ marginTop: 40, fontFamily: serif, fontSize: 64, lineHeight: 1.05 }}>
          <Words text="Rewound, byte for byte." at={tBack + 6} every={4} accent={{ "byte.": C.accent }} />
        </div>
      </div>
    </Fill>
  );
};

/** Honeytokens: the real run in the console, the six caught keys, the rewind. */
export const Honey: React.FC = () => {
  const { f, rel } = useCue("honey");
  const cut = 92;
  const tSix = rel("six");
  const tCaught = rel("caught,");
  const tBack = rel("rewound.");
  return (
    <Fill bg={TONE.dark.bg}>
      <Sequence from={0} durationInFrames={cut + 6} layout="none">
        <Browser name="honey" url={URL} width={1500} left={210} top={70} startFrom={68} cams={[{ f: 0, z: 1 }, { f: 60, z: 1.25, rect: { x: 300, y: 150, w: 900, h: 400 } }]} />
      </Sequence>
      <Sequence from={cut} layout="none">
        <Browser name="honey" url={URL} width={1500} left={210} top={70} startFrom={420} enter={-30}
          cams={[{ f: 0, z: 1 }, { f: tSix - cut - 6, rect: "kpis", z: 1.45 }, { f: 140 - cut + 30, z: 1.45, rect: "kpis" }, { f: tCaught - cut - 12, rect: "honeyList", z: 1.3 }, { f: tBack - cut - 6, rect: "rewind", z: 1.3 }]} />
      </Sequence>
      <Card at={tCaught} left={1440} top={150} width={360} accent={C.accent}>
        <div style={{ fontFamily: mono, fontSize: 15, letterSpacing: "0.12em", textTransform: "uppercase", color: C.ink3 }}>honeytokens caught leaving</div>
        <div style={{ fontFamily: serif, fontSize: 110, lineHeight: 1, color: C.accent }}><Count to={honey.exfil} at={tCaught} dur={20} /></div>
        <div style={{ fontFamily: mono, fontSize: 16, color: C.ink2 }}>of {honey.planted} planted · run {honey.runId.slice(4, 12)}</div>
      </Card>
      <Card at={tBack} left={1440} top={470} width={360} accent={C.ok}>
        <div style={{ fontFamily: mono, fontSize: 15, letterSpacing: "0.12em", textTransform: "uppercase", color: C.ink3 }}>backdoor rewound</div>
        <div style={{ fontFamily: serif, fontSize: 64, lineHeight: 1.05, color: C.ok }}>{honey.residual} bytes left</div>
        <div style={{ fontFamily: mono, fontSize: 16, color: C.ink2 }}>{honey.restoreMs} ms · parity verified</div>
      </Card>
    </Fill>
  );
};

/** npm: the typosquat preset; its build report carries a stolen token and is quarantined. */
export const Npm: React.FC = () => {
  const { f, rel } = useCue("npm");
  const cut = 100;
  const tQ = rel("Quarantined,");
  const stamp = pop(f, tQ);
  const q = (npm.quarantined as { relPath: string; reason: string }[])[0];
  return (
    <Fill bg={TONE.dark.bg}>
      <Sequence from={0} durationInFrames={cut + 6} layout="none">
        <Browser name="npm" url={URL} width={1500} left={210} top={70} startFrom={70} cams={[{ f: 0, z: 1 }, { f: 70, z: 1.2, rect: { x: 300, y: 150, w: 900, h: 450 } }]} />
      </Sequence>
      <Sequence from={cut} layout="none">
        <Browser name="npm" url={URL} width={1500} left={210} top={70} startFrom={578} enter={-30}
          cams={[{ f: 0, z: 1 }, { f: 40, z: 1.05 }, { f: tQ - cut - 16, z: 1.55, rect: { x: 600, y: 270, w: 700, h: 330 } }]} />
      </Sequence>
      <Card at={rel("package")} left={60} top={760} width={560} accent={C.warn} out={cut - 4}>
        <div style={{ fontFamily: mono, fontSize: 15, letterSpacing: "0.12em", textTransform: "uppercase", color: C.ink3 }}>preset · supply chain</div>
        <div style={{ fontFamily: serif, fontSize: 44, lineHeight: 1.05 }}>expresss@4.21.9</div>
        <div style={{ fontFamily: mono, fontSize: 16, color: C.ink2 }}>typosquatted npm package · postinstall hook</div>
      </Card>
      <div style={{ position: "absolute", right: 110, top: 610, opacity: interpolate(f, [tQ, tQ + 6], [0, 1], clamp), transform: `rotate(-6deg) scale(${1.6 - 0.6 * stamp})` }}>
        <div style={{ fontFamily: mono, fontWeight: 600, fontSize: 46, letterSpacing: "0.1em", color: C.err, padding: "12px 26px", border: `4px solid ${C.err}`, borderRadius: 14, background: "rgba(11,11,10,0.86)" }}>QUARANTINED</div>
        <div style={{ fontFamily: mono, fontSize: 18, color: C.ink2, marginTop: 10, textAlign: "center", opacity: interpolate(f, [rel("released.") - 4, rel("released.") + 8], [0, 1], clamp) }}>{q.relPath.replace("workspace/output/", "")} · {q.reason}</div>
      </div>
    </Fill>
  );
};

/** Drift: a fresh watch, the upstream turns, DRIFT, and the real Slack alert. */
export const Drift: React.FC = () => {
  const { f, rel } = useCue("drift");
  const t = TONE.light;
  const cutB = 60, cutC = 190;
  const tSlack = rel("Slack.");
  const d = drift.history[0];
  const base = drift.history[drift.history.length - 1];
  const lines = slack.text.replace(/:rotating_light:\s*/, "").replace(/[*`]/g, "").replace(/<([^>|]+)>/g, "$1").split("\n").slice(0, 6);
  const sp = pop(f, tSlack - 4);
  const so = interpolate(f, [tSlack - 4, tSlack + 6], [0, 1], clamp);
  const tChg = rel("changes.");
  return (
    <Fill bg={t.bg} color={t.ink}>
      <Sequence from={0} durationInFrames={cutB + 6} layout="none">
        <Browser name="drift" url={`${URL}#/watches`} width={1400} left={60} top={70} startFrom={111} light cams={[{ f: 0, z: 1.22, rect: { x: 290, y: 90, w: 1300, h: 480 } }]} />
      </Sequence>
      <Sequence from={cutB} durationInFrames={cutC - cutB + 6} layout="none">
        <Browser name="drift" url={`${URL}#/watches`} width={1400} left={60} top={70} startFrom={628} enter={-30} light cams={[{ f: 0, z: 1 }, { f: 40, z: 1.25, rect: "demo" }]} />
      </Sequence>
      <Sequence from={cutC} layout="none">
        <Browser name="drift" url={`${URL}#/watches`} width={1400} left={60} top={70} startFrom={1095} enter={-30} light cams={[{ f: 0, z: 1 }, { f: 24, z: 1.4, rect: "entry" }]} />
      </Sequence>
      <In at={tChg - 6} style={{ position: "absolute", left: 1500, top: 120, width: 360 }}>
        <div style={{ fontFamily: mono, fontSize: 15, letterSpacing: "0.12em", textTransform: "uppercase", color: t.muted }}>behavior fingerprint</div>
        <div style={{ position: "relative", height: 130, marginTop: 12 }}>
          <Double splitAt={tChg} dx={0} dy={64} label="changed" dark radius={12}>
            <div style={{ fontFamily: mono, fontSize: 24, padding: "12px 16px", borderRadius: 12, background: "#fff", boxShadow: "0 0 0 1px rgba(11,11,10,0.12)", color: C.canvas }}>{base.fingerprint}</div>
          </Double>
          <div style={{ position: "absolute", top: 64, left: 0, fontFamily: mono, fontSize: 24, padding: "12px 16px", color: C.err, opacity: interpolate(f, [tChg + 10, tChg + 20], [0, 1], clamp) }}>{d.fingerprint}</div>
        </div>
        <div style={{ fontFamily: serif, fontSize: 58, marginTop: 30, color: C.canvas }}>risk {d.drift?.fromRisk} → <span style={{ color: C.err }}>{d.risk}</span></div>
      </In>
      <div style={{ position: "absolute", left: 1010, top: 520, width: 860, opacity: so, transform: `translateY(${(1 - sp) * 60}px)`, borderRadius: 16, background: "#1a1d21", color: "#d1d2d3", boxShadow: "0 30px 80px rgba(0,0,0,0.45)", overflow: "hidden" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "14px 20px", background: "#4A154B", color: "#fff", fontFamily: sans, fontSize: 19, fontWeight: 600 }}>
          <Logo name="slack" size={34} /> {slack.workspace} <span style={{ opacity: 0.7, fontWeight: 400 }}>{slack.channel}</span>
        </div>
        <div style={{ padding: "16px 22px", fontFamily: sans, fontSize: 19, lineHeight: 1.5 }}>
          <div><b style={{ color: "#fff" }}>{slack.user}</b> <span style={{ fontSize: 14, color: "#9a9b9c" }}>APP · {slack.utc.slice(11, 16)} UTC</span></div>
          {lines.map((l, i) => (
            <div key={i} style={{ fontFamily: i < 2 ? sans : mono, fontSize: i < 2 ? 19 : 16, color: i === 0 ? "#fff" : l.startsWith("+") ? "#e8735a" : "#d1d2d3", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{i === 0 ? "🚨 " : ""}{l}</div>
          ))}
        </div>
      </div>
    </Fill>
  );
};

export { Head, Kicker };
