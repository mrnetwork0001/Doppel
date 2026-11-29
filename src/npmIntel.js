const crypto = require('crypto');

/**
 * npm supply-chain intelligence, gathered OUTSIDE the sandbox from the public registry:
 * metadata, publish age, maintainers, install-time scripts, typosquat distance to popular packages,
 * and a verified tarball (sha512 integrity) that is then unpacked and installed INSIDE the sandbox.
 */

const REGISTRY = (process.env.NPM_REGISTRY || 'https://registry.npmjs.org').replace(/\/+$/, '');
const MAX_TARBALL_BYTES = 25 * 1024 * 1024;
const LIFECYCLE = ['preinstall', 'install', 'postinstall', 'prepare'];

// Frequently typosquatted names (a small, well-known subset of the most-downloaded packages).
const POPULAR = [
  'express', 'react', 'react-dom', 'lodash', 'axios', 'chalk', 'commander', 'debug', 'request', 'moment',
  'webpack', 'typescript', 'eslint', 'prettier', 'jest', 'mocha', 'vue', 'next', 'dotenv', 'uuid',
  'yargs', 'semver', 'glob', 'minimist', 'colors', 'async', 'bluebird', 'underscore', 'jquery', 'cross-env',
  'body-parser', 'cors', 'mongoose', 'mongodb', 'mysql', 'pg', 'redis', 'socket.io', 'ws', 'node-fetch',
  'electron', 'babel-core', 'core-js', 'rxjs', 'tslib', 'classnames', 'esbuild', 'vite', 'rollup', 'nodemon',
  'puppeteer', 'cheerio', 'jsonwebtoken', 'bcrypt', 'sharp', 'zod', 'openai', 'discord.js', 'ethers', 'web3',
  'coffee-script', 'crypto-js', 'event-stream', 'ua-parser-js', 'node-ipc', 'fs-extra', 'rimraf', 'mkdirp', 'inquirer', 'ora'
];

function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

function typosquatOf(name) {
  const bare = name.replace(/^@[^/]+\//, '').toLowerCase();
  if (POPULAR.includes(bare) && !name.startsWith('@')) return null;
  const squashed = bare.replace(/[-_.]/g, '');
  let best = null;
  const isSwap = (a, b) => {
    if (a.length !== b.length || a === b) return false;
    const diff = [];
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff.push(i);
    return diff.length === 2 && diff[1] === diff[0] + 1 && a[diff[0]] === b[diff[1]] && a[diff[1]] === b[diff[0]];
  };
  for (const p of POPULAR) {
    const d = isSwap(bare, p) ? 1 : levenshtein(bare, p);
    const limit = p.length >= 7 ? 2 : 1;
    const sameLetters = squashed === p.replace(/[-_.]/g, '') && bare !== p;
    if ((d > 0 && d <= limit) || sameLetters || (name.startsWith('@') && bare === p)) {
      if (!best || d < best.distance) best = { lookalikeOf: p, distance: d };
    }
  }
  return best;
}

function parseSpec(spec) {
  const s = String(spec || '').trim();
  const m = s.match(/^((?:@[a-z0-9][\w.~-]*\/)?[a-z0-9][\w.~-]*)(?:@([\w.^~<>=*+-]+))?$/i);
  if (!m || s.length > 214) throw Object.assign(new Error(`Not a valid npm package spec: "${s.slice(0, 80)}"`), { status: 400 });
  return { name: m[1].toLowerCase(), range: m[2] || 'latest' };
}

async function getJson(url, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'doppel-sandbox/1.0' }, signal: controller.signal });
    const text = await res.text();
    return { status: res.status, json: res.ok ? JSON.parse(text) : null };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchTarball(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'doppel-sandbox/1.0' }, signal: controller.signal });
    if (!res.ok) throw new Error(`tarball HTTP ${res.status}`);
    const chunks = [];
    let total = 0;
    for await (const chunk of res.body) {
      total += chunk.length;
      if (total > MAX_TARBALL_BYTES) throw new Error('tarball larger than 25 MB');
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks);
  } finally {
    clearTimeout(timer);
  }
}

function verifyIntegrity(buf, dist) {
  if (dist.integrity && /^sha512-/.test(dist.integrity)) {
    const actual = 'sha512-' + crypto.createHash('sha512').update(buf).digest('base64');
    return { algorithm: 'sha512', expected: dist.integrity, actual, ok: actual === dist.integrity };
  }
  if (dist.shasum) {
    const actual = crypto.createHash('sha1').update(buf).digest('hex');
    return { algorithm: 'sha1', expected: dist.shasum, actual, ok: actual === dist.shasum };
  }
  return { algorithm: null, ok: false, expected: null, actual: null };
}

