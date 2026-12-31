'use strict';
// Maxwell Master updates itself (Windows, the installed copy in %LOCALAPPDATA%\Programs\
// Maxwell Master, docs/MASTER.md). Master has no Setup, so it updates the way
// tools/master-windows.cjs installs:
//   1. prepare: download the newer preview's .zip and its .sha256 from Master's own GitHub
//      release (master-update.cjs), check the hash, unpack it beside the install in
//      "Maxwell Master.update", and check that it is a Master build of that preview.
//   2. launchSwap: once Master is idle (no replies running, the loop between steps, the
//      window not in use), or when you quit, a hidden waiter waits for every Maxwell.exe
//      of this install to close, moves the old copy aside, moves the new one in and opens
//      Master again with --master-update=<code>. If the new copy can't go in, the old one
//      goes back, so Master always opens.
// A portable folder or a source checkout never replaces itself; it shows the release link.
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const childProcess = require('node:child_process');
const { EDITIONS } = require('./edition.cjs');

const MAX_ZIP = 512 * 1024 * 1024;
// Inside Electron, fs treats an .asar file as a folder: lstat says it is no file, and reading
// inside one keeps the archive open, so Windows can't remove the folder afterwards (EPERM).
// The staged package holds resources\app.asar, so staging uses Electron's plain fs.
const ofs = (() => { try { return require('original-fs'); } catch { return fs; } })();
const NAME = EDITIONS.master.name;

function installDir(env = process.env) {
  return env.LOCALAPPDATA ? path.win32.join(env.LOCALAPPDATA, 'Programs', NAME) : '';
}
// Only the installed copy updates itself.
function installed(exe = process.execPath, env = process.env, platform = process.platform) {
  const dir = installDir(env);
  return platform === 'win32' && !!dir && path.win32.resolve(exe).toLowerCase() === path.win32.join(dir, 'Maxwell.exe').toLowerCase();
}

async function fetchTo(url, fetchImpl, limit, write) {
  const res = await fetchImpl(url, { headers: { 'User-Agent': 'Maxwell', Accept: 'application/octet-stream' }, redirect: 'follow', signal: AbortSignal.timeout(20 * 60_000) });
  if (!res.ok) throw Error('The download failed (' + res.status + ').');
  if (Number(res.headers?.get?.('content-length') || 0) > limit) throw Error('The download is too large.');
  let received = 0;
  const chunks = res.body ? res.body : [Buffer.from(await res.arrayBuffer())];
  for await (const chunk of chunks) {
    received += chunk.length;
    if (received > limit) throw Error('The download is too large.');
    write(Buffer.from(chunk));
  }
}

// The .zip and its .sha256 into a fresh temporary folder; the hash must match.
async function download(update, { fetchImpl = fetch, tempDir = os.tmpdir() } = {}) {
  const w = update?.windows;
  if (!w?.zip?.url || !w?.sum?.url) throw Error('This preview has no Windows package.');
  let text = '';
  await fetchTo(w.sum.url, fetchImpl, 4096, b => { text += b.toString('utf8'); });
  const expected = require('./updater.cjs').checksum(text, w.zip.name);
  const dir = fs.mkdtempSync(path.join(tempDir, 'maxwell-master-update-'));
  const file = path.join(dir, w.zip.name);
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(file, 'wx');
  try {
    await fetchTo(w.zip.url, fetchImpl, MAX_ZIP, b => { hash.update(b); fs.writeSync(fd, b); });
  } catch (e) { fs.closeSync(fd); fs.rmSync(dir, { recursive: true, force: true }); throw e; }
  fs.closeSync(fd);
  if (hash.digest('hex') !== expected) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw Error('The download does not match its checksum. Nothing was changed.');
  }
  return file;
}

