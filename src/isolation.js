const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

/**
 * Picks the strongest process-isolation strategy that actually works on this host.
 * Every candidate is probed by really running `true` inside it, so the dashboard
 * reports what is enforced, not what we hope is enforced.
 *
 *   linux-bwrap        bubblewrap: no network, read-only root, host home/app hidden, private /tmp, own PID ns
 *   macos-sandbox-exec Seatbelt profile: no network, writes confined to the sandbox, host home unreadable
 *   linux-unshare-net  network namespace only (no egress); filesystem not confined
 *   none               environment scrubbing only. Payload can reach the network and the host filesystem.
 */

function which(bin) {
  const r = spawnSync('sh', ['-c', `command -v ${bin}`], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

function realpathOrSelf(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return p;
  }
}

function seatbeltProfile({ liveDir, traceDir, hideDirs }) {
  const q = (p) => JSON.stringify(realpathOrSelf(p));
  return [
    '(version 1)',
    '(allow default)',
    '(deny network*)',
    '(deny file-write*)',
    `(allow file-write* (subpath ${q(liveDir)}) (subpath ${q(traceDir)}) (literal "/dev/null") (literal "/dev/tty") (literal "/dev/dtracehelper") (regex #"^/dev/fd/"))`,
    ...hideDirs.map((d) => `(deny file-read* (subpath ${q(d)}))`)
  ].join('\n');
}

function dirsToHide(liveDir) {
  // Hide the real user's home and the Doppel app directory from the payload,
  // unless the sandbox itself lives inside them.
  const live = realpathOrSelf(liveDir);
  return [os.homedir(), path.resolve(__dirname, '..')]
    .map(realpathOrSelf)
    .filter((d, i, arr) => d && d !== '/' && arr.indexOf(d) === i)
    .filter((d) => !live.startsWith(d + path.sep) && live !== d);
}

function bwrapArgs({ liveDir, traceDir, shimDir, binary, args }) {
  const hide = dirsToHide(liveDir).flatMap((d) => ['--tmpfs', d]);
  // Parent dirs of bind targets that bwrap would otherwise create as 0700 (unreadable once privileges drop).
  const parents = new Set();
  for (const target of [liveDir, traceDir, shimDir].filter(Boolean)) {
    let d = path.dirname(target);
    while (d.startsWith('/tmp/') && d !== '/tmp') {
      parents.add(d);
      d = path.dirname(d);
    }
  }
  const mkParents = Array.from(parents)
    .sort((a, b) => a.length - b.length)
    .flatMap((d) => ['--perms', '0755', '--dir', d]);
  return [
    '--ro-bind', '/', '/',
    '--dev', '/dev',
    '--proc', '/proc',
    '--perms', '1777', '--tmpfs', '/tmp',
    ...mkParents,
    ...hide,
    '--bind', liveDir, liveDir,
    '--bind', traceDir, traceDir,
    ...(shimDir ? ['--ro-bind', shimDir, shimDir] : []),
    '--unshare-net', '--unshare-pid', '--unshare-ipc', '--unshare-uts',
    '--die-with-parent', '--new-session',
    '--chdir', liveDir,
    '--', binary, ...args
  ];
}

const isRoot = () => typeof process.getuid === 'function' && process.getuid() === 0;
const canSudo = () => !isRoot() && spawnSync('sudo', ['-n', 'true'], { stdio: 'ignore', timeout: 5000 }).status === 0;

const STRATEGIES = {
  'linux-bwrap': {
    available: () => process.platform === 'linux' && which('bwrap'),
    network: 'blocked',
    filesystem: 'confined',
    description: 'bubblewrap: network namespace with no interfaces, read-only root, private /tmp, host home and app dir hidden, separate PID namespace',
    wrap(opts) {
      return { cmd: 'bwrap', args: bwrapArgs(opts) };
    }
  },
  // Some hosts (e.g. a Sprite's default user) carry file capabilities that make rootless bwrap refuse to start.
  // There bwrap is launched through passwordless sudo and immediately drops back to the unprivileged user.
  // bwrap always sets PR_SET_NO_NEW_PRIVS, so a payload cannot use setuid binaries such as sudo to escalate.
  'linux-bwrap-sudo': {
    available: () => process.platform === 'linux' && which('bwrap') && which('setpriv') && canSudo(),
    network: 'blocked',
    filesystem: 'confined',
    description: 'bubblewrap launched via sudo, payload runs as the unprivileged user with no_new_privs: no network, read-only root, private /tmp, host home and app dir hidden',
    wrap(opts) {
      const uid = String(process.getuid());
      const gid = String(process.getgid());
      const envPairs = Object.entries(opts.env || {}).map(([k, v]) => `${k}=${v}`);
      const all = bwrapArgs(opts);
      const sep = all.indexOf('--');
      // bwrap runs as root (no user namespace); setpriv drops the payload to this user with every capability cleared.
      const drop = [which('setpriv'), `--reuid=${uid}`, `--regid=${gid}`, '--clear-groups', '--inh-caps=-all', '--bounding-set=-all', '--'];
      return {
        cmd: 'sudo',
        args: ['-n', '/usr/bin/env', '-i', ...envPairs, which('bwrap'), ...all.slice(0, sep), '--', ...drop, ...all.slice(sep + 1)]
      };
    }
  },
  'macos-sandbox-exec': {
    available: () => process.platform === 'darwin' && which('sandbox-exec'),
    network: 'blocked',
    filesystem: 'confined',
    description: 'macOS Seatbelt (sandbox-exec): all network denied, writes confined to the sandbox, host home and app dir unreadable',
    wrap({ liveDir, traceDir, binary, args }) {
      const profile = seatbeltProfile({ liveDir, traceDir, hideDirs: dirsToHide(liveDir) });
      return { cmd: 'sandbox-exec', args: ['-p', profile, binary, ...args] };
    }
  },
  'linux-unshare-net': {
    available: () => process.platform === 'linux' && which('unshare'),
    network: 'blocked',
    filesystem: 'unconfined',
    description: 'unshare network namespace: no egress, but the filesystem is not confined beyond the scrubbed environment',
    wrap({ binary, args }) {
      const rootless = typeof process.getuid === 'function' && process.getuid() !== 0;
      return { cmd: 'unshare', args: [...(rootless ? ['--map-root-user'] : []), '--net', '--', binary, ...args] };
    }
  },
  none: {
    available: () => true,
    network: 'open',
    filesystem: 'unconfined',
    description: 'NO process isolation available on this host: only the environment is scrubbed. Do not run real untrusted code in this mode.',
    wrap({ binary, args }) {
      return { cmd: binary, args };
    }
  }
};

const ORDER = ['linux-bwrap', 'linux-bwrap-sudo', 'macos-sandbox-exec', 'linux-unshare-net', 'none'];

function probe(name, ctx) {
  const s = STRATEGIES[name];
  if (!s.available()) return false;
  if (name === 'none') return true;
  const trueBin = which('true') || '/usr/bin/true';
  const { cmd, args } = s.wrap({ ...ctx, binary: trueBin, args: [] });
  const r = spawnSync(cmd, args, { stdio: 'ignore', timeout: 5000 });
  return r.status === 0;
}

function selectIsolation({ liveDir, traceDir, shimDir }) {
  const forced = process.env.DOPPEL_ISOLATION;
  const ctx = { liveDir, traceDir, shimDir };
  const candidates = forced && forced !== 'auto' ? [forced] : ORDER;
  const tried = [];
  for (const name of candidates) {
    if (!STRATEGIES[name]) {
      tried.push(`${name}: unknown`);
      continue;
    }
    if (probe(name, ctx)) {
      const s = STRATEGIES[name];
      return {
        strategy: name,
        network: s.network,
        filesystem: s.filesystem,
        description: s.description,
        probed: tried.concat(`${name}: ok`),
        wrap: (opts) => s.wrap({ liveDir, traceDir, shimDir, ...opts })
      };
    }
    tried.push(`${name}: unavailable`);
  }
  const s = STRATEGIES.none;
  return {
    strategy: 'none',
    network: s.network,
    filesystem: s.filesystem,
    description: s.description,
    probed: tried,
    wrap: (opts) => s.wrap(opts)
  };
}

module.exports = { selectIsolation };
