'use strict';
// macOS build (1.0), for the kind of Mac it runs on: Apple silicon (arm64, a GitHub macos-15
// runner) or Intel (x64, a macos-15-intel runner). Run on that Mac after npm ci, which fetches
// Electron and compiles node-pty for it:
//
//   node tools/build-mac.cjs                 dist/Maxwell/Maxwell.app
//   node tools/build-mac.cjs --package       also dist/release/Maxwell-<version>-mac-<arm64|x64>.dmg
//   node tools/build-mac.cjs --package-only  just the disk image, from the app already built
//                                            (and tested by verify)
//
// Maxwell.app is Electron.app with Maxwell's checked app.asar, its name, icon and version,
// and the same fuses as Maxwell.exe, including embedded ASAR integrity: Info.plist records
// the app.asar header hash and Electron refuses a changed archive. The terminal runtime is
// node-pty compiled here (tools/build-linux.cjs terminal()), kept in Contents/Resources.
// The app is signed ad hoc, which Apple silicon requires to run anything (and Intel Macs accept). It is not signed
// with a Developer ID or notarized, so macOS asks before the first start (see MAC.md).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { archive, fuses, directory, MASTER, NAME } = require('../build.cjs');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
const out = path.join(dist, NAME);
const bundle = path.join(out, NAME + '.app');
const manifest = require('../package.json');
const runtime = require('electron');
// Maxwell Master (--master) is a separate app to macOS: its own name and bundle ID.
const ID = MASTER ? 'ai.nyquest.maxwell.master' : 'ai.nyquest.maxwell';
const FRAMEWORK = path.join('Contents', 'Frameworks', 'Electron Framework.framework', 'Versions', 'A', 'Electron Framework');

function run(file, args, options = {}) { execFileSync(file, args, { stdio: 'inherit', ...options }); }
const plist = (key, type, value) => run('plutil', ['-replace', key, '-' + type, value, path.join(bundle, 'Contents', 'Info.plist')]);