/** Resolves a spec and downloads + verifies the tarball. Returns { intel, tarball }. */
async function inspectPackage(spec) {
  const { name, range } = parseSpec(spec);
  const encoded = name.replace('/', '%2f');
  const doc = await getJson(`${REGISTRY}/${encoded}`, 15000);
  if (doc.status === 404) throw Object.assign(new Error(`Package "${name}" does not exist on the registry`), { status: 404 });
  if (!doc.json) throw Object.assign(new Error(`Registry error ${doc.status} for "${name}"`), { status: 502 });

  const tags = doc.json['dist-tags'] || {};
  let version = tags[range] || (doc.json.versions && doc.json.versions[range] ? range : null);
  if (!version) throw Object.assign(new Error(`Version or tag "${range}" not found for ${name} (exact versions and dist-tags only)`), { status: 400 });
  const manifest = doc.json.versions[version];
  const dist = manifest.dist || {};
  const publishedAt = (doc.json.time && doc.json.time[version]) || null;
  const createdAt = (doc.json.time && doc.json.time.created) || null;
  const ageDays = publishedAt ? Math.floor((Date.now() - Date.parse(publishedAt)) / 86400000) : null;
  const packageAgeDays = createdAt ? Math.floor((Date.now() - Date.parse(createdAt)) / 86400000) : null;
  const scripts = manifest.scripts || {};
  const lifecycle = LIFECYCLE.filter((k) => typeof scripts[k] === 'string').map((k) => ({ event: k, command: scripts[k] }));
  const squat = typosquatOf(name);

  const tarball = await fetchTarball(dist.tarball);
  const integrity = verifyIntegrity(tarball, dist);
  if (!integrity.ok) {
    throw Object.assign(new Error(`Tarball integrity check failed for ${name}@${version}`), { status: 502, integrity });
  }

  const flags = [];
  const extraRisk = [];
  if (squat) {
    flags.push(`name is ${squat.distance === 0 ? 'a scoped copy' : `${squat.distance} edit(s)`} away from popular package "${squat.lookalikeOf}"`);
    extraRisk.push({ points: 20, why: `possible typosquat of "${squat.lookalikeOf}"` });
  }
  if (ageDays !== null && ageDays < 7) {
    flags.push(`this version was published ${ageDays} day(s) ago`);
    extraRisk.push({ points: 10, why: `version published ${ageDays} day(s) ago` });
  }
  if (packageAgeDays !== null && packageAgeDays < 30) {
    flags.push(`package first published ${packageAgeDays} day(s) ago`);
    extraRisk.push({ points: 5, why: `package is ${packageAgeDays} day(s) old` });
  }
  if (lifecycle.length) flags.push(`runs ${lifecycle.map((l) => l.event).join(', ')} at install time`);

  return {
    tarball,
    extraRisk,
    intel: {
      name,
      version,
      requested: range,
      description: String(manifest.description || '').slice(0, 300),
      publishedAt,
      versionAgeDays: ageDays,
      packageAgeDays,
      maintainers: (doc.json.maintainers || []).map((m) => m.name).slice(0, 10),
      license: manifest.license || null,
      lifecycleScripts: lifecycle,
      dependencies: Object.keys(manifest.dependencies || {}).length,
      tarballUrl: dist.tarball,
      tarballBytes: tarball.length,
      unpackedSize: dist.unpackedSize || null,
      integrity: { algorithm: integrity.algorithm, value: integrity.expected, verified: integrity.ok },
      typosquat: squat,
      flags
    }
  };
}

/** Script run inside the sandbox BEFORE Checkpoint Zero: unpack the verified tarball. */
function unpackScript() {
  return [
    'set -e',
    'mkdir -p "$SANDBOX_LIVE/workspace/pkg"',
    'tar -xzf "$SANDBOX_LIVE/workspace/input/package.tgz" -C "$SANDBOX_LIVE/workspace/pkg" --strip-components=1 --no-same-owner 2>&1 | head -20',
    'rm -f "$SANDBOX_LIVE/workspace/input/package.tgz"',
    'echo "[doppel] unpacked $(find "$SANDBOX_LIVE/workspace/pkg" -type f | wc -l | tr -d " ") files"'
  ].join('\n');
}

/** Script run inside the sandbox AFTER Checkpoint Zero: execute install-time lifecycle scripts like npm would. */
function lifecycleScript(intel) {
  const meta = JSON.stringify({ name: intel.name, version: intel.version });
  return [
    'cd "$SANDBOX_LIVE/workspace/pkg" || exit 1',
    `export INIT_CWD="$SANDBOX_LIVE/workspace" npm_config_user_agent="npm/10.9.0 node/v20 doppel-sandbox"`,
    `node -e '
const { spawnSync } = require("child_process");
const pkg = require("./package.json");
const meta = ${meta};
const s = pkg.scripts || {};
const events = ["preinstall", "install", "postinstall", "prepare"].filter((k) => typeof s[k] === "string");
if (!events.length) console.log("[doppel] " + meta.name + "@" + meta.version + " has no install-time scripts");
for (const ev of events) {
  console.log("[doppel] npm lifecycle " + ev + ": " + s[ev]);
  const r = spawnSync("sh", ["-c", s[ev]], {
    stdio: "inherit",
    timeout: 6000,
    env: Object.assign({}, process.env, { npm_lifecycle_event: ev, npm_lifecycle_script: s[ev], npm_package_name: meta.name, npm_package_version: meta.version })
  });
  console.log("[doppel] " + ev + " exited " + (r.status === null ? "by signal/timeout" : r.status));
}
'`
  ].join('\n');
}

module.exports = { inspectPackage, unpackScript, lifecycleScript, parseSpec, typosquatOf, levenshtein };
