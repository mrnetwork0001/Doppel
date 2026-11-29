#!/usr/bin/env node
'use strict';
/**
 * doppel: send the stunt double in.
 *
 *   curl -fsSL https://example.com/install.sh | doppel        run a piped installer in the sandbox
 *   doppel https://example.com/install.sh                      same, Doppel fetches it
 *   doppel run ./script.py                                     run a local file
 *   doppel npm install <pkg> [<pkg>...] [npm flags]            vet install scripts, then install only if clean
 *   doppel watch <url | npm:pkg> [--every <minutes>]           alert when its behavior changes
 *   doppel status                                              where Doppel runs and how it is isolated
 *
 * Flags: --json, --no-save, --out <dir>, --check-only (npm), --yes (npm: also install when suspicious)
 * Exit codes: 0 clean · 1 suspicious · 2 hostile · 3 error
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { api, BASE, guessScriptType, level, formatRun, badgeUrls } = require('./lib/client');

const argv = process.argv.slice(2);
const flags = new Set(argv.filter((a) => a.startsWith('--')));
const flagValue = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const positional = argv.filter((a, i) => !a.startsWith('--') && !['--out', '--every', '--origin'].includes(argv[i - 1]));
const color = process.stdout.isTTY && !process.env.NO_COLOR && !flags.has('--json');
const EXIT = { clean: 0, suspicious: 1, hostile: 2 };

function readStdin() {
  return new Promise((resolve, reject) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => (data += c));
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', reject);
  });
}

function saveOutputs(run) {
  if (flags.has('--no-save')) return [];
  const files = run.connectorsReport.boxVaultReceipt.files.filter((f) => f.artifactRole === 'SANITIZED_USER_OUTPUT');
  if (!files.length) return [];
  const dir = path.resolve(flagValue('--out') || path.join('doppel-out', run.runId));
  fs.mkdirSync(dir, { recursive: true });
  return files.map((f) => {
    const safe = path.basename(f.fileName).replace(/[^\w.-]+/g, '_');
    const p = path.join(dir, safe);
    fs.writeFileSync(p, f.content);
    return { fileName: f.fileName, path: path.relative(process.cwd(), p) };
  });
}

function show(run) {
  if (flags.has('--json')) {
    process.stdout.write(JSON.stringify(run, null, 2) + '\n');
    return [];
  }
  const saved = saveOutputs(run);
  console.log(formatRun(run, { color, saved }));
  const b = badgeUrls(run);
  if (b && level(run) === 'clean') console.log(`  badge     [![Doppel](${b.svg})](${b.link})`);
  return saved;
}

async function detonateCode(code, origin) {
  return api('POST', '/api/detonate', {
    customScript: code,
    scriptType: guessScriptType(code),
    targetOrigin: origin,
    userGoal: 'Run this installer without letting it touch my machine; keep only clean output.',
    title: origin && /^https?:/.test(origin) ? `curl ${origin} | doppel` : `doppel ${origin || 'stdin'}`
  });
}

async function npmInstall(rest) {
  const pkgs = rest.filter((a) => !a.startsWith('-'));
  const npmFlags = rest.filter((a) => a.startsWith('-') && !['--check-only', '--yes', '--json', '--no-save'].includes(a));
  if (!pkgs.length) throw new Error('Usage: doppel npm install <pkg> [<pkg>...]');
  let worst = 'clean';
  for (const spec of pkgs) {
    if (!flags.has('--json')) console.log(`\nChecking ${spec} in the sandbox…`);
    const run = await api('POST', '/api/npm', { spec }, 'cli', 180000);
    show(run);
    const lv = level(run);
    if (EXIT[lv] > EXIT[worst]) worst = lv;
  }
  if (flags.has('--check-only')) return EXIT[worst];
  if (worst === 'hostile' || (worst === 'suspicious' && !flags.has('--yes'))) {
    console.error(`\nNot installing: verdict is ${worst}. Re-run with --yes to install a suspicious package anyway.`);
    return EXIT[worst];
  }
  console.log(`\nVerdict ${worst}: running npm install ${pkgs.join(' ')}`);
  const r = spawnSync('npm', ['install', ...pkgs, ...npmFlags], { stdio: 'inherit' });
  return r.status === 0 ? EXIT[worst] : 3;
}

async function main() {
  const [cmd, ...rest] = positional;

  if (!cmd && !process.stdin.isTTY) {
    const code = await readStdin();
    if (!code.trim()) throw new Error('Nothing on stdin.');
    const run = await detonateCode(code, flagValue('--origin') || 'stdin (curl … | doppel)');
    show(run);
    return EXIT[level(run)];
  }

  if (cmd === 'npm' || cmd === 'pnpm' || cmd === 'yarn') {
    const [verb, ...pk] = rest;
    if (!['install', 'i', 'add'].includes(verb)) throw new Error(`Only "${cmd} install <pkg>" is supported.`);
    return npmInstall([...pk, ...argv.filter((a) => a.startsWith('-'))]);
  }

  if (cmd === 'run') {
    const file = rest[0];
    if (!file) throw new Error('Usage: doppel run <file>');
    const run = await detonateCode(fs.readFileSync(file, 'utf8'), `file://${path.resolve(file)}`);
    show(run);
    return EXIT[level(run)];
  }

  if (cmd === 'watch') {
    const target = rest[0];
    if (!target) throw new Error('Usage: doppel watch <url | npm:pkg> [--every <minutes>]');
    const isNpm = target.startsWith('npm:');
    const r = await api('POST', '/api/watches', {
      target: isNpm ? target.slice(4) : target,
      kind: isNpm ? 'npm' : 'url',
      intervalMinutes: Number(flagValue('--every') || 1440)
    });
    if (flags.has('--json')) console.log(JSON.stringify(r, null, 2));
    else console.log(`Watching ${r.watch.target} every ${r.watch.intervalMinutes} min (id ${r.watch.id}). Baseline fingerprint: ${r.first ? r.first.fingerprint : 'pending'}`);
    return 0;
  }

  if (cmd === 'status') {
    const s = await api('GET', '/api/status');
    const iso = s.runtime.isolation;
    console.log(`Doppel at ${BASE}`);
    console.log(`  runtime    ${s.runtime.onSprite ? `Fly Sprite ${s.runtime.spriteName || ''}` : s.runtime.flyApp ? `Fly app ${s.runtime.flyApp}` : 'local'}`);
    console.log(`  isolation  ${iso.strategy} (network ${iso.network}, filesystem ${iso.filesystem})`);
    console.log(`  connectors ${s.connectors.map((c) => `${c.key}:${c.mode}`).join('  ')}`);
    console.log(`  runs       ${s.stats.runs}, watches ${s.watches.length}`);
    return 0;
  }

  if (cmd && /^https?:\/\//.test(cmd)) {
    const run = await api('POST', '/api/detonate-url', { url: cmd });
    show(run);
    return EXIT[level(run)];
  }

  console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(3, 15).map((l) => l.replace(/^ \* ?/, '')).join('\n'));
  return cmd ? 3 : 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(`doppel: ${err.message}`);
    process.exit(3);
  });
