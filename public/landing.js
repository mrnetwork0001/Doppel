(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  const PRESET_ORDER = ['npm-postinstall-typosquat', 'hn-curl-bash-invoice-cli', 'black-friday-price-hawk-py', 'sketchy-tampermonkey-coupon-scraper'];
  let sampleIdx = 0;

  function modeChip(mode) {
    const cls = mode === 'gateway' || mode === 'direct' ? 'ok' : mode === 'fallback' ? 'warn' : '';
    const label = mode === 'gateway' ? 'live · gateway' : mode === 'direct' ? 'live · direct' : mode === 'fallback' ? 'fallback' : 'local';
    return `<span class="chip ${cls}">${esc(label)}</span>`;
  }

  function timecode(ms) {
    const total = Math.max(0, Math.round(ms));
    const m = String(Math.floor(total / 60000)).padStart(2, '0');
    const s = String(Math.floor((total % 60000) / 1000)).padStart(2, '0');
    const r = String(total % 1000).padStart(3, '0');
    return `⏱ ${m}:${s}.${r}`;
  }

  function renderRun(run) {
    if (!run) return;
    const audit = run.detonation.zeroSecretAudit;
    const risk = run.connectorsReport.risk;
    $('fig-run').textContent = run.runId;
    $('fig-iso').textContent = run.detonation.isolation.strategy;
    $('fig-title').textContent = run.detonation.title;
    $('fig-origin').textContent = run.detonation.origin;
    $('fig-h0').textContent = run.diskDiff.beforeMerkleRoot;
    $('fig-h1').textContent = run.diskDiff.afterMerkleRoot;
    $('fig-h2').textContent = run.restoreReceipt.postRestoreMerkleRoot;
    $('fig-h2').className = run.restoreReceipt.cryptographicParityVerified ? 'ok' : 'err';
    $('timecode').textContent = timecode(run.totalCycleMs);

    const events = [];
    for (const a of run.diskDiff.cleanArtifacts) events.push(['<span class="ok">✓</span>', `kept ${esc(a.relPath)}`]);
    for (const q of run.quarantinedArtifacts || []) events.push(['<span class="err">⚑</span>', `quarantined ${esc(q.relPath)}: ${esc(q.reason)}`]);
    const netHits = new Map();
    for (const h of audit.honeytokenHits.filter((x) => x.channel === 'network')) {
      netHits.set(h.where, (netHits.get(h.where) || 0) + 1);
    }
    for (const [where, n] of netHits) events.push(['<span class="accent">⚑</span>', `${n} honeytoken(s) caught leaving via ${esc(where)}`]);
    for (const c of run.detonation.networkEgressAudit.observedCalls) {
      if (![...netHits.keys()].some((w) => w.includes(c.host || '∅'))) events.push(['<span class="warn">↯</span>', `refused ${esc(c.tool)} → ${esc(c.host || c.url || '?')}`]);
    }
    for (const m of run.diskDiff.hostileMutations.filter((x) => !String(x.classification).startsWith('QUARANTINED'))) {
      events.push(['<span class="err">✕</span>', `discarded ${esc(m.relPath)} <span class="faint">(${esc(m.changeType.toLowerCase())})</span>`]);
    }
    events.push([
      '<span class="ok">↺</span>',
      `rewound in ${esc(run.restoreReceipt.restoreLatencyMs)} ms · parity ${run.restoreReceipt.cryptographicParityVerified ? '<span class="ok">verified</span>' : '<span class="err">FAILED</span>'} · ${esc(run.restoreReceipt.residualMalwareBytes)} residual bytes`
    ]);
    $('fig-events').innerHTML = events.slice(0, 8).map(([i, t]) => `<li>${i}<span>${t}</span></li>`).join('');
    $('fig-verdict').textContent = risk.disposition;
    $('fig-verdict').className = 'mono ' + (risk.score >= 60 ? 'err' : risk.score >= 20 ? 'warn' : 'ok');
    $('fig-score').textContent = risk.score;
  }

  // Live strip of the connectors attached to this Sprite (from the gateway's /list), marked by what the latest run used.
  const PROVIDER_NAMES = {
    slack_bot: 'Slack', slack: 'Slack', ollama: 'Ollama', gemini: 'Google Gemini', pinecone: 'Pinecone', box: 'Box',
    apify: 'Apify', typesafe: 'TypeSafeAI', openrouter: 'OpenRouter', github: 'GitHub', anthropic: 'Anthropic', openai: 'OpenAI'
  };
  const PROVIDER_ROLE = {
    slack_bot: 'verdict alerts', slack: 'verdict alerts', ollama: 'AI summary', gemini: 'AI summary', openrouter: 'AI summary',
    pinecone: 'behavior memory', box: 'clean-file vault', apify: 'origin crawl', typesafe: 'typed decisions'
  };
  function renderConnectorStrip(status) {
    const disc = status.runtime.gatewayDiscovery || {};
    const attached = (disc.connectors || []).map((c) => c.provider);
    const run = status.latestRun;
    const usedLive = new Set();
    if (run) {
      for (const s of run.connectorsReport.connectorTrace) {
        if (s.mode !== 'gateway' && s.mode !== 'direct') continue;
        const ep = String(s.endpoint || '');
        const m = ep.match(/\/gateway\/([\w-]+)\//);
        if (m) usedLive.add(m[1]);
      }
    }
    if (!attached.length) {
      $('conn-strip-title').textContent = 'Sprites connectors';
      $('conn-strip-meta').textContent = status.runtime.onSprite ? 'none attached yet' : 'shown when running on a Sprite';
      $('conn-chips').innerHTML = ['Apify', 'Google Gemini', 'Ollama', 'Pinecone', 'Box', 'Slack']
        .map((n) => `<span class="conn-chip"><span class="dot"></span><b>${esc(n)}</b><small>supported</small></span>`)
        .join('');
      return;
    }
    $('conn-strip-meta').textContent = `${attached.length} attached · ${usedLive.size} called live in the latest run · discovered from /v1/gateway/list`;
    $('conn-chips').innerHTML = Array.from(new Set(attached))
      .map((p) => {
        const live = usedLive.has(p);
        const state = live ? 'live' : 'attached';
        return `<span class="conn-chip ${state}" title="${esc(PROVIDER_ROLE[p] || '')}"><span class="dot"></span><b>${esc(PROVIDER_NAMES[p] || p)}</b><small>${live ? 'live' : 'attached'} · ${esc(PROVIDER_ROLE[p] || 'connector')}</small></span>`;
      })
      .join('');
  }

  function countUp(el, to) {
    const from = Number(el.dataset.v || 0);
    el.dataset.v = to;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || from === to) {
      el.textContent = to;
      return;
    }
    const start = performance.now();
    const isFloat = !Number.isInteger(to);
    const tick = (t) => {
      const p = Math.min(1, (t - start) / 900);
      const e = 1 - Math.pow(1 - p, 4);
      const v = from + (to - from) * e;
      el.textContent = isFloat ? v.toFixed(1) : Math.round(v);
      if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  function render(status) {
    const iso = status.runtime.isolation;
    $('proof-iso').textContent = `${iso.strategy} (network ${iso.network}, filesystem ${iso.filesystem})`;
    $('foot-runtime').textContent = status.runtime.onSprite
      ? `running on Sprite ${status.runtime.spriteName || ''}`
      : status.runtime.flyApp
        ? `running on Fly app ${status.runtime.flyApp}`
        : 'running locally';

    const s = status.stats;
    countUp($('s-runs'), s.runs);
    countUp($('s-wiped'), s.hostileMutationsWiped);
    countUp($('s-honey'), s.honeytokensTouched);
    countUp($('s-exfil'), s.exfilAttemptsRefused);
    countUp($('s-rewind'), s.avgRestoreMs);

    renderConnectorStrip(status);

    $('conn-rows').innerHTML = status.connectors
      .map(
        (c) => `<tr><td><strong>${esc(c.partner)}</strong><div class="faint mono" style="font-size:11.5px">${esc(c.key)}</div></td><td class="muted">${esc(c.role)}</td><td>${modeChip(c.mode)}</td></tr>`
      )
      .join('');

    renderRun(status.latestRun);
  }

  async function load() {
    try {
      const res = await fetch('/api/status');
      render(await res.json());
    } catch {
      $('fig-title').textContent = 'Could not reach the Doppel API.';
    }
  }

  $('btn-sample').addEventListener('click', async () => {
    const btn = $('btn-sample');
    btn.disabled = true;
    const id = PRESET_ORDER[sampleIdx++ % PRESET_ORDER.length];
    btn.textContent = 'Detonating…';
    try {
      const res = await fetch('/api/detonate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ presetId: id })
      });
      const run = await res.json();
      if (run.error) throw new Error(run.error);
      renderRun(run);
      load();
    } catch (e) {
      $('fig-title').textContent = `Run failed: ${e.message}`;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Detonate another';
    }
  });

  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.isIntersecting) {
          e.target.classList.add('in');
          io.unobserve(e.target);
        }
      }
    },
    { threshold: 0.12 }
  );
  document.querySelectorAll('.reveal').forEach((el) => io.observe(el));

  // Mobile drawer
  const nav = document.querySelector('.nav');
  const burger = $('burger');
  const closeNav = () => {
    nav.classList.remove('open');
    burger.setAttribute('aria-expanded', 'false');
  };
  burger.addEventListener('click', () => {
    const open = !nav.classList.contains('open');
    nav.classList.toggle('open', open);
    burger.setAttribute('aria-expanded', String(open));
  });
  document.querySelectorAll('#mnav a').forEach((a) => a.addEventListener('click', closeNav));
  $('mbackdrop').addEventListener('click', closeNav);
  $('mclose').addEventListener('click', closeNav);
  document.addEventListener('keydown', (e) => e.key === 'Escape' && closeNav());

  load();
})();
