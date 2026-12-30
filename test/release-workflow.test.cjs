'use strict';
require('./own-temp.cjs'); // nothing left in %TEMP%
// The release workflow (0.70) publishes only from a pushed tag, pins what it
// downloads, keeps signing off until SignPath is configured, and the checksum
// file it writes is the one publish-release and the updater read.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { writeChecksum } = require('../tools/release-checksum.cjs');

const root = path.resolve(__dirname, '..');
const yml = fs.readFileSync(path.join(root, '.github', 'workflows', 'release.yml'), 'utf8');
// Steps as text blocks, split at each "- name:" or "- uses:" line.
const steps = yml.split(/\n(?=\s+- (?:name|uses):)/);

test('the workflow runs on v* tags and by hand, and only a pushed tag publishes', () => {
  assert.match(yml, /on:\n\s+push:\n\s+tags: \['v\*'\]\n\s+workflow_dispatch:/);
  assert.match(yml, /^permissions:\n\s+contents: read$/m);
  const publish = yml.slice(yml.indexOf('\n  publish:'));
  assert.match(publish, /if: >-\n\s+always\(\) && github\.event_name == 'push' && github\.ref_type == 'tag' &&\n\s+github\.repository == 'Nyquest-ai\/maxwell' &&/);
  assert.match(publish, /contents: write/);
  assert.equal(yml.match(/contents: write/g).length, 1, 'only the publish job can write');
  assert.match(yml, /GITHUB_REF_NAME -ne "v\$v"/, 'the tag must match package.json');
  // GitHub rejects the runner context outside steps, and then runs nothing.
  for (const job of yml.split(/\n {2}(?=[\w-]+:\n)/).slice(1)) assert.doesNotMatch(job.split(/\n {4}steps:/)[0], /\$\{\{ runner\./, job.split('\n')[0]);
});

test('the build runs the full verify before anything is packaged', () => {
  const at = name => yml.indexOf('- name: ' + name);
  assert.ok(at('Verify') > 0 && at('Verify') < at('Prepare the installer') && at('Prepare the installer') < at('Compile Setup'));
  assert.ok(at('Compile Setup') < at('Checksum'));
  assert.match(yml, /npm run verify/);
});

test('downloads are pinned by SHA-256 and actions come from known publishers', () => {
  assert.match(yml, /nsis-3\.0\.4\.1'; sha = '9877df902530f96357d13a7a31ae2b9df67f48b11ffc9a1700a7c961574ec5fa'/);
  assert.match(yml, /nsis-resources-3\.4\.1'; sha = '593a9a92ef958321293ac6a2ee61e64bf1bd543142a5bd6b3d310709cc924103'/);
  assert.match(yml, /'3256173f3f8bffd7df12227c68adf68025edb1832273a9530688a7bb1ed8edec'/, 'the reviewed FFmpeg from SETUP.md');
  const uses = [...yml.matchAll(/uses: ([^\s@]+)@/g)].map(m => m[1]);
  assert.ok(uses.length);
  for (const action of uses) assert.match(action, /^(actions\/[\w-]+|signpath\/github-action-submit-signing-request)$/, action);
});

test('signing steps stay off until SignPath is configured', () => {
  const signing = steps.filter(s => /signpath|signed|for signing/i.test(s) && /- (name|uses):/.test(s));
  assert.ok(signing.length >= 6);
  for (const step of signing) assert.match(step, /if: vars\.SIGNPATH_ORGANIZATION_ID != ''/, step.trim().split('\n')[0]);
  const withToken = steps.filter(s => s.includes('SIGNPATH_API_TOKEN'));
  assert.ok(withToken.length >= 2);
  for (const step of withToken) assert.doesNotMatch(step, /echo|run:/, 'the token is never echoed: ' + step.trim().split('\n')[0]);
});

test('the release check is skipped only for a dry run, and only while preparing', () => {
  const skipping = steps.filter(s => s.includes('GAMBIT_SKIP_RELEASE_GUARD'));
  assert.equal(skipping.length, 1);
  assert.match(skipping[0], /- name: Prepare the installer/);
  assert.match(skipping[0], /github\.event_name == 'workflow_dispatch' && '1' \|\| ''/);
});

test('the checksum file is "<sha256>  <name>" for the installer', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maxwell-sum-'));
  const name = 'Maxwell-Setup-9.9.9-x64.exe', bytes = Buffer.from('setup');
  fs.writeFileSync(path.join(dir, name), bytes);
  const hash = writeChecksum(dir, name);
  assert.equal(hash, crypto.createHash('sha256').update(bytes).digest('hex'));
  assert.equal(fs.readFileSync(path.join(dir, name + '.sha256'), 'utf8'), hash + '  ' + name + '\r\n');
  assert.throws(() => writeChecksum(dir, 'missing.exe'), /Compile Setup first/);
});

test('the workflow runs every UI test (0.76) and names each stand-in CLI', () => {
  const { SMOKES, skipList } = require('../tools/run-smokes.cjs');
  const skipped = [...yml.matchAll(/MAXWELL_SMOKE_SKIP: (.+)/g)].map(m => m[1].trim());
  assert.deepEqual(skipped, [], 'no UI test is skipped on GitHub');
  assert.deepEqual(skipList({ MAXWELL_SMOKE_SKIP: ' extensions-smoke , ' }), ['extensions-smoke']);
  assert.deepEqual(skipList({}), []);
  assert.ok(SMOKES.includes('extensions-smoke'));
  for (const key of ['CODEX', 'CLAUDE', 'AGY', 'GROK', 'OPENCODE']) assert.match(yml, new RegExp("'" + key + ':'), key);
  assert.match(yml, /System32\\where\.exe/, 'the stand-in only searches for files');
  const cli = fs.readFileSync(path.join(root, 'src', 'cli.cjs'), 'utf8');
  for (const key of ['CODEX', 'CLAUDE', 'AGY', 'GROK', 'OPENCODE']) assert.ok(cli.includes("'RELAY_" + key + "_PATH'"), key + ' is an override Maxwell reads');
});

test('every action in every workflow is pinned to a full commit, and the release version must be x.y.z (0.80)', () => {
  for (const name of fs.readdirSync(path.join(root, '.github', 'workflows')).filter(n => /\.ya?ml$/.test(n))) {
    const text = fs.readFileSync(path.join(root, '.github', 'workflows', name), 'utf8');
    const refs = [...text.matchAll(/uses: ([^\s@]+)@(\S+)/g)];
    assert.ok(refs.length, name);
    for (const [, action, ref] of refs) assert.match(ref, /^[0-9a-f]{40}$/, name + ': ' + action + ' must be pinned to a commit, not ' + ref);
  }
  assert.ok(yml.includes("$v -notmatch "), "the Version step checks the version format");
});

test('the Linux job (1.0) runs the full verify, then packages that build, and publishing waits for both systems', () => {
  const linux = yml.slice(yml.indexOf('\n  linux:'), yml.indexOf('\n  mac:'));
  const publish = yml.slice(yml.indexOf('\n  publish:'));
  assert.match(linux, /runs-on: ubuntu-24\.04/);
  assert.doesNotMatch(linux, /secrets\.|contents: write|SIGNPATH/, 'the Linux job reads no secrets and cannot write');
  const at = name => linux.indexOf('- name: ' + name);
  assert.ok(at('Verify on Linux') > 0 && at('Verify on Linux') < at('Linux packages') && at('Linux packages') < at('Linux checksums'));
  assert.match(linux, /npm run verify/);
  assert.match(linux, /tools\/build-linux\.cjs --package-only/, 'the packages are the build verify tested');
  assert.match(linux, /XDG_CURRENT_DESKTOP: GNOME/, 'a real keyring, not the plain-text fallback');
  assert.match(publish, /needs: \[build, linux, mac, mac-arm\]/);
  assert.match(publish, /needs\.linux\.result == 'success'/, 'Linux must pass');
  assert.match(publish, /name: maxwell-linux-\$\{\{ needs\.build\.outputs\.version \}\}/);
  // The Linux FFmpeg the job installs is the one the app checks.
  const { DIGESTS } = require('../src/media-reader.cjs');
  assert.ok(linux.includes("'" + DIGESTS.linux + "'"), 'the reviewed Linux FFmpeg');
  assert.ok(yml.includes("'" + DIGESTS.win32 + "'"), 'the reviewed Windows FFmpeg');
  for (const key of ['CODEX', 'CLAUDE', 'AGY', 'GROK', 'OPENCODE']) assert.ok(linux.includes(key + ':'), key);
});

test('the Linux checksum files end with a plain newline and name the package the updater looks for (1.0)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maxwell-sum-'));
  const names = require('../tools/release-names.cjs').linuxNames('9.9.9');
  const updater = require('../src/updater.cjs');
  assert.ok(updater.LINUX_DEB.test(names[0]) && updater.LINUX_TAR.test(names[1]));
  for (const name of names) {
    fs.writeFileSync(path.join(dir, name), name);
    const hash = writeChecksum(dir, name, '\n');
    assert.equal(fs.readFileSync(path.join(dir, name + '.sha256'), 'utf8'), hash + '  ' + name + '\n');
    assert.equal(updater.checksum(fs.readFileSync(path.join(dir, name + '.sha256'), 'utf8'), name), hash);
  }
  assert.throws(() => writeChecksum(dir, 'maxwell_0.0.1_amd64.deb'), /build-linux\.cjs --package/);
});

