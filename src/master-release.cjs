'use strict';
// Maxwell Master's release train (M3, docs/MASTER.md). When enough work has merged into
// next, Master writes a release candidate there: the next version in every release file,
// release notes, What's new, the changelog and the plan, all from the merged items. It
// tests the candidate on every system; the test run keeps the builds for you to try. A
// stable release (v<x.y.z> on main) waits for a maintainer's
// approval of that exact version and commit (master-policy.releaseGate).
const fs = require('node:fs');
const path = require('node:path');
const { git } = require('./checkpoints.cjs');
const policy = require('./master-policy.cjs');
const mgit = require('./master-git.cjs');

function check(ok, message) { if (!ok) throw Error(message); }
// One line of at most max characters, cut at a word when it had to be cut.
function plain(s, max) {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max), space = cut.lastIndexOf(' ');
  return (space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:]+$/, '') + '…';
}
const sentence = s => { const t = plain(s, 400).replace(/[.!?]?$/, ''); return t ? t + '.' : ''; };

// patch for fixes and tests; minor when a merged item adds something (plan or provider work, or marked feature).
function nextVersion(version, items) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(version));
  check(m, 'package.json’s version is not x.y.z.');
  const minor = (items || []).some(i => i.feature || ['plan', 'provider'].includes(i.kind));
  return minor ? m[1] + '.' + (Number(m[2]) + 1) + '.0' : m[1] + '.' + m[2] + '.' + (Number(m[3]) + 1);
}

function edit(file, change) {
  const before = fs.readFileSync(file, 'utf8');
  const after = change(before);
  check(typeof after === 'string' && after !== before, 'Could not update ' + path.basename(file) + ' for the release.');
  fs.writeFileSync(file, after);
}
function once(text, find, replace, what) {
  check(text.includes(find), what + ': "' + find.slice(0, 60) + '" not found.');
  return text.replace(find, replace);
}

// Write every release file for version `to` in `dir` (a checkout of next).
function releaseFiles(dir, { from, to, items, date }) {
  check(items?.length, 'A release needs merged work.');
  const at = f => path.join(dir, f);
  const titles = items.map(i => plain(i.title, 160));
  const short = plain(titles.join('; '), 300);
  const js = s => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

  for (const f of ['package.json', 'package-lock.json']) {
    const data = JSON.parse(fs.readFileSync(at(f), 'utf8'));
    check(data.version === from, f + ' is not ' + from + '.');
    data.version = to;
    if (data.packages?.['']) data.packages[''].version = to;
    fs.writeFileSync(at(f), JSON.stringify(data, null, 2) + '\n');
  }
  const notes = ['## Maxwell ' + to, '',
    ...items.map(i => '- **' + sentence(i.title).replace(/\.$/, '') + '.** ' + sentence(i.summary || i.detail)),
    '', 'Prepared by Maxwell Master from ' + items.length + ' change' + (items.length === 1 ? '' : 's') + ', each tested on Windows, Linux and macOS and reviewed by a second assistant.',
    '', 'Releases are not code-signed yet: Windows SmartScreen may warn, and macOS asks once before the first start. Check each download against its `.sha256` file.', ''].join('\n');
  fs.mkdirSync(at('docs/release-notes'), { recursive: true });
  check(!fs.existsSync(at('docs/release-notes/' + to + '.md')), 'Release notes for ' + to + ' already exist.');
  fs.writeFileSync(at('docs/release-notes/' + to + '.md'), notes);

  edit(at('src/whats-new.cjs'), t => {
    t = once(t, "version: '" + from + "'", "version: '" + to + "'", "What's new");
    const rows = t.split('\n'), start = rows.findIndex(l => l.includes('items: [')), end = rows.findIndex((l, i) => i > start && l.trim() === ']');
    check(start >= 0 && end > start, "What's new has no item list.");
    const list = rows.slice(start + 1, end).map(l => l.replace(/,\s*$/, ''));
    list.unshift('    ' + JSON.stringify('Maxwell ' + to + ': ' + short + (short.endsWith('.') ? '' : '.')));
    const kept = list.slice(0, 8).map((l, i, a) => l + (i < a.length - 1 ? ',' : ''));
    return [...rows.slice(0, start + 1), ...kept, ...rows.slice(end)].join('\n');
  });
  edit(at('tools/prepare-installer.cjs'), t => {
    const line = t.split('\n').find(l => l.trimStart().startsWith("'" + from + "':"));
    check(line, 'No installer line for ' + from + '.');
    return t.replace(line, line + "\n  '" + to + "': '" + js(plain(titles[0], 110)) + (titles.length > 1 ? ' and more' : '') + ". ',");
  });
  edit(at('docs/CHANGELOG.md'), t => once(t, '**New in ' + from + '**', '**New in ' + to + '** — ' + sentence(short) + ' Prepared by Maxwell Master.\n\n**New in ' + from + '**', 'CHANGELOG'));
  edit(at('PLAN.md'), t => {
    t = once(t, 'current release ' + from, 'current release ' + to, 'PLAN');
    const entry = '**' + to + ' · Prepared by Maxwell Master** — ' + date + '. ' + items.map(i => sentence(i.title) + (i.branch ? ' (`' + i.branch + '`)' : '')).join(' ') + '\n\n';
    const anchor = t.indexOf('**' + from + ' · ');
    return anchor >= 0 ? t.slice(0, anchor) + entry + t.slice(anchor) : t + '\n' + entry;
  });
  edit(at('README.md'), t => once(t, 'Maxwell ' + from + ' is', 'Maxwell ' + to + ' is', 'README'));
  edit(at('SETUP.md'), t => once(t, 'The local v' + from + ' installer', 'The local v' + to + ' installer brings ' + plain(short, 200) + '; the v' + from + ' installer', 'SETUP'));
  edit(at('START-HERE.txt'), t => { check(t.includes(from), 'START-HERE has no ' + from + '.'); return t.split(from).join(to); });
  return { version: to, notes };
}

