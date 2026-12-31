'use strict';
require('./own-temp.cjs'); // nothing left in %TEMP%
// Maxwell Master updating itself (src/master-selfupdate.cjs): finding the Windows package,
// downloading and checking it, unpacking it beside the install, the waiter that swaps the
// folders, and when the app installs it. The waiter's PowerShell runs for real on Windows.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const update = require('../src/master-update.cjs');
const su = require('../src/master-selfupdate.cjs');
const { MasterEngine } = require('../src/master-engine.cjs');

const temp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'msu-')));
const BASE = 'https://github.com/Nyquest-ai/maxwell-master/releases/download/';
const asset = (tag, name) => ({ name, size: 10, browser_download_url: BASE + tag + '/' + name });
const release = (label, assets) => ({ tag_name: 'master-v' + label, prerelease: true, draft: false, html_url: 'https://github.com/Nyquest-ai/maxwell-master/releases/tag/master-v' + label, assets });
const zipName = label => 'Maxwell-Master-' + label + '-win-x64.zip';

test('the check finds the Windows package and its checksum, only at the release’s own address', () => {
  const tag = 'master-v1.1.0-rc.1', name = zipName('1.1.0-rc.1');
  const found = update.pick([release('1.1.0-rc.1', [asset(tag, name), asset(tag, name + '.sha256')])], '1.1.0');
  assert.deepEqual(found.windows, { zip: { name, url: BASE + tag + '/' + name, size: 10 }, sum: { url: BASE + tag + '/' + name + '.sha256' } });
  // No checksum, or a file from elsewhere: no Windows package, the release link stays.
  assert.equal(update.pick([release('1.1.0-rc.1', [asset(tag, name)])], '1.1.0').windows, undefined);
  const elsewhere = { ...asset(tag, name), browser_download_url: 'https://evil.example/' + name };
  assert.equal(update.pick([release('1.1.0-rc.1', [elsewhere, asset(tag, name + '.sha256')])], '1.1.0').windows, undefined);
  // A local build that says 1.1.0 counts as before rc.1, so the first preview replaces it.
  assert.equal(update.pick([release('1.1.0-rc.1', [])], '1.1.0').label, '1.1.0-rc.1');
});