test('the macOS jobs (1.0) run the full verify on Intel and Apple silicon, package that app, and a tag builds every system', () => {
  const mac = fs.readFileSync(path.join(root, '.github', 'workflows', 'mac.yml'), 'utf8');
  const jobs = yml.slice(yml.indexOf('\n  mac:'), yml.indexOf('\n  publish:'));
  const intel = jobs.slice(0, jobs.indexOf('\n  mac-arm:')), arm = jobs.slice(jobs.indexOf('\n  mac-arm:'));
  const publish = yml.slice(yml.indexOf('\n  publish:'));
  assert.match(mac, /on:\n\s+workflow_call:/);
  assert.match(mac, /runs-on: \$\{\{ inputs\.runner \}\}/);
  assert.match(intel, /uses: \.\/\.github\/workflows\/mac\.yml[\s\S]*runner: macos-15-intel\n\s+arch: x64/, 'Intel');
  assert.match(arm, /uses: \.\/\.github\/workflows\/mac\.yml[\s\S]*runner: macos-15\n\s+arch: arm64/, 'Apple silicon');
  assert.match(mac, /if \[ "\$a" != "\$ARCH" \]/, 'the runner must be the kind of Mac asked for');
  for (const text of [mac, jobs]) assert.doesNotMatch(text, /secrets\.|contents: write/, 'the macOS jobs read no secrets and cannot write');
  // Intel must pass; Apple silicon must not fail, and its image is added only when it passed.
  assert.match(publish, /needs: \[build, linux, mac, mac-arm\]/);
  assert.match(publish, /needs\.mac\.result == 'success' && needs\.mac-arm\.result != 'failure'/);
  assert.match(publish, /needs\.build\.result == 'success' && needs\.linux\.result == 'success'/);
  assert.match(publish, /if: needs\.mac-arm\.result == 'success'\n\s+with:\n\s+name: maxwell-mac-arm64-/);
  assert.match(mac, /- name: Verify on macOS[^\n]*\n(?:\s+#[^\n]*\n)*\s+timeout-minutes: 90\n/, 'a verify that runs out of time fails rather than being cancelled');
  const at = name => mac.indexOf('- name: ' + name);
  assert.ok(at('Verify on macOS') > 0 && at('Verify on macOS') < at('macOS disk image') && at('macOS disk image') < at('macOS checksum'));
  assert.match(mac, /tools\/build-mac\.cjs --package-only/);
  assert.match(mac, /release-checksum\.cjs \$\{\{ steps\.version\.outputs\.version \}\} --mac/);
  assert.match(publish, /name: maxwell-mac-x64-\$\{\{ needs\.build\.outputs\.version \}\}/);
  assert.match(mac, /name: maxwell-mac-\$\{\{ inputs\.arch \}\}-\$\{\{ steps\.version\.outputs\.version \}\}/);
  const { DIGESTS } = require('../src/media-reader.cjs');
  assert.ok(mac.includes("arm64) want='" + DIGESTS['darwin-arm64'] + "'"), 'the reviewed Apple silicon FFmpeg');
  assert.ok(mac.includes("x64) want='" + DIGESTS['darwin-x64'] + "'"), 'the reviewed Intel FFmpeg');
  // A dry run may pick systems; a pushed tag (not workflow_dispatch) always runs every one.
  for (const [job, system] of [['build', 'windows'], ['linux', 'linux'], ['mac', 'mac-intel'], ['mac-arm', 'mac-arm']]) {
    const text = yml.slice(yml.indexOf('\n  ' + job + ':\n'));
    assert.match(text.split(/\n {4}(?:steps|uses):/)[0], new RegExp("if: github\\.event_name != 'workflow_dispatch' \\|\\| contains\\(inputs\\.systems, '" + system + "'\\)"), job);
  }
  assert.match(yml, /default: windows,linux,mac-intel,mac-arm/);
  const updater = require('../src/updater.cjs'), names = require('../tools/release-names.cjs');
  assert.ok(updater.MAC_DMG.test(names.macName('9.9.9', 'arm64')) && updater.MAC_DMG_X64.test(names.macName('9.9.9', 'x64')));
});
