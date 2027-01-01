'use strict';
// One cycle of Maxwell Master's loop (M0, docs/MASTER.md): intake → pick → work → verify →
// review → classify → integrate. Every side effect is a step passed in (steps.work runs an
// assistant in a worktree, steps.verify runs npm run verify, and so on), so the loop itself
// is plain logic with tests. A dry run (the default) stops after choosing the item and
// writing its brief, and changes nothing but the backlog file.
const policy = require('./master-policy.cjs');
const learn = require('./master-learn.cjs');

const ATTEMPTS = 2;

// The assistant's instructions for one item. Outside text is fenced as data.
function brief(item) {
  const what = item.untrusted ? policy.untrusted(item.detail, item.source) : item.detail;
  return [
    'You are improving Maxwell, an Electron desktop app, as part of Maxwell Master’s loop.',
    'Task: ' + item.title,
    what ? 'Details:\n' + what : '',
    item.files?.length ? 'Start with: ' + item.files.join(', ') : '',
    'Rules:',
    '- Work only in this worktree and this branch. Do not push, tag, publish or change git settings.',
    '- Follow the conventions in PLAN.md and the surrounding code: plain wording in the UI, comments that say why, a version tag such as (1.2) on new behaviour.',
    '- Add or update unit tests so they fail if the change broke. Never delete a test or weaken an assertion to make it pass.',
    '- Run npm run check and the affected tests (node --test test/<name>.test.cjs) before you finish.',
    '- Do not edit these protected files; if the task needs them, stop and explain why: ' + policy.PROTECTED.join(', ') + '.',
    '- Finish with a short summary: what changed, which tests cover it, anything left for a maintainer.',
    learn.lessons(item)
  ].filter(Boolean).join('\n');
}

function intake(backlog, candidates) {
  let added = 0;
  for (const c of candidates || []) {
    try {
      const { item, added: isNew } = backlog.add(c);
      if (isNew) added++;
      // A maintainer's master:ok label on an issue approves it.
      if (c.approved && item.state === 'proposed') { backlog.approve(item.key, 'label ' + 'master:ok'); backlog.move(item.key, 'ready', 'Approved by label'); }
    } catch { /* A malformed candidate is skipped; the rest still count. */ }
  }
  return added;
}

