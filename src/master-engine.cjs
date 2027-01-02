'use strict';
// Maxwell Master's engine (M1–M5, docs/MASTER.md): runs the loop inside the Master app.
// It keeps its files in <profile>/master: settings.json, backlog.json, state.json (spend,
// status, release) and log.jsonl. The side panel and the Master window talk to it through
// host ops (master*), and it pushes 'master' events when something changes.
const fs = require('node:fs');
const path = require('node:path');
const childProcess = require('node:child_process');
const { Backlog } = require('./master-backlog.cjs');
const policy = require('./master-policy.cjs');
const intake = require('./master-intake.cjs');
const { runCycle } = require('./master-cycle.cjs');
const mgit = require('./master-git.cjs');
const agents = require('./master-agents.cjs');
const release = require('./master-release.cjs');
const learn = require('./master-learn.cjs');
const { git } = require('./checkpoints.cjs');

const MINUTE = 60_000;
// The installed copy updates itself; a source checkout or any other folder doesn't.
const copyKind = () => (require('./updater.cjs').copyKind() === 'source' ? 'source' : require('./master-selfupdate.cjs').installed() ? 'installed' : 'portable');
const DEFAULTS = Object.freeze({
  repo: '', worker: 'claude', reviewer: 'codex', models: { claude: '', codex: '' }, efforts: { claude: '', codex: '' },
  // Switch to the other assistant when its record for that kind of work is better, and try it now and then.
  adapt: true,
  budget: { ...policy.DEFAULT_BUDGET }, taskMinutes: 45,
  schedule: { days: [0, 1, 2, 3, 4, 5, 6], from: 0, to: 24 }, pauseMinutes: 10,
  ci: { systems: ['windows', 'linux', 'mac-intel'], beforeMerge: true },
  release: { after: 3 }, issues: true, digestHour: 18,
  // After a release is on GitHub: reply "Fixed in Maxwell x.y.z" on each issue it fixed, and close it.
  closeIssues: true,
  // Windows, the installed copy: download newer Master previews and install them when idle.
  autoUpdate: true,
  // Settings written from rc.9 on: their dollar limits are the maintainer's own (subscriptionLimits).
  budgetV: 2
});

function check(ok, message) { if (!ok) throw Error(message); }
// The effort levels each CLI accepts (cli.cjs LEVELS); a model may offer fewer.
const EFFORTS = { claude: ['low', 'medium', 'high', 'xhigh', 'max'], codex: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'] };
const day = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 1), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
const num = (v, lo, hi, d) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d);

// Settings from the window, checked field by field.
function checkSettings(input, old = DEFAULTS) {
  const s = { ...DEFAULTS, ...old };
  const v = input || {};
  if (v.repo !== undefined) { check(v.repo === '' || (typeof v.repo === 'string' && path.isAbsolute(v.repo)), 'Choose the repository folder.'); s.repo = v.repo; }
  if (v.worker !== undefined) { check(agents.WORKERS.includes(v.worker), 'The worker is Claude Code or Codex.'); s.worker = v.worker; }
  if (v.reviewer !== undefined) { check(agents.WORKERS.includes(v.reviewer), 'The reviewer is Claude Code or Codex.'); s.reviewer = v.reviewer; }
  if (v.models) s.models = { claude: String(v.models.claude || '').slice(0, 80).replace(/[^\w.:/-]/g, ''), codex: String(v.models.codex || '').slice(0, 80).replace(/[^\w.:/-]/g, '') };
  if (v.efforts) {
    const level = (id, e) => { e = String(e || ''); check(!e || EFFORTS[id].includes(e), 'Choose an effort ' + (id === 'claude' ? 'Claude Code' : 'Codex') + ' offers.'); return e; };
    s.efforts = { claude: level('claude', v.efforts.claude), codex: level('codex', v.efforts.codex) };
  }
  if (v.adapt !== undefined) s.adapt = v.adapt !== false;
  if (v.budget) s.budget = { dailyUsd: num(v.budget.dailyUsd, 0, 1000, 0), perTaskUsd: num(v.budget.perTaskUsd, 0, 200, 0),
    tasksPerDay: Math.round(num(v.budget.tasksPerDay, 0, 200, 12)), failuresInARow: Math.round(num(v.budget.failuresInARow, 1, 20, 3)) };
  if (v.taskMinutes !== undefined) s.taskMinutes = Math.round(num(v.taskMinutes, 5, 240, 45));
  if (v.pauseMinutes !== undefined) s.pauseMinutes = Math.round(num(v.pauseMinutes, 1, 1440, 10));
  if (v.schedule) {
    const days = Array.isArray(v.schedule.days) ? [...new Set(v.schedule.days.map(Number).filter(d => Number.isInteger(d) && d >= 0 && d <= 6))] : s.schedule.days;
    s.schedule = { days, from: Math.round(num(v.schedule.from, 0, 23, 0)), to: Math.round(num(v.schedule.to, 1, 24, 24)) };
    check(s.schedule.from !== s.schedule.to, 'Working hours need a start and an end.');
  }
  if (v.ci) {
    const systems = Array.isArray(v.ci.systems) ? v.ci.systems.filter(x => mgit.SYSTEMS.includes(x)) : s.ci.systems;
    for (const need of policy.REQUIRED) check(systems.includes(need), 'Tests must run on ' + policy.REQUIRED.join(', ') + '.');
    s.ci = { systems, beforeMerge: v.ci.beforeMerge !== false };
  }
  if (v.release) s.release = { after: Math.round(num(v.release.after, 1, 50, 3)) };
  if (v.issues !== undefined) s.issues = v.issues !== false;
  if (v.closeIssues !== undefined) s.closeIssues = v.closeIssues !== false;
  if (v.digestHour !== undefined) s.digestHour = Math.round(num(v.digestHour, 0, 23, 18));
  if (v.autoUpdate !== undefined) s.autoUpdate = v.autoUpdate !== false;
  return s;
}

