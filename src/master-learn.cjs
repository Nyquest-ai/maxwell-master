'use strict';
// Maxwell Master learns from its results (M5, docs/MASTER.md). Every attempt is recorded
// on its backlog item (item.tried). From those records:
//   - each kind of work gets a success rate that scales its rank in triage;
//   - each assistant gets a success rate per kind, used to choose the worker;
//   - an item parked once is tried again after a pause, with what was tried in its brief;
//     an item parked twice stays parked for a maintainer;
//   - a merge that was later reverted on next counts as a failure.
const RETRY_AFTER = 3 * 86_400_000;
const MIN_DATA = 3;
const EXPLORE_EVERY = 5;
const OUTCOMES = ['merged', 'waiting', 'parked', 'verify-failed', 'review-failed', 'reverted'];

function record(item, entry, now = Date.now()) {
  const e = { assistant: String(entry.assistant || ''), attempt: entry.attempt | 0, outcome: OUTCOMES.includes(entry.outcome) ? entry.outcome : 'parked',
    cost: Math.max(0, Number(entry.cost) || 0), at: now, note: String(entry.note || '').slice(0, 600) };
  item.tried = [...(item.tried || []), e].slice(-20);
  return e;
}

// { kinds: { coverage: { tries, good, bad, cost } }, assistants: { claude: { coverage: {…} } } }
function stats(items) {
  const blank = () => ({ tries: 0, good: 0, bad: 0, cost: 0 });
  const out = { kinds: {}, assistants: {} };
  for (const item of items || []) {
    for (const t of item.tried || []) {
      const k = (out.kinds[item.kind] ??= blank());
      const a = ((out.assistants[t.assistant] ??= {})[item.kind] ??= blank());
      for (const s of [k, a]) {
        s.tries++; s.cost += t.cost;
        if (t.outcome === 'merged' || t.outcome === 'waiting') s.good++;
        if (['parked', 'verify-failed', 'review-failed', 'reverted'].includes(t.outcome)) s.bad++;
      }
    }
  }
  return out;
}
// Laplace-smoothed success rate: 0.5 with no data, moving towards the record.
const rate = s => ((s?.good || 0) + 1) / ((s?.good || 0) + (s?.bad || 0) + 2);

// A multiplier for an item's score: kinds that usually succeed rise, kinds that fail sink.
function adjust(st) {
  return item => 0.5 + rate(st.kinds[item.kind]);
}

// The worker for an item: the preferred one, unless another has clearly done better on this
// kind; every few tasks of a kind the other one gets a turn so the comparison stays fresh.
function pickWorker(st, kind, available, preferred) {
  const ready = (available || []).filter(Boolean);
  if (!ready.length) return '';
  const first = ready.includes(preferred) ? preferred : ready[0];
  if (ready.length === 1) return first;
  const seen = ready.reduce((n, a) => n + (st.assistants[a]?.[kind]?.tries || 0), 0);
  const enough = ready.every(a => (st.assistants[a]?.[kind]?.tries || 0) >= MIN_DATA);
  if (!enough) return seen > 0 && seen % EXPLORE_EVERY === 0 ? ready.find(a => a !== first) : first;
  const best = [...ready].sort((a, b) => rate(st.assistants[b]?.[kind]) - rate(st.assistants[a]?.[kind]))[0];
  return seen % EXPLORE_EVERY === 0 ? ready.find(a => a !== best) : best;
}

// Parked items that failed once and have rested go back to ready; return their keys.
function revive(backlog, now = Date.now()) {
  const back = [];
  for (const item of backlog.items) {
    if (item.state !== 'parked' || item.vetoed) continue;
    const parks = (item.history || []).filter(h => h.to === 'parked').length;
    const last = (item.history || []).filter(h => h.to === 'parked').pop();
    if (parks === 1 && last && now - last.at >= RETRY_AFTER) { backlog.move(item.key, 'ready', 'Trying again after a pause, with what was tried before'); back.push(item.key); }
  }
  return back;
}

// What earlier attempts found, for the next brief.
function lessons(item) {
  const notes = (item.tried || []).filter(t => t.note).slice(-3);
  return notes.length ? 'Earlier attempts at this task:\n' + notes.map(t => '- ' + t.assistant + ', ' + t.outcome + ': ' + t.note).join('\n') : '';
}

// Merges into next that were reverted since: git log lines "This reverts commit <sha>".
function reverted(backlog, log, now = Date.now()) {
  const shas = new Set([...String(log || '').matchAll(/This reverts commit ([0-9a-f]{7,40})/g)].map(m => m[1]));
  const hit = [];
  for (const item of backlog.items) {
    if (!item.merge || item.reverted) continue;
    if ([...shas].some(s => item.merge.startsWith(s) || s.startsWith(item.merge))) {
      item.reverted = true;
      record(item, { assistant: item.worker, outcome: 'reverted', note: 'A maintainer reverted the merge on next.' }, now);
      hit.push(item.key);
    }
  }
  return hit;
}

module.exports = { RETRY_AFTER, MIN_DATA, EXPLORE_EVERY, OUTCOMES, record, stats, rate, adjust, pickWorker, revive, lessons, reverted };