test('only the installed copy in Programs updates itself', () => {
  const env = { LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' };
  assert.equal(su.installDir(env), 'C:\\Users\\u\\AppData\\Local\\Programs\\Maxwell Master');
  assert.equal(su.installed('C:\\Users\\u\\AppData\\Local\\Programs\\Maxwell Master\\Maxwell.exe', env, 'win32'), true);
  assert.equal(su.installed('c:\\users\\U\\appdata\\local\\programs\\maxwell master\\MAXWELL.EXE', env, 'win32'), true);
  assert.equal(su.installed('D:\\portable\\Maxwell Master\\Maxwell.exe', env, 'win32'), false);
  assert.equal(su.installed('C:\\x\\node_modules\\electron\\dist\\electron.exe', env, 'win32'), false);
  assert.equal(su.installed('/Applications/Maxwell Master.app/Contents/MacOS/Maxwell', env, 'darwin'), false);
  assert.equal(su.installed('x', {}, 'win32'), false);
});

function fakeFetch(files, seen = []) {
  return async url => {
    seen.push(url);
    if (!(url in files)) return { ok: false, status: 404 };
    const body = Buffer.from(files[url]);
    return { ok: true, status: 200, headers: { get: () => String(body.length) }, body: [body.subarray(0, 3), body.subarray(3)] };
  };
}
function found(label, bytes, sumText) {
  const name = zipName(label), tag = 'master-v' + label;
  const files = { [BASE + tag + '/' + name]: bytes, [BASE + tag + '/' + name + '.sha256']: sumText ?? crypto.createHash('sha256').update(bytes).digest('hex') + '  ' + name + '\n' };
  return { u: { label, windows: { zip: { name, url: BASE + tag + '/' + name }, sum: { url: BASE + tag + '/' + name + '.sha256' } } }, files };
}

test('download: the package must match its .sha256, or nothing is kept', async () => {
  const dir = temp();
  const { u, files } = found('1.1.0-rc.2', 'zip bytes');
  const file = await su.download(u, { fetchImpl: fakeFetch(files), tempDir: dir });
  assert.equal(fs.readFileSync(file, 'utf8'), 'zip bytes');
  const bad = found('1.1.0-rc.2', 'zip bytes', 'a'.repeat(64) + '  ' + zipName('1.1.0-rc.2'));
  const other = temp();
  await assert.rejects(su.download(bad.u, { fetchImpl: fakeFetch(bad.files), tempDir: other }), /does not match its checksum/);
  assert.deepEqual(fs.readdirSync(other), []);
  // The checksum names a different file.
  const wrong = found('1.1.0-rc.2', 'zip bytes', crypto.createHash('sha256').update('zip bytes').digest('hex') + '  other.zip');
  await assert.rejects(su.download(wrong.u, { fetchImpl: fakeFetch(wrong.files), tempDir: other }), /checksum file is invalid/);
  await assert.rejects(su.download({ label: 'x' }, { fetchImpl: fakeFetch({}) }), /no Windows package/);
});

// Stands in for tar: writes the folder a real package holds.
const unpackAs = (label, { top = ['Maxwell Master'], edition = 'master' } = {}) => async (zip, dest) => {
  for (const t of top) {
    fs.mkdirSync(path.join(dest, t, 'resources'), { recursive: true });
    fs.writeFileSync(path.join(dest, t, 'Maxwell.exe'), 'exe');
    fs.writeFileSync(path.join(dest, t, 'resources', 'app.asar'), JSON.stringify({ maxwellEdition: edition, maxwellLabel: label }));
  }
};
const readFake = dir => JSON.parse(fs.readFileSync(path.join(dir, 'resources', 'app.asar'), 'utf8'));

test('stage: unpacked beside the install and checked to be a Master build of that preview', async () => {
  const root = temp(), installDir = path.join(root, 'Maxwell Master');
  fs.mkdirSync(installDir);
  const staged = await su.stage('z.zip', { installDir, label: '1.1.0-rc.2', unpack: unpackAs('1.1.0-rc.2'), read: readFake });
  assert.equal(staged, path.join(root, 'Maxwell Master.update', 'Maxwell Master'));
  assert.ok(fs.existsSync(path.join(staged, 'Maxwell.exe')));
  for (const [unpack, why] of [[unpackAs('1.1.0-rc.1'), /is 1\.1\.0-rc\.1, not 1\.1\.0-rc\.2/], [unpackAs('1.1.0-rc.2', { edition: 'standard' }), /not a Maxwell Master build/],
    [unpackAs('1.1.0-rc.2', { top: ['Maxwell Master', 'extra'] }), /single Maxwell Master folder/], [async () => {}, /single Maxwell Master folder/]]) {
    await assert.rejects(su.stage('z.zip', { installDir, label: '1.1.0-rc.2', unpack, read: readFake }), why);
    assert.equal(fs.existsSync(installDir + '.update'), false);
  }
  assert.ok(fs.existsSync(installDir), 'the install is never touched while staging');
});

test('prepare: download, check and stage; the download folder goes afterwards', async () => {
  const root = temp(), tempDir = temp(), installDir = path.join(root, 'Maxwell Master');
  const { u, files } = found('1.1.0-rc.2', 'zip');
  const staged = await su.prepare(u, { installDir, fetchImpl: fakeFetch(files), tempDir, unpack: unpackAs('1.1.0-rc.2'), read: readFake });
  assert.ok(fs.existsSync(path.join(staged, 'Maxwell.exe')));
  assert.deepEqual(fs.readdirSync(tempDir), []);
});

test('the waiter refuses paths it could not quote safely, or a staged copy outside the install’s folder', async () => {
  const ok = { staged: 'C:\\P\\Maxwell Master.update\\Maxwell Master', installDir: 'C:\\P\\Maxwell Master', exe: 'C:\\P\\Maxwell Master\\Maxwell.exe', log: 'C:\\profile\\update.log', pid: 1 };
  const never = () => { throw Error('must not spawn'); };
  for (const bad of [{ log: "C:\\it's\\update.log" }, { exe: 'C:\\P\\$x\\Maxwell.exe' }, { staged: 'relative\\Maxwell Master' }, { staged: 'D:\\Q\\x\\Maxwell Master' }, { exe: 'C:\\Other\\Maxwell.exe' }, { args: ['--x; rm'] }])
    await assert.rejects(su.launchSwap({ ...ok, ...bad }, never), /Invalid update paths/);
  const script = su.swapScript({ ...ok, reopen: true, args: ['--hidden'] });
  assert.match(script, /--master-update=' \+ \$code, '--hidden'/);
  assert.doesNotMatch(su.swapScript({ ...ok, reopen: false }), /Start-Process/);
  assert.deepEqual(su.result(['x', '--master-update=0']), { code: 0 });
  assert.equal(su.result(['--master-update=12']), null);
});

const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const runScript = script => spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', timeout: 120000 });
const gone = () => spawnSync(process.execPath, ['-e', '']).pid;

test('the waiter swaps the folders, and puts the old copy back if the new one cannot go in', { skip: process.platform !== 'win32' }, () => {
  const root = temp(), dir = path.join(root, 'Maxwell Master'), next = dir + '.update', staged = path.join(next, 'Maxwell Master'), log = path.join(root, 'update.log');
  fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'Maxwell.exe'), 'old');
  fs.mkdirSync(staged, { recursive: true }); fs.writeFileSync(path.join(staged, 'Maxwell.exe'), 'new');
  const opts = { staged, installDir: dir, exe: path.join(dir, 'Maxwell.exe'), log, reopen: false };
  runScript(su.swapScript({ ...opts, pid: gone() }));
  assert.equal(fs.readFileSync(path.join(dir, 'Maxwell.exe'), 'utf8'), 'new');
  assert.equal(fs.existsSync(dir + '.previous'), false);
  assert.equal(fs.existsSync(next), false);
  assert.match(fs.readFileSync(log, 'utf8'), /installed the new copy/);
  // Nothing staged: the move fails and the old copy comes back.
  runScript(su.swapScript({ ...opts, pid: gone() }));
  assert.equal(fs.readFileSync(path.join(dir, 'Maxwell.exe'), 'utf8'), 'new');
  assert.match(fs.readFileSync(log, 'utf8'), /put the old copy back/);
});

