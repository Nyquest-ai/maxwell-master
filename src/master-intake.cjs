'use strict';
// Maxwell Master's intake (M0, docs/MASTER.md): candidate work from the repository's own
// signals. Each reader takes text or data and returns candidates for master-backlog; none
// of them runs anything. Signals Maxwell produces itself (coverage, test logs) may start
// ready; the plan's open items start as proposals for a maintainer to choose; GitHub
// issues are outside text and become workable only with the maintainer's label.
const LABEL = 'master:ok';

// lcov.info from npm run verify: modules with too little line coverage.
function fromCoverage(lcov, { below = 60, minLines = 40, max = 8 } = {}) {
  const out = [];
  let file = '', hit = 0, found = 0;
  for (const line of String(lcov || '').split(/\r?\n/)) {
    if (line.startsWith('SF:')) { file = line.slice(3).replace(/\\/g, '/'); hit = found = 0; }
    else if (line.startsWith('LH:')) hit = Number(line.slice(3)) || 0;
    else if (line.startsWith('LF:')) found = Number(line.slice(3)) || 0;
    else if (line === 'end_of_record' && file) {
      const at = file.lastIndexOf('/src/');
      const rel = at >= 0 ? file.slice(at + 1) : file.startsWith('src/') ? file : '';
      const pct = found ? Math.round(hit / found * 1000) / 10 : 100;
      if (rel && found >= minLines && pct < below) out.push({ rel, pct, found });
      file = '';
    }
  }
  return out.sort((a, b) => a.pct - b.pct).slice(0, max).map(m => ({
    kind: 'coverage', ref: m.rel, state: 'ready', source: 'npm run verify coverage',
    title: 'Raise test coverage of ' + m.rel + ' (' + m.pct + '% of ' + m.found + ' lines)',
    detail: 'Add unit tests for the untested paths in ' + m.rel + '. Test behaviour, not lines: each test should fail if the code broke. Do not change the module unless a test finds a bug.',
    files: [m.rel], impact: 2, effort: 2, confidence: 0.8
  }));
}

// A GitHub log line without the job, step and time GitHub puts in front of it.
const untimed = line => String(line).replace(/\r$/, '').replace(/^[^\t\n]*\t[^\t\n]*\t\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z ?/, '');
// The UI tests that failed, by name, in smokes.log, in npm run verify's output or in a GitHub
// log of either: "FAIL name" (run-smokes), "--- name (last output" (verify) or a stack line
// in test/name.cjs. Until 1.1.0-rc.10 only the first was read, and never in a GitHub log.
function failedSmokes(log) {
  const text = String(log || '').split('\n').map(untimed).join('\n');
  const names = new Set();
  for (const m of text.matchAll(/^\s*FAIL (\S+-smoke|smoke)\s/gm)) names.add(m[1]);
  for (const m of text.matchAll(/^\s*--- (\S+-smoke|smoke) \(last output/gm)) names.add(m[1]);
  for (const m of text.matchAll(/[\\/]test[\\/]([\w.-]+-smoke|smoke)\.cjs:\d+/g)) names.add(m[1]);
  return [...names];
}

// tools/run-smokes.cjs output (smokes.log, or a CI log): failing UI tests, and failures
// caused by the machine's graphics (Chromium's UnknownVizError) as flaky-test work.
function fromSmokes(log) {
  const text = String(log || '');
  const out = [];
  for (const name of failedSmokes(text)) {
    out.push({
      kind: 'bug', ref: 'smoke-fail:' + name, state: 'ready', source: 'UI tests',
      title: 'UI test ' + name + ' fails', detail: 'Find why test/' + name + '.cjs fails and fix the cause, in the app or the test.',
      files: ['test/' + name + '.cjs'], impact: 4, effort: 3, confidence: 0.6
    });
  }
  if (/UnknownVizError/.test(text)) out.push({
    kind: 'flaky-test', ref: 'UnknownVizError', state: 'ready', source: 'UI tests',
    title: 'Retry screenshots after Chromium’s UnknownVizError in UI tests',
    detail: 'On CI machines Chromium’s graphics process sometimes fails and capturePage throws UnknownVizError. Make the UI tests’ screenshot helper retry a few times, as Preview’s Screenshot does since 0.47, and record each retry in the log instead of hiding it.',
    files: [], impact: 3, effort: 2, confidence: 0.8
  });
  return out;
}

// PLAN.md: sentences that record work left open.
function fromPlan(plan, { max = 15 } = {}) {
  const out = [];
  const seen = new Set();
  for (const m of String(plan || '').matchAll(/(Not done|Live check still to do|Still to do)[:.]?\s*([^\n]{3,400}?)(?:\.(?:\s|$)|\n|$)/g)) {
    // "Not done, still open: …" and similar lead-ins are not part of the item.
    const what = m[2].replace(/\s+/g, ' ').replace(/^[\s,;:]+(?:still open[:,]?\s*)?/i, '').trim();
    if (!what || seen.has(what)) continue;
    seen.add(what);
    out.push({
      kind: 'plan', ref: what, state: 'proposed', source: 'PLAN.md',
      title: (m[1] === 'Not done' ? 'From the plan: ' : 'Live check: ') + what.slice(0, 170),
      detail: what, impact: 2, effort: 3, confidence: 0.5
    });
    if (out.length >= max) break;
  }
  return out;
}

// gh issue list --json number,title,body,labels,url: outside text. Only open issues that a
// maintainer labelled master:ok are approved; the rest stay proposals.
function fromIssues(issues, { max = 30 } = {}) {
  if (!Array.isArray(issues)) return [];
  return issues.filter(i => Number.isInteger(i?.number) && typeof i.title === 'string').slice(0, max).map(i => {
    const labels = (i.labels || []).map(l => typeof l === 'string' ? l : l?.name).filter(Boolean);
    return {
      kind: 'issue', ref: 'issue#' + i.number, untrusted: true, approved: labels.includes(LABEL),
      source: 'GitHub issue #' + i.number + (i.url ? ' ' + i.url : ''),
      title: 'Issue #' + i.number + ': ' + i.title, detail: String(i.body || ''),
      impact: labels.includes('bug') ? 4 : 3, effort: 3, confidence: 0.4
    };
  });
}

// A UI test that failed on GitHub and passed when the same commit ran again: a race in the
// app or the test. Master let that run pass, so the test becomes work to fix, not to retry.
function flakySmoke(name, url = '') {
  return {
    kind: 'flaky-test', ref: 'smoke-flaky:' + name, state: 'ready', source: 'GitHub test run' + (url ? ' ' + url : ''),
    title: 'UI test ' + name + ' failed once on GitHub and passed on a re-run',
    detail: 'test/' + name + '.cjs failed on GitHub and passed when the same commit ran again, so it depends on timing. Find the race, in the app or the test, and fix its cause: wait for the event the test needs, or make the app do things in a fixed order. Do not add retries or longer waits that only hide it.',
    files: ['test/' + name + '.cjs'], impact: 4, effort: 3, confidence: 0.6
  };
}

module.exports = { LABEL, untimed, failedSmokes, fromCoverage, fromSmokes, flakySmoke, fromPlan, fromIssues };