// spent: { today, tasksToday, failuresInARow } carried between cycles (US dollars).
async function runCycle({ backlog, steps = {}, budget, spent = {}, dryRun = true, stopRequested = () => false, log = () => {}, adjust }) {
  const tally = { today: spent.today || 0, task: 0, tasksToday: spent.tasksToday || 0, failuresInARow: spent.failuresInARow || 0 };
  const done = (state, extra = {}) => { backlog.save(); return { state, spent: { today: tally.today, tasksToday: tally.tasksToday, failuresInARow: tally.failuresInARow }, ...extra }; };
  const charge = r => { const c = Number(r?.cost) || 0; tally.today += c; tally.task += c; return r; };

  if (stopRequested()) return done('stopped');
  const added = steps.intake ? intake(backlog, await steps.intake()) : 0;
  log('intake', { added, counts: backlog.counts() });

  const allowed = policy.budgetCheck(tally, budget);
  if (!allowed.ok) { log('paused', { reason: allowed.reason }); return done('paused', { reason: allowed.reason, added, ...(allowed.wait && { wait: allowed.wait }) }); }
  const next = backlog.next(adjust);
  if (!next) return done('idle', { added });
  const item = backlog.get(next.key);
  const text = brief(item);
  if (dryRun) { log('planned', { key: item.key, title: item.title }); return done('planned', { added, item: item.key, title: item.title, brief: text }); }

  tally.tasksToday++;
  const note = (outcome, attempt, text) => learn.record(item, { assistant: work?.assistant || item.worker, attempt, outcome, cost: tally.task, note: text });
  const fail = (why) => {
    tally.failuresInARow++;
    note('parked', 0, why);
    if (['working', 'verifying', 'reviewing'].includes(item.state)) backlog.move(item.key, 'parked', why);
    log('parked', { key: item.key, why });
    return done('parked', { added, item: item.key, reason: why });
  };
  // A plan limit (rc.9): the item goes back to Ready untouched and counts as neither a task
  // nor a failure; the loop waits for the reset.
  const limited = (l, what) => {
    tally.tasksToday = Math.max(0, tally.tasksToday - 1);
    if (['verifying', 'reviewing'].includes(item.state)) backlog.move(item.key, 'working', 'Plan limit');
    backlog.move(item.key, 'ready', 'Waiting for ' + l.assistant + '’s plan limit to reset');
    const reason = (l.assistant === 'claude' ? 'Claude Code' : l.assistant === 'codex' ? 'Codex' : l.assistant) + ' reached your plan’s usage limit during ' + what + '.';
    log('limited', { key: item.key, assistant: l.assistant, until: l.until, text: l.text });
    return done('limited', { added, item: item.key, reason, until: l.until, assistant: l.assistant });
  };
  let findings = '', work = null;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    if (stopRequested()) { backlog.move(item.key, item.state === 'working' ? 'ready' : 'parked', 'Stopped'); return done('stopped', { item: item.key }); }
    if (item.state !== 'working') backlog.move(item.key, 'working', findings ? 'Again, with findings' : '');
    try { work = charge(await steps.work(item, { brief: findings ? text + '\n\nA previous attempt was sent back:\n' + findings : text, attempt })); }
    catch (e) { return fail('The assistant run failed: ' + e.message); }
    if (work?.limited) return limited(work.limited, 'the work');
    if (!work?.ok) return fail(work?.summary || 'The assistant did not finish the task.');
    const over = policy.taskCheck(tally, budget);
    if (!over.ok) return fail(over.reason);

    backlog.move(item.key, 'verifying');
    const verified = charge(await steps.verify(item, work).catch(e => ({ ok: false, detail: e.message })));
    if (!verified?.ok) { findings = 'Tests failed:\n' + String(verified?.detail || '').slice(0, 4000); note('verify-failed', attempt, findings); backlog.move(item.key, 'working', 'Tests failed'); continue; }

    backlog.move(item.key, 'reviewing');
    const review = charge(await steps.review(item, work).catch(e => ({ approved: false, findings: 'The review failed: ' + e.message })));
    if (review?.limited) return limited(review.limited, 'the review');
    if (!review?.approved) { findings = 'The reviewer asked for changes:\n' + String(review?.findings || '').slice(0, 4000); note('review-failed', attempt, findings); backlog.move(item.key, 'working', 'Review asked for changes'); continue; }
    Object.assign(item, { worker: work.assistant || item.worker, branch: work.branch || item.branch, summary: String(work.summary || '').slice(0, 2000) });

    const decision = policy.classify(work.change);
    if (decision.risk === 'low' && steps.integrate) {
      const merge = await steps.integrate(item, work, decision);
      if (typeof merge === 'string') item.merge = merge;
      note('merged', attempt, '');
      backlog.move(item.key, 'merged', 'Merged into next');
      tally.failuresInARow = 0;
      log('merged', { key: item.key });
      return done('merged', { added, item: item.key });
    }
    if (steps.propose) { const pr = await steps.propose(item, work, decision); if (typeof pr === 'string') item.pr = pr; }
    note('waiting', attempt, decision.reasons.join(' '));
    backlog.move(item.key, 'waiting', decision.reasons.join(' ') || 'Waiting for a maintainer');
    tally.failuresInARow = 0;
    log('waiting', { key: item.key, reasons: decision.reasons });
    return done('waiting', { added, item: item.key, reasons: decision.reasons });
  }
  return fail('Still failing after ' + ATTEMPTS + ' attempts. ' + findings.slice(0, 500));
}

module.exports = { ATTEMPTS, brief, intake, runCycle };
