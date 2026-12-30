'use strict';
// Runs the packaged UI smoke tests one after another against dist/Maxwell.
//   npm run smoke:all                  every test below
//   npm run smoke:all -- --filter swarm only tests whose name contains "swarm"
//   npm run smoke:all -- --source      against src/ instead of the built archive
// Prints a pass or fail table and exits 1 if any test fails. Full output for
// each test is kept in dist/smoke-logs/<name>.log.
// MAXWELL_SMOKE_SKIP=name,name skips tests for a one-off run; skipped tests
// show as SKIP. Since 0.76 the release workflow skips none.
const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const SMOKES = ['smoke', 'parallel-chat-smoke', 'parallel-tools-smoke', 'extensions-smoke', 'picture-smoke', 'undo-smoke',
  'update-smoke', 'viewer-smoke', 'palette-smoke', 'preview-smoke', 'diagrams-smoke', 'voice-smoke', 'moonshine-smoke', 'memory-smoke', 'swarm-smoke', 'easy-swarm-smoke',
  // 0.49: offline smokes that ran only by hand before. file-smoke needs the Python fixtures (SETUP.md), so it stays manual.
  'browser-smoke', 'colab-smoke', 'project-import-smoke', 'web-generate-smoke', 'native-smoke',
  // 0.71
  'live-checks-smoke',
  // 0.76
  'vault-smoke',
  // 0.83
  'gather-smoke',
  // 0.89: saved prompts, @ files, find in chat and archive.
  'daily-smoke',
  // 0.93: the assistant browser panel.
  'agent-browser-smoke',
  // 0.94: steering, the Board and pull requests.
  'board-smoke', 'context-smoke',
  // 0.96: kill Maxwell mid-reply and open the profile again.
  'crash-smoke',
  // 0.97: a tool's own page (MCP Apps) in its sandboxed window; Knowledge folders and ACP agents.
  'mcp-app-smoke', 'knowledge-smoke',
  // 0.98: another chat on request, the cost estimate and the API context meter.
  'chats-smoke',
  // 1.1: each assistant's own files on this PC.
  'own-files-smoke',
  // Maxwell Master (docs/MASTER.md): the Master tab and window in the Master edition.
  'master-smoke',
  // 0.93.2: file previews, with the fixtures npm run verify makes from dist/test-python (SETUP.md).
  'file-smoke'];
const TIMEOUT = 5 * 60_000;
const skipList = (env = process.env) => String(env.MAXWELL_SMOKE_SKIP || '').split(',').map(s => s.trim()).filter(Boolean);
const root = path.resolve(__dirname, '..');
const platform = require('../src/platform.cjs');
const fixtures = path.join(root, 'dist', 'fixtures');
const testPython = path.join(root, 'dist', 'test-python', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
// The Python Maxwell reads documents with: Codex's, as for users, else the test environment.
const codexPython = path.join(os.homedir(), '.cache', 'codex-runtimes', 'codex-primary-runtime', 'dependencies', 'python', 'python.exe');

function options(argv) {
  const at = argv.indexOf('--filter');
  const filter = at >= 0 ? argv[at + 1] : '';
  if (at >= 0 && !filter) throw new Error('Give a name after --filter.');
  return { filter, source: argv.includes('--source') };
}

function builtVersion() {
  const archive = path.join(root, 'dist', 'Maxwell', 'resources', 'app.asar');
  if (!fs.existsSync(archive)) return '';
  return JSON.parse(require('@electron/asar').extractFile(archive, 'package.json')).version;
}

// Each smoke test gets its own temporary folder (its profile, projects and logs),
// removed when it ends, so a run leaves nothing in %TEMP%. Folders an earlier run
// could not remove (a file still open) go once they are an hour old.
function sweepTemp(now = Date.now()) {
  for (const name of fs.readdirSync(os.tmpdir())) {
    if (!/^maxwell-smoke-[a-z-]+-[A-Za-z0-9]{6}$/.test(name)) continue;
    const full = path.join(os.tmpdir(), name);
    try { if (now - fs.statSync(full).mtimeMs > 3600_000) fs.rmSync(full, { recursive: true, force: true }); } catch { /* still in use */ }
  }
}

function runOne(electron, name, source, log) {
  return new Promise(resolve => {
    const started = Date.now();
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'maxwell-smoke-' + name + '-'));
    // undo-smoke commits from Maxwell's review window, so git needs a name.
    const env = { ...process.env, GIT_AUTHOR_NAME: 'Gambit Smoke', GIT_AUTHOR_EMAIL: 'smoke@example.invalid',
      GIT_COMMITTER_NAME: 'Gambit Smoke', GIT_COMMITTER_EMAIL: 'smoke@example.invalid', TEMP: temp, TMP: temp, TMPDIR: temp };
    if (name === 'file-smoke') {
      env.GAMBIT_FIXTURES = fixtures;
      if (!env.GAMBIT_READER_PYTHON && !fs.existsSync(codexPython)) env.GAMBIT_READER_PYTHON = testPython;
    }
    delete env.ELECTRON_RUN_AS_NODE;
    const child = childProcess.spawn(electron, [path.join('test', name + '.cjs'), ...(source ? [] : ['--archive'])],
      { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], ...platform.group() });
    const out = fs.createWriteStream(log);
    let tail = '';
    const keep = chunk => { out.write(chunk); tail = (tail + chunk).slice(-4000); };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      // The smoke and everything it started (taskkill /t on Windows, the process group elsewhere).
      platform.stopTree(child, { sync: true });
    }, TIMEOUT);
    child.on('error', error => keep('\n' + error.message + '\n'));
    child.on('close', code => {
      clearTimeout(timer);
      out.end();
      try { fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* swept on a later run */ }
      resolve({ name, ok: code === 0 && !timedOut, code, timedOut, seconds: (Date.now() - started) / 1000, tail });
    });
  });
}