// Settings saved before rc.9 with the old dollar defaults ($20 a day, $4 a task) lose them:
// on subscriptions they only stopped the loop. A limit you chose yourself stays, and once
// settings are saved again (budgetV: 2) the numbers are yours.
function subscriptionLimits(saved) {
  const b = saved?.budget;
  if (!b || saved.budgetV === 2 || b.dailyUsd !== 20 || b.perTaskUsd !== 4) return saved;
  return { ...saved, budget: { ...b, dailyUsd: 0, perTaskUsd: 0 } };
}

// Inside working hours? The window may wrap past midnight (22 to 6).
function working(schedule, t = new Date()) {
  const h = t.getHours();
  if (!schedule.days.includes(t.getDay())) return false;
  return schedule.from < schedule.to ? h >= schedule.from && h < schedule.to : h >= schedule.from || h < schedule.to;
}

// Maxwell's tests are written for Node. Electron's own Node treats .asar files as folders and
// keeps them open, so several fail there (worktrees, packaging). Use Node 22 or later from PATH
// or its usual folders, and Maxwell.exe as Node only when there is none.
let runner = null;
function testRunner({ env = process.env, platform = process.platform, probe } = {}) {
  if (runner && !probe) return runner;
  const keep = found => (probe ? found : (runner = found)); // a test's probe never fills the cache
  const name = platform === 'win32' ? 'node.exe' : 'node';
  const dirs = [...String(env.PATH || env.Path || '').split(path.delimiter), env.ProgramFiles && path.join(env.ProgramFiles, 'nodejs'),
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs', 'nodejs'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']
    .map(d => String(d || '').trim().replace(/^"|"$/g, '')).filter(d => path.isAbsolute(d));
  const version = probe || (file => childProcess.execFileSync(file, ['-p', 'process.versions.node'], { encoding: 'utf8', timeout: 10_000, windowsHide: true, env: { ...env, ELECTRON_RUN_AS_NODE: '' } }).trim());
  for (const d of [...new Set(dirs)]) {
    const file = path.join(d, name);
    try { if (fs.statSync(file).isFile() && Number(version(file).split('.')[0]) >= 22) return keep({ exe: file, node: true }); } catch { /* not this one */ }
  }
  return keep({ exe: process.execPath, node: false });
}

const hasDependencies = async repo => fs.existsSync(path.join(repo, 'node_modules', 'electron', 'package.json'));

