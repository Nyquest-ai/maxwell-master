'use strict';

// Windows folder build. Install the locked development dependencies first.
const fs = require('node:fs');
const path = require('node:path');

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const asar = require('@electron/asar');
const { NtExecutable, NtExecutableResource, Resource, Data } = require('resedit');

const root = __dirname;
const dist = path.join(root, 'dist');
// --master builds Maxwell Master (docs/MASTER.md): the same app with maxwellEdition "master"
// in its packaged package.json, its own folder and its own name in the executable.
const MASTER = process.argv.includes('--master');
const NAME = MASTER ? 'Maxwell Master' : 'Maxwell';
const out = path.join(dist, process.argv.includes('--stage') ? 'Maxwell-next' : NAME);
const runtime = require('electron');
const packageFile = path.join(root, 'package.json');
const manifest = JSON.parse(fs.readFileSync(packageFile, 'utf8'));

function directory(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir);
  assert(fs.lstatSync(dir).isDirectory(), `Expected a directory, not a link at ${dir}`);
}

function inputs(file) {
  const info = fs.lstatSync(file);
  if (info.isFile()) return [file];
  assert(info.isDirectory(), `Cannot package a link or special file at ${file}`);
  return [file, ...fs.readdirSync(file).sort().flatMap(name => inputs(path.join(file, name)))];
}

// The Master edition is packed from a copy of the sources whose package.json names the
// edition; the copy is checked against the originals file by file.
function masterSource(stage) {
  const from = path.join(stage, 'master-source');
  fs.mkdirSync(from);
  for (const name of ['LICENSE', 'NOTICE', 'src', 'vendor']) fs.cpSync(path.join(root, name), path.join(from, name), { recursive: true });
  fs.writeFileSync(path.join(from, 'package.json'), JSON.stringify({ ...manifest, maxwellEdition: 'master', productName: 'Maxwell Master', maxwellLabel: require('./tools/release-names.cjs').masterLabel() }, null, 2) + '\n');
  return from;
}
async function archive(stage, { master = MASTER } = {}) {
  const base = master ? masterSource(stage) : root;
  // Maxwell's license and notices travel with the app (Apache-2.0 section 4).
  const files = [path.join(base, 'package.json'), path.join(base, 'LICENSE'), path.join(base, 'NOTICE'), path.join(base, 'src'), path.join(base, 'vendor')].flatMap(inputs);
  assert.equal(manifest.main, 'src/main.cjs');
  assert(files.includes(path.join(base, manifest.main)), 'Missing Maxwell main process');
  const target = path.join(stage, 'app.asar');
  await asar.createPackageFromFiles(base, target, files);
  assert.equal(asar.listPackage(target).length, files.length);
  for (const file of files) {
    if (!fs.statSync(file).isFile()) continue;
    const packaged = asar.extractFile(target, path.relative(base, file));
    assert(packaged.equals(fs.readFileSync(file)), `Archive validation failed for ${file}`);
    if (master && path.relative(base, file) !== 'package.json') assert(packaged.equals(fs.readFileSync(path.join(root, path.relative(base, file)))), `Master copy differs for ${file}`);
  }
  if (master) assert.equal(JSON.parse(asar.extractFile(target, 'package.json')).maxwellEdition, 'master');
  asar.uncache(target);
  console.log(`Verified ${files.length} application archive entries.`);
  // The header holds a SHA-256 for every file. Its own hash goes into Maxwell.exe (0.96).
  return crypto.createHash('sha256').update(asar.getRawHeader(target).headerString).digest('hex');
}

// Electron fuses (0.96), flipped in the executable. Index order and defaults come from
// Electron's build/fuses/fuses.json5 (version 1). RunAsNode stays on: the tool bridge
// and the PDF reader start Maxwell.exe as Node.
const FUSE_SENTINEL = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX';
const FUSES = { 0: '1', 2: '0', 3: '0', 4: '1', 5: '1' }; // run as node, NODE_OPTIONS, --inspect, ASAR integrity, only app.asar
function fuses(bytes) {
  const sentinel = Buffer.from(FUSE_SENTINEL, 'ascii');
  const at = bytes.indexOf(sentinel);
  assert(at >= 0 && bytes.indexOf(sentinel, at + 1) < 0, 'Expected one Electron fuse wire');
  const wire = at + sentinel.length;
  assert.equal(bytes[wire], 1, 'Unknown Electron fuse version');
  assert(bytes[wire + 1] >= 6, 'Electron has fewer fuses than expected');
  for (const [i, value] of Object.entries(FUSES)) {
    assert(['0', '1'].includes(String.fromCharCode(bytes[wire + 2 + Number(i)])), 'Electron fuse ' + i + ' was removed');
    bytes[wire + 2 + Number(i)] = value.charCodeAt(0);
  }
  return bytes;
}

function icons(stage) {
  const source = path.join(root, 'branding', 'maxwell', 'ink.ico');
  const bytes = fs.readFileSync(source);
  const ico = Data.IconFile.from(bytes);
  assert.deepEqual(ico.icons.map(i=>i.data.width),[16,20,24,32,40,48,64,96,128,256]);
  fs.writeFileSync(path.join(stage,'Maxwell.ico'),bytes);
  return ico.icons.map(i=>i.data);
}