// Windows' own tar (bsdtar) unpacks .zip files and refuses absolute paths and "..".
function extract(zip, dest) {
  const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  return new Promise((resolve, reject) => childProcess.execFile(tar, ['-xf', zip, '-C', dest], { windowsHide: true, timeout: 10 * 60_000 },
    error => (error ? reject(Error('The package could not be unpacked (' + (error.code ?? error.signal) + ').')) : resolve())));
}
// One file from an .asar archive, read with plain fs and closed again. The format: a size
// pickle (8 bytes: payload size 4, header size), then the header pickle (payload size, string
// length, JSON), then the files, each at 8 + header size + its offset.
function asarFile(archive, name, limit = 1024 * 1024) {
  const fd = ofs.openSync(archive, 'r');
  try {
    const read = (length, position) => { const b = Buffer.alloc(length); if (ofs.readSync(fd, b, 0, length, position) !== length) throw Error('The package’s app.asar is damaged.'); return b; };
    const size = read(8, 0).readUInt32LE(4);
    if (size < 8 || size > 64 * 1024 * 1024) throw Error('The package’s app.asar is damaged.');
    const head = read(size, 8), length = head.readInt32LE(4);
    if (length < 2 || length > size - 8) throw Error('The package’s app.asar is damaged.');
    const entry = JSON.parse(head.toString('utf8', 8, 8 + length)).files?.[name];
    if (!entry || entry.unpacked || !(entry.size >= 0 && entry.size <= limit)) throw Error('The package’s app.asar has no ' + name + '.');
    return read(entry.size, 8 + size + Number(entry.offset));
  } finally { ofs.closeSync(fd); }
}
const manifest = dir => JSON.parse(asarFile(path.join(dir, 'resources', 'app.asar'), 'package.json').toString('utf8'));

// Unpack beside the install and check it: one "Maxwell Master" folder holding a Master
// build of exactly this preview. Returns that folder.
async function stage(zip, { installDir: dir, label, unpack = extract, read = manifest }) {
  const next = dir + '.update';
  ofs.rmSync(next, { recursive: true, force: true });
  ofs.mkdirSync(next, { recursive: true });
  try {
    await unpack(zip, next);
    const top = ofs.readdirSync(next);
    if (top.length !== 1 || top[0] !== NAME) throw Error('The package does not hold a single ' + NAME + ' folder.');
    const staged = path.join(next, NAME);
    for (const f of ['Maxwell.exe', path.join('resources', 'app.asar')]) if (!ofs.lstatSync(path.join(staged, f), { throwIfNoEntry: false })?.isFile()) throw Error('The package has no ' + f + '.');
    const m = read(staged);
    if (m?.maxwellEdition !== 'master') throw Error('The package is not a Maxwell Master build.');
    if (m.maxwellLabel !== label) throw Error('The package is ' + (m.maxwellLabel || m.version) + ', not ' + label + '.');
    return staged;
  } catch (e) {
    try { ofs.rmSync(next, { recursive: true, force: true }); } catch { /* The next try removes it; the error that matters is e. */ }
    throw e;
  }
}

async function prepare(update, { installDir: dir, fetchImpl, tempDir, unpack, read } = {}) {
  const zip = await download(update, { fetchImpl, tempDir });
  try { return await stage(zip, { installDir: dir, label: update.label, unpack, read }); }
  finally { fs.rmSync(path.dirname(zip), { recursive: true, force: true }); }
}

