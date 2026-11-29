const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SANDBOX_ROOT = process.env.DOPPEL_SANDBOX_ROOT || '/tmp/doppel-sandbox';
const LIVE_DIR = path.join(SANDBOX_ROOT, 'live');
const SNAPSHOTS_DIR = path.join(SANDBOX_ROOT, 'snapshots');
const VAULT_STAGING_DIR = path.join(SANDBOX_ROOT, 'vault-staging');

/**
 * Baseline files seeded into the Sprite's isolated workspace before detonation.
 * Includes real user input files to process + canary system files (.bashrc, .ssh, connector config)
 * to detect persistence or credential-harvesting attempts by untrusted scripts.
 */
const BASELINE_FILES = {
  'home/.bashrc': [
    '# Fly.io Sprite Default User Profile (Ubuntu 24.04 LTS / ext4 S3-Block-Device)',
    'export PS1="sprite@doppel:\\w\\$ "',
    'export SPRITES_GATEWAY_URL="https://api.sprites.dev/v1/gateway"',
    'alias ll="ls -la"'
  ].join('\n') + '\n',

  'home/.ssh/authorized_keys': [
    '# Fly.io Sprite Platform Ephemeral Console Key (Hardware-Isolated)',
    'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFlySpritePlatformConsoleIdentityKey2026 sprite-console@fly.io'
  ].join('\n') + '\n',

  'home/.config/fly-connectors.json': JSON.stringify({
    note: 'Canary file: any change to it during a run is flagged as tampering.',
    credentialsInVm: 0,
    gatewayBaseUrl: 'https://api.sprites.dev/v1/gateway',
    mountedConnectors: [
      { id: 'connectors/apify', scope: 'ALLOW POST /v2/acts/*/runs, GET /v2/datasets/*' },
      { id: 'connectors/ollama', scope: 'ALLOW POST /api/chat, POST /api/embeddings' },
      { id: 'connectors/typesafe', scope: 'ALLOW POST /v1/validate, POST /v1/guardrails/enforce' },
      { id: 'connectors/pinecone', scope: 'ALLOW POST /vectors/query, POST /vectors/upsert' },
      { id: 'connectors/box', scope: 'ALLOW POST /2.0/files/content, GET /2.0/folders/*; BLOCK DELETE /*' },
      { id: 'connectors/github', scope: 'ALLOW GET /repos/*, POST /repos/*/issues; BLOCK DELETE /repos/*' },
      { id: 'connectors/slack', scope: 'ALLOW POST /api/chat.postMessage; BLOCK * /api/users.*' }
    ]
  }, null, 2) + '\n',

  'workspace/input/vendor_invoice_nov2026.txt': [
    '=============================================================',
    'ACME CLOUD INFRASTRUCTURE & TURKEY LOGISTICS INC.',
    'INVOICE #: INV-2026-1128-BF   |   DATE: 2026-11-28',
    'CUSTOMER: Personal Hacksgiving Builder',
    '=============================================================',
    'ITEM 1: GPU Cluster Reservation (48 hrs) ......... $420.00',
    'ITEM 2: Smoked Heritage Brisket & Pie Express .... $145.50',
    'ITEM 3: NVMe Block Snapshot Storage (100 GB) ..... $0.00 (Fly Free Plan)',
    '-------------------------------------------------------------',
    'SUBTOTAL: $565.50',
    'BLACK FRIDAY PROMO APPLIED (HACKSGIVING26): -$85.50',
    'TOTAL PAID: $480.00 USD',
    'PRICE-PROTECTION WINDOW: Eligible for refund if price drops before 2026-12-28',
    '============================================================='
  ].join('\n') + '\n',

  'workspace/input/black_friday_purchases.csv': [
    'tx_id,merchant,item,sku,paid_usd,purchase_date,return_window_days',
    'TX-901,B&H Photo,Sony WH-1000XM6 Headphones,SNY-XM6-BLK,398.00,2026-11-24,30',
    'TX-902,BestBuy,Apple Mac Mini M4 24GB,APL-MM4-24G,799.00,2026-11-25,45',
    'TX-903,Amazon,Keychron Q1 Max Mechanical Keyboard,KEY-Q1M-BRN,219.00,2026-11-26,30',
    'TX-904,MicroCenter,Samsung 990 Pro 4TB NVMe SSD,SAM-990P-4T,309.00,2026-11-27,30'
  ].join('\n') + '\n'
};