function app() {
  const handlers = {};
  return { quits: 0, on: (e, f) => { handlers[e] = f; }, removeListener: () => {}, quit() { this.quits++; }, fire: (e, ev) => handlers[e]?.(ev) };
}
const win = (focused = false, visible = true) => ({ isDestroyed: () => false, isVisible: () => visible, isMinimized: () => false, isFocused: () => focused });
const LOCAL = { LOCALAPPDATA: 'C:\\L' };
const EXE = 'C:\\L\\Programs\\Maxwell Master\\Maxwell.exe';
function fakeEngine(ready = { label: '1.1.0-rc.2', dir: 'C:\\L\\Programs\\Maxwell Master.update\\Maxwell Master' }) {
  return { root: 'C:\\profile\\master', calls: [], isIdle: true, idle() { return this.isIdle; }, readyUpdate: () => ready,
    prepareUpdate: async () => ready, beforeUpdate(l) { this.calls.push(['before', l]); }, updateFailed(t) { this.calls.push(['failed', t]); } };
}
const noTimers = { setTimeout: () => ({}), setInterval: () => ({}), clearTimeout() {}, clearInterval() {} };

test('the app installs a ready preview only when nothing runs and the window is not in use, and on the way out', { skip: process.platform !== 'win32' }, async () => {
  const launches = [];
  const launch = async o => { launches.push(o); };
  const timers = { ...noTimers, setTimeout: f => { timers.tick = f; return {}; } };
  // In use: the window has focus. Busy: a reply runs. Neither installs.
  for (const [w, working, idle] of [[win(true), 0, true], [win(false), 1, true], [win(false), 0, false]]) {
    const e = fakeEngine(); e.isIdle = idle;
    const a = app();
    su.startAuto({ engine: e, host: { workingCount: working }, app: a, win: w, exe: EXE, env: LOCAL, launch, timers });
    await timers.tick();
    assert.equal(a.quits, 0);
  }
  assert.equal(launches.length, 0);
  // Idle, in the tray: installs, reopens hidden, Master quits.
  const e = fakeEngine(), a = app();
  su.startAuto({ engine: e, host: { workingCount: 0 }, app: a, win: win(false, false), exe: EXE, env: LOCAL, launch, timers, hiddenArg: '--hidden' });
  await timers.tick();
  assert.equal(a.quits, 1);
  assert.deepEqual(e.calls, [['before', '1.1.0-rc.2']]);
  assert.equal(launches[0].reopen, true);
  assert.deepEqual(launches[0].args, ['--hidden']);
  assert.equal(launches[0].installDir, 'C:\\L\\Programs\\Maxwell Master');
  // Quitting with one ready: installs without reopening.
  const q = app(), qe = fakeEngine();
  su.startAuto({ engine: qe, host: { workingCount: 0 }, app: q, win: win(true), exe: EXE, env: LOCAL, launch, timers: noTimers });
  let prevented = false;
  q.fire('before-quit', { preventDefault: () => { prevented = true; } });
  await new Promise(r => setImmediate(r));
  assert.ok(prevented);
  assert.equal(launches.at(-1).reopen, false);
  assert.equal(q.quits, 1);
  // The waiter could not start: Master still quits when asked, and the failure is recorded.
  const f = app(), fe = fakeEngine();
  su.startAuto({ engine: fe, host: { workingCount: 0 }, app: f, win: win(true), exe: EXE, env: LOCAL, launch: async () => { throw Error('no'); }, timers: noTimers });
  f.fire('before-quit', { preventDefault() {} });
  await new Promise(r => setImmediate(r));
  assert.equal(f.quits, 1);
  assert.deepEqual(fe.calls.at(-1), ['failed', 'no']);
  // A portable copy never replaces itself.
  const p = su.startAuto({ engine: fakeEngine(), host: { workingCount: 0 }, app: app(), win: win(), exe: 'D:\\Maxwell Master\\Maxwell.exe', env: LOCAL, launch, timers: noTimers });
  await assert.rejects(p.install(), /Only the installed Maxwell Master/);
});