// The waiter's PowerShell. Paths are checked for quotes and $ before they get here.
// Helpers this install started (the tool bridge an assistant's CLI keeps open, the PDF reader:
// Maxwell.exe running app.asar\src\*.cjs as Node, Chromium's --type= children, the terminal's
// own programs) can outlive Master and keep its folder locked. Once Master has closed they serve
// nothing, so after grace seconds the waiter stops them. A Master window from this install
// (Maxwell.exe without those) is never stopped; the update then waits for another time.
function swapScript({ staged, installDir: dir, exe, pid, reopen, log, args = [], grace = 15, total = 60 }) {
  const q = s => "'" + s + "'";
  const open = "(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($dir + '\\', [StringComparison]::OrdinalIgnoreCase) })";
  const app = "($_.Name -ieq 'Maxwell.exe' -and [string]$_.CommandLine -notmatch '--type=' -and [string]$_.CommandLine -notmatch 'app\\.asar\\\\src\\\\')";
  return [
    '$log=' + q(log) + '; $dir=' + q(dir) + '; $staged=' + q(staged) + '; $old=$dir + ' + q('.previous') + '; $exe=' + q(exe),
    "function Note($m) { Add-Content -LiteralPath $log -Value ((Get-Date).ToString('s') + ' ' + $m) -ErrorAction SilentlyContinue }",
    "Note 'waiting for Maxwell Master " + Number(pid) + "'",
    'Wait-Process -Id ' + Number(pid) + ' -Timeout 120 -ErrorAction SilentlyContinue',
    '$start = Get-Date',
    'while (' + open + ' -and (Get-Date) -lt $start.AddSeconds(' + Number(grace) + ')) { Start-Sleep -Milliseconds 250 }',
    '$left = @(' + open + ')',
    'if ($left.Count -and -not @($left | Where-Object { ' + app + ' }).Count) {',
    "  Note ('stopping helpers left open: ' + (($left | ForEach-Object { $_.Name + ' ' + $_.ProcessId }) -join ', '))",
    '  $left | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }',
    '}',
    'while (' + open + ' -and (Get-Date) -lt $start.AddSeconds(' + Number(total) + ')) { Start-Sleep -Milliseconds 250 }',
    '$code = 0',
    '$still = @(' + open + ')',
    "if ($still.Count) { Note ('Maxwell Master still open after " + Number(total) + " seconds: ' + (($still | ForEach-Object { $_.Name + ' ' + $_.ProcessId }) -join ', ')); $code = 3 } else {",
    '  try {',
    '    if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Recurse -Force -ErrorAction Stop }',
    "    Rename-Item -LiteralPath $dir -NewName (Split-Path -Leaf $old) -ErrorAction Stop; Note 'moved the old copy aside'",
    "    try { Move-Item -LiteralPath $staged -Destination $dir -ErrorAction Stop; Note 'installed the new copy' }",
    "    catch { $code = 2; Note ('the new copy did not go in: ' + $_.Exception.Message); Rename-Item -LiteralPath $old -NewName (Split-Path -Leaf $dir) -ErrorAction SilentlyContinue; Note 'put the old copy back' }",
    "  } catch { $code = 1; Note ('the old copy could not move: ' + $_.Exception.Message) }",
    '  if ($code -eq 0) { Remove-Item -LiteralPath $old -Recurse -Force -ErrorAction SilentlyContinue; Remove-Item -LiteralPath (Split-Path -Parent $staged) -Recurse -Force -ErrorAction SilentlyContinue }',
    '}',
    reopen ? "try { Start-Process -FilePath $exe -ArgumentList (@('--master-update=' + $code" + args.map(a => ', ' + q(a)).join('') + ")) -WorkingDirectory $dir -ErrorAction Stop; Note 'opened Maxwell Master' } catch { Note ('Maxwell Master did not open: ' + $_.Exception.Message) }"
      : "Note 'done; Master opens next time you start it'"
  ].join('\n');
}