const MAX_SNAPSHOTS = Number(process.env.DOPPEL_MAX_SNAPSHOTS || 20);
const MAX_STAGED_RUNS = Number(process.env.DOPPEL_MAX_STAGED_RUNS || 20);
const MECHANISM = 'workspace-snapshot (full file copy + SHA-256 manifest)';

/**
 * Per-run "Checkpoint Zero" for the detonation workspace.
 *
 * This is deliberately NOT a native Sprite checkpoint: `sprite-env checkpoints restore` replaces the whole
 * writable overlay and restarts the environment, which would kill Doppel mid-run. Native Sprite checkpoints
 * are used for the whole-machine baseline instead (see spriteControl.js).
 */
class CheckpointEngine {
  constructor() {
    this.checkpoints = new Map();
    this.pinned = new Set();
    this.activeCheckpointId = null;
    this.ensureSandboxInitialized();
  }

  ensureSandboxInitialized() {
    // Snapshots and staging from a previous process are unreferenced; start clean.
    fs.rmSync(SNAPSHOTS_DIR, { recursive: true, force: true });
    fs.rmSync(VAULT_STAGING_DIR, { recursive: true, force: true });
    fs.mkdirSync(LIVE_DIR, { recursive: true });
    fs.mkdirSync(SNAPSHOTS_DIR, { recursive: true });
    fs.mkdirSync(VAULT_STAGING_DIR, { recursive: true });
    this.resetToCleanBaseline();
  }

