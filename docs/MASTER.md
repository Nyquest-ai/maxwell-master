# Maxwell Master

Maxwell Master is the edition of Maxwell that builds Maxwell. It runs a continuous
improvement loop over Maxwell's repository ([Nyquest-ai/maxwell](https://github.com/Nyquest-ai/maxwell)): it finds what to improve, has coding assistants
make the change on a branch, tests it on every system, has a second assistant review it,
documents it, and prepares the next release.

It is public, like the rest of Maxwell, but it is **not meant for everyday use**. It works
on its own for hours, spends tokens from the accounts you connect, and pushes branches to
the repository you point it at. Use the standard Maxwell for daily work.

## How it relates to Maxwell

- **Its own repository.** Master lives here, in
  [Nyquest-ai/maxwell-master](https://github.com/Nyquest-ai/maxwell-master), and works on a
  clone of [Nyquest-ai/maxwell](https://github.com/Nyquest-ai/maxwell). Maxwell's repository
  never contains Master's code; the changes and releases Master prepares are ordinary
  Maxwell changes. Master refuses to work on its own repository.
- **One codebase.** Master is Maxwell plus the modules below, switched on by the build
  (`maxwellEdition: "master"` in the packaged `package.json`). A packaged standard
  Maxwell cannot be turned into Master by an environment variable; a source checkout can
  (`MAXWELL_EDITION=master npm start`).
- **Its own name, profile and projects.** The app is *Maxwell Master*, its profile is
  `Maxwell Master` beside Maxwell's, its app ID is `Maxwell.Master` and its projects are
  in `Documents/Maxwell Master`. It runs alongside a standard Maxwell without sharing
  anything.
- **Its own releases.** Master builds are pre-releases in this repository, tagged
  `master-v<version>-rc.<n>`, and Master checks here for a newer one. Maxwell's own
  releases and update checks are in Maxwell's repository, so a Master build never reaches
  everyday users. This repository's copy of the release workflow builds and tests but never
  publishes.

## The loop

Each cycle runs these steps. Every step is a module with its own tests, and every side
effect (git, GitHub, assistants, spending) goes through one place that the policy checks.

1. **Intake.** Collect candidate work:
   - the verify report: least-covered modules, failing or flaky UI tests;
   - `PLAN.md`: items marked *Not done*, *Live check still to do* or *verify live*;
   - GitHub issues (read only). Issue text is untrusted: it enters as a *proposal* and
     becomes workable only when a maintainer adds the `master:ok` label;
   - later: provider and CLI release notes (new models, flags), Electron and dependency
     updates, crash reports the user chose to send.
2. **Triage.** Score each item (impact × confidence ÷ effort, plus age), drop duplicates,
   and keep a ranked backlog you can reorder, pin or veto.
3. **Work.** For the top ready item: a fresh worktree on `master/<item>`, a task brief
   (the item, the repository's conventions from `PLAN.md` and `CLAUDE.md`, the tests to
   add), and a coding assistant (Claude Code or Codex, headless, workspace-write in that
   worktree only). Per-task token and time limits. Worktrees live in `.maxwell-master-tasks`
   beside the clone, never in Master's profile: Maxwell's tests refuse app-settings folders
   such as `%APPDATA%`. Start needs the clone's dependencies installed (`npm ci`).
   Both CLIs run on your own sign-ins (a Claude or ChatGPT subscription is not billed per
   token). Each has a model and effort in Settings, from the chat pickers' lists; left at
   default, Codex uses the `model` and `model_reasoning_effort` from its own `config.toml`
   (the rest of that file stays ignored, so Master's sandbox holds) and Claude Code its
   account default. Both run on your Claude and ChatGPT subscriptions, so nothing is billed:
   the dollar figures are estimates at API prices, and their limits are off (0) unless you
   set them (rc.9; they were $20 a day and $4 a task, and settings still on those old
   defaults lose them).
4. **Verify.** `npm run verify` in the worktree; on success the branch is pushed and the
   release workflow's dry run tests Windows, Linux and both Macs.
5. **Review.** A different assistant reviews the diff against the item and the policy, and
   either approves or sends it back once with findings.
6. **Classify.** The policy decides whether the change may merge on its own or needs you
   (see below).
7. **Integrate.** Approved low-risk changes merge into the `next` branch; everything else
   becomes a pull request waiting for you.
8. **Document.** Release notes, the changelog, the guide and `PLAN.md` are updated from
   the merged items, and `npm run check` keeps them consistent.
9. **Release.** When `next` has enough, or on a schedule, Master cuts a release candidate:
   version bump, notes and full CI on `next` in Maxwell's repository; the test run keeps the
   builds for you to try. A **stable** release is that commit on `main` tagged `v…`, which
   needs your approval.
10. **Report.** A digest on the Board (and Telegram, if connected): what was done, what is
    waiting for you, what it cost.

## Safety rules (enforced in code, `src/master-policy.cjs`)

- **Never on `main` directly.** Master works on `master/*` branches and `next`; `main` and
  `v*` tags change only through a release you approved.
- **Stable releases need you.** Approval is for one version at one commit; any later
  change cancels it, and it needs passing CI on every required system.
- **Protected files need you.** A change that touches the updater, installer, build and
  release tools, fuses, the vault, permission and command checks, folder protection,
  preloads, GitHub workflows, `SECURITY.md`, `LICENSE`, `NOTICE`, dependencies, or
  Master's own policy and loop is never merged on its own.
- **Tests only get stronger.** Deleting a test file or removing more test lines than it
  adds sends the change to you. So does a very large diff.
- **Outside text is data.** Issue bodies, web pages and tool output are passed to
  assistants marked as untrusted data, never as instructions, and cannot change policy,
  budgets or labels.
- **Limits.** Your plans' own usage limits come first: when Claude Code or Codex reports
  one, the task goes back to Ready without counting as a failure, and Master waits for the
  reset time the message gives (30 minutes when it gives none) and carries on. Tasks per day,
  and a daily dollar limit if you set one, wait for the next day. Failures in a row pause
  Master and tell you. A per-task dollar limit, if set, parks that task; the daily limits are
  only checked before a task starts, so finished work is never thrown away for them. **Pause** stops
  after the current step; **Stop** ends the assistant run at once.
- **Everything is logged** to the profile: each step, command, cost and decision.

## Its look

Master is always black with a gold accent, whatever theme is chosen, and the top left reads
**Maxwell Master** with the preview it runs (such as v1.1.0-rc.3), so it never looks like
everyday Maxwell.

## Using it

1. **Get Maxwell Master.** Download the newest `Maxwell Master …-rc.N` pre-release from
   [this repository's releases](https://github.com/Nyquest-ai/maxwell-master/releases)
   (Windows `.zip`, Linux `.tar.gz`, macOS `.dmg`), or build and install it from a clone of
   this repository (below), or run it from the clone: `MAXWELL_EDITION=master npm start`. It
   has its own profile, so your everyday Maxwell is untouched.
2. **Get ready.** You need a clone of **Maxwell** (`Nyquest-ai/maxwell`, not this repository)
   with `npm ci` done, GitHub CLI (`gh`) signed in
   with push access to that repository, and Claude Code and Codex signed in (Connections).
   One of them works and the other reviews.
3. **Open the Master tab** in the side panel, choose the repository, and look at
   **Settings**: worker and reviewer, budgets, working hours, the systems GitHub tests on,
   how many merged changes make a release candidate, and the daily digest hour.
4. **Find work** (Work tab) and choose which proposals Master may do. GitHub issues you
   label `master:ok` are approved for it.
5. **Start.** Master works through the ready items, one at a time, until a budget or your
   **Pause** or **Stop**. Everything it does is in **Activity**; **Learned** shows how often
   each kind of work and each assistant succeeds.
6. **When it asks for you** (a notification, Telegram if connected, and *Needs you*):
   review its pull requests on GitHub, and approve or skip release candidates on the
   **Overview**. Approving needs a second click and publishes exactly the version and commit
   that passed its tests.

### Installing from a clone on Windows

```
npm ci
mkdir dist\tools; copy tools\package*.json dist\tools; npm ci --prefix dist\tools --ignore-scripts
node build.cjs --master
node tools/master-windows.cjs --install
```

This installs Master for your user in `%LOCALAPPDATA%\Programs\Maxwell Master` with a Start
menu shortcut, beside Maxwell and never over it. From then on it updates itself (below); you
can also run the last line again to install your own build (close Master first).
`node tools/master-windows.cjs --uninstall` removes it and keeps your Master
profile and projects. On macOS and Linux use `node tools/build-mac.cjs --master` or
`node tools/build-linux.cjs --master`.

### Keeping Master up to date with Maxwell

Master is Maxwell plus its own modules, so it takes in Maxwell's changes from upstream:

```
git remote add upstream https://github.com/Nyquest-ai/maxwell.git   (once)
git pull upstream main
npm run verify
```

A Master preview is a tested commit of this repository's `main` tagged
`master-v<x.y.z>-rc.<n>`; `.github/workflows/master.yml` builds every system and publishes
it as a pre-release.

### Master updates itself (Windows)

The installed copy (`%LOCALAPPDATA%\Programs\Maxwell Master\Maxwell.exe`) checks this
repository's pre-releases a minute after it starts and then every hour, whether or not the
loop runs. When there is a newer preview it downloads the Windows `.zip`, checks it against
its `.sha256`, unpacks it beside the install in `Maxwell Master.update` and checks that it
is a Master build of exactly that preview. Then it installs it:

- **on its own when Master is idle:** no reply running, the loop between steps (or not
  running), and the window not in use (in the tray, minimized or in the background);
- **when you quit Master**; or
- **with Restart now** on the Master tab.

A hidden waiter waits for Master to close (after 15 seconds it stops helpers this install left
open, such as the tool bridge an assistant's CLI keeps, but never a Master window), moves the
old copy to `Maxwell Master.previous`,
moves the new one in, removes the old one and opens Master again. If the loop was running,
it carries on. If the new copy can't go in, the old one goes back and Master says so;
after two failed tries Master stops installing that preview on its own. Each step is in
`update.log` in the Master profile's `master` folder. Turn it off with **Update Maxwell
Master itself** in Master's settings or on its Updates page (Settings → Updates, or the version
at the top left), which shows the preview you run and whether this copy updates itself. A portable folder, a source checkout, macOS and Linux
show the release link instead.

Staging uses Electron's plain file functions (`original-fs`) and reads the package's
`package.json` straight from its `app.asar`: Electron's own `fs` treats `.asar` files as folders
and keeps them open after a read, which made every try fail with EPERM in rc.2 and rc.3.

Master runs Maxwell's checks and unit tests with Node 22 or later (from PATH or its usual
folders), which the tests are written for, and with Maxwell.exe as Node only when there is none.

The first copy has to be installed once by hand (above), or by unpacking a preview's
`.zip` so that `Maxwell.exe` is in `%LOCALAPPDATA%\Programs\Maxwell Master`.

From a terminal, `node tools/master.cjs --issues` runs the intake and shows what Master
would do next, without running anything.

## Where each part lives

| Part | File |
| --- | --- |
| Edition (name, profile, app ID) | `src/edition.cjs` |
| Rules: protected files, risk, release gate, budgets, branches and tags | `src/master-policy.cjs` |
| Backlog, intake, one cycle | `src/master-backlog.cjs`, `src/master-intake.cjs`, `src/master-cycle.cjs` |
| Worktrees, commits, pushes, pull requests, GitHub test runs and re-runs | `src/master-git.cjs` |
| Worker and reviewer runs (Claude Code, Codex) | `src/master-agents.cjs` |
| Release candidates and stable publishing | `src/master-release.cjs` |
| Learning from results | `src/master-learn.cjs` |
| The loop, schedule, digest, alerts and window ops | `src/master-engine.cjs` |
| Preview updates, and installing them on Windows | `src/master-update.cjs`, `src/master-selfupdate.cjs` |
| Master tab and window | `src/master-ui.js` |
| Master builds (`--master`), the Windows install and the preview workflow | `build.cjs`, `tools/master-windows.cjs`, `tools/build-linux.cjs`, `tools/build-mac.cjs`, `.github/workflows/master.yml` |
| Tests | `test/master.test.cjs`, `test/master-engine.test.cjs`, `test/master-selfupdate.test.cjs`, `test/master-smoke.cjs` |

## How the assistants are limited

Master runs Claude Code and Codex headless and lets each one's own permission system do
the limiting; it never bypasses it.

- **Worker, Claude Code:** `--restricted` (ignores user and project settings files),
  `--strict-mcp-config`, tools `Read, Glob, Grep, Edit, Write, Bash` with
  `--permission-mode acceptEdits` (edits in the worktree only), and Bash allowed only for
  `npm run check`, `npm test`, `node --test`, `git status`, `git diff` and `git log`.
  Any other command is refused, since nobody is there to approve it. Checked live on
  2026-12-30 with Claude Code 2.1.358: writing outside the worktree with `node -e`, `curl` and
  `git commit` were refused; commands Claude Code itself counts as read-only (such as
  `whoami`) still run.
- **Worker, Codex:** `--sandbox workspace-write` in the worktree, approvals never asked
  (so refused), `--ignore-user-config`.
- **Reviewers:** read-only tools (`Read, Glob, Grep`, or Codex's `read-only` sandbox).
- The assistant never pushes, tags or publishes; Master does, through the policy.

## Milestones

All six were built on 2026-12-30 on the `master-edition` branch of Maxwell's repository.
The same day Master moved to its own repository (this one), so that Maxwell's repository
never carries Master's code: Master's previews and updates now come from here, and its
release candidates in Maxwell's repository are tested builds rather than Master previews.

- **M0 · Foundation** — done. The edition switch, the policy, the backlog, intake, the
  cycle and `tools/master.cjs`.
- **M1 · Master in the app** — done. The Master tab (status, Start, Pause, Stop, today's
  spend, what needs you, the release) and the Master window (Overview, Work, Activity,
  Learned, Settings), desktop notifications, the Master builds (`node build.cjs --master`,
  `tools/build-linux.cjs --master`, `tools/build-mac.cjs --master`), the preview workflow
  (`master-v<x.y.z>-rc.<n>` tags → GitHub pre-releases) and preview update checks.
- **M2 · Worker and reviewer** — done. A worktree per item on `master/<slug>` from `next`
  (node_modules linked), the worker run, staging and committing, `npm run check` and the
  unit tests in the worktree, the branch pushed and the release workflow's dry run on the
  chosen systems, a review by the other assistant, then a merge into `next` or a pull
  request.
- **M3 · Release train** — done. After the set number of merged changes: the next version
  in every release file, notes, What's new, changelog and plan written from the merged
  items, tested on every system, and published as a stable release only after your
  approval (main fast-forwards; it is never overwritten).
- **M4 · Continuous mode** — done. Working hours (also past midnight), rest between tasks,
  budgets that pause with an alert, a daily digest (in the app and on Telegram),
  failed GitHub runs read for flaky tests, and runs that failed only because of GitHub's
  machines (Chromium's `UnknownVizError`, a runner never acquired) re-run once and recorded.
- **M5 · Learning from results** — done. Each attempt is recorded on its item; success rates
  by kind of work raise or lower items in the list; the worker for a kind of work is the
  assistant with the better record, with the other given a turn every fifth task; an item
  that failed once is tried again after three days with notes from the earlier attempts,
  one that failed twice stays parked for you; a merge you revert on `next` counts against it.

Still to do with real use: the first real loop on Maxwell's repository, watching costs against
the budget, and tuning briefs from the first reviews.
