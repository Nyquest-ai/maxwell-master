'use strict';
// Linux x64 build (the Linux port). Run on Linux after npm ci and Electron's download:
//
//   node tools/build-linux.cjs            dist/Maxwell, the app folder
//   node tools/build-linux.cjs --package  also dist/release: a .tar.gz and a .deb
//   node tools/build-linux.cjs --package-only   just the packages, from the dist/Maxwell
//                                               already built (and tested by verify)
//
// The app folder is Electron for Linux with Maxwell's checked app.asar and the same
// fuses as Maxwell.exe (run as Node on for the tool bridge; NODE_OPTIONS and --inspect
// off; only app.asar). Electron has no embedded ASAR integrity on Linux, so that fuse
// stays off here. The terminal runtime is node-pty compiled for this system by npm's own
// node-gyp from the pinned tools/package-lock.json, trimmed to the files it loads.
// The .deb installs to /opt/Maxwell with chrome-sandbox set up for Chromium's sandbox.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { archive, fuses, directory, MASTER, NAME: TITLE } = require('../build.cjs');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
const out = path.join(dist, TITLE);
const manifest = require('../package.json');
const runtime = require('electron');
const NAME = 'maxwell';

function run(file, args, options = {}) { execFileSync(file, args, { stdio: 'inherit', ...options }); }

// Electron's own files beside the binary, as Electron ships them. Its default app is left out.
function runtimeFiles(target) {
  const dir = path.dirname(runtime);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'resources' || entry.name === 'electron') continue;
    fs.cpSync(path.join(dir, entry.name), path.join(target, entry.name), { recursive: true, verbatimSymlinks: false });
  }
}

// The fuses as on Windows, without embedded ASAR integrity (not available on Linux).
function linuxFuses(bytes) {
  const fused = fuses(bytes);
  const sentinel = Buffer.from(require('../build.cjs').FUSE_SENTINEL, 'ascii');
  const wire = fused.indexOf(sentinel) + sentinel.length;
  fused[wire + 2 + 4] = '0'.charCodeAt(0);
  return fused;
}

// node-pty for this system: compiled by npm's node-gyp, then only what it loads.
// macOS (1.0, tools/build-mac.cjs) also needs its spawn-helper program.
function terminal(target) {
  const tools = path.join(dist, 'tools');
  directory(tools);
  for (const f of ['package.json', 'package-lock.json']) fs.copyFileSync(path.join(root, 'tools', f), path.join(tools, f));
  run('npm', ['ci', '--prefix', tools, '--ignore-scripts', '--no-audit', '--no-fund']);
  const npmRoot = execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim();
  const gyp = path.join(npmRoot, 'npm', 'node_modules', 'node-gyp', 'bin', 'node-gyp.js');
  assert(fs.existsSync(gyp), 'npm\'s node-gyp was not found at ' + gyp);
  const pty = path.join(tools, 'node_modules', 'node-pty');
  run(process.execPath, [gyp, 'rebuild'], { cwd: pty, env: { ...process.env, npm_config_loglevel: 'warn' } });
  const dest = path.join(target, 'terminal', 'node_modules', 'node-pty');
  const keep = rel => rel === 'package.json' || rel === 'LICENSE' || rel === path.join('build', 'Release', 'pty.node') ||
    (process.platform === 'darwin' && rel === path.join('build', 'Release', 'spawn-helper')) ||
    (rel.startsWith('lib' + path.sep) && rel.endsWith('.js') && !/\.test\.js$|testUtils|windows|conpty|winpty/i.test(rel));
  for (const name of fs.readdirSync(pty, { recursive: true })) {
    if (!keep(name) || !fs.statSync(path.join(pty, name)).isFile()) continue;
    fs.mkdirSync(path.dirname(path.join(dest, name)), { recursive: true });
    fs.copyFileSync(path.join(pty, name), path.join(dest, name));
  }
  assert(fs.existsSync(path.join(dest, 'build', 'Release', 'pty.node')), 'The terminal runtime did not build.');
  return dest;
}

async function build() {
  assert.equal(process.platform, 'linux', 'Run the Linux build on Linux.');
  assert.equal(path.basename(runtime), 'electron', 'Requires Electron for Linux. Run node node_modules/electron/install.js.');
  directory(dist);
  const stage = fs.mkdtempSync(path.join(dist, '.relay-build-'));
  try {
    const integrity = await archive(stage);
    assert.match(integrity, /^[a-f0-9]{64}$/);
    fs.rmSync(out, { recursive: true, force: true });
    fs.mkdirSync(path.join(out, 'resources'), { recursive: true });
    runtimeFiles(out);
    fs.writeFileSync(path.join(out, NAME), linuxFuses(fs.readFileSync(runtime)), { mode: 0o755 });
    fs.renameSync(path.join(stage, 'app.asar'), path.join(out, 'resources', 'app.asar'));
    fs.copyFileSync(path.join(root, 'branding', 'maxwell', 'ink.png'), path.join(out, NAME + '.png'));
    terminal(out);
    console.log(`Maxwell ${manifest.version} for Linux x64 (unsigned) built at ${out}.`);
  } finally {
    assert(path.basename(stage).startsWith('.relay-build-'));
    fs.rmSync(stage, { recursive: true, force: true });
  }
  if (process.argv.includes('--package')) packages();
}

