'use strict';
// Maxwell Master's git and GitHub work (M2–M4, docs/MASTER.md). Master never touches the
// checkout you work in: each task gets its own worktree under Master's profile, merges
// happen in Master's own worktree of `next`, and every push goes through
// master-policy.pushable. GitHub work uses GitHub CLI (gh), signed in as you.
const fs = require('node:fs');
const path = require('node:path');
const childProcess = require('node:child_process');
const { git } = require('./checkpoints.cjs');
const policy = require('./master-policy.cjs');
const intake = require('./master-intake.cjs');

const NEXT = 'next';
const SYSTEMS = ['windows', 'linux', 'mac-intel', 'mac-arm'];
// Failures that come from GitHub's machines, not from Maxwell (seen on 1.0 and 1.1 runs).
const INFRA = /UnknownVizError|was not acquired by Runner|lost communication with the server|The runner has received a shutdown signal|ECONNRESET|503 Service Unavailable|Internal server error occurred while resolving/i;

function check(ok, message) { if (!ok) throw Error(message); }
function gh(args, { cwd, input, timeout = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = childProcess.execFile('gh', args, { cwd, encoding: 'utf8', timeout, windowsHide: true, maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' } }, (error, stdout, stderr) => {
      if (error) reject(Error('GitHub CLI: ' + (String(stderr || error.message).trim().split('\n')[0] || 'failed')));
      else resolve(stdout);
    });
    if (input !== undefined) child.stdin.end(input);
  });
}
const lines = out => String(out).split('\n').map(l => l.trim()).filter(Boolean);
const slug = title => String(title).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'task';

// The repository Master works on: a git folder whose origin is on GitHub.
async function inspect(repo, { run = git } = {}) {
  check(repo && path.isAbsolute(repo) && fs.existsSync(path.join(repo, '.git')), 'Choose the folder of your Maxwell repository (a git clone).');
  const origin = (await run(['remote', 'get-url', 'origin'], { cwd: repo }).catch(() => '')).trim();
  const m = /github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(origin);
  check(m, 'The repository’s origin must be on GitHub.');
  return { repo, owner: m[1], name: m[2], slug: m[1] + '/' + m[2] };
}

// Make sure origin has `next`, starting it from main the first time.
async function ensureNext(repo, { run = git } = {}) {
  await run(['fetch', '--quiet', 'origin'], { cwd: repo });
  const has = (await run(['ls-remote', '--heads', 'origin', NEXT], { cwd: repo })).trim();
  if (has) return false;
  check(policy.pushable(NEXT, 'integrate'), 'Master may not push ' + NEXT + '.');
  await run(['push', 'origin', 'origin/main:refs/heads/' + NEXT], { cwd: repo });
  await run(['fetch', '--quiet', 'origin'], { cwd: repo });
  return true;
}

// A fresh worktree for one task, on master/<slug> from origin/next. node_modules is
// linked from the repository so tests run at once.
async function worktree(repo, root, name, { run = git } = {}) {
  const branch = 'master/' + slug(name);
  check(policy.pushable(branch), 'Not a branch Master may use: ' + branch);
  const dir = path.join(root, slug(name));
  if (exists(dir)) await remove(repo, dir, { run });
  check(!exists(dir), 'Master could not clear the old task folder ' + dir + '. Delete it, then move the task back to Ready.');
  fs.mkdirSync(root, { recursive: true });
  // git's first line is only "Preparing worktree (…)"; say what actually stopped it.
  await run(['worktree', 'add', '--force', '-B', branch, dir, 'origin/' + NEXT], { cwd: repo }).catch(e => {
    throw Error('git worktree add failed: ' + (lines(e.stderr || '').find(l => /^(fatal|error):/.test(l)) || e.message));
  });
  const modules = path.join(repo, 'node_modules');
  if (fs.existsSync(modules) && !fs.existsSync(path.join(dir, 'node_modules'))) fs.symlinkSync(modules, path.join(dir, 'node_modules'), 'junction');
  return { dir, branch, base: 'origin/' + NEXT };
}
async function remove(repo, dir, { run = git } = {}) {
  try { unlinkLink(path.join(dir, 'node_modules')); } catch { /* the link only */ }
  await run(['worktree', 'remove', '--force', dir], { cwd: repo }).catch(() => {});
  removeTree(dir);
  await run(['worktree', 'prune'], { cwd: repo }).catch(() => {});
}