test('engine: prepares a newer preview once, reports the result after reopening and resumes the loop', async t => {
  const dir = temp(); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const staged = path.join(dir, 'Maxwell Master.update', 'Maxwell Master');
  let prepared = 0, latest = { label: '1.1.0-rc.2', windows: {} };
  const host = { push() {}, remote: { send: async () => {} } };
  const e = new MasterEngine({ host, dir, deps: { checkUpdate: async () => latest, now: () => 1, selfUpdate: { prepare: async () => { prepared++; fs.mkdirSync(staged, { recursive: true }); fs.writeFileSync(path.join(staged, 'Maxwell.exe'), ''); return staged; } } } });
  assert.equal(e.idle(), true);
  assert.deepEqual(await e.prepareUpdate({ installDir: 'x' }), { label: '1.1.0-rc.2', dir: staged, at: 1 });
  await e.prepareUpdate({ installDir: 'x' });
  assert.equal(prepared, 1, 'the same preview downloads once');
  assert.equal(e.view().staged, '1.1.0-rc.2');
  // Turned off in settings: nothing downloads.
  latest = { label: '1.1.0-rc.3', windows: {} };
  e.settings = { ...e.settings, autoUpdate: false };
  assert.equal(await e.prepareUpdate({ installDir: 'x' }), null);
  e.settings = { ...e.settings, autoUpdate: true };
  // Two failed installs of one preview: it stops trying that one.
  e.beforeUpdate('1.1.0-rc.3'); e.updateFailed('a'); e.beforeUpdate('1.1.0-rc.3'); e.updateFailed('b');
  assert.equal(await e.prepareUpdate({ installDir: 'x' }), null);
  // Reopened after a good install, with the loop running before: it resumes.
  e.state.resumeAfterUpdate = true;
  let started = 0;
  e.settings = { ...e.settings, repo: dir };
  e.start = async () => { started++; };
  e.afterStart({ code: 0 });
  assert.equal(started, 1);
  assert.equal(e.state.staged, undefined);
  assert.equal(e.state.updateFailures, undefined);
  assert.ok(e.recent.some(l => l.kind === 'updated'));
  // Reopened after a failed one: recorded, and the loop doesn't resume on its own.
  e.beforeUpdate('1.1.0-rc.4');
  e.afterStart({ code: 2 });
  assert.equal(started, 1);
  assert.deepEqual(e.state.updateFailures, { label: '1.1.0-rc.4', count: 1 });
});

