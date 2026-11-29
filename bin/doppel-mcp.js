#!/usr/bin/env node
'use strict';
/**
 * Doppel as an MCP server (stdio, JSON-RPC 2.0, newline-delimited), so any coding agent can send
 * untrusted code to the stunt double instead of running it on the developer's machine.
 *
 *   claude mcp add doppel -- node /path/to/doppel/bin/doppel-mcp.js
 *   (env: DOPPEL_URL, DOPPEL_TOKEN)
 */
const readline = require('readline');
const { api, formatRun, level } = require('./lib/client');

const TOOLS = [
  {
    name: 'detonate_url',
    description:
      'Fetch an install script from a URL and run it inside Doppel\'s isolated sandbox (no network, honeytoken credentials, workspace rewound afterwards) instead of piping it to a shell. Returns a verdict (clean/suspicious/hostile), what it tried to do, and any clean output files. Use this before running any `curl ... | sh` style command.',
    inputSchema: { type: 'object', properties: { url: { type: 'string', description: 'http(s) URL of the script' } }, required: ['url'] }
  },
  {
    name: 'detonate_script',
    description: 'Run an untrusted bash or python script inside Doppel\'s sandbox and report what it did. Clean output files written to workspace/output/ are returned.',
    inputSchema: {
      type: 'object',
      properties: {
        script: { type: 'string' },
        script_type: { type: 'string', enum: ['bash', 'python3'] },
        origin: { type: 'string', description: 'Where the script came from' }
      },
      required: ['script']
    }
  },
  {
    name: 'check_npm_package',
    description:
      'Before installing an npm package, check it: typosquat distance to popular packages, version age, tarball integrity, and what its install-time scripts (preinstall/install/postinstall) actually do when run in the sandbox.',
    inputSchema: { type: 'object', properties: { spec: { type: 'string', description: 'e.g. "left-pad" or "esbuild@0.24.0"' } }, required: ['spec'] }
  },
  {
    name: 'get_report',
    description: 'Fetch the full Doppel report for a previous run id.',
    inputSchema: { type: 'object', properties: { run_id: { type: 'string' } }, required: ['run_id'] }
  }
];

function textResult(run) {
  const outputs = run.connectorsReport.boxVaultReceipt.files
    .filter((f) => f.artifactRole === 'SANITIZED_USER_OUTPUT')
    .map((f) => `--- ${f.fileName} ---\n${f.content.slice(0, 4000)}`)
    .join('\n');
  const advice =
    level(run) === 'hostile'
      ? 'Do NOT run this on the user\'s machine. Tell the user what it tried to do.'
      : level(run) === 'suspicious'
        ? 'Ask the user before running this on their machine; explain the flagged behavior.'
        : 'No hostile behavior observed in the sandbox.';
  return `${formatRun(run)}\n\nRecommendation: ${advice}${outputs ? `\n\nClean output files:\n${outputs}` : ''}`;
}

async function callTool(name, args) {
  switch (name) {
    case 'detonate_url':
      return textResult(await api('POST', '/api/detonate-url', { url: args.url }, 'mcp'));
    case 'detonate_script':
      return textResult(
        await api(
          'POST',
          '/api/detonate',
          { customScript: args.script, scriptType: args.script_type || 'bash', targetOrigin: args.origin || 'mcp://agent', title: `agent script (${args.origin || 'inline'})` },
          'mcp'
        )
      );
    case 'check_npm_package':
      return textResult(await api('POST', '/api/npm', { spec: args.spec }, 'mcp', 180000));
    case 'get_report':
      return textResult(await api('GET', `/api/runs/${encodeURIComponent(args.run_id)}`, undefined, 'mcp'));
    default:
      throw Object.assign(new Error(`Unknown tool ${name}`), { code: -32602 });
  }
}

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', async (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
  }
  const { id, method, params = {} } = msg;
  if (id === undefined || id === null) return; // notification
  try {
    if (method === 'initialize') {
      return send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params.protocolVersion || '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: { name: 'doppel', version: '1.0.0' },
          instructions: 'Use Doppel before running untrusted install scripts or installing unfamiliar npm packages.'
        }
      });
    }
    if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
    if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    if (method === 'tools/call') {
      try {
        const text = await callTool(params.name, params.arguments || {});
        return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }], isError: false } });
      } catch (err) {
        if (err.code === -32602) throw err;
        return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: `Doppel error: ${err.message}` }], isError: true } });
      }
    }
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
  } catch (err) {
    send({ jsonrpc: '2.0', id, error: { code: err.code || -32603, message: err.message } });
  }
});