// Prepare and test a candidate on next. steps: { run (git), ci (mgit.ciRun) } for tests.
// When next already carries a candidate that was never published (no v<version> tag on
// GitHub), that candidate is tested again as it is now, fixes included, under the same version
// and with the items it was prepared from (previous.items). Until 1.1.0-rc.10 a second try wrote
// a new candidate on top: the next version up, listing the same changes twice.
async function candidate({ repo, root, items, systems, previous = null, date = new Date().toISOString().slice(0, 10), run = git, ci = mgit.ciRun, signal }) {
  const dir = path.join(root, '_next');
  await run(['fetch', '--quiet', 'origin'], { cwd: repo });
  if (!fs.existsSync(dir)) await run(['worktree', 'add', '--force', '-B', 'master-next', dir, 'origin/' + mgit.NEXT], { cwd: repo });
  await run(['reset', '--quiet', '--hard', 'origin/' + mgit.NEXT], { cwd: dir });
  const from = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version;
  const published = String(await run(['ls-remote', '--tags', 'origin', 'refs/tags/v' + from], { cwd: repo })).trim() !== '';
  let to = from, keys = previous?.version === from && previous.items?.length ? previous.items : items.map(i => i.key), again = !published;
  if (published) {
    to = nextVersion(from, items);
    releaseFiles(dir, { from, to, items, date });
    await run(['add', '-A'], { cwd: dir });
    await run(['commit', '--quiet', '-m', 'Maxwell ' + to + ': release candidate prepared by Maxwell Master'], { cwd: dir });
    check(policy.pushable(mgit.NEXT, 'release'), 'Master may not push next.');
    await run(['push', '--quiet', 'origin', 'HEAD:refs/heads/' + mgit.NEXT], { cwd: dir });
    keys = items.map(i => i.key);
  }
  const commit = (await run(['rev-parse', 'HEAD'], { cwd: dir })).trim();
  const tested = await ci(repo, mgit.NEXT, systems, { signal });
  return { version: to, from, commit, again, checks: tested.checks, ok: tested.ok, url: tested.url, reruns: tested.reruns, detail: tested.detail, items: keys };
}

// The release workflow run GitHub started for a pushed tag (the newest), or null.
async function releaseRun({ repo, tag, run = mgit.gh }) {
  const list = JSON.parse(await run(['run', 'list', '--workflow', 'release.yml', '--branch', tag, '--event', 'push', '--limit', '1', '--json', 'databaseId,status,conclusion,url'], { cwd: repo }) || '[]');
  return list[0] || null;
}
// The files on the GitHub Release for a tag, or null when there is no release.
async function releaseAssets({ repo, tag, run = mgit.gh }) {
  try { return JSON.parse(await run(['release', 'view', tag, '--json', 'assets,url'], { cwd: repo })); }
  catch (error) { if (/release not found|not found/i.test(String(error.message || error))) return null; throw error; }
}
// A maintainer-approved release fixed this issue: say so on GitHub and close it. Only the
// version and the release link are written. Returns false when the issue was already closed.
async function closeIssue({ repo, number, version, url, run = mgit.gh }) {
  check(Number.isInteger(number) && number > 0, 'Not an issue number.');
  check(/^\d+\.\d+\.\d+$/.test(String(version)), 'Not a version.');
  const issue = JSON.parse(await run(['issue', 'view', String(number), '--json', 'state'], { cwd: repo }));
  if (issue.state !== 'OPEN') return false;
  const body = 'Fixed in Maxwell ' + version + (url ? ': ' + url : '.') + '\n\nThanks for the report. If it still happens in ' + version + ', reopen this issue and say what you see.';
  await run(['issue', 'close', String(number), '--reason', 'completed', '--comment', body], { cwd: repo });
  return true;
}

// True when GitHub has the tag, for example v1.2.1 published outside Master.
async function tagged({ repo, tag, run = git }) {
  return String(await run(['ls-remote', '--tags', 'origin', 'refs/tags/' + tag], { cwd: repo })).trim() !== '';
}

// The commit next is at on GitHub now.
async function nextHead({ repo, run = git }) {
  const out = String(await run(['ls-remote', 'origin', 'refs/heads/' + mgit.NEXT], { cwd: repo })).trim();
  return out.split(/\s+/)[0] || '';
}

// The stable release, after approval: main moves to the candidate (fast-forward only, so
// nothing on main is ever overwritten) and v<version> is tagged; the release workflow
// builds, tests and publishes it.
async function publish({ repo, release, run = git }) {
  const gate = policy.releaseGate({ ...release, channel: 'stable' });
  check(gate.ok, gate.reasons.join(' '));
  const tag = 'v' + release.version;
  check(policy.taggable(tag, 'stable') && policy.pushable('main', 'stable'), 'Master may not publish ' + tag + '.');
  await run(['fetch', '--quiet', 'origin'], { cwd: repo });
  await run(['merge-base', '--is-ancestor', 'origin/main', release.commit], { cwd: repo })
    .catch(() => { throw Error('main has changes that are not in the candidate. Merge main into next first.'); });
  await run(['push', '--quiet', 'origin', release.commit + ':refs/heads/main'], { cwd: repo });
  await run(['tag', '-a', tag, '-m', 'Maxwell ' + release.version, release.commit], { cwd: repo });
  await run(['push', '--quiet', 'origin', 'refs/tags/' + tag], { cwd: repo });
  return tag;
}

module.exports = { nextVersion, releaseFiles, candidate, tagged, nextHead, releaseRun, releaseAssets, closeIssue, publish };