// A task folder can hold what its tests left behind, including junctions whose target is
// gone. Under Electron (Master's own runtime) fs.rmSync leaves such a folder in place without
// an error, and git then refuses the folder on every later try. So walk the tree with the
// plain file functions: links are removed as entries and never followed (the node_modules link
// keeps the repository's own folder), everything else is deleted.
const ofs = process.versions.electron ? require('original-fs') : fs;
const exists = p => { try { ofs.lstatSync(p); return true; } catch { return false; } };
function unlinkLink(p) { if (ofs.lstatSync(p).isSymbolicLink()) { try { ofs.unlinkSync(p); } catch { ofs.rmdirSync(p); } } }
function removeTree(p) {
  let st;
  try { st = ofs.lstatSync(p); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
  if (st.isSymbolicLink()) return unlinkLink(p);
  if (!st.isDirectory()) { try { ofs.unlinkSync(p); } catch { ofs.chmodSync(p, 0o666); ofs.unlinkSync(p); } return; }
  for (const name of ofs.readdirSync(p)) removeTree(path.join(p, name));
  ofs.rmdirSync(p);
}

// Everything the assistant changed, staged, as { files: [{ path, added, removed, status }] }.
// node_modules (the link) never counts.
function parseNumstat(numstat, status) {
  const kinds = new Map(lines(status).map(l => { const [s, ...rest] = l.split('\t'); return [rest[rest.length - 1], s[0]]; }));
  return { files: lines(numstat).map(l => { const [a, r, ...p] = l.split('\t'); const file = p[p.length - 1].replace(/^.*\{.*=> (.*)\}.*$/, '$1');
    return { path: file, added: a === '-' ? '-' : Number(a), removed: r === '-' ? '-' : Number(r), status: kinds.get(file) || 'M' }; })
    .filter(f => !/^node_modules(\/|$)/.test(f.path)) };
}
async function changes(dir, base, { run = git } = {}) {
  // An exclude pathspec for an ignored folder makes git add fail, so stage all and then
  // unstage the node_modules link in case the repository does not ignore it.
  await run(['add', '-A'], { cwd: dir });
  await run(['rm', '-r', '-q', '--cached', '--ignore-unmatch', 'node_modules'], { cwd: dir });
  const [numstat, status] = await Promise.all([run(['diff', '--cached', '--numstat', base], { cwd: dir }), run(['diff', '--cached', '--name-status', base], { cwd: dir })]);
  return parseNumstat(numstat, status);
}
async function commit(dir, message, { run = git } = {}) {
  const staged = (await run(['diff', '--cached', '--name-only'], { cwd: dir })).trim();
  if (!staged) return '';
  await run(['commit', '--quiet', '-m', message], { cwd: dir });
  return (await run(['rev-parse', 'HEAD'], { cwd: dir })).trim();
}
async function diffText(dir, base, { run = git, max = 150_000 } = {}) {
  const text = await run(['diff', base + '...HEAD', '--', '.', ':(exclude)node_modules'], { cwd: dir });
  return text.length > max ? text.slice(0, max) + '\n[… diff cut at ' + max + ' characters]' : text;
}
async function push(dir, branch, { run = git, purpose } = {}) {
  check(policy.pushable(branch, purpose), 'Master may not push ' + branch + '.');
  await run(['push', '--quiet', '--force-with-lease', 'origin', branch + ':refs/heads/' + branch], { cwd: dir });
}

// Merge a task branch into next in Master's own worktree of next, then push next.
async function mergeNext(repo, root, branch, title, { run = git } = {}) {
  check(policy.pushable(branch), 'Not a Master branch: ' + branch);
  const dir = path.join(root, '_next');
  await run(['fetch', '--quiet', 'origin'], { cwd: repo });
  if (!fs.existsSync(dir)) await run(['worktree', 'add', '--force', '-B', 'master-next', dir, 'origin/' + NEXT], { cwd: repo });
  await run(['reset', '--quiet', '--hard', 'origin/' + NEXT], { cwd: dir });
  await run(['merge', '--no-ff', '-m', 'Master: ' + String(title).slice(0, 120) + '\n\nMerged ' + branch + ' into ' + NEXT + '.', branch], { cwd: dir })
    .catch(async e => { await run(['merge', '--abort'], { cwd: dir }).catch(() => {}); throw Error('The branch no longer merges into next: ' + e.message); });
  check(policy.pushable(NEXT, 'integrate'), 'Master may not push ' + NEXT + '.');
  await run(['push', '--quiet', 'origin', 'HEAD:refs/heads/' + NEXT], { cwd: dir });
  return (await run(['rev-parse', 'HEAD'], { cwd: dir })).trim();
}

async function pullRequest(repo, branch, title, body, { run = gh } = {}) {
  check(policy.pushable(branch), 'Not a Master branch: ' + branch);
  const out = await run(['pr', 'create', '--base', NEXT, '--head', branch, '--title', String(title).slice(0, 200), '--body-file', '-'], { cwd: repo, input: body });
  return lines(out).pop() || '';
}

// The release workflow's jobs as Master's systems: true passed, false failed, undefined neither.
function checksFromJobs(jobs) {
  const out = {};
  const name = j => /arm/i.test(j.name) ? 'mac-arm' : /mac/i.test(j.name) ? 'mac-intel' : /linux/i.test(j.name) ? 'linux' : /^build$|windows/i.test(j.name) ? 'windows' : '';
  for (const j of jobs || []) {
    const s = name(j);
    if (!s) continue;
    out[s] = j.conclusion === 'success' ? true : j.conclusion === 'failure' || j.conclusion === 'timed_out' ? false : undefined;
  }
  return out;
}
// True when every failure in a failed run's log comes from GitHub's machines.
function infraOnly(failedLog) {
  const text = String(failedLog || '');
  if (!INFRA.test(text)) return false;
  const real = lines(text).filter(l => /\bFAIL\b|✖|AssertionError|not ok /.test(l) && !INFRA.test(l) && !/FAILED ·|\bFAIL Packaged UI smoke tests\b|failing tests:/.test(l));
  return real.length === 0;
}

// The UI tests that failed, when they are all a failed run did: every step that failed is
// "Packaged UI smoke tests", and at most `max` tests failed across the run's jobs. That is
// how a race in one test shows. Anything else (unit tests, build, packaging) returns null.
function uiTestsOnly(failedLog, { max = 2 } = {}) {
  const rows = String(failedLog || '').split('\n').map(intake.untimed);
  const failed = rows.filter(l => /^FAIL \S/.test(l));
  if (!failed.length || !failed.every(l => /^FAIL Packaged UI smoke tests\b/.test(l))) return null;
  const counts = rows.map(l => /^\s*FAILED · (\d+) of \d+ smoke tests/.exec(l)).filter(Boolean).map(m => Number(m[1]));
  if (!counts.length || counts.reduce((a, b) => a + b, 0) > max) return null;
  const names = intake.failedSmokes(failedLog);
  return names.length ? names : null;
}

// Run the release workflow as a dry run on a branch and wait. One failed run is re-run once:
// a failure that comes only from GitHub's machines, or one or two failing UI tests. A UI test
// that then passes is returned as flaky (reruns[].tests) so Master makes fixing it work.
async function ciRun(repo, branch, systems, { run = gh, wait = ms => new Promise(r => setTimeout(r, ms)), now = Date.now, limit = 150 * 60_000, poll = 60_000, signal } = {}) {
  check(policy.pushable(branch) || branch === NEXT, 'Not a branch Master tests: ' + branch);
  const asked = systems.filter(s => SYSTEMS.includes(s));
  const started = now();
  await run(['workflow', 'run', 'release.yml', '--ref', branch, '-f', 'systems=' + asked.join(',')], { cwd: repo });
  let id = '';
  for (let i = 0; i < 20 && !id; i++) {
    await wait(5000);
    const list = JSON.parse(await run(['run', 'list', '--workflow', 'release.yml', '--branch', branch, '--event', 'workflow_dispatch', '--limit', '5', '--json', 'databaseId,createdAt'], { cwd: repo }));
    id = String(list.find(r => Date.parse(r.createdAt) >= started - 60_000)?.databaseId || '');
  }
  check(id, 'GitHub did not start the test run.');
  const reruns = [];
  for (;;) {
    let view;
    for (;;) {
      signal?.throwIfAborted();
      view = JSON.parse(await run(['run', 'view', id, '--json', 'status,conclusion,jobs,url'], { cwd: repo }));
      if (view.status === 'completed') break;
      check(now() - started < limit, 'The test run took longer than ' + limit / 60_000 + ' minutes.');
      await wait(poll);
    }
    const checks = checksFromJobs(view.jobs);
    const ok = asked.filter(s => s !== 'mac-arm').every(s => checks[s] === true) && checks['mac-arm'] !== false;
    if (ok) return { ok, checks, url: view.url, id, reruns };
    const log = await run(['run', 'view', id, '--log-failed'], { cwd: repo, timeout: 300_000 }).catch(() => '');
    if (!reruns.length) {
      const machine = infraOnly(log), tests = machine ? null : uiTestsOnly(log);
      if (machine || tests) {
        reruns.push(machine ? { at: now(), why: (INFRA.exec(log) || [''])[0] }
          : { at: now(), why: 'UI test ' + tests.join(', ') + ' failed; running the failed jobs again once', tests });
        await run(['run', 'rerun', id, '--failed'], { cwd: repo });
        await wait(15_000);
        continue;
      }
    }
    return { ok: false, checks, url: view.url, id, reruns, detail: lines(log).filter(l => /FAIL|✖|Error|expected|actual/.test(l)).slice(0, 40).join('\n').slice(0, 4000) };
  }
}

module.exports = { NEXT, SYSTEMS, INFRA, gh, slug, inspect, ensureNext, worktree, remove, parseNumstat, changes, commit, diffText, push, mergeNext, pullRequest, checksFromJobs, infraOnly, uiTestsOnly, ciRun };
