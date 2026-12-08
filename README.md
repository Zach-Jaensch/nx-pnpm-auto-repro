# pnpm dependency redirects missed by Nx affected

A standalone, public-safe reproduction using three synthetic workspace projects
and Nx **24.1.1**. No private packages, application source, credentials or
registry access are required.

## What this repo shows

Nx helps speed up our automated checks by choosing which parts of an application
need checking after a change. This repo demonstrates a case where its optional
"auto" mode can miss a part that needs checking: a dependency changes, but Nx
sees the same overall collection of packages and assumes nothing changed. A
proposed upstream fix catches one form of this problem but still misses another.
Our small safety guard catches both by checking everything whenever the change
is uncertain, but that gives up the speed benefit for typical dependency
updates. We should keep the safer setting until the missing cases are fixed.

## Run

Requires Node.js 22.12+ and npm. From this directory:

```sh
npm ci --ignore-scripts --cache .npm-cache --no-audit --no-fund
node fetch-upstream.mjs
NX_DAEMON=false node_modules/.bin/nx run repro:verify --output-style=static
```

The fetch downloads the implementation from
[nrwl/nx#36930](https://github.com/nrwl/nx/pull/36930), pinned to commit
`b6f67aed7564fbd77de7fa134533be3e34f3c735`, and checks its SHA-256. The
installed Nx package is never patched. Each selection runs in a separate
process; the upstream variant compiles the pinned module in memory.

For a single case:

```sh
node select.mjs release importer
node select.mjs upstream importer
node select.mjs upstream snapshot
node select.mjs guard importer
```

## Smallest failing case

Both `demo-leaf` versions exist before and after the edit:

```text
consumer ──→ demo-host@1.0.0 ──→ demo-leaf@1.0.0
         └───────────────────→ demo-leaf@1.0.0
keep-old ────────────────────→ demo-leaf@1.0.0
keep-new ────────────────────→ demo-leaf@1.1.0
```

- **Importer case:** change only the consumer's resolved `demo-leaf` version
  from 1.0.0 to 1.1.0. Its `^1.0.0` declaration stays unchanged.
- **Snapshot case:** change only `demo-host`'s resolved dependency edge from
  leaf 1.0.0 to 1.1.0.
- **Mixed case:** make the snapshot change together with an unrelated integrity
  change used by `keep-new`.

The consumer needs checking in every case. Package version inventory alone
cannot identify the first two changes.

## Measured results

The suite asserts these exact affected **project** sets:

| Case                                           | Released 24.1.1               | PR #36930 implementation  | Guard + released Nx |
| ---------------------------------------------- | ----------------------------- | ------------------------- | ------------------- |
| Importer redirect                              | **none: misses consumer**     | **none: misses consumer** | All three           |
| Snapshot redirect                              | **none: misses consumer**     | consumer                  | All three           |
| Snapshot redirect + unrelated integrity change | **keep-new: misses consumer** | consumer, keep-new        | All three           |
| Host integrity-only change                     | consumer                      | consumer                  | consumer            |
| Semantically unchanged YAML                    | none                          | none                      | none                |

Released Nx and guarded Nx also run through the real native build-task selector;
the task assertions match those project sets.

**Upstream compatibility boundary:** the pinned PR source predates Nx 24's
`lockFileDependencyChanges` export. Its project locator is tested through Nx's
real `filterAffected` function, but it cannot be substituted directly into Nx
24's task selector. The tests explicitly assert the missing export. The PR needs
rebasing and task-selection regression coverage as well as an importer fix. No
adapter is presented as the PR's implementation.

## Conservative guard experiment

`guard.mjs` is deliberately a small allowlist, not a second dependency-graph
resolver:

- Allow `auto` when parsed lockfiles differ only in YAML ordering or package
  resolution integrity hashes that Nx already fingerprints.
- Otherwise select `all`: importer/snapshot changes, version inventory,
  catalogs, workspace links, peer contexts, patches, package metadata,
  package-manager metadata and unsupported/malformed input.
- Warn on parsing/format failures. Compare all documents, including pnpm's
  environment document.

This catches both redirect bugs, including a redirect mixed with an unrelated
package change. It also forfeits the optimization for ordinary version bumps. It
is an experiment, not a performance recommendation.

The guard returns the mode for the caller to put in
`pluginsConfig["@nx/js"].projectsAffectedByDependencyUpdates` **before**
selection. Setting an environment variable or post-processing only one affected
list would not protect every CI caller.

## Boundaries

- The YAML fixture and graph are hand-authored. The parser, project reverse walk
  and released task selector are real Nx code. This is an API-level
  reproduction, not a pnpm installation or a test of dependency execution.
- The runner writes an ignored `pnpm-lock.yaml` and a synthetic
  `node_modules/.modules.yaml` marker; no fixture packages are downloaded.
- Build tasks are planned, never executed. Task-cache behavior is not tested.
- Extra assertions cover optional edges, peer contexts, workspace links, catalog
  and patch changes, mixed inventory edits, pnpm's two-document format, CRLF,
  ordering, and malformed input. Most are guard checks, not claims of complete
  upstream support.
- Internal Nx APIs are version-specific; the dependency and upstream commit are
  pinned for reproducibility.
