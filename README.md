# First Light

First Light helps maintainers decide what to test next. Coverage alone does not show whether a test catches a change in behavior.

The separate [First Light test target](https://github.com/abhixhek7/first-light-target) is based on [es-toolkit](https://github.com/toss/es-toolkit) by Toss and its contributors. First Light includes no es-toolkit source. The target retains its own MIT license and notices.

## Setup

Use Node.js 24.16.0 and npm 11.13.0. Run `npm ci --ignore-scripts`.

Run `npm run recovery` to try the offline example. The first agent proposes a test case. Omega saves a checkpoint when the first agent finishes. It pauses at that checkpoint before the second agent starts. Use one local user and run only one process at a time. Copy the printed run ID. In the same directory, run `npm run resume -- --run-id ID` with that ID. A second agent reads the original evidence and writes a short draft. It does not repeat the first agent's work.

Run `npm run lint`, `npm run typecheck`, and `npm test` for local checks. Use `npm run coverage` to run the tests with coverage and write `lcov.info`.

## Main branch analysis

On a push to this repository’s `main`, a fresh hosted runner scans the verified commit after the npm checks succeed. It downloads `coverage-lcov` from that run and checks that its root `lcov.info` lists exactly the tracked TypeScript sources under `src`. SonarQube Cloud analyzes `src` as source and `test` as tests. This scan does not cover the separate target. PRs run verification without the scanner or its token.

Keep automatic analysis off to avoid duplicate scans. The initial automatic scan reported `NONE`, not a computed gate result. The CI scanner waits up to 300 seconds for the unchanged Sonar way gate (ID `9`). Before recording a pass, match the `main` analysis revision to the workflow SHA in `/api/project_analyses/search` for `abhixhek7_first-light`. Use that analysis key as `analysisId` in `/api/qualitygates/project_status` on sonarcloud.io and require `projectStatus.status` to be `OK`. A missing scan, revision match or gate result is not a pass. Even an `OK` result applies only to that main revision, not to a candidate PR.

## Live probe

Run `npm run probe -- --target PATH --tirion ABSOLUTE_EXE` from First Light. Use a separate clean ordinary target clone with trusted Git metadata and a trusted Tirion executable. Install trusted Git at `C:\Program Files\Git\cmd\git.exe` on Windows or `/usr/bin/git` on Linux. The probe does not use the caller’s PATH to locate Git. Its HEAD must match the latest public main analysis with an OK gate. The probe checks `if (minimum >= maximum) {` and its exact throw statement on source lines 48 and 49. It requires line 62 of the reference to read “Throws an error if the minimum is greater than or equal to the maximum.” Both outcomes of the documented guard must be covered. That evidence permits a proposal but does not prove an assertion gap.

Sign in to Tirion’s `chatgpt` profile beforehand. No Sonar token or model API key is needed. Each CLI process gets an empty temporary working directory and selected operating system paths rather than inherited token variables. Profile directories remain accessible for local authentication. This is not an operating system sandbox. The selected contract, spec and coverage evidence go to the test author. Only the pinned source goes to the guard author. Neither agent has tools.

The probe prints the proposal path under `.first-light` and saves Omega checkpoints alongside it. The proposal includes the Omega run ID. The probe refuses to reuse that run’s output directory. It neither edits nor executes target code.

## Resume a live handoff

Append `--pause-after-author` to the live probe command to stop after Omega saves the test author's accepted response. The command prints the path to `handoff.json` in `.first-light/probe-<ID>/`. Use the `runId` from that record in a new process. Supply the same target path and the same Tirion executable.

```text
npm run probe -- --target PATH --tirion ABSOLUTE_EXE --pause-after-author
npm run probe -- --target PATH --tirion ABSOLUTE_EXE --resume ID
```

Omega resumes at the guard agent after First Light rechecks the target and the Sonar analysis and verifies the saved workflow, evidence and checkpoint. The guard receives only the source. The proposal keeps the original run ID, and checkpoints from the resumed attempt record Omega's new attempt ID and its parent. Use the emitted `proposal.json` with the hosted comparison below.

Keep the handoff directory private. One process can resume a handoff at a time. If the process stops abruptly and leaves `resume.lock`, confirm the process has exited before removing that empty directory and retrying. A retry from the handoff can repeat the guard call. A completed proposal blocks further resume attempts.

## Stage 2 comparison

The Linux proof runner requires trusted Git, tar and Docker executables on the fixed search path `/usr/bin:/bin`.

On `main` in this entry repository, manually dispatch **Stage 2 proof** with the complete `proposal.json` as the `proposal` string. A stale target revision, analysis or signal stops the comparison. The driver uses the proposal as data and does not call Tirion. It installs the archived target once. Only the pinned Yarn install uses the Docker bridge. It uses an immutable lockfile and skips builds. Each trial runs the complete Vitest suite with at most two workers in a read-only container without network access. Its empty, disposable `/work` has no Git metadata. Read-only mounts protect the archive entries, dependencies and variant files. A separate tmpfs covers `node_modules`. The distribution test can build new root exports and directories, pack them and install the local tarball in its temporary fixture. npm runs offline with audit and funding checks disabled. No trial reuses build output. Each writes a separate JSON report and has a 355-second process limit.

The pinned target uses Yarn 4.12 in PnP mode. Vite 8.1.3 discourages this mode and does not actively address PnP-specific bugs. Each trial accepts one exact copy of that compatibility advisory and logs a fixed notice. A duplicate or altered advisory is rejected. The notice does not change the required test outcomes.

Before the first trial, the driver runs Yarn pack with the original archived executable modes and the same offline mounts and restrictions as a clean trial. If pack fails, Yarn build runs in a separate clean backing for diagnosis. Each probe and trial gets a fresh runner-owned directory with mode `0700` mounted at `/scratch`. Yarn shims, the home directory and the XDG cache use that mount. Pack writes `/result/package.tgz` in its private preflight directory. The driver removes these directories after each run and never reads preflight output as evidence. Each probe has a 120-second limit. Neither contributes evidence and a failed pack always stops the comparison.

On rejection, offline packaging output and trial stderr may also yield bounded snippets made only of reviewed diagnostic words. Offline failure summaries also show the numeric exit code when available, whether a signal was reported and fixed labels for recognized errors, operations and paths in either output stream. These labels remain available when snippets are empty. Install output and reporter messages are never quoted. The driver inspects the bounded report even when stderr is rejected. Counts, failure categories and hashes of other failing suite paths help locate failures without printing target text. Stderr summaries contain fixed tags, ordered allowlisted words, line lengths and hashes. These summaries cannot turn a rejection into a pass.

The evidence rows cover the original suite on clean and mutated source, then the augmented suite on clean and mutated source, then an independent clean augmented rerun. Deltas are relative to the original clean suite. Inspect the run summary or download `stage-2-evidence` within three days. A missing artifact or failed job is not proof. A successful comparison supports only the proposed assertion for that target revision. It does not authorize a PR or establish readiness.

## Limitations

The offline recovery example uses invented evidence and fixed replies to demonstrate checkpoint and resume behavior. It needs no credentials, does not inspect or edit the target, and calls neither Sonar nor a live model.

Target `main` CI run `50651266963` analyzed the pinned target commit `3aef7aa1474296bb8cfc74ae96ce8add737d4c8c`. Sonar analysis `e49bb0d0-9d84-4345-a249-404e96aba04f` reported gate `OK` for that revision. The gate describes the target before any proposed change. It does not show that a proposed assertion catches the mutation. That requires a successful Stage 2 comparison on the same revision. No successful live comparison is reported here.

## Tool disclosures

Tirion was used for planning and authoring with ChatGPT under the `chatgpt` profile. Codex was used for operator and reviewer work. Ollama `qwen2.5:3b` was used only for early probes.
