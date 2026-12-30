'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { SMOKES, options } = require('../tools/run-smokes.cjs');

const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');

test('LICENSE is the unmodified Apache License 2.0 and package.json declares it', () => {
  // SHA-256 of https://www.apache.org/licenses/LICENSE-2.0.txt
  const hash = crypto.createHash('sha256').update(read('LICENSE').replace(/\r\n/g, '\n')).digest('hex');
  assert.equal(hash, 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30');
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.license, 'Apache-2.0');
  assert.equal(pkg.repository, 'https://github.com/Nyquest-ai/maxwell');
  assert.equal(pkg.scripts['smoke:all'], 'node tools/run-smokes.cjs');
});

test('NOTICE names every vendored library with a license file that exists', () => {
  const notice = read('NOTICE');
  assert.match(notice, /^Maxwell\nCopyright 2026 Michael Simpson\n/);
  for (const [, file] of notice.matchAll(/Licenses?: ([^\n]+)/g)) {
    for (const ref of file.split(', ')) assert.ok(fs.existsSync(path.join(root, ref.trim())), ref);
  }
  for (const entry of fs.readdirSync(path.join(root, 'vendor')).filter(e => !/license|notice/i.test(e))) {
    assert.ok(notice.includes('vendor/' + entry), entry);
  }
});

test('the README carries the privacy statement and code signing status, and the build packs the license', () => {
  const readme = read('README.md');
  assert.match(readme, /^### Privacy statement$/m);
  assert.match(readme, /^## Code signing$/m);
  assert.match(read('SECURITY.md'), /Report a vulnerability/);
  // Both editions: the standard build packs from the repository, Maxwell Master (--master) from a checked copy of the same files.
  assert.match(read('build.cjs'), /path\.join\(base, 'LICENSE'\), path\.join\(base, 'NOTICE'\)/);
  assert.match(read('build.cjs'), /const base = master \? masterSource\(stage\) : root;/);
  assert.match(read('build.cjs'), /for \(const name of \['LICENSE', 'NOTICE', 'src', 'vendor'\]\)/);
});

test('the smoke runner lists existing tests and parses --filter and --source', () => {
  for (const name of SMOKES) assert.ok(fs.existsSync(path.join(root, 'test', name + '.cjs')), name);
  assert.equal(new Set(SMOKES).size, SMOKES.length);
  assert.deepEqual(options([]), { filter: '', source: false });
  assert.deepEqual(options(['--filter', 'swarm', '--source']), { filter: 'swarm', source: true });
  assert.throws(() => options(['--filter']), /Give a name after --filter/);
});

test('the README says plainly that releases are unsigned and how to check them, and Setup carries the same file details as Maxwell.exe', () => {
  const readme = read('README.md');
  const policy = readme.slice(readme.indexOf('## Code signing'), readme.indexOf('\n## ', readme.indexOf('## Code signing') + 5));
  assert.match(policy, /not code-signed yet/);
  assert.match(policy, /\.sha256/);
  assert.match(policy, /release workflow/);
  assert.match(policy, /privacy statement/);
  assert.doesNotMatch(readme, /SignPath/, 'SignPath declined the application (December 2026)');
  assert.match(read('SECURITY.md'), /README\.md#code-signing\)/);
  const pkg = JSON.parse(read('package.json'));
  const nsi = read('tools/installer.nsi');
  const key = name => new RegExp('VIAddVersionKey /LANG=1033 "' + name + '" "([^"]*)"').exec(nsi)?.[1];
  assert.equal(key('ProductName'), 'Maxwell');
  assert.equal(key('CompanyName'), pkg.author);
  assert.equal(key('LegalCopyright'), pkg.copyright);
  assert.doesNotMatch(nsi, /256kMagic/);
  const look = read('tools/installer-look.nsh');
  assert.match(look, /"Privacy: Maxwell sends no telemetry\.[^"]*every hour[^"]*Settings > Updates/, 'Setup shows the update checks before installing');
});