async function main() {
  const { filter, source } = options(process.argv.slice(2));
  const names = SMOKES.filter(name => name.includes(filter));
  sweepTemp();
  if (!names.length) throw new Error('No smoke test matches "' + filter + '".');
  for (const name of names) if (!fs.existsSync(path.join(root, 'test', name + '.cjs'))) throw new Error('Missing test/' + name + '.cjs');
  if (!source) {
    const version = builtVersion();
    const wanted = require('../package.json').version;
    if (version !== wanted) throw new Error(version ? 'dist/Maxwell is ' + version + ', not ' + wanted + '. Run npm run build first.' : 'No dist/Maxwell build. Run npm run build first.');
  }
  const electron = require('electron');
  const logs = path.join(root, 'dist', 'smoke-logs');
  fs.mkdirSync(logs, { recursive: true });
  console.log('Running ' + names.length + ' smoke test' + (names.length === 1 ? '' : 's') + ' against ' + (source ? 'src/' : 'dist/Maxwell') + '.');
  const results = [];
  const skip = skipList();
  for (const name of skip) if (!SMOKES.includes(name)) throw new Error('MAXWELL_SMOKE_SKIP names an unknown smoke test: ' + name);
  for (const name of names) {
    if (skip.includes(name)) { console.log('SKIP ' + name.padEnd(22) + '  (MAXWELL_SMOKE_SKIP)'); continue; }
    if (name === 'file-smoke' && !fs.existsSync(path.join(fixtures, 'clip.webm'))) { console.log('SKIP ' + name.padEnd(22) + '  (no dist/fixtures: create dist/test-python as in SETUP.md and run npm run verify)'); continue; }
    const result = await runOne(electron, name, source, path.join(logs, name + '.log'));
    results.push(result);
    console.log((result.ok ? 'PASS ' : 'FAIL ') + name.padEnd(22) + result.seconds.toFixed(1).padStart(7) + ' s' +
      (result.ok ? '' : result.timedOut ? '  (timed out)' : '  (exit ' + result.code + ')'));
  }
  const failed = results.filter(r => !r.ok);
  for (const r of failed) console.log('\n--- ' + r.name + ' (last output; full log in dist/smoke-logs/' + r.name + '.log) ---\n' + r.tail.trim().split('\n').slice(-25).join('\n'));
  const total = results.reduce((sum, r) => sum + r.seconds, 0);
  const skipped = names.length - results.length;
  console.log('\n' + (failed.length ? 'FAILED · ' + failed.length + ' of ' : 'PASS · all ') + results.length + ' smoke tests (' + Math.round(total) + ' s)' + (skipped ? ', ' + skipped + ' skipped' : '') + '.');
  if (failed.length) process.exitCode = 1;
}

if (require.main === module) main().catch(error => { console.error('FAIL: ' + error.message); process.exitCode = 1; });
module.exports = { SMOKES, options, skipList };
