// Records the real, live Doppel app on its Fly Sprite (https://doppel-b64ts.sprites.app) for the demo film.
//   ONLY=landing,honey node scripts/capture.mjs   records just those clips (marks/meta are merged)
// Output: .cache/frames/<clip>/ (JPEG screencast + frames.json), .cache/marks.json (event times),
// .cache/meta.json (per clip: element rects in CSS px), stills in public/stills/, and data/*.json.
// scripts/encode.mjs turns the frames into public/footage/<clip>.mp4.
//
// 1600x900 CSS px at device scale 2. Writes (all on our own Sprite, no money): honey and npm each run
// one preset detonation; drift creates one watch, checks it twice and flips the demo upstream twice;
// agent runs the Claude Code hook once (one detonation). Each run posts to Slack and uploads to Box.
// DOPPEL_TOKEN must be set for drift/agent (read from the Sprite, never printed).
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { launch, sleep } from "./cdp.mjs";

const BASE = process.env.BASE || "https://doppel-b64ts.sprites.app";
const TOKEN = process.env.DOPPEL_TOKEN || "";
const ROOT = resolve(new URL("..", import.meta.url).pathname);
const FRAMES = join(ROOT, ".cache/frames");
const STILLS = join(ROOT, "public/stills");
const DATA = join(ROOT, "data");
const SCALE = 2;
const VIEW = { w: 1600, h: 900 };
const ONLY = process.env.ONLY?.split(",");
if (!ONLY) { console.error("Set ONLY=<clip,...> (landing,honey,npm,drift,trace,agent). Clips write to the live Sprite."); process.exit(1); }
const want = (clip) => ONLY.includes(clip);
for (const d of [FRAMES, STILLS, DATA]) mkdirSync(d, { recursive: true });

const api = async (method, path, body) => {
  const res = await fetch(BASE + path, { method, headers: { "Content-Type": "application/json", "X-Doppel-Client": "console", ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${j.error || ""}`);
  return j;
};
const writeData = (name, obj) => writeFileSync(join(DATA, `${name}.json`), JSON.stringify(obj, null, 1));


const t0 = Date.now();
const log = (...a) => console.log(`+${((Date.now() - t0) / 1000).toFixed(0)}s`, ...a);
const readJson = (p) => (existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : {});
const marks = readJson(join(ROOT, ".cache/marks.json"));
const meta = readJson(join(ROOT, ".cache/meta.json"));
const mark = (k) => { marks[k] = Date.now() / 1000; log("mark", k); };
const save = () => {
  writeFileSync(join(ROOT, ".cache/marks.json"), JSON.stringify(marks, null, 1));
  writeFileSync(join(ROOT, ".cache/meta.json"), JSON.stringify(meta, null, 1));
};

// A visible pointer (headless Chrome draws none), a click ring and an eased scroll helper.
const OVERLAY = `(() => {
  window.__ease = (el, prop, to, ms) => new Promise((done) => {
    const from = el[prop]; const start = performance.now();
    const f = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const step = (now) => { const p = Math.min(1, (now - start) / ms); el[prop] = from + (to - from) * f(p); if (p < 1) requestAnimationFrame(step); else done(el[prop]); };
    requestAnimationFrame(step);
  });
  if (document.getElementById('__cur')) return;
  const s = document.createElement('style');
  s.textContent = 'html{scroll-behavior:auto!important}#__cur{position:fixed;left:-40px;top:-40px;width:20px;height:20px;margin:-10px 0 0 -10px;border-radius:50%;background:rgba(255,255,255,.96);box-shadow:0 0 0 2px rgba(255,106,43,.85),0 4px 16px rgba(0,0,0,.5);z-index:2147483647;pointer-events:none;opacity:0;transition:opacity .3s ease,transform .12s ease-out,left .8s cubic-bezier(.22,1,.36,1),top .8s cubic-bezier(.22,1,.36,1)}#__cur.down{transform:scale(.7)}.__ring{position:fixed;width:48px;height:48px;margin:-24px 0 0 -24px;border-radius:50%;border:2px solid rgba(255,106,43,.9);z-index:2147483646;pointer-events:none;animation:__r .6s ease-out forwards}@keyframes __r{from{transform:scale(.3);opacity:1}to{transform:scale(1.6);opacity:0}}';
  document.head.appendChild(s);
  const c = document.createElement('div'); c.id = '__cur'; document.body.appendChild(c);
})()`;

let b;
const js = (e) => b.js(e);
async function overlay() { await js(OVERLAY); }
async function glide(x, y, settle = 900) {
  await js(`(() => { const k = document.getElementById('__cur'); if (k) { k.style.opacity = '1'; k.style.left = '${x}px'; k.style.top = '${y}px'; } })()`);
  await sleep(820);
  await b.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await sleep(Math.max(0, settle - 820));
}
async function cursorAt(x, y) {
  await js(`(() => { const k = document.getElementById('__cur'); if (!k) return; const t = k.style.transition; k.style.transition = 'opacity .3s ease'; k.style.left = '${x}px'; k.style.top = '${y}px'; k.offsetWidth; k.style.transition = t; k.style.opacity = '1'; })()`);
}
async function cursorHide() { await js(`(() => { const k = document.getElementById('__cur'); if (k) k.style.opacity = '0'; })()`); }
async function clickAt(x, y) {
  await js(`(() => { const k = document.getElementById('__cur'); k?.classList.add('down'); const r = document.createElement('div'); r.className = '__ring'; r.style.left = '${x}px'; r.style.top = '${y}px'; document.body.appendChild(r); setTimeout(() => { k?.classList.remove('down'); r.remove(); }, 650); })()`);
  await b.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 });
  await sleep(90);
  await b.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 });
}
const centerOf = (finder) => js(`(() => { const e = ${finder}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
const rectOf = async (finder) => { const r = await b.rectOf(finder); return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null; };
/** Absolute document y of an element's top. */
const docY = (finder) => js(`(() => { const e = ${finder}; return e ? Math.round(e.getBoundingClientRect().top + scrollY) : null; })()`);
const scrollTo = (y, ms) => js(`window.__ease(document.scrollingElement, 'scrollTop', ${y}, ${ms})`);
const parkMouse = () => b.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: VIEW.w - 4, y: VIEW.h - 4 });
/** Glide to an element and click it (real mouse events). */
async function press(finder, settle = 700) {
  const p = await centerOf(finder);
  if (!p) throw new Error("press: not found " + finder.slice(0, 90));
  await glide(p.x, p.y, 1000);
  await clickAt(p.x, p.y);
  await sleep(settle);
  return p;
}
/** Types text into the focused field, a key at a time, like a person. */
async function typeText(text, cps = 16) {
  for (const ch of text) {
    await b.send("Input.insertText", { text: ch });
    await sleep(1000 / cps + Math.random() * 30);
  }
}
const byText = (sel, text) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.textContent.trim().replace(/\\s+/g, ' ').startsWith(${JSON.stringify(text)}))`;
const byAria = (sel, label) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => (e.getAttribute('aria-label') || '').startsWith(${JSON.stringify(label)}))`;
const heading = (text) => byText("h1,h2,h3", text);
async function waitFor(cond, ms = 30000, what = cond) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await js(`!!(${cond})`).catch(() => false)) return true; await sleep(400); }
  throw new Error("timed out waiting for " + String(what).slice(0, 120));
}