// maxwell.icns from the 512-pixel app icon, in every size macOS asks for.
function icon(target) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'maxwell-icon-'));
  try {
    const set = path.join(temp, 'maxwell.iconset');
    fs.mkdirSync(set);
    const source = path.join(root, 'branding', 'maxwell', 'ink.png');
    for (const size of [16, 32, 128, 256, 512]) {
      for (const scale of [1, 2]) {
        const px = Math.min(size * scale, 512);
        const name = 'icon_' + size + 'x' + size + (scale === 2 ? '@2x' : '') + '.png';
        run('sips', ['-z', String(px), String(px), source, '--out', path.join(set, name)], { stdio: 'ignore' });
      }
    }
    run('iconutil', ['-c', 'icns', set, '-o', target]);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

async function build() {
  assert.equal(process.platform, 'darwin', 'Run the macOS build on a Mac.');
  assert(require('./release-names.cjs').MAC_ARCHES.includes(process.arch), 'The macOS build is for arm64 or x64 Macs, not ' + process.arch + '.');
  const electronApp = path.resolve(runtime, '..', '..', '..');
  assert(electronApp.endsWith('.app') && fs.existsSync(path.join(electronApp, FRAMEWORK)), 'Requires Electron for macOS. Run node node_modules/electron/install.js.');
  directory(dist);
  const stage = fs.mkdtempSync(path.join(dist, '.relay-build-'));
  try {
    const integrity = await archive(stage);
    assert.match(integrity, /^[a-f0-9]{64}$/);
    fs.rmSync(out, { recursive: true, force: true });
    fs.mkdirSync(out, { recursive: true });
    // ditto keeps the frameworks' symbolic links and permissions.
    run('ditto', [electronApp, bundle]);
    const resources = path.join(bundle, 'Contents', 'Resources');
    fs.rmSync(path.join(resources, 'default_app.asar'), { force: true });
    fs.renameSync(path.join(stage, 'app.asar'), path.join(resources, 'app.asar'));
    // The main program is Maxwell. Electron finds its helpers as "Electron Helper", so they keep that name.
    fs.renameSync(path.join(bundle, 'Contents', 'MacOS', 'Electron'), path.join(bundle, 'Contents', 'MacOS', 'Maxwell'));
    const framework = path.join(bundle, FRAMEWORK);
    fs.writeFileSync(framework, fuses(fs.readFileSync(framework)));
    icon(path.join(resources, 'maxwell.icns'));
    plist('CFBundleExecutable', 'string', 'Maxwell');
    plist('CFBundleName', 'string', NAME);
    plist('CFBundleDisplayName', 'string', NAME);
    plist('CFBundleIdentifier', 'string', ID);
    plist('CFBundleShortVersionString', 'string', manifest.version);
    plist('CFBundleVersion', 'string', manifest.version);
    plist('CFBundleIconFile', 'string', 'maxwell.icns');
    plist('NSHumanReadableCopyright', 'string', 'Copyright 2026 Michael Simpson. Apache License 2.0.');
    plist('NSMicrophoneUsageDescription', 'string', 'Maxwell uses the microphone only while you dictate a message.');
    // macOS asks before an app opens these places; it shows these reasons (1.1).
    for (const [key, where] of [['NSDocumentsFolderUsageDescription', 'Documents'], ['NSDesktopFolderUsageDescription', 'Desktop'], ['NSDownloadsFolderUsageDescription', 'Downloads']])
      plist(key, 'string', 'Maxwell keeps your projects and files where you choose, and opens the ' + where + ' folders you pick for a chat or project.');
    plist('NSRemovableVolumesUsageDescription', 'string', 'Maxwell opens project folders you pick on this drive.');
    plist('NSNetworkVolumesUsageDescription', 'string', 'Maxwell opens project folders you pick on this network drive.');
    plist('ElectronAsarIntegrity', 'json', JSON.stringify({ 'Resources/app.asar': { algorithm: 'SHA256', hash: integrity } }));
    // The terminal runtime, compiled for this Mac.
    const pty = require('./build-linux.cjs').terminal(resources);
    // Ad hoc signatures: the native terminal files first, then the whole app.
    const native = ['pty.node', 'spawn-helper'].map(name => path.join(pty, 'build', 'Release', name));
    for (const file of native) assert(fs.existsSync(file), 'Missing ' + file);
    run('codesign', ['--force', '--sign', '-', ...native]);
    run('codesign', ['--force', '--deep', '--sign', '-', bundle]);
    run('codesign', ['--verify', '--deep', '--strict', bundle]);
    // The packaged UI tests read dist/Maxwell/resources/app.asar on every system.
    fs.symlinkSync(path.join(NAME + '.app', 'Contents', 'Resources'), path.join(out, 'resources'));
    console.log(`Maxwell ${manifest.version} for macOS ${process.arch} (signed ad hoc) built at ${bundle}.`);
  } finally {
    assert(path.basename(stage).startsWith('.relay-build-'));
    fs.rmSync(stage, { recursive: true, force: true });
  }
  if (process.argv.includes('--package')) packages();
}

// The disk image: Maxwell.app and a link to Applications to drag it to.
function packages() {
  const release = path.join(dist, 'release');
  fs.mkdirSync(release, { recursive: true });
  const names = require('./release-names.cjs');
  const name = MASTER ? names.masterName(names.masterLabel(), 'mac-' + process.arch, '.dmg') : names.macName(manifest.version, process.arch);
  const target = path.join(release, name);
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'maxwell-dmg-'));
  try {
    run('ditto', [bundle, path.join(staging, NAME + '.app')]);
    fs.symlinkSync('/Applications', path.join(staging, 'Applications'));
    fs.rmSync(target, { force: true });
    run('hdiutil', ['create', '-volname', NAME, '-srcfolder', staging, '-ov', '-format', 'UDZO', '-fs', 'HFS+', target]);
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
  console.log('Disk image: ' + target + ' (' + Math.round(fs.statSync(target).size / 1048576) + ' MB)');
}

// --package-only: the app must be a macOS build of this version.
function built() {
  assert.equal(process.platform, 'darwin', 'Package the macOS build on a Mac.');
  const asar = path.join(bundle, 'Contents', 'Resources', 'app.asar');
  assert(fs.existsSync(path.join(bundle, 'Contents', 'MacOS', 'Maxwell')) && fs.existsSync(asar), 'No macOS build in ' + bundle + '. Run node tools/build-mac.cjs first.');
  const version = JSON.parse(require('@electron/asar').extractFile(asar, 'package.json')).version;
  assert.equal(version, manifest.version, 'Maxwell.app is ' + version + ', not ' + manifest.version + '. Build again.');
}

if (require.main !== module) module.exports = { FRAMEWORK, ID };
else if (process.argv.includes('--package-only')) { try { built(); packages(); } catch (error) { console.error(error.message); process.exitCode = 1; } }
else build().catch(error => { console.error(error); process.exitCode = 1; });
