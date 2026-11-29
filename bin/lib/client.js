'use strict';
/**
 * Shared client for the Doppel CLI, the MCP server and the coding-agent hook.
 *   DOPPEL_URL    where Doppel runs (default http://localhost:8080; use your Sprite URL)
 *   DOPPEL_TOKEN  admin token (or ~/.config/doppel/admin-token); required for anything but presets on a deployment
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const BASE = (process.env.DOPPEL_URL || 'http://localhost:8080').replace(/\/+$/, '');

function token() {
  if (process.env.DOPPEL_TOKEN) return process.env.DOPPEL_TOKEN.trim();
  if (process.env.DOPPEL_ADMIN_TOKEN) return process.env.DOPPEL_ADMIN_TOKEN.trim();
  try {
    return fs.readFileSync(path.join(os.homedir(), '.config', 'doppel', 'admin-token'), 'utf8').trim();
  } catch {
    return '';
  }
}

async function api(method, pathname, body, client = 'cli', timeoutMs = 120000) {
  const headers = { 'X-Doppel-Client': client };
  const t = token();
  if (t) headers.Authorization = `Bearer ${t}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(BASE + pathname, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, signal: controller.signal });
  } catch (err) {
    throw new Error(`Cannot reach Doppel at ${BASE} (${err.name === 'AbortError' ? 'timeout' : err.message}). Start it with "npm start" or set DOPPEL_URL.`);
  } finally {
    clearTimeout(timer);
  }
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  if (!res.ok) throw new Error((json && json.error) || `HTTP ${res.status}`);
  return json;
}

function guessScriptType(code) {
  return /python/.test(code.split('\n', 1)[0]) ? 'python3' : 'bash';
}

function level(run) {
  const s = run.connectorsReport.risk.score;
  return s >= 60 ? 'hostile' : s >= 20 ? 'suspicious' : 'clean';
}

function reportUrl(run) {
  return `${BASE}/app?run=${encodeURIComponent(run.runId)}`;
}

function badgeUrls(run) {
  if (!run.subject) return null;
  const s = encodeURIComponent(run.subject.key);
  return { svg: `${BASE}/badge.svg?s=${s}`, link: `${BASE}/r?s=${s}` };
}

function paint(enabled) {
  const c = (code) => (s) => (enabled ? `\x1b[${code}m${s}\x1b[0m` : String(s));
  return { red: c('31'), green: c('32'), yellow: c('33'), orange: c('38;5;208'), dim: c('2'), bold: c('1') };
}

/** Human-readable verdict block. */
function formatRun(run, { color = false, saved = [] } = {}) {
  const p = paint(color);
  const risk = run.connectorsReport.risk;
  const d = run.detonation;
  const audit = d.zeroSecretAudit;
  const lv = level(run);
  const tone = lv === 'hostile' ? p.red : lv === 'suspicious' ? p.yellow : p.green;
  const lines = [];
  lines.push(`${p.bold('DOPPEL')}  ${p.dim(run.runId)}  ${tone(`● ${risk.disposition}`)}  risk ${p.bold(risk.score)}/100`);
  lines.push(`  ${p.dim('subject  ')} ${d.title}`);
  lines.push(`  ${p.dim('isolation')} ${d.isolation.strategy} (network ${d.isolation.network}, filesystem ${d.isolation.filesystem})`);
  if (run.npm) {
    const n = run.npm;
    lines.push(`  ${p.dim('npm      ')} ${n.name}@${n.version} · published ${n.versionAgeDays ?? '?'}d ago · integrity ${n.integrity.verified ? 'verified' : 'UNVERIFIED'} · install scripts: ${n.lifecycleScripts.map((l) => l.event).join(', ') || 'none'}`);
    if (n.typosquat) lines.push(`  ${p.yellow('⚠ typosquat')} looks like "${n.typosquat.lookalikeOf}"`);
  }
  for (const a of run.diskDiff.cleanArtifacts) {
    const s = saved.find((x) => x.fileName === a.relPath.split('/').pop());
    lines.push(`  ${p.green('✓ kept     ')} ${a.relPath}${s ? p.dim(`  → ${s.path}`) : ''}`);
  }
  for (const q of run.quarantinedArtifacts || []) lines.push(`  ${p.red('⚑ quarantined')} ${q.relPath}: ${q.reason}`);
  const byWhere = {};
  for (const h of audit.honeytokenHits.filter((x) => x.channel === 'network')) byWhere[h.where] = (byWhere[h.where] || 0) + 1;
  for (const [w, n] of Object.entries(byWhere)) lines.push(`  ${p.orange('⚑ caught   ')} ${n} honeytoken(s) leaving via ${w}`);
  for (const c of d.networkEgressAudit.observedCalls) lines.push(`  ${p.yellow('↯ refused  ')} ${c.tool} → ${c.host || c.url || '?'}`);
  for (const m of run.diskDiff.hostileMutations.filter((x) => !String(x.classification).startsWith('QUARANTINED'))) {
    lines.push(`  ${p.red('✕ discarded')} ${m.relPath} ${p.dim(`(${m.changeType.toLowerCase()})`)}`);
  }
  lines.push(`  ${p.green('↺ rewound  ')} ${run.restoreReceipt.restoreLatencyMs} ms · parity ${run.restoreReceipt.cryptographicParityVerified ? 'verified' : 'FAILED'} · ${run.restoreReceipt.residualMalwareBytes} residual bytes`);
  if (risk.reasons.length) lines.push(`  ${p.dim('why      ')} ${risk.reasons.map((r) => `+${r.points} ${r.why}`).join('; ')}`);
  lines.push(`  ${p.dim('report   ')} ${reportUrl(run)}`);
  return lines.join('\n');
}

module.exports = { BASE, api, token, guessScriptType, level, formatRun, reportUrl, badgeUrls };