// A program from the install that outlives Master: a copy of node named Maxwell.exe, like the
// tool bridge an assistant's CLI keeps open (helper) or a Master window (app).
function linger(dir, helper) {
  const exe = path.join(dir, 'Maxwell.exe');
  fs.copyFileSync(process.execPath, exe);
  const args = ['-e', 'setInterval(() => {}, 1000)', ...(helper ? [path.join(dir, 'resources', 'app.asar', 'src', 'tool-bridge.cjs')] : [])];
  const child = require('node:child_process').spawn(exe, args, { stdio: 'ignore', windowsHide: true });
  return child;
}

test('the waiter stops helpers the install left open, but never a Master window', { skip: process.platform !== 'win32' }, async t => {
  const root = temp(), dir = path.join(root, 'Maxwell Master'), staged = path.join(dir + '.update', 'Maxwell Master'), log = path.join(root, 'update.log');
  fs.mkdirSync(dir); fs.mkdirSync(staged, { recursive: true }); fs.writeFileSync(path.join(staged, 'Maxwell.exe'), 'new');
  const helper = linger(dir, true);
  t.after(() => helper.kill());
  await new Promise(r => setTimeout(r, 500));
  runScript(su.swapScript({ staged, installDir: dir, exe: path.join(dir, 'Maxwell.exe'), log, reopen: false, pid: gone(), grace: 1, total: 15 }));
  assert.match(fs.readFileSync(log, 'utf8'), /stopping helpers left open: Maxwell\.exe \d+[\s\S]*installed the new copy/);
  assert.equal(fs.readFileSync(path.join(dir, 'Maxwell.exe'), 'utf8'), 'new');

  // A Master window from the install: left alone, and nothing changes.
  const root2 = temp(), dir2 = path.join(root2, 'Maxwell Master'), staged2 = path.join(dir2 + '.update', 'Maxwell Master'), log2 = path.join(root2, 'update.log');
  fs.mkdirSync(dir2); fs.mkdirSync(staged2, { recursive: true }); fs.writeFileSync(path.join(staged2, 'Maxwell.exe'), 'new');
  const app = linger(dir2, false);
  t.after(() => app.kill());
  await new Promise(r => setTimeout(r, 500));
  runScript(su.swapScript({ staged: staged2, installDir: dir2, exe: path.join(dir2, 'Maxwell.exe'), log: log2, reopen: false, pid: gone(), grace: 1, total: 3 }));
  assert.match(fs.readFileSync(log2, 'utf8'), /still open after 3 seconds: Maxwell\.exe \d+/);
  assert.doesNotMatch(fs.readFileSync(log2, 'utf8'), /stopping helpers/);
  assert.equal(app.exitCode, null, 'the Master window still runs');
  assert.ok(fs.existsSync(staged2), 'the staged copy waits for another time');
});

// A real app.asar holding a package.json, as a Master build has.
async function realAsar(dir, manifest) {
  const src = path.join(dir, 'asar-src');
  fs.mkdirSync(src, { recursive: true });
  fs.writeFileSync(path.join(src, 'package.json'), JSON.stringify(manifest));
  fs.writeFileSync(path.join(src, 'other.txt'), 'x'.repeat(5000));
  const file = path.join(dir, 'app.asar');
  await require('@electron/asar').createPackage(src, file);
  return file;
}

