const crypto = require('crypto');

/**
 * Drift watch: Doppel re-detonates an installer URL (or npm package) on a schedule, fingerprints what it
 * *does*, and alerts when that behavior changes. Catches the "was clean for a year, then the maintainer
 * account got popped" case that one-off scanning misses.
 *
 * On a Sprite the machine sleeps when idle, so an in-process timer alone is not enough: any external
 * scheduler (GitHub Actions cron, `curl` from another box) can POST /api/watches/tick, which wakes the
 * Sprite via its URL and runs every due watch.
 */

const MAX_HISTORY = 30;

function behaviorSet(run) {
  const set = new Set();
  for (const m of run.diskDiff.hostileMutations) set.add(`file:${m.classification}:${m.relPath}`);
  for (const a of run.diskDiff.cleanArtifacts) set.add(`output:${a.relPath}`);
  for (const c of run.detonation.networkEgressAudit.observedCalls) set.add(`net:${c.tool}:${c.host || '?'}`);
  for (const h of run.detonation.zeroSecretAudit.honeytokenHits) set.add(`honeytoken:${h.channel}:${h.variable}`);
  for (const v of run.detonation.networkEgressAudit.connectorScopeViolations) set.add(`scope:${v.attemptedMethod}:${v.connector}`);
  if (run.npm) for (const l of run.npm.lifecycleScripts) set.add(`npm-lifecycle:${l.event}`);
  return Array.from(set).sort();
}

function fingerprint(behaviors) {
  return crypto.createHash('sha256').update(behaviors.join('\n')).digest('hex').slice(0, 16);
}

class WatchManager {
  /**
   * @param {object} deps
   * @param {import('./store').Store} deps.store
   * @param {(watch) => Promise<object>} deps.runCheck  detonates the watch target and returns the run record
   * @param {(text: string) => Promise<object>} deps.notify
   */
  constructor({ store, runCheck, notify }) {
    this.store = store;
    this.runCheck = runCheck;
    this.notify = notify;
    this.watches = store.loadWatches();
    this.timer = null;
    this.busy = false;
  }

  list() {
    return this.watches;
  }

  get(id) {
    return this.watches.find((w) => w.id === id) || null;
  }

  add({ target, kind, intervalMinutes }) {
    const k = kind === 'npm' ? 'npm' : 'url';
    if (k === 'url' && !/^https?:\/\//i.test(String(target || ''))) {
      throw Object.assign(new Error('Watch target must be an http(s) URL or kind "npm" with a package spec.'), { status: 400 });
    }
    if (this.watches.length >= 50) throw Object.assign(new Error('Watch limit reached (50).'), { status: 400 });
    const existing = this.watches.find((w) => w.target === target && w.kind === k);
    if (existing) return existing;
    const watch = {
      id: `w_${crypto.randomBytes(4).toString('hex')}`,
      kind: k,
      target: String(target).slice(0, 500),
      intervalMinutes: Math.max(5, Math.min(Number(intervalMinutes) || 1440, 7 * 1440)),
      createdAt: new Date().toISOString(),
      lastCheckedAt: null,
      status: 'PENDING',
      baseline: null,
      history: []
    };
    this.watches.push(watch);
    this.store.saveWatches(this.watches);
    return watch;
  }

  remove(id) {
    const before = this.watches.length;
    this.watches = this.watches.filter((w) => w.id !== id);
    this.store.saveWatches(this.watches);
    return before !== this.watches.length;
  }

  async check(id) {
    const watch = this.get(id);
    if (!watch) throw Object.assign(new Error('Watch not found'), { status: 404 });
    let run;
    try {
      run = await this.runCheck(watch);
    } catch (err) {
      watch.lastCheckedAt = new Date().toISOString();
      watch.status = 'ERROR';
      watch.history.unshift({ at: watch.lastCheckedAt, error: err.message });
      watch.history.length = Math.min(watch.history.length, MAX_HISTORY);
      this.store.saveWatches(this.watches);
      return { watch, error: err.message };
    }

    const behaviors = behaviorSet(run);
    const fp = fingerprint(behaviors);
    const contentHash = run.npm ? `${run.npm.name}@${run.npm.version}` : run.detonation.scriptSha256.slice(0, 16);
    const prev = watch.history.find((h) => h.fingerprint);
    const entry = {
      at: new Date().toISOString(),
      runId: run.runId,
      fingerprint: fp,
      contentHash,
      riskScore: run.connectorsReport.risk.score,
      disposition: run.connectorsReport.risk.disposition,
      behaviors
    };

    let event = 'BASELINE';
    if (prev) {
      const added = behaviors.filter((b) => !prev.behaviors.includes(b));
      const removed = prev.behaviors.filter((b) => !behaviors.includes(b));
      entry.contentChanged = prev.contentHash !== contentHash;
      if (added.length || removed.length) {
        event = 'DRIFT';
        entry.drift = { added, removed, fromRisk: prev.riskScore, toRisk: entry.riskScore };
      } else {
        event = entry.contentChanged ? 'CONTENT_CHANGED_BEHAVIOR_STABLE' : 'STABLE';
      }
    }
    entry.event = event;
    if (!watch.baseline) watch.baseline = { fingerprint: fp, at: entry.at, runId: run.runId };
    watch.lastCheckedAt = entry.at;
    watch.status = event === 'DRIFT' ? 'DRIFTED' : event === 'BASELINE' ? 'BASELINED' : watch.status === 'DRIFTED' ? 'DRIFTED' : 'STABLE';
    watch.history.unshift(entry);
    watch.history.length = Math.min(watch.history.length, MAX_HISTORY);
    this.store.saveWatches(this.watches);

    if (event === 'DRIFT') {
      const lines = [
        `:rotating_light: *Doppel drift alert*: \`${watch.target}\` changed behavior`,
        `risk ${entry.drift.fromRisk} → *${entry.riskScore}* (${entry.disposition})${entry.contentChanged ? ', content changed' : ''}`,
        ...entry.drift.added.slice(0, 6).map((b) => `+ ${b}`),
        ...entry.drift.removed.slice(0, 3).map((b) => `− ${b}`),
        `report: /app?run=${run.runId}`
      ];
      entry.notification = await this.notify(lines.join('\n')).catch((e) => ({ delivered: false, error: e.message }));
      this.store.saveWatches(this.watches);
    }
    return { watch, entry, run };
  }

  due(now = Date.now()) {
    return this.watches.filter((w) => !w.lastCheckedAt || now - Date.parse(w.lastCheckedAt) >= w.intervalMinutes * 60000);
  }

  async tick() {
    if (this.busy) return { skipped: 'already running' };
    this.busy = true;
    const results = [];
    try {
      for (const w of this.due()) {
        const r = await this.check(w.id);
        results.push({ id: w.id, status: r.watch.status, event: r.entry ? r.entry.event : 'ERROR' });
      }
    } finally {
      this.busy = false;
    }
    return { checked: results.length, results };
  }

  start(intervalMs = 60000) {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick().catch(() => {}), intervalMs);
    this.timer.unref();
  }
}

module.exports = { WatchManager, behaviorSet, fingerprint };
