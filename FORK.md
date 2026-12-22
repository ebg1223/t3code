# This fork

An internal build of [T3 Code](https://github.com/pingdotgg/t3code) that tracks T3's **stable** releases and adds a captain-led way of running groups of threads. This file is the fork's rule book and its log of differences. Where it disagrees with [AGENTS.md](AGENTS.md), this file wins.

This repository is public. Never put customer names, project names, machine names, credentials or thread content in it.

## Branches

| Branch      | What it is                                                                              | Who writes it                                       |
| ----------- | --------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `main`      | Exact copy of T3's `main`. Stable tags are copied too.                                  | The daily sync, fast-forward only. Never commit.    |
| `fork`      | Latest T3 stable tag plus our work. Everything we run is built from here.               | Pull requests                                       |
| `fork-next` | `fork` merged with T3's `main`. Shows early what the next stable will break. Throwaway. | The daily sync, rebuilt and force-pushed every day. |

Start work from `fork`, never from `main`. T3's own workflows are disabled in this repository; only [`fork.yml`](.github/workflows/fork.yml) runs.

Pull requests go to this repository's `fork` branch. Name the repository explicitly (`gh -R ebg1223/t3code`), because tools default to T3's when a fork has an upstream. Never open issues, pull requests or comments on T3's repository unless a person asks for that one.

## Rules

1. **Stock T3 must always be able to open the main database.** See [Data](#data).
2. **Add files, do not edit T3's.** Put our code in new files and connect it with the smallest possible hook. T3 lands hundreds of commits a day, so every edited line is a future conflict. Every edited T3 file is listed under [Differences](#differences).
3. **Use what T3 has.** Before building something, check `main` for it. When T3 ships something we built, move to theirs, migrate our data and delete ours.
4. **Every difference has a way back.** A row in the log says what happens to it when stock T3 runs.
5. **Only change what a feature needs.** No unrelated fixes or restyling. Send those to T3.

## Data

T3 refuses to start on a database that holds a migration it does not know, and it decodes stored events against a fixed list of types. So:

- Our data lives in its own SQLite file, `fork.sqlite`, next to `statev2.sqlite`. Stock T3 never opens it.
- Our rows point at T3's ids (thread, group, project, environment). There are no cross-file constraints, so code must tolerate an id that no longer exists.
- Never add a migration, table, column, event type, event field or setting to T3's own files. Fork settings go in `fork.sqlite` too.
- Write to T3's data only through commands stock T3 already has, such as `thread.group.set`.
- Never run a `fork-next` or nightly build against real data. T3's own newer migrations would lock stable out.

[`rollback-check.ts`](scripts/fork/rollback-check.ts) enforces this on every build. It runs stock, the fork, then stock again on one database, and fails if the fork changed the schema or migrations or if stock no longer starts.

### Going back to stock T3

Stop the server, start the stock release named in [`stable-version`](scripts/fork/stable-version) with the same T3 home, and that is all. `fork.sqlite` stays on disk unused, and the fork picks it up again if you return.

A fork build updates only from this repository's releases, so installing stock through it needs T3's address: `T3CODE_RELEASE_BASE_URL=https://github.com/pingdotgg/t3code/releases/download t3 update <version>`.

## Running builds and dev builds

We use T3 Code to build this fork, so keep three things apart:

- **Running:** a published fork release, installed by version, on real data. Never run it from a checkout.
- **Dev:** `vp run dev` in a worktree, with its own data under `<worktree>/.t3`.
- **Fallback:** the stock release for the same stable version.

An agent must not restart or replace the server it is running in. Back up the database before each update.

## Releasing

1. Merge to `fork` and wait for its build to pass.
2. Tag that commit `v<stable>-fork.<n>`, for example `v0.1.17-fork.1`, and push the tag.

The workflow builds the archive, smoke-tests it, runs the rollback check and publishes a GitHub release with `SHA256SUMS`, in the same layout as T3's releases.

## Moving to a new stable

1. Branch from `fork` and run `git -c rerere.enabled=true merge vX.Y.Z`. Conflicts already solved on `fork-next` are reused.
2. Put the new version in `scripts/fork/stable-version`.
3. Go through every row under [Differences](#differences). Remove what T3 now does itself.
4. Open a pull request into `fork`.

## Daily sync

`scripts/fork/sync.sh` does the mechanical part:

1. Fast-forwards `main` and copies new stable tags.
2. Disables any workflow T3 added.
3. Rebuilds `fork-next` in its own worktree and reports conflicts.
4. Lists T3's commits since the last review that touch [paths we care about](scripts/fork/watch-paths), or files we edited.

The reviewer then:

1. Resolves conflicts in the `fork-next` worktree, commits, and runs `scripts/fork/sync.sh push-next`.
2. Reads the listed commits and answers three questions. Is T3 building something we have or plan? Does a change break one of our differences? Should we change `fork` now so the next stable merges cleanly?
3. Opens a pull request into `fork` for anything worth changing now, or for a new stable. Never merges it.
4. Runs `scripts/fork/sync.sh reviewed <sha>` with the commit the report ended at.

## Planned

What the daily review checks T3's commits against. Move a row to [Differences](#differences) when it ships.

- **Captains.** One thread leads a group. The group has a goal, notes and tasks that people and agents can edit. Its view includes delegated tasks, which T3 keeps out of groups.
- **Thread role and objective.** Optional, per thread, separate from T3's `/goal` and from the `role` of `delegate_task`.
- **Lasting context.** The group goal and notes, and the thread's role and objective, reach the agent at start and again after compaction.
- **Group tools.** MCP tools to message the captain, start a thread in the group, see the group's state and edit its notes and tasks. Waiting uses T3's wake on completion.
- **Decision models.** One interface for models that return typed decisions with probabilities, with the provider chosen per project. First uses: whether a note change should interrupt a running thread, and whether a turn drifted from its thread's role or objective.
- **Our own apps.** iPhone, iPad and Mac builds signed with our account, updated through Expo and TestFlight, with push notifications sent through Expo's push service.

## Differences

Newest last. Add a row in the same pull request as the change, and delete it when T3's version replaces ours.

| Difference                                             | T3 files edited                                                                                                                                                                   | On stock T3                 | Replaced when                                              |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | ---------------------------------------------------------- |
| Fork rules, build and sync tools                       | `AGENTS.md` (one line to this file)                                                                                                                                               | Nothing to do               | Never; this is how the fork is managed                     |
| Updates come from this repository's releases, not T3's | `packages/shared/src/cliRelease.ts` (one line), and the addresses in `apps/server/src/cli/update.test.ts` and `apps/mobile/src/features/settings/environment-maintenance.test.ts` | Stock updates from T3 again | Never, unless T3 makes the release repository configurable |