// Starts the waiter outside Master's process tree (WMI), hidden, as updater.cjs does for
// Setup; resolves once it runs. Master quits afterwards.
function launchSwap(options, spawn = childProcess.spawn) {
  const { staged, installDir: dir, exe, log, args = [] } = options;
  const unsafe = p => typeof p !== 'string' || !path.isAbsolute(p) || /['"`$\r\n]/.test(p);
  if ([staged, dir, exe, log].some(unsafe) || args.some(a => !/^--[a-z-]{1,40}$/.test(a))) return Promise.reject(Error('Invalid update paths.'));
  if (path.dirname(path.dirname(staged)) !== path.dirname(dir) || path.dirname(exe) !== dir) return Promise.reject(Error('Invalid update paths.'));
  const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const encoded = Buffer.from(swapScript(options), 'utf16le').toString('base64');
  const command = '"' + shell + '" -NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand ' + encoded;
  const hidden = '(New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 })';
  const starter = "$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '" + command + "'; ProcessStartupInformation = " + hidden + ' }; exit [int]$r.ReturnValue';
  return new Promise((resolve, reject) => {
    const child = spawn(shell, ['-NoProfile', '-NonInteractive', '-Command', starter], { stdio: 'ignore', windowsHide: true });
    const timer = setTimeout(() => { child.kill?.(); reject(Error('The update could not start.')); }, 30000);
    child.on('error', e => { clearTimeout(timer); reject(Error('The update could not start (' + e.message + ').')); });
    child.on('exit', code => { clearTimeout(timer); code === 0 ? resolve() : reject(Error('The update could not start (code ' + code + ').')); });
  });
}

// Reopened by the waiter: 0 installed; 1 or 2 the old copy stayed; 3 Master was still open.
function result(argv = process.argv) {
  for (const a of argv) { const m = /^--master-update=(\d)$/.exec(String(a)); if (m) return { code: Number(m[1]) }; }
  return null;
}

// The app's side: check every hour, prepare a newer preview, install it when Master is idle
// or on the way out. engine is the MasterEngine; host gives workingCount; win the window.
function startAuto({ engine, host, app, win, exe = process.execPath, env = process.env, hiddenArg = '', launch = launchSwap, timers = { setTimeout, setInterval, clearTimeout, clearInterval } }) {
  const dir = installDir(env);
  let launched = false;
  const away = () => win.isDestroyed() || !win.isVisible() || win.isMinimized() || !win.isFocused();
  const quiet = () => !host.workingCount && engine.idle() && away();
  async function install({ reopen = true } = {}) {
    if (launched) return;
    const s = engine.readyUpdate();
    if (!s) throw Error('No Master update is ready. Check for updates first.');
    if (host.workingCount) throw Error('Wait for running replies to finish before updating.');
    const hidden = !win.isDestroyed() && !win.isVisible() && hiddenArg;
    engine.beforeUpdate(s.label);
    try { await launch({ staged: s.dir, installDir: dir, exe, pid: process.pid, reopen, log: path.join(engine.root, 'update.log'), args: hidden ? [hiddenArg] : [] }); }
    catch (e) { engine.updateFailed(e.message); throw e; }
    launched = true;
    app.quit();
  }
  if (!installed(exe, env)) return { install: async () => { throw Error('Only the installed Maxwell Master on Windows updates itself. Open the release to download it.'); }, stop() {} };
  const tick = async () => {
    if (launched) return;
    try { if (await engine.prepareUpdate({ installDir: dir }) && quiet()) await install(); } catch { /* The engine logs it; the next tick tries again. */ }
  };
  const idle = () => { if (!launched && engine.readyUpdate() && quiet()) install().catch(() => {}); };
  const first = timers.setTimeout(tick, 60_000), hourly = timers.setInterval(tick, 3_600_000), often = timers.setInterval(idle, 5 * 60_000);
  first.unref?.(); hourly.unref?.(); often.unref?.();
  // Quitting with an update ready installs it on the way out, without reopening.
  const onQuit = e => {
    if (launched || !engine.readyUpdate() || host.workingCount) return;
    e.preventDefault();
    install({ reopen: false }).catch(() => { launched = true; app.quit(); });
  };
  app.on('before-quit', onQuit);
  return {
    install, check: tick,
    stop() { timers.clearTimeout(first); timers.clearInterval(hourly); timers.clearInterval(often); app.removeListener('before-quit', onQuit); }
  };
}

module.exports = { installDir, installed, download, stage, prepare, asarFile, swapScript, launchSwap, result, startAuto, MAX_ZIP };