function executable(stage, integrity) {
  const exe = NtExecutable.from(fs.readFileSync(runtime), { ignoreCert: true });
  const resources = NtExecutableResource.from(exe);
  const [group] = Resource.IconGroupEntry.fromEntries(resources.entries);
  Resource.IconGroupEntry.replaceIconsForResource(resources.entries, group.id, group.lang, icons(stage));
  const [version] = Resource.VersionInfo.fromEntries(resources.entries);
  version.setFileVersion(manifest.version, 1033);
  version.setProductVersion(manifest.version, 1033);
  version.setStringValues({ lang: 1033, codepage: 1200 }, {
    CompanyName: manifest.author?.name || manifest.author || 'Maxwell',
    ProductName: NAME, FileDescription: NAME, InternalName: 'Maxwell.exe',
    OriginalFilename: 'Maxwell.exe', LegalCopyright: manifest.copyright || '',
    FileVersion: manifest.version, ProductVersion: manifest.version,
  });
  version.outputToResourceEntries(resources.entries);
  // ASAR integrity on Windows: Electron checks app.asar's header against this resource
  // and refuses to start if it differs (with the EnableEmbeddedAsarIntegrityValidation fuse).
  const [language] = version.getAllLanguagesForStringValues();
  const record = Buffer.from(JSON.stringify([{ file: 'resources\\app.asar', alg: 'SHA256', value: integrity }]), 'utf8');
  resources.entries.push({ type: 'INTEGRITY', id: 'ELECTRONASAR', lang: language.lang, codepage: language.codepage,
    bin: record.buffer.slice(record.byteOffset, record.byteOffset + record.length) });
  resources.outputResource(exe);
  fs.writeFileSync(path.join(stage, 'Maxwell.exe'), fuses(Buffer.from(exe.generate())));
}

async function build() {
  assert.equal(path.basename(runtime).toLowerCase(), 'electron.exe', 'Requires Electron for Windows');
  directory(dist);
  const stage = fs.mkdtempSync(path.join(dist, '.relay-build-'));
  try {
    const integrity = await archive(stage);
    executable(stage, integrity);
    directory(out);
    directory(path.join(out, 'resources'));
    directory(path.join(out, 'marks'));
    for (const id of Object.keys(require('./src/appearance.cjs').colors)) {
      const bytes = fs.readFileSync(path.join(root,'branding','maxwell',id+'.ico'));
      assert.equal(Data.IconFile.from(bytes).icons.length,10);
      assert(fs.existsSync(path.join(root,'src','marks',id+'.png')));
      const target = path.join(out,'marks',id+'.ico');
      assert(!fs.lstatSync(target,{throwIfNoEntry:false})?.isSymbolicLink());
      fs.writeFileSync(target,bytes);
    }
    // Publish only generated files. Never clear dist or remove unrelated files.
    const electronDir = path.dirname(runtime);
    for (const entry of fs.readdirSync(electronDir, { withFileTypes: true })) {
      if (entry.name === 'resources' || entry.name === 'electron.exe') continue;
      const source = path.join(electronDir, entry.name);
      const target = path.join(out, entry.name);
      if (entry.isDirectory()) directory(target);
      fs.cpSync(source, target, { recursive: true, filter: (_, dest) => {
        assert(!fs.lstatSync(dest, { throwIfNoEntry: false })?.isSymbolicLink(), `Unexpected link at ${dest}`);
        return true;
      } });
    }
    // Remove runtime files an earlier Electron left in the folder (0.76: Electron
    // 45 no longer ships dxil.dll). Maxwell's own files, marks and resources stay.
    (function prune(rel) {
      for (const entry of fs.readdirSync(path.join(out, rel), { withFileTypes: true })) {
        const name = path.join(rel, entry.name);
        if (!rel && ['resources', 'marks', 'Maxwell.exe', 'Maxwell.ico'].includes(entry.name)) continue;
        const source = path.join(electronDir, name);
        if (entry.isDirectory()) { if (fs.existsSync(source)) prune(name); else fs.rmSync(path.join(out, name), { recursive: true }); }
        else if (!fs.existsSync(source)) fs.rmSync(path.join(out, name));
      }
    })('');
    fs.renameSync(path.join(stage, 'Maxwell.exe'), path.join(out, 'Maxwell.exe'));
    fs.renameSync(path.join(stage, 'Maxwell.ico'), path.join(out, 'Maxwell.ico'));
    fs.renameSync(path.join(stage, 'app.asar'), path.join(out, 'resources', 'app.asar'));
    console.log(`${NAME} ${manifest.version} (unsigned) built at ${out}. Keep this folder together.`);
  } finally {
    assert.equal(path.dirname(fs.realpathSync(stage)), fs.realpathSync(dist));
    assert(path.basename(stage).startsWith('.relay-build-'));
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

// tools/build-linux.cjs reuses the checked archive and the fuses (the Linux port).
if (require.main === module) build().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { archive, fuses, FUSES, FUSE_SENTINEL, inputs, directory, MASTER, NAME };
