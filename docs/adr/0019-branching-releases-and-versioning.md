# 19. Branching, releases and versioning

- Status: Accepted
- Date: 2026-12-27

## Context

The repository had `main` as its default branch, with `development` far ahead of it and the live game following `development`. `main` held an older, partly overlapping history, no tags existed, and the version (`0.0.1` in the root `package.json`, shown on the main menu) was never bumped. A release process was sketched in the build plan but not decided.

## Decision

**Branches**
- **`development` is the default branch.** All work goes here, as many small commits as are useful: its history is kept in full.
- **`main` is the deployed branch.** It only receives **squash merges from `development`**, one commit per release. The live game (the Raspberry Pi) follows `main`.
- **`main` was purged at the start of this scheme.** Its previous history was discarded, and its first commit is `development` squashed (the release `0.1.0`). `development` then took a merge from `main` that changes no files (`-s ours`), so the two branches share history again and GitHub can open a pull request from `development` into `main`. After every squash merge, `main` is merged back into `development` the same way (or `development` is reset to `main` if it has no unreleased work), so the next squash only contains new changes.
- Hotfixes: a branch off `main`, a pull request into `main` (squashed), then `main` merged back into `development`.
- Branch protection cannot be enforced on this private repository without GitHub Pro, so "no direct pushes to `main`" is a convention. CI runs only on pushes to `main`, so the checks (`pnpm typecheck`, `pnpm test`, `pnpm build`) are run locally before a release is merged.

**Versioning**
- **Semantic versioning, `MAJOR.MINOR.PATCH`, in the `0.x` range while the game is in beta;** `1.0.0` is for when it is called finished. A new feature or change is a minor bump, a fix a patch bump. A change to `PROTOCOL_VERSION` (the wire format, which is its own counter) is at least a minor bump and is called out in the release notes, because players with an old page open see "protocol mismatch" until they reload.
- **The source of truth is the `version` in the root `package.json`.** The main menu shows it with the commit and date (`version 0.1.0 (abc1234, 2026-12-27)`, built by `packages/client/vite.config.ts`). The `packages/*` versions are not used: those packages are private and never published.
- **`development` carries the next version with a `-dev` suffix** (for example `0.2.0-dev`), so a build says on the menu whether it is a release or work in progress. The release commit drops the suffix.
- **Releases are tagged `vX.Y.Z` on the squash commit on `main`,** and the first is `v0.1.0`. The changes are listed in [CHANGELOG.md](../../CHANGELOG.md) (Keep a Changelog format, newest release first, an `Unreleased` section for work in progress); the squash commit message summarises the release, and a GitHub release can point at the changelog entry.
- **Release steps:** on `development`, move the `Unreleased` entries in the changelog under a new `X.Y.Z` heading with the date, and set the version to the plain `X.Y.Z`; run `pnpm typecheck`, `pnpm test`, `pnpm build` (and the e2e scripts if menus, touch or the protocol changed); squash merge into `main` with a message that says what changed (and any protocol change); tag `vX.Y.Z`; merge `main` back into `development` and bump it to the next `-dev` version; update the Pi ([HOSTING.md](../HOSTING.md)) and check the version on the menu.

## Consequences

- `main` always equals a released, tagged state, so the Pi only ever runs a release, and a bug report names the build exactly (version, commit and date).
- `development` keeps its detailed history; `main` has one commit per release and is easy to read and to roll back to.
- Every release needs the merge back into `development`, or the next squash pull request will show old changes again.
- Replacing `main` rewrote it on GitHub: old links, clones and the previous `main` history are gone from that branch (its commits remain in `development`'s history).