const DESKTOP = `[Desktop Entry]
Type=Application
Name=Maxwell
GenericName=AI assistants workspace
Comment=Many AI assistants in one local workspace
Exec=/opt/Maxwell/${NAME} %U
Icon=${NAME}
Terminal=false
Categories=Development;Utility;
StartupWMClass=Maxwell
`;

// A .tar.gz of the folder, and a .deb that installs it in /opt/Maxwell.
function packages() {
  const release = path.join(dist, 'release');
  fs.mkdirSync(release, { recursive: true });
  const names = require('./release-names.cjs');
  const [debName, tarName] = MASTER ? ['', names.masterName(names.masterLabel(), 'linux-x64', '.tar.gz')] : names.linuxNames(manifest.version);
  const base = tarName.replace(/\.tar\.gz$/, '');
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'maxwell-pkg-'));
  try {
    // tar.gz: one folder named for the release.
    fs.cpSync(out, path.join(staging, base), { recursive: true });
    run('tar', ['-czf', path.join(release, base + '.tar.gz'), '-C', staging, base]);
    // Maxwell Master comes as the .tar.gz only (a preview, never installed system-wide).
    if (MASTER) return;
    // deb
    const deb = path.join(staging, 'deb');
    fs.cpSync(out, path.join(deb, 'opt', 'Maxwell'), { recursive: true });
    fs.mkdirSync(path.join(deb, 'usr', 'bin'), { recursive: true });
    fs.symlinkSync('/opt/Maxwell/' + NAME, path.join(deb, 'usr', 'bin', NAME));
    fs.mkdirSync(path.join(deb, 'usr', 'share', 'applications'), { recursive: true });
    fs.writeFileSync(path.join(deb, 'usr', 'share', 'applications', NAME + '.desktop'), DESKTOP);
    const icons = path.join(deb, 'usr', 'share', 'icons', 'hicolor', '512x512', 'apps');
    fs.mkdirSync(icons, { recursive: true });
    fs.copyFileSync(path.join(root, 'branding', 'maxwell', 'ink.png'), path.join(icons, NAME + '.png'));
    const meta = path.join(deb, 'DEBIAN');
    fs.mkdirSync(meta);
    const size = Math.ceil(Number(execFileSync('du', ['-sk', path.join(deb, 'opt')], { encoding: 'utf8' }).split(/\s/)[0]));
    fs.writeFileSync(path.join(meta, 'control'), [
      'Package: maxwell', 'Version: ' + manifest.version, 'Section: devel', 'Priority: optional', 'Architecture: amd64',
      'Installed-Size: ' + size,
      'Depends: libgtk-3-0t64 | libgtk-3-0, libnss3, libasound2t64 | libasound2, libgbm1, libsecret-1-0, libxss1, libxtst6, xdg-utils',
      'Recommends: gnome-keyring | kwalletmanager',
      'Maintainer: ' + manifest.author + ' <noreply@github.com>', 'Homepage: ' + manifest.homepage,
      'Description: Many AI assistants in one local workspace',
      ' Maxwell runs the coding assistants installed on this computer and the API',
      ' assistants you add in one place, with your chats encrypted by your keyring.', ''].join('\n'));
    // Chromium's sandbox helper must be owned by root and setuid; the rest is plain.
    fs.writeFileSync(path.join(meta, 'postinst'), '#!/bin/sh\nset -e\nchown root:root /opt/Maxwell/chrome-sandbox\nchmod 4755 /opt/Maxwell/chrome-sandbox\nif command -v update-desktop-database >/dev/null 2>&1; then update-desktop-database -q /usr/share/applications || true; fi\n', { mode: 0o755 });
    run('dpkg-deb', ['--root-owner-group', '--build', deb, path.join(release, debName)]);
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
  console.log('Packages in ' + release + ': ' + fs.readdirSync(release).join(', '));
}

// --package-only: the folder must be a Linux build of this version.
function built() {
  assert.equal(process.platform, 'linux', 'Package the Linux build on Linux.');
  const asar = path.join(out, 'resources', 'app.asar');
  assert(fs.existsSync(path.join(out, NAME)) && fs.existsSync(asar), 'No Linux build in ' + out + '. Run node tools/build-linux.cjs first.');
  const version = JSON.parse(require('@electron/asar').extractFile(asar, 'package.json')).version;
  assert.equal(version, manifest.version, 'dist/Maxwell is ' + version + ', not ' + manifest.version + '. Build again.');
}

if (require.main !== module) module.exports = { terminal };
else if (process.argv.includes('--package-only')) { try { built(); packages(); } catch (error) { console.error(error.message); process.exitCode = 1; } }
else build().catch(error => { console.error(error); process.exitCode = 1; });
