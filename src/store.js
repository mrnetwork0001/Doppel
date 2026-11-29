const fs = require('fs');
const os = require('os');
const path = require('path');

/**
 * Small persistent store (JSON files) for run reports, the subject index used by badges, and drift watches.
 * Lives in the user's home by default, which the isolation layer hides from payloads.
 */
const DATA_DIR = process.env.DOPPEL_DATA_DIR || path.join(os.homedir(), '.local', 'share', 'doppel');
const RUNS_DIR = path.join(DATA_DIR, 'runs');
const INDEX_FILE = path.join(DATA_DIR, 'index.json');
const WATCHES_FILE = path.join(DATA_DIR, 'watches.json');
const MAX_RUN_FILES = Number(process.env.DOPPEL_MAX_RUN_FILES || 500);

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

class Store {
  constructor() {
    fs.mkdirSync(RUNS_DIR, { recursive: true, mode: 0o700 });
    this.index = readJson(INDEX_FILE, { subjects: {}, runs: [] });
    if (!this.index.subjects) this.index.subjects = {};
    if (!Array.isArray(this.index.runs)) this.index.runs = [];
  }

  dataDir() {
    return DATA_DIR;
  }

  saveRun(run, summary) {
    fs.writeFileSync(path.join(RUNS_DIR, `${run.runId}.json`), JSON.stringify(run));
    this.index.runs.unshift(summary);
    if (run.subject) {
      this.index.subjects[run.subject.key] = { ...summary, subject: run.subject };
    }
    while (this.index.runs.length > MAX_RUN_FILES) {
      const old = this.index.runs.pop();
      const stillReferenced = Object.values(this.index.subjects).some((s) => s.runId === old.runId);
      if (!stillReferenced) fs.rmSync(path.join(RUNS_DIR, `${old.runId}.json`), { force: true });
    }
    writeJsonAtomic(INDEX_FILE, this.index);
  }

  getRun(runId) {
    if (!/^[\w-]+$/.test(runId)) return null;
    return readJson(path.join(RUNS_DIR, `${runId}.json`), null);
  }

  recentRuns(n = 20) {
    return this.index.runs.slice(0, n);
  }

  latestForSubject(key) {
    return this.index.subjects[key] || null;
  }

  loadWatches() {
    return readJson(WATCHES_FILE, []);
  }

  saveWatches(watches) {
    writeJsonAtomic(WATCHES_FILE, watches);
  }
}

module.exports = { Store, DATA_DIR };
