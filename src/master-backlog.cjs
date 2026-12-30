'use strict';
// Maxwell Master's backlog (M0, docs/MASTER.md): the candidate work, ranked, with each
// item's state. Saved as master/backlog.json in Master's profile, written atomically.
//
// States:   proposed → ready → working → verifying → reviewing → merged → released
//           with side exits: waiting (needs a maintainer), parked (failed or vetoed), done
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const STATES = ['proposed', 'ready', 'working', 'verifying', 'reviewing', 'waiting', 'merged', 'released', 'parked', 'done'];
const MOVES = {
  proposed: ['ready', 'parked', 'done'],
  ready: ['working', 'parked', 'proposed', 'done'],
  working: ['verifying', 'parked', 'ready'],
  verifying: ['reviewing', 'working', 'parked'],
  reviewing: ['merged', 'waiting', 'working', 'parked'],
  waiting: ['merged', 'parked', 'ready'],
  merged: ['released'],
  released: [],
  parked: ['ready', 'proposed', 'done'],
  done: []
};
const KINDS = ['coverage', 'flaky-test', 'plan', 'issue', 'dependency', 'provider', 'docs', 'bug'];
const MAX_ITEMS = 500;

function check(ok, message) { if (!ok) throw Error(message); }
const clean = (value, max) => String(value ?? '').replace(/[\0-\x08\x0b\x0c\x0e-\x1f]/g, '').trim().slice(0, max);
// The same candidate found twice (the same coverage gap, the same issue) has the same key.
const keyOf = (kind, ref) => kind + ':' + createHash('sha256').update(String(ref)).digest('hex').slice(0, 16);

// impact and effort 1–5, confidence 0–1. Older ready items rise slowly so nothing starves.
function score(item, now = Date.now()) {
  const impact = Math.min(5, Math.max(1, Number(item.impact) || 1));
  const effort = Math.min(5, Math.max(1, Number(item.effort) || 3));
  const confidence = Math.min(1, Math.max(0, Number(item.confidence ?? 0.5)));
  const days = Math.max(0, (now - (item.created || now)) / 86_400_000);
  return Math.round((impact * confidence / effort + Math.min(days, 30) * 0.01 + (item.pinned ? 10 : 0)) * 1000) / 1000;
}

class Backlog {
  constructor({ file, now = Date.now } = {}) {
    this.file = file; this.now = now; this.items = [];
    if (file) this.load();
  }
  load() {
    let data = null;
    try { data = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) { if (e.code !== 'ENOENT') throw Error('The Master backlog could not be read: ' + e.message); }
    this.items = Array.isArray(data?.items) ? data.items.filter(i => i && STATES.includes(i.state) && KINDS.includes(i.kind) && typeof i.key === 'string') : [];
    return this;
  }
  save() {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, items: this.items }, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }
  get(key) { return this.items.find(i => i.key === key) || null; }
  // Add a candidate, or refresh one already known. Untrusted sources (issues) always start
  // as proposed; others may start ready. Returns the item and whether it is new.
  add(candidate) {
    check(KINDS.includes(candidate?.kind), 'Unknown kind of work.');
    const title = clean(candidate.title, 200);
    check(title, 'A backlog item needs a title.');
    const key = keyOf(candidate.kind, candidate.ref ?? title);
    const existing = this.get(key);
    const fields = {
      title, detail: clean(candidate.detail, 4000), source: clean(candidate.source, 300),
      impact: candidate.impact, effort: candidate.effort, confidence: candidate.confidence,
      untrusted: !!candidate.untrusted, files: Array.isArray(candidate.files) ? candidate.files.slice(0, 20).map(f => clean(f, 300)) : []
    };
    if (existing) { Object.assign(existing, fields, { seen: this.now() }); return { item: existing, added: false }; }
    check(this.items.length < MAX_ITEMS, 'The backlog is full (' + MAX_ITEMS + ' items). Close some first.');
    const state = candidate.untrusted || candidate.state !== 'ready' ? 'proposed' : 'ready';
    const item = { key, kind: candidate.kind, ...fields, state, created: this.now(), seen: this.now(), history: [] };
    this.items.push(item);
    return { item, added: true };
  }
  move(key, to, note = '') {
    const item = this.get(key);
    check(item, 'No such backlog item.');
    check(STATES.includes(to) && MOVES[item.state].includes(to), 'An item cannot go from ' + item.state + ' to ' + to + '.');
    // Text from outside becomes workable only through a maintainer's label (see intake).
    check(!(item.untrusted && item.state === 'proposed' && to === 'ready' && !item.approved), 'A maintainer must approve this proposal first.');
    item.history = [...(item.history || []), { from: item.state, to, at: this.now(), note: clean(note, 500) }].slice(-50);
    item.state = to;
    return item;
  }
  pin(key, on = true) { const item = this.get(key); check(item, 'No such backlog item.'); item.pinned = !!on; return item; }
  approve(key, by) { const item = this.get(key); check(item, 'No such backlog item.'); item.approved = clean(by, 100) || 'maintainer'; return item; }
  // A maintainer's no: parked for good, never revived (M5 revives parked items otherwise).
  veto(key, note = 'Vetoed') {
    const item = this.get(key); check(item, 'No such backlog item.');
    if (item.state !== 'parked') this.move(key, 'parked', note);
    item.vetoed = true;
    return item;
  }
  // Ready items, best first. adjust(item) scales a score with what Master learned (M5).
  ranked(adjust = () => 1) {
    const now = this.now();
    return this.items.filter(i => i.state === 'ready').map(i => ({ ...i, score: Math.round(score(i, now) * adjust(i) * 1000) / 1000 }))
      .sort((a, b) => b.score - a.score || a.created - b.created);
  }
  next(adjust) { return this.ranked(adjust)[0] || null; }
  counts() { return Object.fromEntries(STATES.map(s => [s, this.items.filter(i => i.state === s).length])); }
}

module.exports = { STATES, MOVES, KINDS, MAX_ITEMS, Backlog, score, keyOf };
