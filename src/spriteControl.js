const { spawnSync } = require('child_process');

/**
 * Native Fly Sprite controls (only when running inside a Sprite, i.e. `sprite-env` is on PATH).
 *
 * Docs: https://docs.fly.io/sprites/concepts/checkpoints
 *   sprite-env checkpoints create --comment "..."   -> sequential ids v0, v1, ...
 *   sprite-env checkpoints list
 *   sprite-env checkpoints restore v4               -> replaces the writable overlay AND restarts the environment
 *
 * Because restore restarts everything (including Doppel), it is never used per run. It is exposed as an
 * explicit, admin-only "rewind the whole Sprite" action; Doppel comes back as a registered Sprite service.
 */

function hasSpriteEnv() {
  return spawnSync('sh', ['-c', 'command -v sprite-env'], { stdio: 'ignore' }).status === 0;
}

function run(args, timeout = 15000) {
  const r = spawnSync('sprite-env', args, { encoding: 'utf8', timeout });
  return {
    ok: r.status === 0,
    exitCode: r.status,
    stdout: (r.stdout || '').trim(),
    stderr: (r.stderr || '').trim() || (r.error ? r.error.message : '')
  };
}

class SpriteControl {
  constructor() {
    this.available = hasSpriteEnv();
    this.meta = {};
    if (this.available) {
      const r = run(['info'], 5000);
      try {
        this.meta = JSON.parse(r.stdout);
      } catch {
        this.meta = {};
      }
    }
  }

  info() {
    return {
      onSprite: this.available,
      spriteName: process.env.SPRITE_NAME || this.meta.sprite_name || null,
      spriteUrl: this.meta.sprite_url || null,
      flyApp: process.env.FLY_APP_NAME || null,
      flyMachineId: process.env.FLY_MACHINE_ID || null
    };
  }

  listCheckpoints() {
    if (!this.available) return { ok: false, error: 'Not running inside a Fly Sprite (sprite-env not found).' };
    return run(['checkpoints', 'list']);
  }

  createCheckpoint(comment) {
    if (!this.available) return { ok: false, error: 'Not running inside a Fly Sprite (sprite-env not found).' };
    const safe = String(comment || 'doppel').replace(/[^\w .:-]/g, '').slice(0, 120);
    const r = run(['checkpoints', 'create', '--comment', safe], 60000);
    const id = (r.stdout.match(/\bv\d+\b/) || [])[0] || null;
    return { ...r, checkpointId: id };
  }

  restoreCheckpoint(id) {
    if (!this.available) return { ok: false, error: 'Not running inside a Fly Sprite (sprite-env not found).' };
    if (!/^(v\d+|auto-[\w-]+)$/.test(String(id || ''))) return { ok: false, error: 'Invalid checkpoint id (expected v<N>).' };
    // Returns immediately; the Sprite restarts shortly after.
    return run(['checkpoints', 'restore', id]);
  }
}

module.exports = { SpriteControl };