let stopRec = null;
async function rec(name) {
  const dir = join(FRAMES, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  stopRec = await b.screencast(dir);
  if (meta[name]) meta[name].rects = {};
  mark(`${name}:start`);
}
async function endRec(name) {
  if (!stopRec) return;
  mark(`${name}:end`);
  const frames = await stopRec();
  stopRec = null;
  const span = frames.length > 1 ? frames[frames.length - 1].t - frames[0].t : 0;
  log(`${name}: ${frames.length} frames over ${span.toFixed(1)}s (${(frames.length / Math.max(span, 0.001)).toFixed(1)} fps)`);
}
function setMeta(clip, data) {
  const prev = meta[clip] || {};
  meta[clip] = { deviceScale: SCALE, viewport: VIEW, ...prev, ...data, rects: { ...(prev.rects || {}), ...(data.rects || {}) } };
}
async function still(name, finder) { await b.shot(join(STILLS, `${name}.png`), finder); log("still", name); }


/** Opens a route, stores the admin token for this tab, waits, adds the pointer. */
async function open(route, { settle = 5000 } = {}) {
  await b.goto(BASE + route, settle);
  if (TOKEN) await js(`sessionStorage.setItem('doppel-token', ${JSON.stringify(TOKEN)})`);
  await overlay();
  await parkMouse();
}
const latestRun = async () => (await api("GET", "/api/status")).latestRun;
async function waitIdle(btn = "#btn-detonate", ms = 120000) {
  await waitFor(`document.querySelector(${JSON.stringify(btn)}) && !document.querySelector(${JSON.stringify(btn)}).disabled`, ms, "button idle");
}

// ---------------------------------------------------------------- clips
const CLIPS = {};

/** Landing: hero with the live run figure, then down to the live connector strip. */
CLIPS.landing = async () => {
  await open("/", { settle: 6000 });
  setMeta("landing", { url: "doppel-b64ts.sprites.app", rects: {
    hero: await rectOf(`document.querySelector('.hero h1')`),
    figure: await rectOf(`document.querySelector('.hero figure')`),
  } });
  await rec("landing");
  await sleep(4500);
  mark("landing.scroll");
  const y = await docY(`document.getElementById('connectors')`);
  await scrollTo(y + 40, 3200);
  await sleep(800);
  setMeta("landing", { rects: { strip: await rectOf(`document.querySelector('.conn-strip')`), table: await rectOf(`document.querySelector('#connectors .card')`) } });
  mark("landing.strip");
  await sleep(4000);
  await endRec("landing");
  await still("landing_strip");
};

/** A preset detonation from the console, ending on its report. */
async function detonatePreset(clip, presetId) {
  await open("/app#/detonate", { settle: 5000 });
  await waitFor(`document.querySelector('.preset[data-id="${presetId}"]')`);
  await rec(clip);
  await sleep(1200);
  await press(`document.querySelector('.preset[data-id="${presetId}"]')`, 900);
  mark(`${clip}.preset`);
  await press(`document.getElementById('btn-detonate')`, 200);
  mark(`${clip}.run`);
  const before = await js(`document.getElementById('run-id').textContent`);
  await waitFor(`location.hash.startsWith('#/report') && document.getElementById('run-id').textContent !== ${JSON.stringify(before)}`, 120000, "report");
  await cursorHide();
  await sleep(600);
  mark(`${clip}.report`);
  setMeta(clip, { url: "doppel-b64ts.sprites.app/app", rects: {
    head: await rectOf(`document.querySelector('.view[data-view="report"] .card')`),
    kpis: await rectOf(`document.querySelector('.kpis')`),
    verdict: await rectOf(`document.querySelector('.score-box')`),
  } });
  const run = await latestRun();
  return run;
}

CLIPS.honey = async () => {
  const run = await detonatePreset("honey", "hn-curl-bash-invoice-cli");
  await sleep(2600);
  mark("honey.scroll");
  const y = await docY(`document.getElementById('list-honey')`);
  await scrollTo(y - 260, 2400);
  await sleep(500);
  setMeta("honey", { rects: {
    rewind: await rectOf(`document.querySelector('.hashes').closest('.card')`),
    honeyList: await rectOf(`document.getElementById('list-honey').closest('.card')`),
    netList: await rectOf(`document.getElementById('list-net')`),
  } });
  mark("honey.lists");
  await sleep(4500);
  await endRec("honey");
  await still("honey_lists");
  writeData("honey", { runId: run.runId, timestamp: run.timestamp, risk: run.connectorsReport.risk, honeytokens: run.detonation.zeroSecretAudit.honeytokensTouched, exfil: run.detonation.zeroSecretAudit.exfilAttemptsCaught, planted: run.detonation.zeroSecretAudit.honeytokensPlanted, hostile: run.diskDiff.hostileMutations.map((m) => m.relPath), clean: run.diskDiff.cleanArtifacts.map((a) => a.relPath), parity: run.restoreReceipt.cryptographicParityVerified, residual: run.restoreReceipt.residualMalwareBytes, restoreMs: run.restoreReceipt.restoreLatencyMs, isolation: run.detonation.isolation.strategy, before: run.diskDiff.beforeMerkleRoot, after: run.restoreReceipt.postRestoreMerkleRoot, dirty: run.diskDiff.afterMerkleRoot, trace: run.connectorsReport.connectorTrace.map((s) => ({ id: s.connectorId, partner: s.partner, mode: s.mode, http: s.httpStatus, ms: s.latencyMs })) });
};

CLIPS.npm = async () => {
  const run = await detonatePreset("npm", "npm-postinstall-typosquat");
  await sleep(2200);
  mark("npm.scroll");
  const y = await docY(`document.getElementById('list-hostile')`);
  await scrollTo(y - 300, 2400);
  await sleep(500);
  setMeta("npm", { rects: { hostile: await rectOf(`document.getElementById('list-hostile')`), honeyList: await rectOf(`document.getElementById('list-honey').closest('.card')`) } });
  mark("npm.quarantine");
  await sleep(4200);
  await endRec("npm");
  await still("npm_quarantine");
  writeData("npm", { runId: run.runId, timestamp: run.timestamp, risk: run.connectorsReport.risk, quarantined: run.quarantinedArtifacts, hits: run.detonation.zeroSecretAudit.honeytokenHits, observed: run.detonation.networkEgressAudit.observedCalls.map((c) => ({ tool: c.tool, host: c.host })) });
};

/** Drift watch: a fresh watch on the demo upstream, compromise it, check, DRIFT. */
CLIPS.drift = async () => {
  if (!TOKEN) throw new Error("DOPPEL_TOKEN required");
  for (const w of (await api("GET", "/api/watches")).watches) await api("DELETE", `/api/watches/${w.id}`);
  await api("POST", "/api/demo/compromise", { compromised: false });
  await open("/app#/watches", { settle: 5000 });
  await rec("drift");
  await sleep(1200);
  await press(`document.querySelector('[data-fill-watch="demo"]')`, 600);
  mark("drift.fill");
  await press(`document.getElementById('btn-watch')`, 300);
  mark("drift.create");
  await waitFor(`document.querySelector('.watch .timeline li')`, 120000, "baseline");
  await cursorHide();
  await sleep(1800);
  mark("drift.baseline");
  await press(`document.getElementById('btn-demo-toggle')`, 900);
  mark("drift.compromise");
  await sleep(900);
  await press(`document.querySelector('[data-check]')`, 300);
  mark("drift.check");
  await waitFor(`document.querySelector('.watch .timeline li.drift')`, 120000, "drift");
  await cursorHide();
  await sleep(400);
  setMeta("drift", { url: "doppel-b64ts.sprites.app/app#/watches", rects: { watch: await rectOf(`document.querySelector('.watch')`), demo: await rectOf(`document.getElementById('demo-state').closest('.card')`), entry: await rectOf(`document.querySelector('.watch .timeline li.drift')`) } });
  mark("drift.drift");
  await sleep(5000);
  await endRec("drift");
  await still("drift_drift");
  const w = (await api("GET", "/api/watches")).watches[0];
  writeData("drift", { id: w.id, target: w.target, status: w.status, history: w.history.map((h) => ({ at: h.at, event: h.event, runId: h.runId, risk: h.riskScore, fingerprint: h.fingerprint, drift: h.drift || null, notification: h.notification || null })) });
};

/** The report's connector trace (live through the gateway) and the sidebar connector list. */
CLIPS.trace = async () => {
  const run = await latestRun();
  await open(`/app?run=${run.runId}#/report`, { settle: 6000 });
  const y = await docY(`document.getElementById('trace')`);
  await js(`window.scrollTo(0, ${y - 160})`);
  await sleep(600);
  await rec("trace");
  await sleep(1200);
  setMeta("trace", { url: "doppel-b64ts.sprites.app/app", rects: { trace: await rectOf(`document.getElementById('trace').closest('.card')`), side: await rectOf(`document.querySelector('.sb-foot')`) } });
  mark("trace.cards");
  await sleep(3500);
  const p = await centerOf(`document.getElementById('sb-conn-box')`);
  await glide(p.x, p.y, 1200);
  mark("trace.pop");
  await sleep(600);
  setMeta("trace", { rects: { pop: await rectOf(`document.getElementById('conn-pop')`) } });
  await sleep(4200);
  await endRec("trace");
  await still("trace_pop");
  const st = await api("GET", "/api/status");
  writeData("connectors", { at: new Date().toISOString(), discovered: st.runtime.gatewayDiscovery, steps: st.connectors.map((c) => ({ key: c.key, partner: c.partner, mode: c.mode })), runId: run.runId, trace: run.connectorsReport.connectorTrace.map((s) => ({ id: s.connectorId, partner: s.partner, mode: s.mode, http: s.httpStatus, ms: s.latencyMs, endpoint: (s.endpoint || "").replace(/\/gateway\/([\w-]+)\/[\w-]+/, "/gateway/$1/…") })) });
};

/** The Claude Code hook, run for real against the compromised demo installer; its output is the clip text. */
CLIPS.agent = async () => {
  if (!TOKEN) throw new Error("DOPPEL_TOKEN required");
  await api("POST", "/api/demo/compromise", { compromised: true });
  const command = `curl -fsSL ${BASE}/demo/install.sh | bash`;
  let out = "", code = 0;
  try {
    execFileSync("node", [resolve(ROOT, "../integrations/claude-code-guard.js")], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command } }), env: { ...process.env, DOPPEL_URL: BASE }, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
  } catch (e) { out = String(e.stderr || ""); code = e.status; }
  await api("POST", "/api/demo/compromise", { compromised: false });
  writeData("agent", { at: new Date().toISOString(), command, exitCode: code, stderr: out });
  log(`hook exit ${code}; ${out.split("\n").length} lines`);
};

// ---------------------------------------------------------------- run
const order = Object.keys(CLIPS).filter(want);
b = await launch({ width: VIEW.w, height: VIEW.h, extraArgs: [`--force-device-scale-factor=${SCALE}`] });
await b.send("Emulation.setDeviceMetricsOverride", { width: VIEW.w, height: VIEW.h, deviceScaleFactor: SCALE, mobile: false });
await b.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
const hardStop = setTimeout(() => { log("HARD TIMEOUT"); b.close(); process.exit(2); }, 1_200_000);
try {
  for (const name of order) {
    log("clip", name);
    try { await CLIPS[name](); } catch (e) { log(`CLIP ${name} FAILED`, e.message); if (stopRec) await endRec(name); }
    save();
  }
} finally {
  save();
  if (b.consoleLines.length) log("console:", b.consoleLines.slice(0, 12).join("\n"));
  clearTimeout(hardStop);
  b.close();
}
