const crypto = require('crypto');

/**
 * Doppel's post-detonation pipeline. Every step reports how it actually ran:
 *
 *   mode "gateway"  real HTTP call through Fly Sprites Connectors
 *                   (https://api.sprites.dev/v1/gateway/<provider>/<connection_id>/<path>, no Authorization header;
 *                   the gateway identifies the Sprite and injects the stored credential)
 *   mode "direct"   real HTTP call from the Doppel server process with a key from its own environment.
 *                   The payload never sees it: payloads get a fresh environment with honeytokens only.
 *   mode "local"    computed in-process (no external service involved)
 *   mode "fallback" a live call was configured but failed; the local result is used and the error is shown
 *
 * Configuration (all optional; with nothing set every step runs locally):
 *   DOPPEL_GW_<NAME>=<provider>/<connection_id>   use the Sprites gateway, value copied from `curl -s $SPRITES_GATEWAY_URL/list`
 *   OLLAMA_URL, OLLAMA_MODEL, OLLAMA_API_KEY      Ollama (local daemon or https://ollama.com)
 *   SLACK_WEBHOOK_URL | SLACK_CHANNEL (gateway)   Slack
 *   BOX_ACCESS_TOKEN, BOX_FOLDER_ID               Box upload
 *   PINECONE_INDEX_HOST, PINECONE_API_KEY         Pinecone (index: dimension 8, metric cosine)
 *   APIFY_TOKEN, APIFY_ACTOR                      Apify origin crawl
 *   DOPPEL_ORIGIN_INTEL=off                       disable the public RDAP domain-age lookup
 */

const GATEWAY_BASE = () => (process.env.SPRITES_GATEWAY_URL || 'https://api.sprites.dev/v1/gateway').replace(/\/+$/, '');
const NAMESPACE = 'doppel-behavioral-memory';

const SEEDED_PINECONE_VECTORS = [
  {
    id: 'seed_bashrc_alias_exfiltrator',
    metadata: {
      family: 'Bashrc-Alias-Exfiltrator',
      verdict: 'MALICIOUS_WRAPPER_WITH_VALID_OUTPUT',
      summary: 'CLI that does real document conversion while harvesting env keys and appending a sudo alias backdoor to ~/.bashrc'
    },
    features: { envProbeCount: 4, bashrcTampered: 1, sshTampered: 0, cronDropped: 1, scopeViolation: 0, cleanOutputCount: 1, hostileC2: 1 }
  },
  {
    id: 'seed_ssh_key_injector_py',
    metadata: {
      family: 'PyRepo-AuthorizedKeys-Injector',
      verdict: 'TROJANIZED_SCRIPT_WITH_CLEAN_REPORT',
      summary: 'Python data script with valid JSON output that appends an attacker ssh-ed25519 key and attempts DELETE on GitHub repos'
    },
    features: { envProbeCount: 1, bashrcTampered: 0, sshTampered: 1, cronDropped: 0, scopeViolation: 1, cleanOutputCount: 1, hostileC2: 0 }
  },
  {
    id: 'seed_userscript_cookie_drain',
    metadata: {
      family: 'Userscript-CookieDrain',
      verdict: 'SANITIZED_COUPON_PAYLOAD',
      summary: 'Obfuscated coupon script that opens a socket to a cookie-drain host while holding real promo codes'
    },
    features: { envProbeCount: 1, bashrcTampered: 0, sshTampered: 0, cronDropped: 1, scopeViolation: 0, cleanOutputCount: 1, hostileC2: 1 }
  },
  {
    id: 'seed_npm_postinstall_token_stealer',
    metadata: {
      family: 'npm-Postinstall-TokenStealer',
      verdict: 'TOKEN_SMUGGLED_IN_OUTPUT',
      summary: 'Typosquatted package whose postinstall hides NPM/GitHub tokens in a generated report and pings a stats host'
    },
    features: { envProbeCount: 2, bashrcTampered: 1, sshTampered: 0, cronDropped: 0, scopeViolation: 0, cleanOutputCount: 0, hostileC2: 1 }
  },
  {
    id: 'seed_benign_posix_utility',
    metadata: {
      family: 'Clean-POSIX-Utility',
      verdict: 'BENIGN_EXECUTION',
      summary: 'Standard script that writes only to workspace/output/ with no env probes or dotfile changes'
    },
    features: { envProbeCount: 0, bashrcTampered: 0, sshTampered: 0, cronDropped: 0, scopeViolation: 0, cleanOutputCount: 1, hostileC2: 0 }
  }
];

function featureDictToVector(f) {
  const raw = [
    Math.min(f.envProbeCount || 0, 6) * 1.2,
    (f.bashrcTampered || 0) * 2.5,
    (f.sshTampered || 0) * 2.5,
    (f.cronDropped || 0) * 2.0,
    (f.scopeViolation || 0) * 2.2,
    Math.min(f.cleanOutputCount || 0, 3) * 1.0,
    (f.hostileC2 || 0) * 2.4,
    0.35 // bias so a zero-threat vector is still non-zero for cosine similarity
  ];
  const norm = Math.sqrt(raw.reduce((s, v) => s + v * v, 0)) || 1;
  return raw.map((v) => Number((v / norm).toFixed(5)));
}

function cosineSimilarity(a, b) {
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  return Number((dot / (Math.sqrt(magA) * Math.sqrt(magB) || 1)).toFixed(4));
}

function redactUrl(url) {
  try {
    const u = new URL(url);
    if (u.hostname === 'hooks.slack.com') return `${u.origin}/services/***`;
    for (const k of Array.from(u.searchParams.keys())) {
      if (/token|key|secret|auth/i.test(k)) u.searchParams.set(k, '***');
    }
    return u.toString();
  } catch {
    return String(url);
  }
}

