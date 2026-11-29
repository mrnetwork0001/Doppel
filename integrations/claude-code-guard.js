#!/usr/bin/env node
'use strict';
/**
 * Claude Code PreToolUse hook: before a coding agent runs `curl … | sh` or `npm install <pkg>`,
 * Doppel runs it in the sandbox first. Hostile (and by default suspicious) verdicts block the command
 * and tell the agent why, with a link to the report.
 *
 * .claude/settings.json:
 *   { "hooks": { "PreToolUse": [ { "matcher": "Bash",
 *       "hooks": [ { "type": "command", "command": "node /path/to/doppel/integrations/claude-code-guard.js" } ] } ] } }
 *
 * Env: DOPPEL_URL, DOPPEL_TOKEN,
 *      DOPPEL_HOOK_BLOCK=suspicious|hostile (default suspicious)
 *      DOPPEL_HOOK_ON_ERROR=allow|block      (default allow: if Doppel is unreachable the command proceeds)
 */
const path = require('path');
const { api, formatRun, level } = require(path.join(__dirname, '..', 'bin', 'lib', 'client'));

const BLOCK_AT = process.env.DOPPEL_HOOK_BLOCK === 'hostile' ? 'hostile' : 'suspicious';
const ON_ERROR = process.env.DOPPEL_HOOK_ON_ERROR === 'block' ? 'block' : 'allow';

function readStdin() {
  return new Promise((resolve) => {
    let d = '';
    process.stdin.on('data', (c) => (d += c));
    process.stdin.on('end', () => resolve(d));
  });
}

/** Returns the installer URL if the command downloads a script and executes it. */
function pipedInstallerUrl(cmd) {
  if (!/\b(curl|wget)\b/.test(cmd)) return null;
  const executes = /\|\s*(sudo\s+(-\S+\s+)*)?(ba|z|da|k)?sh\b/.test(cmd) || /\b(ba|z)?sh\s+(-c\s+)?["']?\$\(\s*(curl|wget)/.test(cmd) || /<\(\s*(curl|wget)/.test(cmd) || /\|\s*(sudo\s+)?(python3?|node|perl|ruby)\b/.test(cmd);
  if (!executes) return null;
  const m = cmd.match(/https?:\/\/[^\s'"|;&)]+/);
  return m ? m[0] : null;
}

/** Returns package specs for `npm|pnpm|yarn|bun install|i|add <pkgs>`; empty for a plain `npm install`. */
function installedPackages(cmd) {
  const out = [];
  const re = /\b(npm|pnpm|yarn|bun)\s+(install|i|add)\b([^;&|]*)/g;
  let m;
  while ((m = re.exec(cmd))) {
    for (const tok of m[3].trim().split(/\s+/)) {
      if (!tok || tok.startsWith('-')) continue;
      if (/^(\.|\/|~|file:|git\+|https?:|github:)/.test(tok)) continue;
      out.push(tok);
    }
  }
  return out.slice(0, 5);
}

function block(reason) {
  process.stderr.write(reason + '\n');
  process.exit(2);
}

async function main() {
  const input = JSON.parse((await readStdin()) || '{}');
  if (input.tool_name !== 'Bash') return;
  const cmd = String((input.tool_input && input.tool_input.command) || '');
  const url = pipedInstallerUrl(cmd);
  const pkgs = installedPackages(cmd);
  if (!url && !pkgs.length) return;

  const runs = [];
  try {
    if (url) runs.push(await api('POST', '/api/detonate-url', { url }, 'agent-hook'));
    for (const spec of pkgs) runs.push(await api('POST', '/api/npm', { spec }, 'agent-hook', 180000));
  } catch (err) {
    if (ON_ERROR === 'block') block(`Doppel could not check this command (${err.message}). Blocked by policy DOPPEL_HOOK_ON_ERROR=block.`);
    return;
  }

  const order = { clean: 0, suspicious: 1, hostile: 2 };
  const flagged = runs.filter((r) => order[level(r)] >= order[BLOCK_AT]);
  if (flagged.length) {
    block(
      `Doppel ran this in its sandbox first and blocked it.\n\n${flagged.map((r) => formatRun(r)).join('\n\n')}\n\n` +
        'Do not retry this command or work around the block. Explain to the user what the script or package tried to do and let them decide.'
    );
  }
}

if (require.main === module) main().catch(() => process.exit(0));

module.exports = { pipedInstallerUrl, installedPackages };
