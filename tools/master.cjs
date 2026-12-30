'use strict';
// Maxwell Master from a terminal (M0, docs/MASTER.md). Runs intake over this repository's
// signals and a dry cycle: it updates Master's backlog and shows what Master would do next,
// with the brief it would give the assistant. Nothing is run, pushed or published.
//   node tools/master.cjs                 intake + dry cycle
//   node tools/master.cjs --issues        also read open GitHub issues (gh, read only)
//   node tools/master.cjs --list          show the backlog only
//   node tools/master.cjs --backlog FILE  use another backlog file
// Working cycles (assistants in worktrees) arrive in M2.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const childProcess = require('node:child_process');
const { Backlog } = require('../src/master-backlog.cjs');
const intake = require('../src/master-intake.cjs');
const { runCycle } = require('../src/master-cycle.cjs');
const { EDITIONS } = require('../src/edition.cjs');

const root = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);
const flag = name => argv.includes(name);
const value = name => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : ''; };

// The same profile folder the Master app uses.
function profileDir() {
  const appData = process.platform === 'win32' ? process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
    : process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support')
      : process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(appData, EDITIONS.master.profile);
}
const read = file => { try { return fs.readFileSync(path.join(root, file), 'utf8'); } catch { return ''; } };

function issues() {
  try {
    const out = childProcess.execFileSync('gh', ['issue', 'list', '--state', 'open', '--limit', '30', '--json', 'number,title,body,labels,url'],
      { cwd: root, encoding: 'utf8', timeout: 30000, windowsHide: true });
    return JSON.parse(out);
  } catch (e) { console.log('GitHub issues were not read: ' + String(e.message).split('\n')[0]); return []; }
}

async function main() {
  if (flag('--run')) throw Error('Working cycles arrive in M2 (docs/MASTER.md). This version runs dry only.');
  const file = value('--backlog') || path.join(profileDir(), 'master', 'backlog.json');
  const backlog = new Backlog({ file });
  if (!flag('--list')) {
    const candidates = [
      ...intake.fromCoverage(read('dist/verify-logs/lcov.info')),
      ...intake.fromSmokes(read('dist/verify-logs/smokes.log')),
      ...intake.fromPlan(read('PLAN.md')),
      ...(flag('--issues') ? intake.fromIssues(issues()) : [])
    ];
    const result = await runCycle({ backlog, steps: { intake: async () => candidates }, dryRun: true });
    console.log('Intake: ' + candidates.length + ' candidates, ' + result.added + ' new. Backlog: ' + file);
    if (result.state === 'planned') console.log('\nNext: ' + result.title + '\n\nBrief it would get:\n' + result.brief.replace(/^/gm, '  '));
    else console.log('Next: nothing (' + result.state + (result.reason ? ': ' + result.reason : '') + ').');
  }
  const counts = Object.entries(backlog.counts()).filter(([, n]) => n).map(([s, n]) => s + ' ' + n).join(', ');
  console.log('\nBacklog: ' + (counts || 'empty'));
  for (const i of backlog.ranked().slice(0, 10)) console.log('  ready  ' + i.score.toFixed(2) + '  ' + i.title);
  for (const i of backlog.items.filter(x => x.state === 'proposed').slice(0, 10)) console.log('  proposed     ' + i.title);
}

main().catch(e => { console.error(e.message); process.exit(1); });