// npm run check and the unit tests in a task's worktree.
function localTests(dir, signal) {
  const run = testRunner();
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: run.node ? '' : '1' };
  if (run.node) delete env.ELECTRON_RUN_AS_NODE;
  const step = args => new Promise(resolve => {
    const child = childProcess.spawn(run.exe, args, { cwd: dir, windowsHide: true, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let tail = '';
    const keep = c => { tail = (tail + c).slice(-6000); };
    child.stdout.on('data', keep); child.stderr.on('data', keep);
    const stop = () => { try { require('./platform.cjs').stopTree(child); } catch {} };
    signal?.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(stop, 20 * MINUTE);
    child.on('close', code => { clearTimeout(timer); signal?.removeEventListener('abort', stop); resolve({ code, tail }); });
    child.on('error', e => resolve({ code: 1, tail: e.message }));
  });
  return (async () => {
    const c = await step(['tools/check.cjs']);
    if (c.code !== 0) return { ok: false, detail: 'npm run check failed:\n' + c.tail.slice(-3000) };
    const files = fs.readdirSync(path.join(dir, 'test')).filter(f => f.endsWith('.test.cjs')).map(f => 'test/' + f);
    const t = await step(['--test', '--test-concurrency=1', ...files]);
    if (t.code !== 0) return { ok: false, detail: 'Unit tests failed:\n' + t.tail.split('\n').filter(l => /✖|not ok|Error|expected|actual|fail/.test(l)).slice(0, 40).join('\n') };
    return { ok: true, detail: 'check and unit tests pass' };
  })();
}

class MasterEngine {
  constructor({ host, dir, deps = {} }) {
    this.host = host;
    this.root = path.join(dir, 'master');
    this.files = { settings: path.join(this.root, 'settings.json'), state: path.join(this.root, 'state.json'), log: path.join(this.root, 'log.jsonl') };
    this.deps = { git: mgit, agents, release, localTests, discover: () => require('./cli.cjs').discover(), now: Date.now, wait: ms => new Promise(r => setTimeout(r, ms)), ...deps };
    this.settings = checkSettings(subscriptionLimits(readJson(this.files.settings, {})), DEFAULTS);
    this.state = { status: 'off', step: '', item: '', reason: '', spent: { day: day(), today: 0, tasksToday: 0, failuresInARow: 0 }, release: null, digest: '', ...readJson(this.files.state, {}) };
    if (['running', 'stopping'].includes(this.state.status)) this.state.status = 'off';
    this.backlog = new Backlog({ file: path.join(this.root, 'backlog.json') });
    this.recent = this.readLog(60);
  }

  // ---- record keeping
  readLog(n) {
    try { return fs.readFileSync(this.files.log, 'utf8').trim().split('\n').slice(-n).map(l => JSON.parse(l)); } catch { return []; }
  }
  log(kind, data = {}) {
    const entry = { at: this.deps.now(), kind, ...data };
    this.recent = [...this.recent, entry].slice(-60);
    try {
      fs.mkdirSync(this.root, { recursive: true });
      fs.appendFileSync(this.files.log, JSON.stringify(entry) + '\n', { mode: 0o600 });
      if (fs.statSync(this.files.log).size > 4 * 1024 * 1024) { const keep = this.readLog(5000); fs.writeFileSync(this.files.log, keep.map(e => JSON.stringify(e)).join('\n') + '\n'); }
    } catch { /* The log is a record, not a requirement. */ }
    this.changed();
  }
  saveState() { try { writeJson(this.files.state, this.state); } catch { /* next change saves again */ } }
  changed() {
    this.saveState();
    clearTimeout(this.pushTimer);
    this.pushTimer = setTimeout(() => { try { this.host?.push?.('master', this.view()); } catch {} }, 250);
  }
  set(status, extra = {}) { Object.assign(this.state, { status, ...extra }); this.changed(); }
  alert(title, body) {
    this.log('alert', { title, body });
    try { this.host?.push?.('masterAlert', { key: title + this.deps.now(), title, body }); } catch {}
    this.host?.remote?.send?.('Maxwell Master: ' + title + '\n' + body).catch?.(() => {});
  }
  resetDay() {
    if (this.state.spent.day !== day(this.deps.now())) this.state.spent = { day: day(this.deps.now()), today: 0, tasksToday: 0, failuresInARow: this.state.spent.failuresInARow || 0 };
  }

  // ---- what the window shows
  view() {
    this.resetDay();
    const st = learn.stats(this.backlog.items);
    const pick = i => ({ key: i.key, kind: i.kind, title: i.title, state: i.state, score: i.score, source: i.source, untrusted: !!i.untrusted, approved: !!i.approved,
      pinned: !!i.pinned, pr: i.pr || '', branch: i.branch || '', worker: i.worker || '', tries: (i.tried || []).length, last: (i.history || []).slice(-1)[0]?.note || '', detail: String(i.detail || '').slice(0, 600) });
    const ranked = this.backlog.ranked(learn.adjust(st));
    return {
      notice: require('./edition.cjs').EDITIONS.master.notice,
      status: this.state.status, step: this.state.step, item: this.state.item, reason: this.state.reason,
      spent: this.state.spent, budget: this.settings.budget, settings: this.settings, counts: this.backlog.counts(),
      ready: ranked.slice(0, 25).map(pick),
      needsYou: this.backlog.items.filter(i => i.state === 'waiting' || (i.state === 'proposed')).slice(0, 40).map(pick),
      others: this.backlog.items.filter(i => ['merged', 'parked', 'working', 'verifying', 'reviewing'].includes(i.state)).slice(-40).map(pick),
      release: this.state.release, log: this.recent.slice(-40).reverse(),
      learned: Object.entries(st.kinds).map(([kind, s]) => ({ kind, tries: s.tries, rate: Math.round(learn.rate(s) * 100), cost: Math.round(s.cost * 100) / 100 })),
      assistants: Object.entries(st.assistants).map(([id, kinds]) => ({ id, tries: Object.values(kinds).reduce((n, s) => n + s.tries, 0),
        rate: Math.round(learn.rate(Object.values(kinds).reduce((a, s) => ({ good: a.good + s.good, bad: a.bad + s.bad }), { good: 0, bad: 0 })) * 100) })),
      using: { worker: this.settings.worker, reviewer: agents.reviewerFor(this.settings.worker, this.settings.reviewer), claude: this.choice('claude'), codex: this.choice('codex'), adapt: this.settings.adapt !== false },
      choices: this.choices || null, codexOwn: (this.deps.codexDefaults || agents.codexDefaults)(),
      digest: this.state.digest, update: this.state.update || null, staged: this.readyUpdate()?.label || '', selfUpdates: !!this.selfUpdates, copy: copyKind(), copyFolder: path.dirname(process.execPath), label: require('../package.json').maxwellLabel || require('../package.json').version
    };
  }

  // The side panel's short version of view().
  summary() {
    this.resetDay();
    const c = this.backlog.counts();
    return { notice: require('./edition.cjs').EDITIONS.master.notice, status: this.state.status, step: this.state.step, item: this.state.item, reason: this.state.reason,
      spent: this.state.spent.today, daily: this.settings.budget.dailyUsd, tasks: this.state.spent.tasksToday, ready: c.ready, needsYou: c.waiting + c.proposed,
      merged: c.merged, release: this.state.release ? { version: this.state.release.version, status: this.state.release.status } : null, repo: !!this.settings.repo };
  }

  // ---- the steps runCycle uses
  async gather() {
    const s = this.settings, repo = s.repo;
    const read = f => { try { return fs.readFileSync(path.join(repo, f), 'utf8'); } catch { return ''; } };
    // Not the clone's own dist/verify-logs/smokes.log (1.1.0-rc.11): it is from whenever someone
    // last ran verify there, on that PC's tools, so Master "fixed" tests that only lacked FFmpeg.
    const found = [...intake.fromCoverage(read('dist/verify-logs/lcov.info')), ...intake.fromPlan(read('PLAN.md'))];
    if (s.issues) {
      try { found.push(...intake.fromIssues(JSON.parse(await this.deps.git.gh(['issue', 'list', '--state', 'open', '--limit', '30', '--json', 'number,title,body,labels,url'], { cwd: repo })))); }
      catch (e) { this.log('note', { text: 'GitHub issues were not read: ' + e.message }); }
    }
    // Failing UI tests on GitHub (M4), only from runs of the code that is on next or main now.
    // A task branch's failure is that task's own; an older commit's may be fixed already
    // (until rc.11 both became work, so Master fixed 1.2.1's tests again after 1.2.1).
    try {
      const heads = new Set(String(await git(['ls-remote', 'origin', 'refs/heads/' + mgit.NEXT, 'refs/heads/main'], { cwd: repo })).split('\n').map(l => l.split(/\s+/)[0]).filter(Boolean));
      const runs = JSON.parse(await this.deps.git.gh(['run', 'list', '--workflow', 'release.yml', '--status', 'failure', '--limit', '10', '--json', 'databaseId,headSha'], { cwd: repo }));
      for (const r of runs.filter(r => heads.has(r.headSha)).slice(0, 3)) found.push(...intake.fromSmokes(await this.deps.git.gh(['run', 'view', String(r.databaseId), '--log-failed'], { cwd: repo, timeout: 300_000 }).catch(() => '')));
    } catch { /* CI logs are a bonus */ }
    try { const back = learn.revive(this.backlog, this.deps.now()); if (back.length) this.log('note', { text: back.length + ' parked item(s) ready again with notes from earlier attempts' }); } catch {}
    try {
      const reverts = learn.reverted(this.backlog, await git(['log', '--format=%B', '-n', '200', 'origin/' + mgit.NEXT], { cwd: repo }), this.deps.now());
      if (reverts.length) this.log('note', { text: reverts.length + ' merge(s) were reverted on next; Master counts them as failures' });
    } catch {}
    return found;
  }
  // What an assistant runs with: the model and effort chosen in Master's settings; for Codex,
  // otherwise the ones in its own config.toml (which --ignore-user-config skips); else the CLI's default.
  choice(id) {
    const s = this.settings, mine = { model: s.models?.[id] || '', effort: s.efforts?.[id] || '' };
    const own = id === 'codex' ? (this.deps.codexDefaults || agents.codexDefaults)() : { model: '', effort: '' };
    const model = mine.model || own.model;
    const effort = mine.effort || (!mine.model || mine.model === own.model ? own.effort : '');
    const from = mine.model || mine.effort ? 'Master settings' : own.model || own.effort ? 'your Codex settings' : '';
    return { model, effort, from, label: (model || 'default model') + ' · ' + (effort || 'default effort') + (from ? ' (' + from + ')' : '') };
  }
  // The picker lists: Claude Code's documented models, and Codex's own list when it answers.
  async modelChoices({ refresh = false } = {}) {
    if (this.choices && !refresh) return this.choices;
    const cli = require('./cli.cjs'), list = this.deps.listModels || (id => cli.listModels({ id, cwd: this.settings.repo || undefined }));
    const pick = async id => { try { return await list(id); } catch { return cli.fallbackModels(id); } };
    const slim = ms => ms.filter(m => m.id).map(m => ({ id: m.id, label: m.label, efforts: m.efforts || [] }));
    this.choices = { claude: slim(await pick('claude')), codex: slim(await pick('codex')) };
    return this.choices;
  }
  steps(available) {
    const s = this.settings, G = this.deps.git, A = this.deps.agents;
    const wtRoot = this.taskRoot();
    const step = (name, item) => { this.state.step = name; this.state.item = item?.title || ''; this.changed(); };
    return {
      intake: async () => { step('Looking for work'); return this.gather(); },
      work: async (item, { brief, attempt }) => {
        step(attempt > 1 ? 'Working again (attempt ' + attempt + ')' : 'Working', item);
        const worker = s.adapt === false && available.includes(s.worker) ? s.worker : learn.pickWorker(learn.stats(this.backlog.items), item.kind, available, s.worker);
        const use = this.choice(worker);
        check(worker, 'Neither Claude Code nor Codex is set up.');
        const wt = item._wt && attempt > 1 ? item._wt : await G.worktree(s.repo, wtRoot, item.title);
        Object.defineProperty(item, '_wt', { value: wt, enumerable: false, configurable: true, writable: true });
        this.log('work', { item: item.title, worker, model: use.label, branch: wt.branch, attempt, why: worker === s.worker ? '' : available.includes(s.worker) ? 'switched from ' + s.worker + ' by the record on the Learned page' : s.worker + ' is not set up' });
        const r = await A.work(worker, { cwd: wt.dir, brief, model: use.model, effort: use.effort, signal: this.abort.signal, minutes: s.taskMinutes });
        if (!r.ok) return { ...r, assistant: worker, branch: wt.branch };
        const change = await G.changes(wt.dir, wt.base);
        if (!change.files.length) return { ok: false, summary: worker + ' made no changes. ' + String(r.summary).slice(0, 400), cost: r.cost, assistant: worker };
        await G.commit(wt.dir, 'Master: ' + item.title.slice(0, 100) + '\n\n' + String(r.summary || '').slice(0, 1500));
        return { ok: true, change, cost: r.cost, summary: r.summary, assistant: worker, branch: wt.branch, dir: wt.dir, base: wt.base };
      },
      verify: async (item, work) => {
        step('Testing on this PC', item);
        const local = await this.deps.localTests(work.dir, this.abort.signal);
        if (!local.ok || !s.ci.beforeMerge) return local;
        step('Testing on GitHub (' + s.ci.systems.join(', ') + ')', item);
        await G.push(work.dir, work.branch);
        const ci = await G.ciRun(s.repo, work.branch, s.ci.systems, { signal: this.abort.signal });
        for (const r of ci.reruns || []) this.log('rerun', { item: item.title, why: r.why, url: ci.url });
        this.flaky(ci);
        return { ok: ci.ok, detail: ci.ok ? 'Passed on ' + s.ci.systems.join(', ') : 'GitHub tests failed (' + ci.url + '):\n' + (ci.detail || '') };
      },
      review: async (item, work) => {
        const reviewer = agents.reviewerFor(work.assistant, s.reviewer);
        if (!available.includes(reviewer)) return { approved: false, findings: 'The reviewer (' + reviewer + ') is not set up.' };
        step('Review by ' + reviewer, item);
        const use = this.choice(reviewer);
        this.log('review', { item: item.title, reviewer, model: use.label });
        const diff = await G.diffText(work.dir, work.base);
        return A.review(reviewer, { cwd: work.dir, item, diff, model: use.model, effort: use.effort, signal: this.abort.signal });
      },
      integrate: async (item, work) => {
        step('Merging into next', item);
        await G.push(work.dir, work.branch);
        const sha = await G.mergeNext(s.repo, wtRoot, work.branch, item.title);
        await G.remove(s.repo, work.dir).catch(() => {});
        this.log('merged', { item: item.title, branch: work.branch, sha });
        return sha;
      },
      propose: async (item, work, decision) => {
        step('Opening a pull request', item);
        await G.push(work.dir, work.branch);
        const body = ['Maxwell Master made this change and it needs a maintainer:', '', ...decision.reasons.map(r => '- ' + r), '', '**Task:** ' + item.title,
          '', '**Summary from ' + work.assistant + ':**', String(work.summary || '').slice(0, 3000), '', 'Tested on this PC' + (s.ci.beforeMerge ? ' and on GitHub (' + s.ci.systems.join(', ') + ')' : '') + ', reviewed by ' + agents.reviewerFor(work.assistant, s.reviewer) + '.',
          '', '🤖 Prepared by Maxwell Master'].join('\n');
        const url = await G.pullRequest(s.repo, work.branch, 'Master: ' + item.title, body);
        await G.remove(s.repo, work.dir).catch(() => {});
        this.alert('A change needs you', item.title + (url ? '\n' + url : ''));
        return url;
      }
    };
  }

  // ---- the loop (M4: continuous, inside working hours, paused by budgets)
  async start() {
    check(this.settings.repo, 'Choose your Maxwell repository folder in Master settings first.');
    if (this.loop) return this.view();
    await this.target(this.settings.repo);
    // Every task links the clone's node_modules; without it (it was once emptied by a cleanup
    // that followed that link) tests that need Electron fail in every task, whatever it changed.
    check(await (this.deps.hasDependencies || hasDependencies)(this.settings.repo),
      'Your Maxwell clone has no dependencies installed, so its tests cannot pass in any task. Run npm ci in ' + this.settings.repo + ', then press Start.');
    await this.clearOldTaskRoot();
    this.stopAsked = false;
    this.abort = new AbortController();
    // Pressing Start means the maintainer has looked: the failures-in-a-row stop starts counting
    // again. Without this the loop paused again at once for the same failures. Spending and the
    // day's task count are real limits and stay.
    const failed = this.state.spent?.failuresInARow || 0;
    if (failed) this.state.spent = { ...this.state.spent, failuresInARow: 0 };
    this.set('running', { reason: '' });
    this.log('start', failed ? { cleared: failed } : {});
    this.loop = this.run().catch(e => { this.set('paused', { reason: e.message, step: '' }); this.log('error', { text: e.message }); }).finally(() => { this.loop = null; });
    return this.view();
  }
  // Task and release folders sit beside the repository, in .maxwell-master-tasks. They were in
  // Master's profile (%APPDATA%), where Maxwell's own tests refuse to share folders with
  // assistants ("does not share … app-settings folders"), so several tests failed in every task
  // whatever it changed.
  taskRoot() { return path.join(path.dirname(this.settings.repo), '.maxwell-master-tasks'); }
  async clearOldTaskRoot() {
    const old = path.join(this.root, 'worktrees');
    let names; try { names = fs.readdirSync(old); } catch { return; }
    for (const n of names) await this.deps.git.remove(this.settings.repo, path.join(old, n)).catch(() => {});
    try { fs.rmdirSync(old); this.log('note', { text: 'Task folders now live in ' + this.taskRoot() }); } catch { /* something left; the next Start tries again */ }
  }
  pause() { this.stopAsked = true; this.set(this.loop ? 'stopping' : 'paused', { reason: 'Pausing after this step' }); this.log('pause', {}); return this.view(); }
  stop() { this.stopAsked = true; this.abort?.abort(); this.set(this.loop ? 'stopping' : 'off', { reason: 'Stopped' }); this.log('stop', {}); return this.view(); }
  async run() {
    await this.deps.git.ensureNext(this.settings.repo).then(made => made && this.log('note', { text: 'Started the next branch from main' }));
    while (!this.stopAsked) {
      this.resetDay();
      this.maybeDigest();
      await this.checkUpdate();
      if (!working(this.settings.schedule, new Date(this.deps.now()))) {
        this.set('running', { step: 'Outside working hours', item: '' });
        await this.sleep(5 * MINUTE);
        continue;
      }
      const found = await this.deps.discover();
      const available = agents.WORKERS.filter(id => found[id]?.available);
      const st = learn.stats(this.backlog.items);
      const result = await runCycle({ backlog: this.backlog, steps: this.steps(available), budget: this.settings.budget, spent: this.state.spent, dryRun: false,
        stopRequested: () => this.stopAsked, adjust: learn.adjust(st), log: (kind, data) => this.log('cycle-' + kind, data) });
      this.state.spent = { ...this.state.spent, ...result.spent };
      this.log('cycle', { state: result.state, item: result.item ? this.backlog.get(result.item)?.title : '', reason: result.reason || '' });
      if (result.state === 'parked') { const it = this.backlog.get(result.item); if (it?._wt) await this.deps.git.remove(this.settings.repo, it._wt.dir).catch(() => {}); }
      // A day's limit waits for tomorrow and a plan limit for its reset, instead of stopping
      // the loop until someone presses Start (rc.9).
      if (result.state === 'paused' && result.wait === 'tomorrow') {
        const next = new Date(this.deps.now()); next.setHours(24, 1, 0, 0);
        this.set('running', { step: result.reason + ' Continuing tomorrow.', item: '', reason: '' });
        this.log('waiting', { reason: result.reason, until: next.getTime() });
        await this.sleep(next.getTime() - this.deps.now());
        continue;
      }
      if (result.state === 'limited') {
        const it = this.backlog.get(result.item);
        if (it?._wt) await this.deps.git.remove(this.settings.repo, it._wt.dir).catch(() => {});
        // Without a reset time, look again in 30 minutes; never sleep past 8 hours on a guess.
        const until = Math.min(result.until || this.deps.now() + 30 * MINUTE, this.deps.now() + 8 * 60 * MINUTE);
        const at = new Date(until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        this.set('running', { step: result.reason + ' Trying again at ' + at + '.', item: '', reason: '' });
        await this.sleep(Math.max(MINUTE, until - this.deps.now()));
        continue;
      }
      if (result.state === 'paused') { this.set('paused', { reason: result.reason, step: '', item: '' }); this.alert('Master paused', result.reason); return; }
      if (result.state === 'stopped') break;
      await this.followRelease().catch(e => this.log('error', { text: 'Release run: ' + e.message }));
      await this.followPullRequests().catch(e => this.log('error', { text: 'Pull requests: ' + e.message }));
      await this.closeFixedIssues().catch(e => this.log('error', { text: 'Closing fixed issues: ' + e.message }));
      await this.releaseTrain().catch(e => this.log('error', { text: 'Release: ' + e.message }));
      this.set('running', { step: result.state === 'idle' ? 'Nothing ready; waiting for new work' : 'Resting between tasks', item: '' });
      await this.sleep(this.settings.pauseMinutes * MINUTE);
    }
    this.set(this.state.status === 'stopping' && this.state.reason === 'Stopped' ? 'off' : 'paused', { step: '', item: '' });
  }
  async sleep(ms) {
    const end = this.deps.now() + ms;
    this.resting = true;
    try { while (!this.stopAsked && this.deps.now() < end) await this.deps.wait(Math.min(5000, end - this.deps.now())); }
    finally { this.resting = false; }
  }

  // The Maxwell repository Master works on: a GitHub clone, and never Master's own
  // repository, whose stable tags would publish Maxwell releases in the wrong place.
  async target(dir) {
    const t = await this.deps.git.inspect(dir);
    check(t.slug.toLowerCase() !== require('./edition.cjs').EDITIONS.master.home.toLowerCase(), 'This is Maxwell Master’s own repository. Choose a clone of ' + require('./edition.cjs').EDITIONS.master.target + '.');
    return t;
  }

  // A newer Master preview on GitHub (M1, from Master's own repository), checked at most twice a day.
  async checkUpdate({ force = false } = {}) {
    if (!force && this.deps.now() - (this.state.updateChecked || 0) < 12 * 3_600_000) return this.state.update || null;
    this.state.updateChecked = this.deps.now();
    try {
      const pkg = require('../package.json');
      this.state.update = await (this.deps.checkUpdate || require('./master-update.cjs').check)({ current: pkg.maxwellLabel || pkg.version });
    } catch (e) { this.log('note', { text: 'Could not check for a Master preview: ' + e.message }); }
    this.changed();
    return this.state.update;
  }

  // ---- updating itself (master-selfupdate.cjs; Windows, the installed copy)
  // Between steps, or not running: safe to close for an update.
  idle() { return !this.loop || !!this.resting; }
  // The unpacked preview waiting to replace this copy, while it is still on disk.
  readyUpdate() {
    const s = this.state.staged;
    return s?.dir && fs.existsSync(path.join(s.dir, 'Maxwell.exe')) ? s : null;
  }
  // A newer preview: download, check and unpack it once. Not after two failed installs of it.
  async prepareUpdate({ installDir }) {
    const u = await this.checkUpdate({ force: true });
    if (!u?.windows || this.settings.autoUpdate === false || this.preparing) return null;
    if (this.state.updateFailures?.label === u.label && this.state.updateFailures.count >= 2) return null;
    const ready = this.readyUpdate();
    if (ready?.label === u.label) return ready;
    this.preparing = true;
    try {
      this.log('note', { text: 'Downloading Maxwell Master ' + u.label });
      const dir = await (this.deps.selfUpdate || require('./master-selfupdate.cjs')).prepare(u, { installDir });
      this.state.staged = { label: u.label, dir, at: this.deps.now() };
      this.log('update-ready', { label: u.label });
      this.alert('Maxwell Master ' + u.label + ' is ready', 'It installs itself and reopens when Master is idle, or when you quit. Restart now from Master to install it sooner.');
      return this.state.staged;
    } catch (e) {
      this.log('error', { text: 'Master update ' + u.label + ': ' + e.message });
      return null;
    } finally { this.preparing = false; this.changed(); }
  }
  // Just before Master closes for the update: resume the loop afterwards if it ran.
  beforeUpdate(label) {
    this.state.resumeAfterUpdate = !!this.loop && !this.stopAsked;
    this.state.installing = label;
    this.log('update-install', { label });
    this.saveState();
  }
  updateFailed(text) {
    const label = this.state.installing || '';
    delete this.state.installing;
    delete this.state.resumeAfterUpdate;
    const f = this.state.updateFailures?.label === label ? this.state.updateFailures : { label, count: 0 };
    this.state.updateFailures = { label, count: f.count + 1 };
    this.log('error', { text: 'Master update ' + label + ' did not install: ' + text });
    this.changed();
  }
  // Opened again by the update's waiter (code 0 installed), or after any start.
  afterStart(result) {
    const label = require('../package.json').maxwellLabel || require('../package.json').version;
    if (result) {
      if (result.code === 0) {
        delete this.state.staged; delete this.state.updateFailures; delete this.state.update;
        this.log('updated', { label });
        this.alert('Maxwell Master updated to ' + label, 'Your settings, backlog and projects are as you left them.');
      } else {
        const why = { 1: 'the old copy could not be moved', 2: 'the new copy could not go in', 3: 'Master was still open' }[result.code] || 'code ' + result.code;
        this.updateFailed(why + '. ' + label + ' is still installed; see update.log in the Master profile');
        this.alert('Maxwell Master was not updated', 'The update did not install (' + why + '), so ' + label + ' is still in place.');
      }
    }
    delete this.state.installing;
    const resume = this.state.resumeAfterUpdate;
    delete this.state.resumeAfterUpdate;
    this.saveState();
    if (resume && this.settings.repo) this.start().catch(e => this.log('error', { text: 'Could not resume after the update: ' + e.message }));
  }

  // ---- releases (M3)
  async releaseTrain({ force = false } = {}) {
    const last = this.state.release;
    // A candidate whose version a maintainer published outside Master (the tag is on GitHub):
    // it is released, and its items with it, so the next candidate does not list them again.
    // Its GitHub release run is then followed like one Master started (followRelease).
    if (last && ['tests failed', 'awaiting approval'].includes(last.status) && await this.deps.release.tagged?.({ repo: this.settings.repo, tag: 'v' + last.version }).catch(() => false)) {
      this.state.release = { ...last, status: 'publishing', tag: 'v' + last.version, outside: true, tagged: this.deps.now() };
      this.log('note', { text: 'v' + last.version + ' was tagged outside Master; following its release run' });
      this.changed();
      return this.state.release;
    }
    if (last && ['publishing', 'publish failed'].includes(last.status)) return null;
    const merged = this.backlog.items.filter(i => i.state === 'merged');
    // A candidate that failed its tests is tested again, as the same version, once next has
    // moved on from it (a fix landed), or when asked. Until 1.1.0-rc.10 it blocked every
    // release until a maintainer prepared one by hand, and that one skipped a version.
    const retry = last?.status === 'tests failed';
    if (retry) {
      const head = force ? '' : await this.deps.release.nextHead({ repo: this.settings.repo }).catch(() => '');
      if (!force && (!head || head === last.commit)) return null;
    } else {
      const pending = last && last.status !== 'published';
      if (!merged.length || (!force && (merged.length < this.settings.release.after || pending))) return null;
    }
    this.set(this.state.status, { step: retry ? 'Testing release candidate ' + last.version + ' again' : 'Preparing a release candidate' });
    const c = await this.deps.release.candidate({ repo: this.settings.repo, root: this.taskRoot(), items: merged, previous: retry ? last : null, systems: [...new Set([...this.settings.ci.systems, 'mac-arm'])], signal: this.abort?.signal });
    for (const r of c.reruns || []) this.log('rerun', { item: 'Release ' + c.version, why: r.why, url: c.url });
    this.flaky(c);
    this.state.release = { version: c.version, commit: c.commit, checks: c.checks, url: c.url, items: c.items, status: c.ok ? 'awaiting approval' : 'tests failed', detail: c.detail || '', at: this.deps.now() };
    this.log('release', { version: c.version, ok: c.ok, again: !!c.again });
    this.changed();
    const count = (c.items || []).length;
    this.alert(c.ok ? 'Maxwell ' + c.version + ' is ready for your approval' : 'Release candidate ' + c.version + ' failed its tests',
      c.ok ? count + ' change' + (count === 1 ? '' : 's') + ', tested on every system. Approve it in Maxwell Master to publish.' : String(c.detail || c.url).slice(0, 500));
    return this.state.release;
  }
  // A UI test that failed on GitHub and passed when the same commit ran again: the run counts,
  // and fixing the test's race becomes work in the backlog.
  flaky(ci) {
    if (!ci?.ok) return;
    let added = 0;
    for (const r of ci.reruns || []) for (const name of r.tests || []) {
      try { if (this.backlog.add(intake.flakySmoke(name, ci.url)).added) added++; } catch {}
    }
    if (!added) return;
    this.backlog.save();
    this.log('note', { text: added + ' UI test(s) failed once on GitHub and passed on a re-run; fixing them is now in the backlog' });
  }
  async approve(data) {
    const r = this.state.release;
    check(r && r.status === 'awaiting approval', 'No release is waiting for approval.');
    check(data?.version === r.version && data?.commit === r.commit, 'The release changed. Look at it again before approving.');
    const tag = await this.deps.release.publish({ repo: this.settings.repo, release: { ...r, approval: { by: 'maintainer in Maxwell Master', version: r.version, commit: r.commit } } });
    // The tag is pushed; GitHub builds, tests and publishes. Until 1.1.0-rc.11 Master called
    // this published at once, so a release run that failed (1.2.1 on Linux) went unnoticed.
    this.state.release = { ...r, status: 'publishing', tag, tagged: this.deps.now() };
    this.log('tagged', { tag });
    this.changed();
    return this.view();
  }

  // A pushed tag's release run, followed to the end. A run that failed only on GitHub's
  // machines, or on one or two UI tests, runs its failed jobs once more. The release counts
  // as published when the GitHub Release has the Windows Setup; then its items are released
  // and the issues it fixed are closed. A run that still fails is reported and waits: a
  // re-run on GitHub that passes is picked up here too.
  async followRelease() {
    const r = this.state.release, repo = this.settings.repo;
    if (!r || !['publishing', 'publish failed'].includes(r.status) || !repo) return null;
    const R = this.deps.release;
    const run = await R.releaseRun({ repo, tag: r.tag });
    if (!run || run.status !== 'completed') return null;
    if (run.conclusion !== 'success') {
      if (r.status === 'publish failed') return null;
      if (!r.rerun) {
        const log = await this.deps.git.gh(['run', 'view', String(run.databaseId), '--log-failed'], { cwd: repo, timeout: 300_000 }).catch(() => '');
        const tests = mgit.uiTestsOnly(log);
        if (mgit.infraOnly(log) || tests) {
          await this.deps.git.gh(['run', 'rerun', String(run.databaseId), '--failed'], { cwd: repo });
          this.state.release = { ...r, rerun: true };
          this.log('rerun', { item: 'Release ' + r.tag, why: tests ? 'UI test ' + tests.join(', ') + ' failed' : (mgit.INFRA.exec(log) || ['GitHub machine'])[0], url: run.url });
          this.changed();
          return this.state.release;
        }
        this.state.release = { ...r, detail: String(log).split('\n').map(intake.untimed).filter(l => /FAIL|✖|Error|expected|actual/.test(l)).slice(0, 30).join('\n').slice(0, 3000) };
      }
      this.state.release = { ...this.state.release, status: 'publish failed', url: run.url };
      this.log('publish-failed', { tag: r.tag, url: run.url });
      this.changed();
      this.alert('Maxwell ' + r.version + ' did not publish', 'GitHub’s release run for ' + r.tag + ' failed' + (r.rerun ? ', also when run again' : '') + '. Nothing new is published. See ' + run.url);
      return this.state.release;
    }
    const release = await R.releaseAssets({ repo, tag: r.tag });
    const names = (release?.assets || []).map(a => a.name);
    if (!names.some(n => /^Maxwell-Setup-.*\.exe$/.test(n))) return null;
    for (const key of r.items || []) { try { this.backlog.move(key, 'released', r.tag); } catch {} }
    this.backlog.save();
    this.state.release = { ...r, status: 'published', published: this.deps.now(), url: release.url || r.url, files: names.length };
    this.log('published', { tag: r.tag, outside: !!r.outside, files: names.length });
    this.changed();
    this.alert('Maxwell ' + r.version + ' is published', names.length + ' files on GitHub' + (names.some(n => /mac-arm64/.test(n)) ? '' : '; the Apple silicon disk image is added when its build finishes') + '.');
    await this.closeFixedIssues().catch(e => this.log('error', { text: 'Closing fixed issues: ' + e.message }));
    return this.state.release;
  }

  // Work waiting for a maintainer as a pull request: merged on GitHub, it is merged here and
  // goes into the next release; closed without merging, it is parked. Until 1.1.0-rc.11 it
  // stayed under "Needs you" until moved by hand, whatever happened on GitHub.
  async followPullRequests() {
    let moved = 0;
    for (const item of this.backlog.items.filter(i => i.state === 'waiting' && /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+$/.test(i.pr || ''))) {
      const pr = JSON.parse(await this.deps.git.gh(['pr', 'view', item.pr, '--json', 'state'], { cwd: this.settings.repo }));
      if (pr.state === 'MERGED') this.backlog.move(item.key, 'merged', 'Pull request merged on GitHub');
      else if (pr.state === 'CLOSED') this.backlog.move(item.key, 'parked', 'Pull request closed on GitHub without merging');
      else continue;
      moved++;
      this.log('note', { text: item.title.slice(0, 120) + ': pull request ' + pr.state.toLowerCase() + ' on GitHub' });
    }
    if (moved) { this.backlog.save(); this.changed(); }
    return moved;
  }

  // Issues whose fix is in a published release and that are still open on GitHub.
  async closeFixedIssues() {
    if (!this.settings.closeIssues || !this.settings.repo) return 0;
    let closed = 0;
    for (const item of this.backlog.items) {
      if (item.kind !== 'issue' || item.state !== 'released' || item.closedOnGitHub) continue;
      const number = Number(/^Issue #(\d+)/.exec(item.title)?.[1]);
      const tag = [...(item.history || [])].reverse().find(h => h.to === 'released')?.note || '';
      if (!number || !/^v\d+\.\d+\.\d+$/.test(tag)) continue;
      const assets = await this.deps.release.releaseAssets({ repo: this.settings.repo, tag }).catch(() => null);
      if (!assets) continue;
      const done = await this.deps.release.closeIssue({ repo: this.settings.repo, number, version: tag.slice(1), url: assets.url });
      item.closedOnGitHub = this.deps.now();
      if (done) { closed++; this.log('note', { text: 'Closed issue #' + number + ': fixed in ' + tag }); }
    }
    this.backlog.save();
    return closed;
  }

  // ---- the digest (M4)
  digest() {
    const since = this.deps.now() - 86_400_000;
    const done = this.recent.filter(e => e.at >= since);
    const n = k => done.filter(e => e.kind === k).length;
    const c = this.backlog.counts();
    const text = ['Maxwell Master, last 24 hours:', n('merged') + ' merged into next, ' + done.filter(e => e.kind === 'cycle' && e.state === 'waiting').length + ' waiting for you, ' +
      done.filter(e => e.kind === 'cycle' && e.state === 'parked').length + ' parked, ' + n('rerun') + ' GitHub re-runs.',
      'Estimated usage today: $' + this.state.spent.today.toFixed(2) + (this.settings.budget.dailyUsd > 0 ? ' of $' + this.settings.budget.dailyUsd : '') + ' at API prices (' + this.state.spent.tasksToday + ' tasks).',
      'Backlog: ' + c.ready + ' ready, ' + c.proposed + ' proposed, ' + c.waiting + ' waiting, ' + c.merged + ' merged and not released.',
      this.state.release ? 'Release ' + this.state.release.version + ': ' + this.state.release.status + '.' : ''].filter(Boolean).join('\n');
    this.state.digest = text;
    return text;
  }
  maybeDigest() {
    const now = new Date(this.deps.now());
    if (now.getHours() !== this.settings.digestHour || this.state.digestDay === day(this.deps.now())) return;
    this.state.digestDay = day(this.deps.now());
    const text = this.digest();
    this.log('digest', { text });
    this.host?.remote?.send?.(text).catch?.(() => {});
  }

  // ---- ops from the window
  async command(op, data = {}) {
    switch (op) {
      case 'masterView': return this.view();
      case 'masterModels': await this.modelChoices({ refresh: !!data?.refresh }); return this.view();
      case 'masterStart': return this.start();
      case 'masterPause': return this.pause();
      case 'masterStop': return this.stop();
      case 'masterSettings': {
        check(!this.loop || Object.keys(data).every(k => k === 'autoUpdate'), 'Pause Master before changing its settings.');
        this.settings = checkSettings(data, this.settings);
        writeJson(this.files.settings, this.settings);
        this.log('settings', {});
        return this.view();
      }
      case 'masterRepo': {
        const dir = await this.host.dialog.directory();
        if (!dir) return this.view();
        await this.target(dir);
        this.settings = checkSettings({ repo: dir }, this.settings);
        writeJson(this.files.settings, this.settings);
        return this.view();
      }
      case 'masterIntake': {
        check(this.settings.repo, 'Choose your Maxwell repository folder first.');
        const before = this.backlog.items.length;
        await runCycle({ backlog: this.backlog, steps: { intake: () => this.gather() }, dryRun: true });
        this.log('intake', { added: this.backlog.items.length - before });
        return this.view();
      }
      case 'masterItem': {
        const key = String(data.key || '');
        check(this.backlog.get(key), 'That item is gone. Refresh.');
        const act = { ready: () => { const i = this.backlog.get(key); if (i.untrusted && !i.approved) this.backlog.approve(key, 'maintainer in Maxwell Master'); this.backlog.move(key, 'ready', 'Chosen by a maintainer'); },
          park: () => this.backlog.move(key, 'parked', 'Parked by a maintainer'), veto: () => this.backlog.veto(key, 'Vetoed by a maintainer'),
          pin: () => this.backlog.pin(key, true), unpin: () => this.backlog.pin(key, false),
          merged: () => this.backlog.move(key, 'merged', 'Merged by a maintainer'), done: () => this.backlog.move(key, 'done', 'Closed by a maintainer') }[data.action];
        check(act, 'Unknown action.');
        act();
        this.backlog.save();
        this.changed();
        return this.view();
      }
      case 'masterRelease': { check(this.settings.repo, 'Choose your Maxwell repository folder first.'); check(!this.loop, 'Pause Master first; it prepares releases itself while running.'); this.abort = new AbortController(); await this.releaseTrain({ force: true }); return this.view(); }
      case 'masterApprove': return this.approve(data);
      case 'masterDigest': this.digest(); this.changed(); return this.view();
      // The installed copy on Windows also downloads and unpacks it (master-selfupdate.cjs).
      case 'masterUpdate': if (this.selfUpdates) await this.prepareUpdate({ installDir: this.selfUpdates.installDir }); else await this.checkUpdate({ force: true }); return this.view();
      case 'masterUpdateInstall': check(this.selfUpdates, 'Only the installed Maxwell Master on Windows updates itself. Open the release to download it.'); await this.selfUpdates.install(); return this.view();
      default: throw Error('Unknown Master request.');
    }
  }
  shutdown() { this.stopAsked = true; this.abort?.abort(); this.saveState(); }
}

module.exports = { DEFAULTS, MasterEngine, checkSettings, working, localTests, testRunner };