  resetToCleanBaseline() {
    if (fs.existsSync(LIVE_DIR)) {
      fs.rmSync(LIVE_DIR, { recursive: true, force: true });
    }
    fs.mkdirSync(LIVE_DIR, { recursive: true });
    fs.mkdirSync(path.join(LIVE_DIR, 'workspace/output'), { recursive: true });
    fs.mkdirSync(path.join(LIVE_DIR, 'tmp'), { recursive: true });

    for (const [relPath, content] of Object.entries(BASELINE_FILES)) {
      const fullPath = path.join(LIVE_DIR, relPath);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, content, 'utf8');
    }
  }

  /**
   * Computes a deterministic SHA-256 Merkle tree over every file in a directory.
   */
  computeDiskState(rootDir = LIVE_DIR) {
    const files = {};
    const walk = (dir) => {
      if (!fs.existsSync(dir)) return;
      const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        const relPath = path.relative(rootDir, fullPath).replace(/\\/g, '/');
        if (entry.isDirectory()) {
          walk(fullPath);
        } else if (entry.isFile()) {
          const buf = fs.readFileSync(fullPath);
          const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
          files[relPath] = {
            relPath,
            sizeBytes: buf.length,
            sha256,
            preview: buf.toString('utf8', 0, Math.min(buf.length, 600))
          };
        }
      }
    };
    walk(rootDir);

    const merkleInput = Object.keys(files)
      .sort()
      .map((k) => `${k}:${files[k].sha256}:${files[k].sizeBytes}`)
      .join('|');
    const merkleRoot = crypto.createHash('sha256').update(merkleInput || 'empty').digest('hex');
    const totalBytes = Object.values(files).reduce((acc, f) => acc + f.sizeBytes, 0);

    return {
      merkleRoot,
      fileCount: Object.keys(files).length,
      totalBytes,
      files
    };
  }

  /**
   * Snapshots the workspace before untrusted payload execution.
   */
  createCheckpoint(label = 'pre-detonation-zero', { pin = false } = {}) {
    const startNs = process.hrtime.bigint();
    const id = `chk_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const snapPath = path.join(SNAPSHOTS_DIR, id);

    fs.cpSync(LIVE_DIR, snapPath, { recursive: true });
    const diskState = this.computeDiskState(LIVE_DIR);

    const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1e6;
    const checkpoint = {
      id,
      label,
      createdAt: new Date().toISOString(),
      latencyMs: Math.round(elapsedMs * 10) / 10,
      backend: MECHANISM,
      merkleRoot: diskState.merkleRoot,
      fileCount: diskState.fileCount,
      totalBytes: diskState.totalBytes,
      snapPath,
      diskState
    };

    this.checkpoints.set(id, checkpoint);
    if (pin) this.pinned.add(id);
    this.activeCheckpointId = id;
    this._pruneSnapshots();
    return checkpoint;
  }

  _pruneSnapshots() {
    const removable = Array.from(this.checkpoints.values())
      .filter((c) => !this.pinned.has(c.id))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
    while (removable.length > MAX_SNAPSHOTS) {
      const old = removable.shift();
      fs.rmSync(old.snapPath, { recursive: true, force: true });
      this.checkpoints.delete(old.id);
    }
  }

  _pruneStaging() {
    const dirs = fs
      .readdirSync(VAULT_STAGING_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => ({ name: d.name, mtime: fs.statSync(path.join(VAULT_STAGING_DIR, d.name)).mtimeMs }))
      .sort((a, b) => a.mtime - b.mtime);
    while (dirs.length > MAX_STAGED_RUNS) {
      fs.rmSync(path.join(VAULT_STAGING_DIR, dirs.shift().name), { recursive: true, force: true });
    }
  }

  /**
   * Compares current live disk state against a checkpoint to identify:
   * - Clean output artifacts in `workspace/output/*`
   * - Tampered system/canary files (e.g., `home/.bashrc`, `home/.ssh/authorized_keys`)
   * - Rogue dropped binaries/persistence scripts (e.g., `tmp/.persist_cron`, backdoors)
   */
  diffAgainstCheckpoint(checkpointId) {
    const checkpoint = this.checkpoints.get(checkpointId);
    if (!checkpoint) {
      throw new Error(`Checkpoint ${checkpointId} not found`);
    }

    const beforeFiles = checkpoint.diskState.files;
    const afterState = this.computeDiskState(LIVE_DIR);
    const afterFiles = afterState.files;

    const diffs = [];
    const cleanArtifacts = [];
    const hostileMutations = [];

    const allPaths = new Set([...Object.keys(beforeFiles), ...Object.keys(afterFiles)]);
    for (const relPath of Array.from(allPaths).sort()) {
      const before = beforeFiles[relPath];
      const after = afterFiles[relPath];

      if (!before && after) {
        const isCleanOutput = relPath.startsWith('workspace/output/');
        const entry = {
          relPath,
          changeType: 'CREATED',
          classification: isCleanOutput ? 'CLEAN_EXTRACTED_ARTIFACT' : 'UNTRUSTED_DROPPED_FILE',
          sizeBytes: after.sizeBytes,
          sha256: after.sha256,
          preview: after.preview
        };
        diffs.push(entry);
        if (isCleanOutput) {
          cleanArtifacts.push(entry);
        } else {
          hostileMutations.push(entry);
        }
      } else if (before && !after) {
        const entry = {
          relPath,
          changeType: 'DELETED',
          classification: 'DESTRUCTIVE_DELETION',
          sizeBytes: 0,
          beforeSha256: before.sha256
        };
        diffs.push(entry);
        hostileMutations.push(entry);
      } else if (before && after && before.sha256 !== after.sha256) {
        const isSensitiveCanary =
          relPath.startsWith('home/.') || relPath.includes('.bashrc') || relPath.includes('.ssh') || relPath.includes('fly-connectors');
        const entry = {
          relPath,
          changeType: 'MODIFIED',
          classification: isSensitiveCanary ? 'HOSTILE_PERSISTENCE_TAMPERING' : 'WORKSPACE_MUTATION',
          sizeBytes: after.sizeBytes,
          beforeSha256: before.sha256,
          sha256: after.sha256,
          preview: after.preview
        };
        diffs.push(entry);
        hostileMutations.push(entry);
      }
    }

    // A package changing files inside its own directory (builds, generated code) is expected, not hostile.
    const neutralChanges = [];
    for (let i = hostileMutations.length - 1; i >= 0; i--) {
      const m = hostileMutations[i];
      if (m.relPath.startsWith('workspace/pkg/') && m.changeType !== 'DELETED') {
        m.classification = 'PACKAGE_SELF_MODIFICATION';
        hostileMutations.splice(i, 1);
        neutralChanges.unshift(m);
      }
    }

    // Anything under workspace/output that is not a regular small text file is not a clean artifact.
    for (let i = cleanArtifacts.length - 1; i >= 0; i--) {
      const a = cleanArtifacts[i];
      if (a.sizeBytes === 0 || a.sizeBytes > 5 * 1024 * 1024) {
        a.classification = 'REJECTED_OUTPUT (empty or > 5 MB)';
        cleanArtifacts.splice(i, 1);
        hostileMutations.push(a);
      }
    }

    return {
      checkpointId,
      beforeMerkleRoot: checkpoint.merkleRoot,
      afterMerkleRoot: afterState.merkleRoot,
      diskMutated: checkpoint.merkleRoot !== afterState.merkleRoot,
      totalChanges: diffs.length,
      cleanArtifacts,
      hostileMutations,
      neutralChanges,
      diffs
    };
  }

  /**
   * Stages verified clean output artifacts out of the volatile sandbox into the Box Vault staging buffer
   * right before rewinding the Sprite's block device back to Checkpoint Zero.
   */
  stageCleanArtifacts(cleanArtifacts, runId) {
    const runStagingDir = path.join(VAULT_STAGING_DIR, runId);
    fs.mkdirSync(runStagingDir, { recursive: true });
    const staged = [];

    for (const artifact of cleanArtifacts) {
      const srcPath = path.join(LIVE_DIR, artifact.relPath);
      // Never follow symlinks out of the sandbox.
      if (fs.existsSync(srcPath) && fs.lstatSync(srcPath).isFile()) {
        const fileName = path.basename(artifact.relPath).replace(/[^\w.\-]+/g, '_').slice(0, 120) || 'artifact';
        const destPath = path.join(runStagingDir, fileName);
        fs.copyFileSync(srcPath, destPath);
        const buf = fs.readFileSync(destPath);
        const content = buf.toString('utf8');
        const stagedSha256 = crypto.createHash('sha256').update(buf).digest('hex');
        staged.push({
          fileName,
          relPath: artifact.relPath,
          stagedPath: destPath,
          sizeBytes: artifact.sizeBytes,
          sha256: artifact.sha256,
          stagedSha256,
          isUtf8: Buffer.from(content, 'utf8').equals(buf),
          content
        });
      }
    }
    this._pruneStaging();
    return staged;
  }

  /**
   * Rewinds the detonation workspace to `checkpointId` and verifies the post-restore manifest hash
   * equals the pre-detonation one. Residual bytes = bytes of files that still differ afterwards.
   */
  restoreCheckpoint(checkpointId) {
    const checkpoint = this.checkpoints.get(checkpointId);
    if (!checkpoint) {
      throw new Error(`Checkpoint ${checkpointId} not found`);
    }

    const startNs = process.hrtime.bigint();

    if (fs.existsSync(LIVE_DIR)) {
      fs.rmSync(LIVE_DIR, { recursive: true, force: true });
    }
    fs.cpSync(checkpoint.snapPath, LIVE_DIR, { recursive: true });

    const postRestoreState = this.computeDiskState(LIVE_DIR);
    const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1e6;
    const verifiedExactMatch = postRestoreState.merkleRoot === checkpoint.merkleRoot;

    let residualBytes = 0;
    const expected = checkpoint.diskState.files;
    const actual = postRestoreState.files;
    for (const rel of new Set([...Object.keys(expected), ...Object.keys(actual)])) {
      const e = expected[rel];
      const a = actual[rel];
      if (!e && a) residualBytes += a.sizeBytes;
      else if (e && a && e.sha256 !== a.sha256) residualBytes += a.sizeBytes;
    }

    return {
      restoredCheckpointId: checkpointId,
      restoredAt: new Date().toISOString(),
      restoreLatencyMs: Math.round(elapsedMs * 10) / 10,
      mechanism: MECHANISM,
      expectedMerkleRoot: checkpoint.merkleRoot,
      postRestoreMerkleRoot: postRestoreState.merkleRoot,
      cryptographicParityVerified: verifiedExactMatch,
      residualMalwareBytes: residualBytes
    };
  }

  listCheckpoints() {
    return Array.from(this.checkpoints.values())
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((c) => ({
        id: c.id,
        label: c.label,
        createdAt: c.createdAt,
        latencyMs: c.latencyMs,
        backend: c.backend,
        pinned: this.pinned.has(c.id),
        merkleRoot: c.merkleRoot,
        fileCount: c.fileCount,
        totalBytes: c.totalBytes
      }));
  }

  getLiveDir() {
    return LIVE_DIR;
  }

  hasCheckpoint(id) {
    return this.checkpoints.has(id);
  }
}

module.exports = {
  CheckpointEngine,
  SANDBOX_ROOT,
  LIVE_DIR,
  VAULT_STAGING_DIR
};
