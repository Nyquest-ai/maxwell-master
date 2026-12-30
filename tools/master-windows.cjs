'use strict';
// Maxwell Master on Windows (docs/MASTER.md). After `node build.cjs --master`:
//   node tools/master-windows.cjs             adds the pinned terminal runtime to dist\Maxwell Master
//   node tools/master-windows.cjs --install   also installs it for this user and adds a Start menu shortcut
//   node tools/master-windows.cjs --uninstall removes the install and the shortcut (your Master profile stays)
// Master has no Setup: it installs in %LOCALAPPDATA%\Programs\Maxwell Master, beside Maxwell
// and never over it. The terminal runtime goes in terminal\node_modules\node-pty next to
// Maxwell.exe, where the app looks for it (src/native.cjs), from the tools lockfile:
//   npm ci --prefix dist\tools --ignore-scripts (with tools\package.json and its lockfile there).
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { EDITIONS } = require('../src/edition.cjs');
const runtime = require('./terminal-runtime.cjs');

const root = path.resolve(__dirname, '..');
const built = path.join(root, 'dist', EDITIONS.master.name);
const programs = () => path.join(process.env.LOCALAPPDATA || '', 'Programs', EDITIONS.master.name);
const shortcut = () => path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs', EDITIONS.master.name + '.lnk');

function addTerminal(dir = built) {
  assert(fs.existsSync(path.join(dir, 'Maxwell.exe')), 'Build Maxwell Master first: node build.cjs --master');
  const meta = JSON.parse(require('@electron/asar').extractFile(path.join(dir, 'resources', 'app.asar'), 'package.json').toString());
  assert.equal(meta.maxwellEdition, 'master', dir + ' is not a Maxwell Master build.');
  const files = runtime.runtimeFiles(path.join(root, 'dist', 'tools', 'node_modules', 'node-pty'));
  fs.rmSync(path.join(dir, 'terminal'), { recursive: true, force: true });
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(dir, f.rel)), { recursive: true });
    fs.copyFileSync(f.src, path.join(dir, f.rel));
  }
  return files.length;
}

// Copy beside the old install, then swap, so a running Master is never half replaced.
function install() {
  const dest = programs();
  assert(process.env.LOCALAPPDATA && process.env.APPDATA, 'Run this as a Windows user.');
  const fresh = dest + '.new', old = dest + '.old';
  fs.rmSync(fresh, { recursive: true, force: true });
  fs.rmSync(old, { recursive: true, force: true });
  fs.cpSync(built, fresh, { recursive: true });
  if (fs.existsSync(dest)) {
    try { fs.renameSync(dest, old); } catch (e) {
      fs.rmSync(fresh, { recursive: true, force: true });
      throw Error('Close Maxwell Master first (' + e.code + ').');
    }
  }
  fs.renameSync(fresh, dest);
  fs.rmSync(old, { recursive: true, force: true });
  link(dest);
  return dest;
}

// Electron writes the shortcut, because only it sets the app ID Windows needs for
// Master's notifications and its own taskbar button.
function link(dest) {
  const electron = require('electron');
  const script = path.join(root, 'dist', 'master-shortcut.cjs');
  fs.writeFileSync(script, "const { app, shell } = require('electron');\n" +
    "const [file, target, appUserModelId, description] = process.argv.slice(-4);\n" +
    "app.whenReady().then(() => { const ok = shell.writeShortcutLink(file, 'replace', { target, cwd: require('path').dirname(target), icon: require('path').join(require('path').dirname(target), 'Maxwell.ico'), iconIndex: 0, appUserModelId, description }); process.exitCode = ok ? 0 : 1; app.quit(); });\n");
  try {
    execFileSync(electron, [script, shortcut(), path.join(dest, 'Maxwell.exe'), EDITIONS.master.appId, EDITIONS.master.name + ': improves and releases Maxwell'], { stdio: 'inherit', env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ELECTRON_RUN_AS_NODE')) });
  } finally { fs.rmSync(script, { force: true }); }
  assert(fs.existsSync(shortcut()), 'The Start menu shortcut was not written.');
}

function uninstall() {
  fs.rmSync(shortcut(), { force: true });
  fs.rmSync(programs(), { recursive: true, force: true });
}

if (require.main === module) {
  assert.equal(process.platform, 'win32', 'This is for Windows. On macOS and Linux use tools/build-mac.cjs or tools/build-linux.cjs with --master.');
  if (process.argv.includes('--uninstall')) { uninstall(); console.log('Removed ' + programs() + ' and its Start menu shortcut. Your Master profile and projects stay.'); }
  else {
    console.log('Added the terminal runtime (' + addTerminal() + ' files) to ' + built + '.');
    if (process.argv.includes('--install')) console.log('Installed ' + install() + ' with a Start menu shortcut, ' + EDITIONS.master.name + '.');
  }
}

module.exports = { addTerminal, install, uninstall, programs, shortcut };