test('asarFile reads one file from a real archive and closes it', async () => {
  const dir = temp();
  const file = await realAsar(dir, { maxwellEdition: 'master', maxwellLabel: '1.1.0-rc.4' });
  assert.deepEqual(JSON.parse(su.asarFile(file, 'package.json')), { maxwellEdition: 'master', maxwellLabel: '1.1.0-rc.4' });
  assert.throws(() => su.asarFile(file, 'missing.json'), /has no missing\.json/);
  fs.writeFileSync(path.join(dir, 'bad.asar'), 'not an archive at all');
  assert.throws(() => su.asarFile(path.join(dir, 'bad.asar'), 'package.json'), /damaged/);
  fs.rmSync(file); // nothing keeps it open
});

// Master stages inside Electron, where fs treats app.asar as a folder and keeps it open after
// a read. Run stage there, with the real manifest reader, twice, then remove what it staged.
test('staging works inside Electron, where .asar files are folders to fs', { timeout: 120000 }, async () => {
  const root = temp(), installDir = path.join(root, 'Maxwell Master');
  const asarFile = await realAsar(root, { maxwellEdition: 'master', maxwellLabel: '1.1.0-rc.4' });
  const script = path.join(root, 'stage.cjs');
  fs.writeFileSync(script, `
    const path = require('path'), fs = require('fs');
    const su = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'master-selfupdate.cjs'))});
    const [installDir, asarFile] = process.argv.slice(2);
    const unpack = async (zip, dest) => {
      const d = path.join(dest, 'Maxwell Master', 'resources');
      require('original-fs').mkdirSync(d, { recursive: true });
      require('original-fs').writeFileSync(path.join(dest, 'Maxwell Master', 'Maxwell.exe'), 'exe');
      require('original-fs').copyFileSync(asarFile, path.join(d, 'app.asar'));
    };
    (async () => {
      const a = await su.stage('z.zip', { installDir, label: '1.1.0-rc.4', unpack });
      const b = await su.stage('z.zip', { installDir, label: '1.1.0-rc.4', unpack });
      await su.stage('z.zip', { installDir, label: '1.1.0-rc.9', unpack }).then(() => { throw Error('wrong label accepted'); }, e => { if (!/not 1\\.1\\.0-rc\\.9/.test(e.message)) throw e; });
      require('original-fs').rmSync(installDir + '.update', { recursive: true, force: true });
      console.log('STAGED', a === b, require('original-fs').existsSync(installDir + '.update'));
    })().catch(e => { console.log('FAILED', e.message); process.exit(1); });`);
  const electron = require('electron');
  const r = spawnSync(electron, [script, installDir, asarFile], { encoding: 'utf8', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, timeout: 100000 });
  assert.equal(r.stdout.trim(), 'STAGED true false', r.stdout + r.stderr);
});

test('Master runs the repository’s tests with Node 22 or later when there is one', () => {
  const { testRunner } = require('../src/master-engine.cjs');
  const dir = temp(), name = process.platform === 'win32' ? 'node.exe' : 'node';
  for (const v of ['old', 'new']) { fs.mkdirSync(path.join(dir, v)); fs.writeFileSync(path.join(dir, v, name), ''); }
  // Only this test's own "new" folder is Node 24; any other node (its "old" one, or a real one in
  // /usr/local/bin on the machine running the test) counts as too old.
  const probe = file => (file.startsWith(path.join(dir, 'new') + path.sep) ? '24.4.0' : '20.11.0');
  const env = { PATH: [path.join(dir, 'missing'), path.join(dir, 'old'), path.join(dir, 'new')].join(path.delimiter) };
  assert.deepEqual(testRunner({ env, probe }), { exe: path.join(dir, 'new', name), node: true });
  assert.deepEqual(testRunner({ env: { PATH: path.join(dir, 'old') }, probe }), { exe: process.execPath, node: false });
  // An old Node in one of the usual folders (here Program Files\nodejs) is skipped too.
  fs.mkdirSync(path.join(dir, 'pf', 'nodejs'), { recursive: true }); fs.writeFileSync(path.join(dir, 'pf', 'nodejs', name), '');
  assert.deepEqual(testRunner({ env: { PATH: path.join(dir, 'old'), ProgramFiles: path.join(dir, 'pf') }, probe }), { exe: process.execPath, node: false });
});
