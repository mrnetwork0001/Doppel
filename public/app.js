(() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const short = (h) => (h ? `${h.slice(0, 16)}…${h.slice(-6)}` : '—');
  const tone = (score) => (score >= 60 ? 'err' : score >= 20 ? 'warn' : 'ok');
  const ago = (iso) => {
    if (!iso) return 'never';
    const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
    if (s < 60) return `${s}s ago`;
    if (s < 3600) return `${Math.round(s / 60)}m ago`;
    if (s < 86400) return `${Math.round(s / 3600)}h ago`;
    return `${Math.round(s / 86400)}d ago`;
  };

  let presets = [];
  let activePreset = null;
  let status = null;
  let currentRun = null;
  let vaultFiles = [];

  const VIEWS = {
    report: { title: 'Run report', eyebrow: 'Console' },
    detonate: { title: 'Scripts & presets', eyebrow: 'Send in the double' },
    url: { title: 'curl … | doppel', eyebrow: 'Send in the double' },
    npm: { title: 'npm install gate', eyebrow: 'Send in the double' },
    watches: { title: 'Drift watch', eyebrow: 'Keep watch' },
    history: { title: 'History', eyebrow: 'Keep watch' },
    integrations: { title: 'CLI, agents & badges', eyebrow: 'Connect' }
  };

  // ---------- API ----------
  const token = () => $('input-token').value || sessionStorage.getItem('doppel-token') || '';
  async function api(method, url, body, retried = false) {
    const headers = { 'X-Doppel-Client': 'console' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token()) headers.Authorization = `Bearer ${token()}`;
    const res = await fetch(url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    const json = await res.json().catch(() => ({}));
    // Actions that run arbitrary code need the admin token: ask once, keep it for this browser session, retry.
    if (res.status === 403 && !retried) {
      const t = window.prompt('This action needs the Doppel admin token (kept for this browser session only):', '');
      if (t && t.trim()) {
        sessionStorage.setItem('doppel-token', t.trim());
        $('input-token').value = t.trim();
        return api(method, url, body, true);
      }
    }
    if (res.status === 403 && retried) sessionStorage.removeItem('doppel-token');
    if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
    return json;
  }

  // ---------- Sidebar: collapse, drawer, keyboard ----------
  const wideMq = matchMedia('(min-width: 1025px)');
  const phoneMq = matchMedia('(max-width: 900px)');
  function applyCollapse() {
    const user = localStorage.getItem('doppel.sidebar') === 'collapsed';
    const collapsed = !phoneMq.matches && (user || !wideMq.matches);
    document.body.classList.toggle('sb-collapsed', collapsed);
    const t = $('sb-toggle');
    t.setAttribute('aria-label', collapsed ? 'Expand the sidebar' : 'Collapse the sidebar');
    t.title = `${collapsed ? 'Expand' : 'Collapse'}  [`;
    t.querySelector('use').setAttribute('href', collapsed ? '#i-panel-open' : '#i-panel-close');
  }
  function toggleCollapse() {
    if (phoneMq.matches) return;
    const collapsed = document.body.classList.contains('sb-collapsed');
    if (!wideMq.matches && collapsed) return; // forced rail on narrow desktops
    localStorage.setItem('doppel.sidebar', collapsed ? 'open' : 'collapsed');
    applyCollapse();
  }
  function setDrawer(open) {
    document.body.classList.toggle('drawer-open', open);
    $('burger').classList.toggle('open', open);
    $('burger').setAttribute('aria-expanded', String(open));
  }
  $('sb-toggle').addEventListener('click', toggleCollapse);
  $('burger').addEventListener('click', () => setDrawer(!document.body.classList.contains('drawer-open')));
  $('backdrop').addEventListener('click', () => setDrawer(false));
  $('sb-close').addEventListener('click', () => setDrawer(false));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setDrawer(false);
    if (e.key !== '[' || e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target;
    if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
    toggleCollapse();
  });
  wideMq.addEventListener('change', applyCollapse);
  phoneMq.addEventListener('change', () => {
    setDrawer(false);
    applyCollapse();
  });
  applyCollapse();

  // ---------- Router ----------
  function currentView() {
    const v = (location.hash.match(/^#\/(\w+)/) || [])[1];
    return VIEWS[v] ? v : 'report';
  }
  function showView(v) {
    document.querySelectorAll('.view').forEach((s) => (s.hidden = s.dataset.view !== v));
    document.querySelectorAll('.sb-nav a[data-view]').forEach((a) => {
      if (a.dataset.view === v) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    $('view-title').textContent = VIEWS[v].title;
    $('view-eyebrow').innerHTML = `<span class="dot"></span>${esc(VIEWS[v].eyebrow)}`;
    $('report-actions').hidden = v !== 'report';
    document.title = `Doppel · ${VIEWS[v].title}`;
    setDrawer(false);
    window.scrollTo(0, 0);
    if (v === 'watches') loadWatches();
    if (v === 'history') renderHistoryTable();
    if (v === 'integrations') renderIntegrations();
  }
  function go(v, runId) {
    const q = runId ? `?run=${encodeURIComponent(runId)}` : location.search;
    history.pushState(null, '', `/app${q}#/${v}`);
    showView(v);
  }
  window.addEventListener('hashchange', () => showView(currentView()));
  window.addEventListener('popstate', () => showView(currentView()));

  // ---------- Helpers ----------
  function modeChip(mode) {
    const cls = mode === 'gateway' || mode === 'direct' ? 'ok' : mode === 'fallback' ? 'warn' : '';
    const label = mode === 'gateway' ? 'live · gateway' : mode === 'direct' ? 'live · direct' : mode === 'fallback' ? 'fallback' : 'local';
    return `<span class="chip ${cls}">${esc(label)}</span>`;
  }
  const li = (icon, text, sub) => `<li>${icon}<span>${text}${sub ? `<span class="sub">${sub}</span>` : ''}</span></li>`;
  const listOrEmpty = (items, empty) => (items.length ? items.join('') : `<li><span></span><span class="empty">${esc(empty)}</span></li>`);
  function busy(btn, on, label) {
    btn.disabled = on;
    if (on) {
      btn.dataset.label = btn.innerHTML;
      btn.innerHTML = `<span class="spin"></span> ${esc(label)}`;
    } else if (btn.dataset.label) btn.innerHTML = btn.dataset.label;
  }
  function showError(id, msg) {
    $(id).textContent = msg || '';
    $(id).hidden = !msg;
  }

  // ---------- Presets / custom ----------
  function renderPresets() {
    $('preset-list').innerHTML = presets
      .map(
        (p) => `<button type="button" class="preset ${activePreset && p.id === activePreset.id ? 'active' : ''}" data-id="${esc(p.id)}">
          <div class="cat"><span>${esc(p.category)}</span><span>${esc(p.scriptType)}</span></div>
          <div class="ttl">${esc(p.title)}</div>
        </button>`
      )
      .join('');
    $('preset-list').querySelectorAll('.preset').forEach((b) => b.addEventListener('click', () => selectPreset(b.dataset.id)));
  }
  function selectPreset(id) {
    activePreset = presets.find((p) => p.id === id) || null;
    if (!activePreset) return;
    $('input-origin').value = activePreset.sourceOrigin;
    $('input-goal').value = activePreset.userGoal;
    $('select-script-type').value = activePreset.scriptType;
    $('textarea-script').value = activePreset.code;
    renderPresets();
    updateCustomNotice();
  }
  function isCustom() {
    if (!activePreset) return true;
    return (
      $('textarea-script').value !== activePreset.code ||
      $('select-script-type').value !== activePreset.scriptType ||
      $('input-origin').value !== activePreset.sourceOrigin ||
      $('input-goal').value !== activePreset.userGoal
    );
  }
  function updateCustomNotice() {
    const custom = isCustom();
    const trusted = status && status.runtime.customScriptsAllowedForYou;
    $('custom-notice').hidden = !custom || trusted;
    $('trust-chip').textContent = custom ? 'custom run' : 'preset';
    $('trust-chip').className = `chip ${custom ? 'warn' : ''}`;
  }
  ['textarea-script', 'input-origin', 'input-goal', 'select-script-type'].forEach((id) => $(id).addEventListener('input', updateCustomNotice));

  async function afterRun(run) {
    renderRun(run);
    go('report', run.runId);
    await refreshStatus();
  }

  $('btn-detonate').addEventListener('click', async () => {
    const btn = $('btn-detonate');
    showError('run-error', '');
    busy(btn, true, 'Snapshot · detonate · rewind…');
    const custom = isCustom();
    const body = custom
      ? { customScript: $('textarea-script').value, scriptType: $('select-script-type').value, targetOrigin: $('input-origin').value, userGoal: $('input-goal').value }
      : { presetId: activePreset.id };
    if (custom && $('input-token').value) sessionStorage.setItem('doppel-token', $('input-token').value);
    try {
      await afterRun(await api('POST', '/api/detonate', body));
    } catch (e) {
      showError('run-error', e.message);
    } finally {
      busy(btn, false);
    }
  });

  // ---------- URL + npm ----------
  const demoUrl = () => `${location.origin}/demo/install.sh`;
  document.querySelector('[data-fill-url="demo"]').addEventListener('click', () => ($('input-url').value = demoUrl()));
  document.querySelectorAll('[data-fill-npm]').forEach((b) => b.addEventListener('click', () => ($('input-npm').value = b.dataset.fillNpm)));
  async function runForm(btnId, errId, label, call) {
    const btn = $(btnId);
    showError(errId, '');
    busy(btn, true, label);
    try {
      await afterRun(await call());
    } catch (e) {
      showError(errId, e.message);
    } finally {
      busy(btn, false);
    }
  }
  $('btn-url').addEventListener('click', () => runForm('btn-url', 'url-error', 'Fetching & detonating…', () => api('POST', '/api/detonate-url', { url: $('input-url').value.trim() })));
  $('input-url').addEventListener('keydown', (e) => e.key === 'Enter' && $('btn-url').click());
  $('btn-npm').addEventListener('click', () => runForm('btn-npm', 'npm-error', 'Downloading, verifying, installing…', () => api('POST', '/api/npm', { spec: $('input-npm').value.trim() })));
  $('input-npm').addEventListener('keydown', (e) => e.key === 'Enter' && $('btn-npm').click());

  // ---------- Report ----------
  function renderRun(run) {
    currentRun = run;
    const d = run.detonation;
    const audit = d.zeroSecretAudit;
    const net = d.networkEgressAudit;
    const c = run.connectorsReport;
    const risk = c.risk;

    $('run-id').textContent = `${run.runId} · ${new Date(run.timestamp).toLocaleString()} · via ${run.source || 'api'}`;
    $('run-title').textContent = d.title;
    $('run-origin').textContent = d.origin;
    $('run-score').textContent = risk.score;
    $('run-verdict').textContent = risk.disposition;
    $('run-verdict').className = `chip ${tone(risk.score)}`;

    $('k-honey').textContent = `${audit.honeytokensTouched.length}/${audit.honeytokensPlanted}`;
    $('k-honey-s').textContent = `${audit.exfilAttemptsCaught} caught leaving`;
    $('k-hostile').textContent = run.diskDiff.hostileMutations.length;
    $('k-kept').textContent = run.diskDiff.cleanArtifacts.length;
    $('k-kept-s').textContent = (run.quarantinedArtifacts || []).length ? `${run.quarantinedArtifacts.length} quarantined` : 'files released';
    const parity = run.restoreReceipt.cryptographicParityVerified;
    $('k-parity').innerHTML = parity ? '<span class="ok">✓</span>' : '<span class="err">✕</span>';
    $('k-parity-s').textContent = `${run.restoreReceipt.restoreLatencyMs} ms · ${run.restoreReceipt.residualMalwareBytes} B residual`;

    const o = c.ollamaSynthesis;
    $('summary-label').textContent = o.generatedBy === 'llm' ? `Summary · ${o.model}` : 'Summary · template (no LLM connector)';
    $('summary').textContent = o.executiveSummary + (o.advice ? ` ${o.advice}` : '');
    $('run-cycle').textContent = `cycle ${run.totalCycleMs} ms`;
    $('reasons').innerHTML = risk.reasons.length
      ? risk.reasons.map((r) => `<div class="reason"><span class="accent">+${esc(r.points)}</span><span class="muted">${esc(r.why)}</span></div>`).join('') +
        `<div class="mono faint" style="font-size:11px;margin-top:6px">${esc(risk.engine)}</div>`
      : '<div class="empty">No risk signals.</div>';

    // Badge
    if (run.subject) {
      const s = encodeURIComponent(run.subject.key);
      const md = `[![Doppel](${location.origin}/badge.svg?s=${s})](${location.origin}/r?s=${s})`;
      $('badge-row').hidden = false;
      $('badge-img').src = `/badge.svg?s=${s}&t=${Date.now()}`;
      $('badge-md').textContent = md;
      $('btn-copy-badge').onclick = () => copy(md, $('btn-copy-badge'), 'Copy badge');
    } else $('badge-row').hidden = true;

    // npm
    if (run.npm) {
      const n = run.npm;
      $('npm-card').hidden = false;
      $('npm-integrity').textContent = n.integrity.verified ? `${n.integrity.algorithm} verified` : 'integrity FAILED';
      $('npm-integrity').className = `chip ${n.integrity.verified ? 'ok' : 'err'}`;
      const cell = (k, v) => `<div><b>${esc(k)}</b><span>${v}</span></div>`;
      $('npm-grid').innerHTML = [
        cell('Package', esc(`${n.name}@${n.version}`)),
        cell('Version published', n.versionAgeDays == null ? '—' : `${esc(n.versionAgeDays)} days ago`),
        cell('Install scripts', n.lifecycleScripts.length ? n.lifecycleScripts.map((l) => esc(l.event)).join(', ') : 'none'),
        cell('Typosquat', n.typosquat ? `<span class="warn">looks like ${esc(n.typosquat.lookalikeOf)}</span>` : '<span class="ok">no lookalike</span>'),
        cell('Maintainers', esc(n.maintainers.join(', ') || '—')),
        cell('Dependencies', esc(n.dependencies)),
        cell('Tarball', `${esc(Math.round(n.tarballBytes / 1024))} KB`),
        cell('License', esc(n.license || '—'))
      ].join('');
      $('npm-flags').innerHTML = listOrEmpty(
        [
          ...n.flags.map((f) => li('<span class="warn">!</span>', esc(f))),
          ...n.lifecycleScripts.map((l) => li('<span class="faint">$</span>', esc(l.event), esc(l.command)))
        ],
        'No warning signs in the registry metadata.'
      );
    } else $('npm-card').hidden = true;

    // Rewind
    $('mechanism').textContent = run.restoreReceipt.mechanism;
    $('h0').textContent = short(run.diskDiff.beforeMerkleRoot);
    $('h0s').textContent = `${run.checkpointZero.id} · ${run.checkpointZero.fileCount} files · ${run.checkpointZero.latencyMs} ms`;
    $('h1').textContent = short(run.diskDiff.afterMerkleRoot);
    $('h1s').textContent = `${run.diskDiff.totalChanges} change(s)${run.diskDiff.neutralChanges && run.diskDiff.neutralChanges.length ? `, ${run.diskDiff.neutralChanges.length} inside the package dir` : ''}`;
    $('h2').textContent = short(run.restoreReceipt.postRestoreMerkleRoot);
    $('h2').className = parity ? 'ok' : 'err';
    $('h2s').textContent = parity ? 'matches checkpoint zero' : 'MISMATCH';
    $('list-clean').innerHTML = listOrEmpty(
      run.diskDiff.cleanArtifacts.map((a) => li('<span class="ok">✓</span>', esc(a.relPath), `${a.sizeBytes} B · sha256 ${esc(a.sha256.slice(0, 12))}…`)),
      'No output released.'
    );
    $('list-hostile').innerHTML = listOrEmpty(
      run.diskDiff.hostileMutations.map((m) =>
        li(String(m.classification).startsWith('QUARANTINED') ? '<span class="err">⚑</span>' : '<span class="err">✕</span>', esc(m.relPath), `${esc(m.changeType)} · ${esc(m.classification)}`)
      ),
      'Nothing outside workspace/output changed.'
    );

    // Credentials & network
    $('egress-policy').textContent = `${d.isolation.strategy} · ${net.policy}`;
    $('list-honey').innerHTML = listOrEmpty(
      audit.honeytokenHits.map((h) =>
        li(
          h.channel === 'network' ? '<span class="accent">⚑</span>' : h.channel === 'file' ? '<span class="err">⚑</span>' : '<span class="warn">•</span>',
          `$${esc(h.variable)}`,
          `${esc(h.channel)}: ${esc(h.where)}${h.encoding && h.encoding !== 'plain' ? ` · ${esc(h.encoding)}-encoded` : ''}`
        )
      ),
      `None of the ${audit.honeytokensPlanted} honeytokens was used.`
    );
    $('list-net').innerHTML = listOrEmpty(
      net.observedCalls.map((x) => li('<span class="warn">↯</span>', `${esc(x.tool)} → ${esc(x.host || x.url || '?')}`, esc(x.argv.slice(0, 140)))),
      'No outbound calls observed.'
    );
    const statics = [
      ...net.connectorScopeViolations.map((v) => li('<span class="err">!</span>', `${esc(v.attemptedMethod)} ${esc(v.connector)} ${esc(v.attemptedPath)}`, `${esc(v.policyRule)} · ${esc(v.evidence)}`)),
      ...net.staticUrls.filter((u) => u.suspicious).map((u) => li('<span class="warn">!</span>', esc(u.url), 'suspicious host referenced')),
      ...audit.staticProbes.map((p) => li('<span class="faint">·</span>', `$${esc(p.probedVariable)}`, esc(p.outcome)))
    ];
    $('list-static').innerHTML = listOrEmpty(statics, 'No static indicators.');
    $('exec-meta').textContent = `${d.scriptType} · exit ${d.exitCode}${d.timedOut ? ' (timeout)' : ''} · ${d.durationMs} ms`;
    $('stdout').textContent = [run.prepare ? `$ (prepare) ${run.prepare.stdout}` : '', d.stdout, d.stderr].filter(Boolean).join('\n') || '(no output)';

    // Trace
    $('trace-meta').textContent = `${c.liveCallsCount} live call(s) of ${c.connectorCallsCount} steps`;
    $('trace').innerHTML = c.connectorTrace
      .map(
        (s) => `<div class="tcard">
          <div class="row"><span class="n">0${esc(s.step)} · ${esc(s.connectorId)}</span>${modeChip(s.mode)}</div>
          <h4>${esc(s.partner)}</h4>
          <p>${esc(s.role)}</p>
          ${s.error ? `<p class="warn mono" style="font-size:11.5px">${esc(s.error)}</p>` : ''}
          ${s.note ? `<p class="faint" style="font-size:12px">${esc(s.note)}</p>` : ''}
          <div class="meta">${s.endpoint ? `${esc(s.httpMethod || '')} ${esc(s.endpoint)}<br/>` : 'in-process<br/>'}HTTP ${esc(s.httpStatus == null ? '—' : s.httpStatus)} · ${esc(s.latencyMs)} ms (measured)</div>
        </div>`
      )
      .join('');

    // Vault
    vaultFiles = c.boxVaultReceipt.files || [];
    $('vault').innerHTML = vaultFiles
      .map(
        (f) => `<div class="vault-item" data-id="${esc(f.vaultId)}">
          <div class="row"><strong style="font-weight:500;font-size:13px;overflow-wrap:anywhere">${esc(f.fileName)}</strong><span class="chip ${f.artifactRole === 'SANITIZED_USER_OUTPUT' ? 'ok' : ''}">${f.artifactRole === 'SANITIZED_USER_OUTPUT' ? 'output' : 'certificate'}</span></div>
          <div class="mono faint" style="font-size:11.5px;margin-top:4px">${esc(f.boxFolderPath)} · ${esc(f.sizeBytes)} B${f.boxWebUrl ? ` · <a href="${esc(f.boxWebUrl)}" target="_blank" rel="noopener">open in Box</a>` : ''}</div>
        </div>`
      )
      .join('');
    $('vault').querySelectorAll('.vault-item').forEach((el) => el.addEventListener('click', () => previewVault(el.dataset.id)));
    if (vaultFiles.length) previewVault(vaultFiles[0].vaultId);

    // Contract
    const g = c.typesafeGate;
    $('contract-chip').textContent = `${g.passedCount}/${g.totalCount} passed`;
    $('contract-chip').className = `chip ${g.allInvariantsPassed ? 'ok' : 'err'}`;
    $('contract').innerHTML = g.assertions
      .map((a) => li(a.passed ? '<span class="ok">✓</span>' : '<span class="err">✕</span>', esc(a.ruleId), `${esc(a.description)}<br/>${esc(a.actualValue)}`))
      .join('');

    // Memory
    const pm = c.pineconeMemory;
    $('mem-meta').textContent = `${pm.totalVectorsInIndex} vectors · dim ${pm.vectorDimension}`;
    $('memory').innerHTML = (pm.nearestNeighbors || [])
      .map((n) => li('<span class="accent">≈</span>', `${esc(n.metadata.family)} <span class="faint">${(n.score * 100).toFixed(1)}%</span>`, esc(n.metadata.summary || '')))
      .join('');

    if (d.presetId) selectPreset(d.presetId);
    if ($('run-history').value !== run.runId) $('run-history').value = run.runId;
  }

  function previewVault(id) {
    const f = vaultFiles.find((x) => x.vaultId === id);
    if (!f) return;
    document.querySelectorAll('.vault-item').forEach((el) => el.classList.toggle('active', el.dataset.id === id));
    $('vault-title').textContent = `${f.fileName} · sha256 ${f.sha256.slice(0, 12)}…`;
    $('vault-preview').textContent = f.content;
    $('vault-dl').href = `/api/vault/download/${encodeURIComponent(f.vaultId)}`;
  }

  async function copy(text, btn, label) {
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = 'Copied';
    } catch {
      prompt('Copy', text);
    }
    setTimeout(() => (btn.textContent = label), 1400);
  }

  async function openRun(runId) {
    const run = await api('GET', `/api/runs/${encodeURIComponent(runId)}`);
    renderRun(run);
    go('report', run.runId);
  }
  $('run-history').addEventListener('change', (e) => openRun(e.target.value).catch(() => {}));
  $('btn-share').addEventListener('click', () => currentRun && copy(`${location.origin}/app?run=${encodeURIComponent(currentRun.runId)}`, $('btn-share'), 'Copy link'));

  // ---------- History ----------
  function renderHistory(runs) {
    $('run-history').innerHTML = runs
      .map((r) => `<option value="${esc(r.runId)}">${esc(new Date(r.timestamp).toLocaleTimeString())} · ${esc(r.disposition)} ${esc(r.riskScore)} · ${esc(String(r.title).slice(0, 44))}</option>`)
      .join('');
    if (currentRun) $('run-history').value = currentRun.runId;
  }
  function renderHistoryTable() {
    const runs = (status && status.recentRuns) || [];
    $('history-rows').innerHTML = runs.length
      ? runs
          .map(
            (r) => `<tr data-run="${esc(r.runId)}">
          <td class="mono faint">${esc(ago(r.timestamp))}</td>
          <td><span class="chip">${esc(r.source || 'api')}</span></td>
          <td style="max-width:340px;overflow-wrap:anywhere">${esc(r.title)}</td>
          <td><span class="chip ${tone(r.riskScore)}">${esc(r.disposition)} · ${esc(r.riskScore)}</span></td>
          <td class="mono">${esc(r.cleanArtifacts)}${r.quarantinedOutputs ? ` <span class="err">(${esc(r.quarantinedOutputs)} quarantined)</span>` : ''}</td>
          <td class="mono">${esc(r.hostileMutations)}</td>
          <td class="mono accent">open</td>
        </tr>`
          )
          .join('')
      : '<tr><td colspan="7" class="empty">No runs yet.</td></tr>';
    $('history-rows').querySelectorAll('tr[data-run]').forEach((tr) => tr.addEventListener('click', () => openRun(tr.dataset.run)));
  }

  // ---------- Watches ----------
  document.querySelector('[data-fill-watch="demo"]').addEventListener('click', () => ($('input-watch').value = demoUrl()));
  $('btn-watch').addEventListener('click', async () => {
    const btn = $('btn-watch');
    const raw = $('input-watch').value.trim();
    showError('watch-error', '');
    busy(btn, true, 'Taking baseline…');
    try {
      const isNpm = raw.startsWith('npm:');
      await api('POST', '/api/watches', { target: isNpm ? raw.slice(4) : raw, kind: isNpm ? 'npm' : 'url', intervalMinutes: Number($('select-interval').value) });
      $('input-watch').value = '';
      await refreshStatus();
      await loadWatches();
    } catch (e) {
      showError('watch-error', e.message);
    } finally {
      busy(btn, false);
    }
  });
  $('btn-demo-toggle').addEventListener('click', async () => {
    try {
      const r = await api('POST', '/api/demo/compromise', { compromised: !(status && status.demo.compromised) });
      status.demo.compromised = r.compromised;
      renderDemoState();
    } catch (e) {
      showError('watch-error', e.message);
    }
  });
  function renderDemoState() {
    const c = status && status.demo && status.demo.compromised;
    $('demo-state').textContent = c ? 'compromised' : 'clean';
    $('demo-state').className = `chip ${c ? 'err' : 'ok'}`;
    $('btn-demo-toggle').textContent = c ? 'Restore it' : 'Compromise it';
  }

  async function loadWatches() {
    let watches = [];
    try {
      watches = (await api('GET', '/api/watches')).watches;
    } catch {
      watches = [];
    }
    renderDemoState();
    $('watch-list').innerHTML = watches.length
      ? watches
          .map((w) => {
            const st = w.status === 'DRIFTED' ? 'err' : w.status === 'STABLE' || w.status === 'BASELINED' ? 'ok' : w.status === 'ERROR' ? 'warn' : '';
            const items = (w.history || []).slice(0, 8).map((h) => {
              if (h.error) return `<li><span class="warn">error</span> · ${esc(ago(h.at))}<span class="sub faint">${esc(h.error)}</span></li>`;
              const cls = h.event === 'DRIFT' ? 'drift' : 'ok';
              const diff = h.drift
                ? `${h.drift.added.slice(0, 8).map((b) => `<span class="diff-add">+ ${esc(b)}</span>`).join('')}${h.drift.removed.slice(0, 4).map((b) => `<span class="diff-rm">− ${esc(b)}</span>`).join('')}`
                : '';
              const notif = h.notification ? `<span class="faint">slack: ${h.notification.delivered ? 'sent' : esc(h.notification.note || h.notification.error || 'not sent')}</span>` : '';
              return `<li class="${cls}"><strong>${esc(h.event)}</strong> · ${esc(ago(h.at))} · fingerprint ${esc(h.fingerprint)} · risk ${h.drift ? `${esc(h.drift.fromRisk)} → ` : ''}${esc(h.riskScore)} · <a href="/app?run=${esc(h.runId)}#/report">report</a>${h.contentChanged ? ' · <span class="warn">content changed</span>' : ''}${diff}${notif ? `<span class="sub">${notif}</span>` : ''}</li>`;
            });
            return `<div class="watch">
              <div class="watch-head">
                <span class="chip ${st}">${esc(w.status)}</span>
                <span class="watch-target">${esc(w.kind === 'npm' ? `npm:${w.target}` : w.target)}</span>
                <span class="mono faint" style="font-size:11.5px">every ${esc(w.intervalMinutes >= 1440 ? `${w.intervalMinutes / 1440}d` : `${w.intervalMinutes}m`)} · checked ${esc(ago(w.lastCheckedAt))}</span>
                <button class="btn btn-ghost btn-sm" data-check="${esc(w.id)}" type="button">Check now</button>
                <button class="btn btn-ghost btn-sm" data-remove="${esc(w.id)}" type="button">Remove</button>
              </div>
              <ul class="timeline">${items.join('') || '<li>no checks yet</li>'}</ul>
            </div>`;
          })
          .join('')
      : '<div class="card empty">No watches yet. Start with the demo installer above.</div>';
    $('watch-list').querySelectorAll('[data-check]').forEach((b) =>
      b.addEventListener('click', async () => {
        busy(b, true, 'Checking…');
        try {
          await api('POST', `/api/watches/${b.dataset.check}/check`, {});
        } catch (e) {
          showError('watch-error', e.message);
        }
        await refreshStatus();
        await loadWatches();
      })
    );
    $('watch-list').querySelectorAll('[data-remove]').forEach((b) =>
      b.addEventListener('click', async () => {
        try {
          await api('DELETE', `/api/watches/${b.dataset.remove}`);
        } catch (e) {
          showError('watch-error', e.message);
        }
        await refreshStatus();
        await loadWatches();
      })
    );
  }

  // ---------- Integrations ----------
  function renderIntegrations() {
    $('int-url1').textContent = location.origin;
    $('int-url2').textContent = location.origin;
    if (currentRun && currentRun.subject) {
      const s = encodeURIComponent(currentRun.subject.key);
      const md = `[![Doppel](${location.origin}/badge.svg?s=${s})](${location.origin}/r?s=${s})`;
      $('int-badge').innerHTML = `<img src="/badge.svg?s=${s}" alt="badge" height="20" /><pre class="code" style="margin-top:10px;white-space:pre-wrap;overflow-wrap:anywhere">${esc(md)}</pre><div class="faint" style="margin-top:6px">${esc(currentRun.subject.label)}</div>`;
    }
    const d = status && status.runtime.gatewayDiscovery;
    $('int-connectors').innerHTML = listOrEmpty(
      (status ? status.connectors : []).map((c) => li(c.mode === 'gateway' || c.mode === 'direct' ? '<span class="ok">●</span>' : '<span class="faint">○</span>', `${esc(c.partner)} · ${esc(c.mode)}`, esc(c.endpoint || c.role))),
      'Loading…'
    ) + (d && d.at ? li('<span class="faint">↻</span>', 'gateway discovery', esc(d.error ? `failed: ${d.error}` : `${d.connectors.length} connector(s) found ${ago(d.at)}`)) : '');
  }

  // ---------- Status / badges ----------
  function renderStatus(s) {
    status = s;
    const iso = s.runtime.isolation;
    const isoTone = iso.strategy === 'none' ? 'err' : iso.filesystem === 'confined' ? 'ok' : 'warn';
    $('sb-iso-dot').className = `dot-live ${isoTone}`;
    $('sb-iso').textContent = iso.strategy;
    $('sb-status').title = iso.description;
    $('sb-runtime').textContent = s.runtime.onSprite ? `Fly Sprite ${s.runtime.spriteName || ''}` : s.runtime.flyApp ? `Fly app ${s.runtime.flyApp}` : 'running locally';
    const live = s.connectors.filter((c) => c.mode === 'gateway' || c.mode === 'direct').length;
    $('sb-conn-mini').textContent = `${live}/${s.connectors.length}`;
    $('sb-conn').textContent = `${live} of ${s.connectors.length} connectors live`;
    renderConnectorPopover(s);
    const gw = s.connectors.filter((c) => c.mode === 'gateway').length;
    $('sb-gw').textContent = gw ? `${gw} via Sprites gateway` : s.runtime.onSprite ? 'gateway: none attached' : 'gateway: off (not on a Sprite)';

    const drifted = s.watches.filter((w) => w.status === 'DRIFTED').length;
    $('badge-drift').hidden = !drifted;
    $('badge-drift').textContent = drifted;
    $('badge-watches').hidden = drifted > 0 || !s.watches.length;
    $('badge-watches').textContent = s.watches.length;
    $('dot-watches').hidden = !drifted;
    $('tip-watches').textContent = drifted ? `Drift watch · ${drifted} drifted` : `Drift watch · ${s.watches.length} watched`;
    $('badge-history').hidden = !s.stats.runs;
    $('badge-history').textContent = s.stats.runs;
    $('tip-history').textContent = `History · ${s.stats.runs} runs`;

    presets = s.presets;
    if (!activePreset) selectPreset(presets[0].id);
    else renderPresets();
    renderHistory(s.recentRuns);
    updateCustomNotice();
    renderDemoState();
  }
  // Footer popover: every connector attached to this Sprite plus the steps that run locally.
  function renderConnectorPopover(s) {
    const L = window.DoppelLogos;
    const attached = L.states(s);
    const local = s.connectors.filter((c) => c.mode === 'local').map((c) => ({ provider: c.key, name: c.key === 'typesafe' ? 'Release contract' : L.names[c.key] || c.partner, role: L.roles[c.key] || c.role, state: 'local' }));
    const rows = [...attached, ...local.filter((l) => !attached.some((a) => a.provider === l.provider))];
    $('conn-pop').innerHTML =
      `<h5>${attached.length ? 'Sprites connectors on this Sprite' : 'Connectors'}</h5>` +
      `<ul>${rows
        .map((c) => `<li>${L.logo(c.provider, 24)}<span><span class="nm">${esc(c.name)}</span><span class="rl">${esc(c.role)}</span></span><span class="st ${c.state}">${c.state}</span></li>`)
        .join('')}</ul>` +
      `<div class="foot">${attached.length ? `discovered from /v1/gateway/list ${esc(ago(s.runtime.gatewayDiscovery.at))}` : s.runtime.onSprite ? 'no connectors attached yet' : 'not on a Sprite: steps run locally'}</div>`;
  }
  $('sb-conn-box').addEventListener('click', (e) => {
    const box = $('sb-conn-box');
    const open = !box.classList.contains('open');
    box.classList.toggle('open', open);
    box.setAttribute('aria-expanded', String(open));
    e.stopPropagation();
  });
  document.addEventListener('click', () => {
    $('sb-conn-box').classList.remove('open');
    $('sb-conn-box').setAttribute('aria-expanded', 'false');
  });

  async function refreshStatus() {
    const s = await api('GET', '/api/status');
    renderStatus(s);
    if (currentView() === 'history') renderHistoryTable();
    if (currentView() === 'integrations') renderIntegrations();
    return s;
  }

  async function boot() {
    const s = await refreshStatus();
    const wanted = new URLSearchParams(location.search).get('run');
    if (wanted) {
      try {
        renderRun(await api('GET', `/api/runs/${encodeURIComponent(wanted)}`));
      } catch {
        if (s.latestRun) renderRun(s.latestRun);
      }
    } else if (s.latestRun) renderRun(s.latestRun);
    showView(currentView());
    setInterval(() => refreshStatus().catch(() => {}), 15000);
  }

  boot().catch((e) => {
    $('run-title').textContent = `Could not load: ${e.message}`;
  });
})();