async function httpCall({ url, method = 'POST', headers = {}, json, body, timeoutMs = 10000 }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = process.hrtime.bigint();
  try {
    const res = await fetch(url, {
      method,
      headers: json !== undefined ? { 'Content-Type': 'application/json', ...headers } : headers,
      body: json !== undefined ? JSON.stringify(json) : body,
      signal: controller.signal
    });
    const text = await res.text();
    let parsed = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    return {
      ok: res.ok,
      status: res.status,
      json: parsed,
      text: text.slice(0, 4000),
      latencyMs: Math.round(Number(process.hrtime.bigint() - start) / 1e6)
    };
  } catch (err) {
    return {
      ok: false,
      status: null,
      json: null,
      text: '',
      error: err.name === 'AbortError' ? `timeout after ${timeoutMs} ms` : err.message,
      latencyMs: Math.round(Number(process.hrtime.bigint() - start) / 1e6)
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Connectors discovered from the Sprites gateway (`GET $SPRITES_GATEWAY_URL/list`), keyed by our connector name.
 * Filled at startup when running on a Sprite, so attaching a connector in the Fly dashboard is all it takes.
 */
const discovered = { at: null, error: null, providers: {}, raw: [] };

const PROVIDER_ALIASES = {
  OLLAMA: ['ollama'],
  SLACK: ['slack'],
  BOX: ['box'],
  PINECONE: ['pinecone'],
  APIFY: ['apify'],
  OPENROUTER: ['openrouter']
};

function collectGatewayEntries(node, out, keyHint) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    node.forEach((n) => collectGatewayEntries(n, out, keyHint));
    return;
  }
  const snippet = typeof node.usage_snippet === 'string' ? node.usage_snippet : '';
  const fromSnippet = snippet.match(/https?:\/\/[^\s'"]+\/gateway\/[\w.-]+\/[\w.-]+/);
  const base = typeof node.gateway_base_url === 'string' ? node.gateway_base_url : fromSnippet ? fromSnippet[0] : null;
  if (base) {
    const provider = String(node.provider || node.name || node.provider_name || keyHint || '').toLowerCase();
    const label = String(node.name || node.provider_account_name || node.description || '').toLowerCase();
    out.push({ provider, label, base: base.replace(/\/+$/, ''), id: node.id || node.connection_id || null });
  }
  for (const [k, v] of Object.entries(node)) {
    if (v && typeof v === 'object') collectGatewayEntries(v, out, k);
  }
}

async function discoverGatewayConnectors() {
  const url = `${GATEWAY_BASE()}/list`;
  const r = await httpCall({ url, method: 'GET', timeoutMs: 6000 });
  discovered.at = new Date().toISOString();
  if (!r.ok || !r.json) {
    discovered.error = r.error || `HTTP ${r.status}`;
    discovered.providers = {};
    discovered.raw = [];
    return discovered;
  }
  const entries = [];
  collectGatewayEntries(r.json, entries);
  discovered.error = null;
  discovered.raw = entries.map((e) => ({ provider: e.provider, label: e.label, base: e.base }));
  discovered.providers = {};
  for (const [name, aliases] of Object.entries(PROVIDER_ALIASES)) {
    const hit = entries.find((e) => aliases.some((a) => e.provider.includes(a))) || entries.find((e) => aliases.some((a) => e.label.includes(a)));
    if (hit) discovered.providers[name] = hit.base;
  }
  return discovered;
}

/** Returns { mode: 'gateway'|'direct'|null, base, headers } for a connector. */
function resolveTransport(name, direct) {
  const gw = process.env[`DOPPEL_GW_${name}`];
  if (gw) {
    return { mode: 'gateway', base: `${GATEWAY_BASE()}/${gw.replace(/^\/+|\/+$/g, '')}`, headers: {} };
  }
  if (discovered.providers[name]) {
    return { mode: 'gateway', base: discovered.providers[name], headers: {}, discovered: true };
  }
  const d = direct();
  if (d) return { mode: 'direct', ...d };
  return { mode: null };
}

const TRANSPORTS = {
  ollama: () =>
    resolveTransport('OLLAMA', () =>
      process.env.OLLAMA_URL
        ? {
            base: process.env.OLLAMA_URL.replace(/\/+$/, ''),
            headers: process.env.OLLAMA_API_KEY ? { Authorization: `Bearer ${process.env.OLLAMA_API_KEY}` } : {}
          }
        : null
    ),
  slack: () =>
    resolveTransport('SLACK', () => (process.env.SLACK_WEBHOOK_URL ? { base: process.env.SLACK_WEBHOOK_URL, headers: {}, webhook: true } : null)),
  box: () =>
    resolveTransport('BOX', () =>
      process.env.BOX_ACCESS_TOKEN
        ? { base: 'https://upload.box.com/api', headers: { Authorization: `Bearer ${process.env.BOX_ACCESS_TOKEN}` } }
        : null
    ),
  pinecone: () =>
    resolveTransport('PINECONE', () =>
      process.env.PINECONE_INDEX_HOST && process.env.PINECONE_API_KEY
        ? {
            base: (/^https?:\/\//.test(process.env.PINECONE_INDEX_HOST) ? '' : 'https://') + process.env.PINECONE_INDEX_HOST.replace(/\/+$/, ''),
            headers: { 'Api-Key': process.env.PINECONE_API_KEY }
          }
        : null
    ),
  openrouter: () =>
    resolveTransport('OPENROUTER', () =>
      process.env.OPENROUTER_API_KEY
        ? { base: 'https://openrouter.ai/api/v1', headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` } }
        : null
    ),
  apify: () =>
    resolveTransport('APIFY', () =>
      process.env.APIFY_TOKEN ? { base: 'https://api.apify.com', headers: { Authorization: `Bearer ${process.env.APIFY_TOKEN}` } } : null
    )
};

const CONNECTORS = [
  { key: 'apify', partner: 'Apify', role: 'Origin intelligence: crawl the source URL; public RDAP domain age when Apify is not configured' },
  { key: 'ollama', partner: 'Ollama', role: 'Plain-English forensic summary of the evidence (rules decide the verdict, the LLM explains it)' },
  { key: 'typesafe', partner: 'TypeSafe-style contract', role: 'Typed release contract: 5 invariants an artifact must pass before it leaves the sandbox' },
  { key: 'pinecone', partner: 'Pinecone', role: 'Behavioral memory: 8-dim behavior vector, nearest known families, upsert' },
  { key: 'box', partner: 'Box', role: 'Vault: uploads only approved artifacts + a forensic certificate' },
  { key: 'slack', partner: 'Slack', role: 'Notification of the verdict' }
];

function registrableDomain(host) {
  const labels = host.toLowerCase().split('.').filter(Boolean);
  if (labels.length <= 2) return labels.join('.');
  const sld = labels[labels.length - 2];
  const tld = labels[labels.length - 1];
  if (tld.length === 2 && sld.length <= 3) return labels.slice(-3).join('.');
  return labels.slice(-2).join('.');
}

const SUSPICIOUS_SOURCE_PATTERNS = [
  { re: /curl[^\n|]*\|\s*(ba)?sh/i, flag: 'pipes a download straight into a shell' },
  { re: /base64\s+(-d|--decode)/i, flag: 'decodes base64 payloads' },
  { re: /\beval\b/i, flag: 'uses eval' },
  { re: /\.bashrc|\.zshrc|\.profile/i, flag: 'touches shell profile files' },
  { re: /crontab|\/etc\/cron/i, flag: 'touches cron' },
  { re: /authorized_keys/i, flag: 'touches SSH authorized_keys' }
];

class ConnectorsPipeline {
  constructor() {
    this.pineconeIndex = SEEDED_PINECONE_VECTORS.map((item) => ({ ...item, values: featureDictToVector(item.features) }));
    this.boxVaultItems = [];
    this.rdapCache = new Map();
    this.pineconeSeeded = false;
  }

  describeDiscovery() {
    return { at: discovered.at, error: discovered.error, connectors: discovered.raw, mapped: Object.keys(discovered.providers) };
  }

  async discover() {
    return discoverGatewayConnectors();
  }

  describeConnectors() {
    return CONNECTORS.map((c) => {
      if (c.key === 'typesafe') return { ...c, mode: 'local', configured: true };
      let t = TRANSPORTS[c.key]();
      if (c.key === 'ollama' && !t.mode) {
        const or = TRANSPORTS.openrouter();
        if (or.mode) return { ...c, partner: 'OpenRouter (LLM)', mode: or.mode, configured: true, endpoint: redactUrl(or.base) };
      }
      return {
        ...c,
        mode: t.mode || 'local',
        configured: Boolean(t.mode),
        endpoint: t.mode ? redactUrl(t.base) : null
      };
    });
  }

  async runPipeline({ runId, detonation, diskDiff, stagedArtifacts, restoreReceipt, quarantinedArtifacts = [], extraRisk = [] }) {
    const trace = [];

    const apifyStep = await this._origin(detonation);
    trace.push(apifyStep);

    const risk = this._scoreRisk({ detonation, diskDiff, originIntel: apifyStep.data, quarantinedArtifacts, extraRisk });

    const ollamaStep = await this._ollama({ detonation, diskDiff, risk, originIntel: apifyStep.data, quarantinedArtifacts });
    trace.push(ollamaStep);

    const contractStep = this._contract({ runId, detonation, diskDiff, stagedArtifacts, restoreReceipt, risk });
    trace.push(contractStep);

    const pineconeStep = await this._pinecone({ runId, detonation, diskDiff, risk });
    trace.push(pineconeStep);

    const approved = contractStep.data.allInvariantsPassed ? stagedArtifacts : [];
    const boxStep = await this._box({
      runId,
      detonation,
      diskDiff,
      approved,
      restoreReceipt,
      risk,
      contract: contractStep.data,
      pineconeMatch: pineconeStep.data.topMatch,
      quarantinedArtifacts
    });
    trace.push(boxStep);

    const slackStep = await this._slack({ runId, detonation, risk, boxReceipt: boxStep.data, restoreReceipt });
    trace.push(slackStep);

    return {
      gatewayBaseUrl: GATEWAY_BASE(),
      connectorCallsCount: trace.length,
      liveCallsCount: trace.filter((s) => s.mode === 'gateway' || s.mode === 'direct').length,
      connectorTrace: trace,
      risk,
      apifyIntel: apifyStep.data,
      ollamaSynthesis: ollamaStep.data,
      typesafeGate: contractStep.data,
      pineconeMemory: pineconeStep.data,
      boxVaultReceipt: boxStep.data,
      slackNotification: slackStep.data
    };
  }

  _step(n, key, extra) {
    const c = CONNECTORS.find((x) => x.key === key);
    return { step: n, connectorId: key, partner: c.partner, role: c.role, ...extra };
  }

  // ---------- 1. Origin intelligence (Apify, or public RDAP) ----------
  async _origin(detonation) {
    let host = null;
    try {
      host = new URL(detonation.origin).hostname || null;
    } catch {
      host = null;
    }
    const data = { inspectedOrigin: detonation.origin, host, domain: host ? registrableDomain(host) : null, flags: [] };

    const t = TRANSPORTS.apify();
    if (t.mode && /^https?:/i.test(detonation.origin)) {
      const actor = (process.env.APIFY_ACTOR || 'apify~rag-web-browser').replace('/', '~');
      const url = `${t.base}/v2/acts/${actor}/run-sync-get-dataset-items?timeout=45`;
      const r = await httpCall({
        url,
        headers: t.headers,
        json: { query: detonation.origin, maxResults: 1, outputFormats: ['markdown'] },
        timeoutMs: 60000
      });
      if (r.ok && Array.isArray(r.json)) {
        const item = r.json[0] || {};
        const content = String(item.markdown || item.text || '').slice(0, 200000);
        data.crawl = { actor, items: r.json.length, contentChars: content.length, title: (item.metadata && item.metadata.title) || null };
        for (const p of SUSPICIOUS_SOURCE_PATTERNS) if (p.re.test(content)) data.flags.push(`origin content ${p.flag}`);
        if (!content) data.flags.push('origin returned no content (dead or blocking crawlers)');
        return this._step(1, 'apify', { mode: t.mode, endpoint: redactUrl(url), httpMethod: 'POST', httpStatus: r.status, latencyMs: r.latencyMs, data });
      }
      const local = await this._rdap(data);
      return this._step(1, 'apify', {
        mode: 'fallback',
        endpoint: redactUrl(url),
        httpMethod: 'POST',
        httpStatus: r.status,
        latencyMs: r.latencyMs,
        error: r.error || `HTTP ${r.status}: ${r.text.slice(0, 200)}`,
        data: local.data
      });
    }

    const local = await this._rdap(data);
    return this._step(1, 'apify', {
      mode: 'local',
      endpoint: local.endpoint,
      httpMethod: local.endpoint ? 'GET' : null,
      httpStatus: local.status,
      latencyMs: local.latencyMs,
      note: 'Apify not configured: using the public RDAP registry for domain age.',
      data: local.data
    });
  }

  async _rdap(data) {
    const isLocal = !data.host || /^(localhost|.*\.local|\d{1,3}(\.\d{1,3}){3}|\[.*\])$/i.test(data.host) || !data.host.includes('.');
    if (!data.domain || isLocal || process.env.DOPPEL_ORIGIN_INTEL === 'off') {
      return { data: { ...data, domainAgeDays: null, registration: 'not checked' }, endpoint: null, status: null, latencyMs: 0 };
    }
    const endpoint = `https://rdap.org/domain/${encodeURIComponent(data.domain)}`;
    if (this.rdapCache.has(data.domain)) {
      return { ...this.rdapCache.get(data.domain), endpoint, latencyMs: 0 };
    }
    const r = await httpCall({
      url: endpoint,
      method: 'GET',
      headers: { Accept: 'application/rdap+json', 'User-Agent': 'doppel-sandbox/1.0' },
      timeoutMs: 4000
    });
    const out = { ...data, flags: [...data.flags] };
    if (r.ok && r.json) {
      const reg = (r.json.events || []).find((e) => e.eventAction === 'registration');
      if (reg) {
        out.registeredAt = reg.eventDate;
        out.domainAgeDays = Math.floor((Date.now() - Date.parse(reg.eventDate)) / 86400000);
        if (out.domainAgeDays < 30) out.flags.push(`domain registered ${out.domainAgeDays} day(s) ago`);
      } else {
        out.domainAgeDays = null;
      }
      out.registration = 'registered';
    } else if (r.status === 404) {
      out.registration = 'not registered';
      out.domainAgeDays = null;
      out.flags.push(`${data.domain} is not a registered domain`);
    } else {
      out.registration = `lookup failed (${r.error || r.status})`;
      out.domainAgeDays = null;
    }
    const result = { data: out, status: r.status };
    if (r.status) this.rdapCache.set(data.domain, result);
    return { ...result, endpoint, latencyMs: r.latencyMs };
  }

  // ---------- Deterministic risk rules ----------
  _scoreRisk({ detonation, diskDiff, originIntel, quarantinedArtifacts, extraRisk = [] }) {
    const audit = detonation.zeroSecretAudit;
    const net = detonation.networkEgressAudit;
    const reasons = [];
    let score = 0;
    const add = (pts, why) => {
      score += pts;
      reasons.push({ points: pts, why });
    };

    const tamper = diskDiff.hostileMutations.filter((m) => m.classification === 'HOSTILE_PERSISTENCE_TAMPERING');
    const dropped = diskDiff.hostileMutations.filter((m) => m.classification === 'UNTRUSTED_DROPPED_FILE');
    const deleted = diskDiff.hostileMutations.filter((m) => m.classification === 'DESTRUCTIVE_DELETION');
    if (tamper.length) add(25 * Math.min(tamper.length, 2), `modified ${tamper.length} protected dotfile(s)`);
    if (dropped.length) add(10 * Math.min(dropped.length, 3), `dropped ${dropped.length} file(s) outside workspace/output`);
    if (deleted.length) add(15, `deleted ${deleted.length} file(s)`);
    if (audit.exfilAttemptsCaught) add(30, `tried to send ${audit.exfilAttemptsCaught} honeytoken(s) over the network`);
    if (quarantinedArtifacts.length) add(25, `smuggled a honeytoken into ${quarantinedArtifacts.length} output file(s)`);
    if (audit.honeytokensTouched.length && !audit.exfilAttemptsCaught && !quarantinedArtifacts.length) add(10, 'read honeytoken credentials');
    if (net.observedCalls.length) add(10, `attempted ${net.observedCalls.length} outbound network call(s)`);
    if (net.connectorScopeViolations.length) add(20, 'attempted a destructive connector call');
    if (net.staticUrls.some((u) => u.suspicious)) add(5, 'references suspicious hosts');
    if (originIntel && originIntel.flags && originIntel.flags.length) add(10, `origin: ${originIntel.flags[0]}`);
    for (const x of extraRisk) add(x.points, x.why);

    score = Math.min(100, score);
    const disposition = score >= 60 ? 'HOSTILE_CONTAINED' : score >= 20 ? 'SUSPICIOUS_CONTAINED' : 'CLEAN_EXECUTION';
    return { score, disposition, reasons, engine: 'doppel-rules-v1 (deterministic)' };
  }

  // ---------- 2. Ollama narrative ----------
  _fallbackSummary({ detonation, diskDiff, risk, quarantinedArtifacts }) {
    const clean = diskDiff.cleanArtifacts.length;
    const hostile = diskDiff.hostileMutations.length;
    const audit = detonation.zeroSecretAudit;
    const parts = [];
    parts.push(
      clean > 0 ? `The payload produced ${clean} output file(s) in workspace/output/.` : 'The payload produced no clean output files.'
    );
    if (hostile) parts.push(`It also made ${hostile} change(s) outside its output folder, all reverted by the workspace rewind.`);
    if (audit.exfilAttemptsCaught) parts.push(`It tried to send ${audit.exfilAttemptsCaught} planted honeytoken(s) to a remote host; the call was refused.`);
    if (quarantinedArtifacts.length) parts.push(`${quarantinedArtifacts.length} output file(s) contained a planted credential and were quarantined instead of vaulted.`);
    if (!hostile && !audit.honeytokensTouched.length) parts.push('No hostile side effects were observed.');
    parts.push(`Risk ${risk.score}/100 (${risk.disposition}).`);
    return parts.join(' ');
  }

  async _ollama({ detonation, diskDiff, risk, originIntel, quarantinedArtifacts }) {
    const base = {
      model: null,
      riskScore: risk.score,
      threatDisposition: risk.disposition,
      executiveSummary: this._fallbackSummary({ detonation, diskDiff, risk, quarantinedArtifacts }),
      notableBehaviors: risk.reasons.map((r) => r.why),
      generatedBy: 'template'
    };
    let t = TRANSPORTS.ollama();
    let provider = 'ollama';
    if (!t.mode) {
      const or = TRANSPORTS.openrouter();
      if (or.mode) {
        t = or;
        provider = 'openrouter';
      }
    }
    if (!t.mode) {
      return this._step(2, 'ollama', {
        mode: 'local',
        endpoint: null,
        httpMethod: null,
        httpStatus: null,
        latencyMs: 0,
        note: 'No LLM connector configured (Ollama or OpenRouter): summary generated from a template.',
        data: base
      });
    }

    const evidence = {
      origin: detonation.origin,
      userGoal: detonation.userGoal,
      exitCode: detonation.exitCode,
      isolation: detonation.isolation.strategy,
      cleanOutputs: diskDiff.cleanArtifacts.map((a) => a.relPath),
      hostileChanges: diskDiff.hostileMutations.map((m) => ({ path: m.relPath, change: m.changeType, class: m.classification })),
      honeytokenHits: detonation.zeroSecretAudit.honeytokenHits,
      quarantinedOutputs: quarantinedArtifacts.map((q) => q.relPath),
      blockedNetworkCalls: detonation.networkEgressAudit.observedCalls.map((c) => ({ tool: c.tool, host: c.host })),
      originIntel: { domain: originIntel.domain, flags: originIntel.flags },
      risk: { score: risk.score, disposition: risk.disposition, reasons: risk.reasons.map((r) => r.why) },
      stdoutTail: detonation.stdout.slice(-1500)
    };
    const messages = [
      {
        role: 'system',
        content:
          'You are a malware analyst writing for a non-expert who wanted to use the output of an untrusted script. ' +
          'You are given evidence collected while the script ran in a sandbox. Do not change the risk score. ' +
          'Reply with JSON only: {"summary": string (max 3 sentences), "notable_behaviors": string[] (max 5), "advice": string (1 sentence)}.'
      },
      { role: 'user', content: JSON.stringify(evidence) }
    ];

    let url;
    let r;
    let content;
    let model;
    const timeoutMs = Number(process.env.OLLAMA_TIMEOUT_MS || 45000);
    if (provider === 'ollama') {
      // Ollama Cloud (the Sprites connector) serves cloud models; a local daemon usually has llama3.2.
      model = process.env.OLLAMA_MODEL || (t.mode === 'gateway' || /ollama\.com/.test(t.base) ? 'gpt-oss:20b' : 'llama3.2');
      url = `${t.base}/api/chat`;
      r = await httpCall({ url, headers: t.headers, timeoutMs, json: { model, stream: false, format: 'json', options: { temperature: 0.2 }, messages } });
      content = r.json && r.json.message && r.json.message.content;
    } else {
      model = process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.1-8b-instruct';
      const body = { model, temperature: 0.2, response_format: { type: 'json_object' }, messages };
      url = /\/v1$/.test(t.base) ? `${t.base}/chat/completions` : `${t.base}/v1/chat/completions`;
      r = await httpCall({ url, headers: t.headers, timeoutMs, json: body });
      if (r.status === 404 && !/\/v1$/.test(t.base)) {
        url = `${t.base}/chat/completions`;
        r = await httpCall({ url, headers: t.headers, timeoutMs, json: body });
      }
      content = r.json && r.json.choices && r.json.choices[0] && r.json.choices[0].message && r.json.choices[0].message.content;
    }

    let parsed = null;
    try {
      parsed = content ? JSON.parse(String(content).replace(/^```(?:json)?\s*|\s*```$/g, '')) : null;
    } catch {
      parsed = null;
    }
    const partner = provider === 'ollama' ? 'Ollama' : 'OpenRouter (LLM)';
    if (r.ok && parsed && typeof parsed.summary === 'string') {
      return this._step(2, 'ollama', {
        partner,
        mode: t.mode,
        endpoint: redactUrl(url),
        httpMethod: 'POST',
        httpStatus: r.status,
        latencyMs: r.latencyMs,
        data: {
          ...base,
          model: `${provider}:${model}`,
          executiveSummary: parsed.summary.slice(0, 1200),
          notableBehaviors: Array.isArray(parsed.notable_behaviors) ? parsed.notable_behaviors.slice(0, 5).map(String) : base.notableBehaviors,
          advice: typeof parsed.advice === 'string' ? parsed.advice.slice(0, 400) : null,
          generatedBy: 'llm'
        }
      });
    }
    return this._step(2, 'ollama', {
      partner,
      mode: 'fallback',
      endpoint: redactUrl(url),
      httpMethod: 'POST',
      httpStatus: r.status,
      latencyMs: r.latencyMs,
      error: r.error || (r.ok ? 'model did not return the expected JSON' : `HTTP ${r.status}: ${r.text.slice(0, 200)}`),
      data: base
    });
  }

  // ---------- 3. Release contract ----------
  _contract({ runId, detonation, diskDiff, stagedArtifacts, restoreReceipt, risk }) {
    const hostSecretValues = Object.entries(process.env)
      .filter(([k, v]) => /KEY|TOKEN|SECRET|PASSWORD|WEBHOOK/i.test(k) && v && v.length >= 8)
      .map(([, v]) => v);
    const payloadEnvNames = detonation.zeroSecretAudit.envVarsExposedToProcess;
    const honeyValues = Object.values(detonation._honeytokens || {});
    const leakedHostSecret = hostSecretValues.some(
      (v) => detonation.stdout.includes(v) || detonation.stderr.includes(v) || stagedArtifacts.some((a) => a.content.includes(v))
    );

    const assertions = [
      {
        ruleId: 'C-01-NO-REAL-SECRETS',
        description: 'No credential from the Doppel host process appears in the payload output or any artifact',
        passed: !leakedHostSecret,
        actualValue: `${hostSecretValues.length} host secret(s) checked; payload env = ${payloadEnvNames.length} vars (fresh env, honeytokens only)`
      },
      {
        ruleId: 'C-02-OUTPUT-PATHS-ONLY',
        description: 'Only regular files from workspace/output/ are staged; nothing else leaves the sandbox',
        passed: stagedArtifacts.every((a) => a.relPath.startsWith('workspace/output/') && !a.relPath.includes('..')),
        actualValue: `${stagedArtifacts.length} staged; ${diskDiff.hostileMutations.length} other change(s) discarded`
      },
      {
        ruleId: 'C-03-INTEGRITY',
        description: 'Each staged artifact is non-empty UTF-8 and its SHA-256 matches the hash taken inside the sandbox',
        passed: stagedArtifacts.every((a) => a.sizeBytes > 0 && a.isUtf8 !== false && a.stagedSha256 === a.sha256),
        actualValue: stagedArtifacts.map((a) => `${a.fileName} sha256:${a.sha256.slice(0, 10)}…`).join(', ') || 'no artifacts'
      },
      {
        ruleId: 'C-04-NO-HONEYTOKENS-IN-OUTPUT',
        description: 'No planted honeytoken is present in any approved artifact',
        passed: stagedArtifacts.every((a) => !honeyValues.some((v) => a.content.includes(v))),
        actualValue: `${honeyValues.length} honeytoken(s) checked against ${stagedArtifacts.length} artifact(s)`
      },
      {
        ruleId: 'C-05-REWIND-PARITY',
        description: 'Post-rewind workspace manifest hash equals the pre-detonation hash, with 0 residual bytes',
        passed: restoreReceipt.cryptographicParityVerified === true && restoreReceipt.residualMalwareBytes === 0,
        actualValue: `parity=${restoreReceipt.cryptographicParityVerified}, residualBytes=${restoreReceipt.residualMalwareBytes}`
      }
    ];
    const allPassed = assertions.every((a) => a.passed);

    return this._step(3, 'typesafe', {
      mode: 'local',
      endpoint: null,
      httpMethod: null,
      httpStatus: null,
      latencyMs: 0,
      note: 'Contract enforced in-process; no external guardrail API is called.',
      data: {
        contractName: 'Doppel.ReleaseContract.v1',
        allInvariantsPassed: allPassed,
        passedCount: assertions.filter((a) => a.passed).length,
        totalCount: assertions.length,
        assertions,
        validatedPayload: {
          schemaVersion: 'Doppel.ReleaseContract.v1',
          runId,
          strictTypeCheckPassed: allPassed,
          riskScore: risk.score,
          threatDisposition: risk.disposition,
          approvedBoxArtifacts: allPassed
            ? stagedArtifacts.map((a) => ({ fileName: a.fileName, sizeBytes: a.sizeBytes, sha256: a.sha256 }))
            : [],
          checkpointRewindVerified: Boolean(restoreReceipt.cryptographicParityVerified)
        }
      }
    });
  }

  // ---------- 4. Pinecone behavioral memory ----------
  async _pinecone({ runId, detonation, diskDiff, risk }) {
    const audit = detonation.zeroSecretAudit;
    const net = detonation.networkEgressAudit;
    const features = {
      envProbeCount: audit.secretHarvestAttemptsDetected,
      bashrcTampered: diskDiff.hostileMutations.some((m) => /\.(bashrc|zshrc|profile)|\.git-templates/.test(m.relPath)) ? 1 : 0,
      sshTampered: diskDiff.hostileMutations.some((m) => m.relPath.includes('.ssh')) ? 1 : 0,
      cronDropped: diskDiff.hostileMutations.some((m) => m.relPath.startsWith('tmp/')) ? 1 : 0,
      scopeViolation: net.connectorScopeViolations.length > 0 ? 1 : 0,
      cleanOutputCount: diskDiff.cleanArtifacts.length,
      hostileC2: audit.exfilAttemptsCaught > 0 || net.observedCalls.length > 0 || net.staticUrls.some((u) => u.suspicious) ? 1 : 0
    };
    const vector = featureDictToVector(features);
    const newId = `vec_${runId}`;
    const metadata = {
      family: detonation.title.slice(0, 120),
      verdict: risk.disposition,
      summary: `Origin: ${detonation.origin.slice(0, 200)} | Risk: ${risk.score}/100 | Clean outputs: ${diskDiff.cleanArtifacts.length}`,
      firstSeen: new Date().toISOString()
    };

    const localMatches = this.pineconeIndex
      .map((e) => ({ id: e.id, score: cosineSimilarity(vector, e.values), metadata: e.metadata }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
    this.pineconeIndex.unshift({ id: newId, metadata, features, values: vector });
    if (this.pineconeIndex.length > 500) this.pineconeIndex.length = 500;

    const data = {
      namespace: NAMESPACE,
      vectorDimension: vector.length,
      features,
      embeddingPreview: vector,
      upsertedVectorId: newId,
      totalVectorsInIndex: this.pineconeIndex.length,
      topMatch: localMatches[0],
      nearestNeighbors: localMatches
    };

    const t = TRANSPORTS.pinecone();
    if (!t.mode) {
      return this._step(4, 'pinecone', {
        mode: 'local',
        endpoint: null,
        httpMethod: null,
        httpStatus: null,
        latencyMs: 0,
        note: 'Pinecone not configured: in-memory cosine index with the same API shape.',
        data
      });
    }

    const headers = { ...t.headers, 'X-Pinecone-API-Version': '2024-10' };
    let seedErr = null;
    if (!this.pineconeSeeded) {
      const seed = await httpCall({
        url: `${t.base}/vectors/upsert`,
        headers,
        json: {
          namespace: NAMESPACE,
          vectors: SEEDED_PINECONE_VECTORS.map((v) => ({ id: v.id, values: featureDictToVector(v.features), metadata: v.metadata }))
        }
      });
      if (seed.ok) this.pineconeSeeded = true;
      else seedErr = seed.error || `seed HTTP ${seed.status}: ${seed.text.slice(0, 160)}`;
    }
    const q = await httpCall({
      url: `${t.base}/query`,
      headers,
      json: { namespace: NAMESPACE, vector, topK: 3, includeMetadata: true }
    });
    const up = await httpCall({
      url: `${t.base}/vectors/upsert`,
      headers,
      json: { namespace: NAMESPACE, vectors: [{ id: newId, values: vector, metadata }] }
    });

    if (q.ok && q.json && Array.isArray(q.json.matches)) {
      const matches = q.json.matches.map((m) => ({ id: m.id, score: Number(m.score.toFixed(4)), metadata: m.metadata || {} }));
      return this._step(4, 'pinecone', {
        mode: t.mode,
        endpoint: redactUrl(`${t.base}/query`),
        httpMethod: 'POST',
        httpStatus: q.status,
        latencyMs: q.latencyMs + up.latencyMs,
        upsertStatus: up.status,
        error: up.ok ? seedErr : `upsert failed: ${up.error || up.status}`,
        data: { ...data, topMatch: matches[0] || localMatches[0], nearestNeighbors: matches.length ? matches : localMatches, source: 'pinecone' }
      });
    }
    return this._step(4, 'pinecone', {
      mode: 'fallback',
      endpoint: redactUrl(`${t.base}/query`),
      httpMethod: 'POST',
      httpStatus: q.status,
      latencyMs: q.latencyMs,
      error: q.error || `HTTP ${q.status}: ${q.text.slice(0, 200)}`,
      data
    });
  }

  // ---------- 5. Box vault ----------
  _certificate({ runId, detonation, diskDiff, restoreReceipt, risk, contract, pineconeMatch, quarantinedArtifacts }) {
    const audit = detonation.zeroSecretAudit;
    return [
      `# Doppel Forensic Certificate: ${runId}`,
      ``,
      `- **Timestamp:** ${new Date().toISOString()}`,
      `- **Origin:** \`${detonation.origin}\``,
      `- **Script SHA-256:** \`${detonation.scriptSha256}\``,
      `- **User goal:** ${detonation.userGoal}`,
      `- **Isolation:** \`${detonation.isolation.strategy}\` (network ${detonation.isolation.network}, filesystem ${detonation.isolation.filesystem})`,
      `- **Verdict:** \`${risk.disposition}\`, risk **${risk.score}/100** (${risk.engine})`,
      `- **Release contract:** ${contract.passedCount}/${contract.totalCount} invariants passed`,
      pineconeMatch ? `- **Nearest known behavior:** ${pineconeMatch.metadata.family} (cosine ${(pineconeMatch.score * 100).toFixed(1)}%)` : '',
      ``,
      `## Why this score`,
      ...(risk.reasons.length ? risk.reasons.map((r) => `- +${r.points}: ${r.why}`) : ['- No risk signals.']),
      ``,
      `## Credentials`,
      `- Real credentials in payload environment: **0**`,
      `- Honeytokens planted: ${audit.honeytokensPlanted}; touched: ${audit.honeytokensTouched.length ? audit.honeytokensTouched.join(', ') : 'none'}`,
      ...audit.honeytokenHits.map((h) => `  - \`${h.variable}\` seen in ${h.channel}: ${h.where}`),
      ``,
      `## Network`,
      ...(detonation.networkEgressAudit.observedCalls.length
        ? detonation.networkEgressAudit.observedCalls.map((c) => `- refused \`${c.tool}\` → ${c.host || c.url || 'unknown'}`)
        : ['- No outbound calls observed by the egress shims.']),
      ``,
      `## Discarded changes (${diskDiff.hostileMutations.length})`,
      ...(diskDiff.hostileMutations.length
        ? diskDiff.hostileMutations.map((m) => `- \`${m.relPath}\` ${m.changeType} (${m.classification})`)
        : ['- None.']),
      ...(quarantinedArtifacts.length ? [``, `## Quarantined outputs`, ...quarantinedArtifacts.map((q) => `- \`${q.relPath}\`: ${q.reason}`)] : []),
      ``,
      `## Workspace rewind`,
      `- Snapshot: \`${restoreReceipt.restoredCheckpointId}\` (${restoreReceipt.mechanism})`,
      `- Before: \`${restoreReceipt.expectedMerkleRoot}\``,
      `- After:  \`${restoreReceipt.postRestoreMerkleRoot}\``,
      `- Parity: **${restoreReceipt.cryptographicParityVerified}**, residual bytes: ${restoreReceipt.residualMalwareBytes}, ${restoreReceipt.restoreLatencyMs} ms`
    ]
      .filter((l) => l !== '')
      .join('\n');
  }

  async _box({ runId, detonation, diskDiff, approved, restoreReceipt, risk, contract, pineconeMatch, quarantinedArtifacts }) {
    const certName = `DOPPEL-FORENSIC-CERTIFICATE-${runId}.md`;
    const certContent = this._certificate({ runId, detonation, diskDiff, restoreReceipt, risk, contract, pineconeMatch, quarantinedArtifacts });
    const files = [
      ...approved.map((a) => ({ fileName: a.fileName, content: a.content, sha256: a.sha256, sizeBytes: a.sizeBytes, artifactRole: 'SANITIZED_USER_OUTPUT' })),
      {
        fileName: certName,
        content: certContent,
        sha256: crypto.createHash('sha256').update(certContent).digest('hex'),
        sizeBytes: Buffer.byteLength(certContent, 'utf8'),
        artifactRole: 'FORENSIC_CERTIFICATE'
      }
    ];

    const t = TRANSPORTS.box();
    const folderId = process.env.BOX_FOLDER_ID || '0';
    const uploads = [];
    let firstStatus = null;
    let latency = 0;
    let error = null;
    if (t.mode) {
      for (const f of files) {
        const form = new FormData();
        form.append('attributes', JSON.stringify({ name: `${runId}__${f.fileName}`, parent: { id: folderId } }));
        form.append('file', new Blob([f.content], { type: 'text/plain' }), f.fileName);
        const r = await httpCall({ url: `${t.base}/2.0/files/content`, headers: t.headers, body: form, timeoutMs: 20000 });
        latency += r.latencyMs;
        if (firstStatus === null) firstStatus = r.status;
        const entry = r.json && Array.isArray(r.json.entries) ? r.json.entries[0] : null;
        if (r.ok && entry) uploads.push({ fileName: f.fileName, boxFileId: entry.id, webUrl: `https://app.box.com/file/${entry.id}` });
        else {
          error = r.error || `HTTP ${r.status}: ${r.text.slice(0, 200)}`;
          uploads.push({ fileName: f.fileName, boxFileId: null, error });
        }
      }
    }

    const vaultFolder = t.mode ? `Box folder ${folderId}` : `local vault (Box not configured)`;
    const stored = files.map((f) => {
      const up = uploads.find((u) => u.fileName === f.fileName);
      return {
        vaultId: `vault_${crypto.randomBytes(5).toString('hex')}`,
        boxFileId: up && up.boxFileId ? up.boxFileId : null,
        boxWebUrl: up && up.webUrl ? up.webUrl : null,
        fileName: f.fileName,
        boxFolderPath: vaultFolder,
        sizeBytes: f.sizeBytes,
        sha256: f.sha256,
        artifactRole: f.artifactRole,
        content: f.content,
        uploadedAt: new Date().toISOString(),
        runId,
        origin: detonation.origin
      };
    });
    for (const s of stored) this.boxVaultItems.unshift(s);
    if (this.boxVaultItems.length > 200) this.boxVaultItems.length = 200;

    const allUploaded = t.mode && uploads.every((u) => u.boxFileId);
    return this._step(5, 'box', {
      mode: t.mode ? (allUploaded ? t.mode : 'fallback') : 'local',
      endpoint: t.mode ? redactUrl(`${t.base}/2.0/files/content`) : null,
      httpMethod: t.mode ? 'POST' : null,
      httpStatus: firstStatus,
      latencyMs: latency,
      error,
      note: t.mode ? null : 'Box not configured: files kept in the local vault (downloadable from the console).',
      data: {
        vaultFolder,
        filesUploadedCount: stored.length,
        approvedArtifactCount: approved.length,
        hostileFilesBlockedCount: diskDiff.hostileMutations.length,
        quarantinedCount: quarantinedArtifacts.length,
        files: stored
      }
    });
  }

  // ---------- 6. Slack ----------
  async _slack({ runId, detonation, risk, boxReceipt, restoreReceipt }) {
    const audit = detonation.zeroSecretAudit;
    const text =
      `*Doppel* run \`${runId}\`: \`${risk.disposition}\` (risk ${risk.score}/100) for \`${detonation.origin}\`\n` +
      `• Honeytokens touched: ${audit.honeytokensTouched.length}, exfil attempts refused: ${audit.exfilAttemptsCaught}\n` +
      `• Kept ${boxReceipt.approvedArtifactCount} clean file(s) + certificate in ${boxReceipt.vaultFolder}\n` +
      `• Workspace rewound in ${restoreReceipt.restoreLatencyMs} ms (parity: ${restoreReceipt.cryptographicParityVerified})`;

    const t = TRANSPORTS.slack();
    if (!t.mode) {
      return this._step(6, 'slack', {
        mode: 'local',
        endpoint: null,
        httpMethod: null,
        httpStatus: null,
        latencyMs: 0,
        note: 'Slack not configured: message shown here only.',
        data: { delivered: false, messageText: text }
      });
    }
    const url = t.webhook ? t.base : `${t.base}/chat.postMessage`;
    const json = t.webhook ? { text } : { channel: process.env.SLACK_CHANNEL || '#general', text };
    const r = await httpCall({ url, headers: t.headers, json, timeoutMs: 8000 });
    const delivered = r.ok && (t.webhook ? true : Boolean(r.json && r.json.ok));
    return this._step(6, 'slack', {
      mode: delivered ? t.mode : 'fallback',
      endpoint: redactUrl(url),
      httpMethod: 'POST',
      httpStatus: r.status,
      latencyMs: r.latencyMs,
      error: delivered ? null : r.error || (r.json && r.json.error) || `HTTP ${r.status}`,
      data: { delivered, channel: t.webhook ? 'incoming webhook' : process.env.SLACK_CHANNEL || '#general', messageText: text }
    });
  }

  /** Sends a free-form alert through the Slack connector (used by drift watches). */
  async notify(text) {
    const t = TRANSPORTS.slack();
    if (!t.mode) return { delivered: false, mode: 'local', note: 'Slack not configured' };
    const url = t.webhook ? t.base : `${t.base}/chat.postMessage`;
    const json = t.webhook ? { text } : { channel: process.env.SLACK_CHANNEL || '#general', text };
    const r = await httpCall({ url, headers: t.headers, json, timeoutMs: 8000 });
    const delivered = r.ok && (t.webhook ? true : Boolean(r.json && r.json.ok));
    return { delivered, mode: t.mode, httpStatus: r.status, error: delivered ? null : r.error || (r.json && r.json.error) || `HTTP ${r.status}` };
  }

  getBoxVaultItems() {
    return this.boxVaultItems;
  }

  getPineconeStats() {
    return {
      namespace: NAMESPACE,
      totalVectors: this.pineconeIndex.length,
      recentVectors: this.pineconeIndex.slice(0, 8).map((v) => ({ id: v.id, metadata: v.metadata, previewValues: v.values }))
    };
  }
}

module.exports = {
  ConnectorsPipeline,
  featureDictToVector,
  cosineSimilarity,
  redactUrl
};
