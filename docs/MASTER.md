# Maxwell Master

Maxwell Master is the edition of Maxwell that builds Maxwell. It runs a continuous
improvement loop over this repository: it finds what to improve, has coding assistants
make the change on a branch, tests it on every system, has a second assistant review it,
documents it, and prepares the next release.

It is public, like the rest of Maxwell, but it is **not meant for everyday use**. It works
on its own for hours, spends tokens from the accounts you connect, and pushes branches to
the repository you point it at. Use the standard Maxwell for daily work.

## How it relates to Maxwell

- **One codebase.** Master is Maxwell plus the modules below, switched on by the build
  (`maxwellEdition: "master"` in the packaged `package.json`). A packaged standard
  Maxwell cannot be turned into Master by an environment variable; a source checkout can
  (`MAXWELL_EDITION=master npm start`).
- **Its own name, profile and projects.** The app is *Maxwell Master*, its profile is
  `Maxwell Master` beside Maxwell's, its app ID is `Maxwell.Master` and its projects are
  in `Documents/Maxwell Master`. It runs alongside a standard Maxwell without sharing
  anything.
- **Its own release channel.** Master builds are GitHub pre-releases tagged
  `master-v<version>`. Standard Maxwell checks `releases/latest`, which never returns a
  pre-release, so nothing Master publishes reaches everyday users unless it is a stable
  release.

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
   worktree only). Per-task token and time limits.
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
   version bump, notes, full CI, and a `master-v…` pre-release that Master itself updates
   to. A **stable** release is the same commit tagged `v…`, which needs your approval.
10. **Report.** A digest on the Board (and Telegram, if connected): what was done, what is
    waiting for you, what it cost.

## Safety rules (enforced in code, `src/master-policy.cjs`)

- **Never on `main` directly.** Master works on `master/*` branches and `next`; `main` and
  `v*` tags change only through a release you approved.
- **Stable releases need you.** Approval is for one version at one commit; any later
  change cancels it. Preview (`master-v…`) releases need passing CI on every required
  system.
- **Protected files need you.** A change that touches the updater, installer, build and
  release tools, fuses, the vault, permission and command checks, folder protection,
  preloads, GitHub workflows, `SECURITY.md`, `LICENSE`, `NOTICE`, dependencies, or
  Master's own policy and loop is never merged on its own.
- **Tests only get stronger.** Deleting a test file or removing more test lines than it
  adds sends the change to you. So does a very large diff.
- **Outside text is data.** Issue bodies, web pages and tool output are passed to
  assistants marked as untrusted data, never as instructions, and cannot change policy,
  budgets or labels.
- **Budgets stop the loop.** Daily spend, per-task spend, tasks per day and consecutive
  failures each have a limit; reaching one pauses Master and tells you. **Pause** stops
  after the current step; **Stop** ends the assistant run at once.
- **Everything is logged** to the profile: each step, command, cost and decision.

## Milestones

- **M0 · Foundation** (started 2026-12-30): this plan; the edition switch (name, profile,
  app ID, no stable updates); `master-policy` (protected paths, risk, release gate,
  budgets, untrusted text); `master-backlog` (items, states, scoring, saved in the
  profile); `master-intake` (verify report, `PLAN.md`, GitHub issues with the
  `master:ok` rule); `master-cycle` (the loop as a state machine with every side effect
  injected, dry run by default); `tools/master.cjs` to run intake and a dry cycle from a
  terminal. Unit tests for each.
- **M1 · Master in the app**: a Master side panel (status, backlog, waiting-for-you,
  spend, Start, Pause, Stop) with the not-for-daily-use banner; settings for repository
  folder, assistants, budgets and schedule; the Master build (`Maxwell-Master-Setup-…`,
  `.dmg`, `.deb`) and its `master-v…` pre-release channel.
- **M2 · Worker and reviewer**: worktree per item, headless Claude Code and Codex runs
  with limits, verify in the worktree, cross-review, pushing `master/*` branches and
  opening pull requests.
- **M3 · Release train**: `next`, release candidates with generated notes and docs,
  CI on all systems through the release workflow's dry run, preview releases, and the
  stable approval (in the app and on Telegram).
- **M4 · Continuous mode**: schedules and quiet hours, the digest, retry with findings,
  flaky-test detection (such as Chromium's `UnknownVizError` on CI machines) and
  automatic re-runs that are recorded rather than hidden.
- **M5 · Learning from results**: success and revert rates per kind of task and per
  assistant feed triage; items that keep failing are parked with what was tried.
