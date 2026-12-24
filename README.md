# First Light

First Light helps maintainers decide what to test next. Coverage alone does not show whether a test catches a change in behavior.

The separate [First Light test target](https://github.com/abhixhek7/first-light-target) is based on [es-toolkit](https://github.com/toss/es-toolkit) by Toss and its contributors. The sample edition links to the target source and quotes the tested guard. The target retains its own MIT license and notices.

## Start here

In the offline example, a first agent proposes a test and Omega saves a checkpoint. After resume, a second agent reads the original evidence and writes a short draft. The local morning edition is an operator-attested snapshot, not a live check or hosted verdict.

[Setup and offline example](#setup) | [Local morning edition](#local-morning-edition) | [Historical sample](#historical-sample-handoff) | [Limitations](#limitations)

## Setup

Use Node.js 24.16.0 and npm 11.13.0. Run `npm ci --ignore-scripts`.

Run `npm run recovery` to try the offline example. The first agent proposes a test case. Omega saves a checkpoint when the first agent finishes. It pauses at that checkpoint before the second agent starts. Use one local user and run only one process at a time. Copy the printed run ID. In the same directory, run `npm run resume -- --run-id ID` with that ID. A second agent reads the original evidence and writes a short draft. It does not repeat the first agent's work.

Run `npm run lint`, `npm run typecheck`, and `npm test` for local checks. Use `npm run coverage` to run the tests with coverage and write `lcov.info`.

## Local morning edition

`npm run shift -- --offline`, `npm run resume -- --run-id ID` and `npm run report -- --run-id ID` write `.first-light/morning-ID/`. A budget pause also produces an edition. Empty queues and zero budgets start nothing. `status` and `verify` do not render. Live shift and live resume use the same edition directory keyed by the original probe ID. A local failure signal is not a hosted verdict. An interrupted process can leave only a checkpoint. Use `report` after stopping other writers. Manual report regeneration does not acquire the resume lock. A live failure at a validated checkpoint records its terminal receipt under the existing lock. The success edition is written after release. The interval covers recorded steps, not time through a later scan.

Copy `morning.html`, `morning.md`, `morning.json` and `run-log.html` together. Evidence filenames in the edition are labels, not downloads. Keep the raw checkpoint and proof archive private. To replay a frozen record, create a separate ordinary directory under your control and run `npm run morning:render -- --record FILE --out DIR`. Use an existing directory without links or concurrent writers. The renderer replaces only its four named outputs. This is an operator-attested snapshot, not a live check, signature or publication.

### Frozen input version 1

Supply a JSON object or the emitted version 1 manifest containing `evidence`. Derived fields are recalculated. The record contains these fields.

| Field | Contents |
| --- | --- |
| `version`, `runId`, `repo`, `record` | Integer `1`, original `workflow_run_` UUID, approved repository slug and a scoped evidence reference |
| `provenance`, `status` | `offline fixture`, `short live probe` or `historical comparison/recovery`. Status is `successful`, `partial`, `failed`, `interrupted`, `stale gate`, `no findings` or `comparison proved`. No findings requires recorded execution. |
| `start`, `end` | UTC ISO timestamps with milliseconds or JSON null when unavailable |
| `planned`, `tasks`, `events` | Number of distinct planned task IDs, their ordered array and chronological `{at,task,kind,evidence}` rows. Kinds include `started`, `completed`, `checkpoint`, `paused`, `resumed`, `handoff`, `blocked` and `failed`. Missing time is null. |
| `main`, `candidate`, `proofBase` | Independent past `{revision,status,evidence}` snapshots or null. Use full lowercase commit IDs. Status is `passed`, `failed`, `stale` or `unknown`. |
| `links` | Optional keyed `source`, `test`, `diff`, `commit`, `analysis`, `log`, `contract` and `draft PR` links or the emitted ordered label/href rows |
| `comparison` | Optional `revision`, `contract`, `before`, `after`, `oldAssertion`, `originalContext`, exact proposed `assertion`, `proof` run URL and `verdict` of `comparison proved`. Supply `originalClean`, `originalMutant`, `augmentedClean`, `augmentedMutant` and optional clean `rerun`, each with integer `passed`, `failed`, `skipped` and `todo` counts. |
| `reason`, `blocker` | Optional `budget paused` reason or a fixed failure phase such as `analysis` or `author agent (output rejected)`. Older records may say `probe stopped`. Include `{reason,question,evidence}` only for a recorded missing contract, revision or gate. |

### Historical sample handoff

Read the [HTML edition](docs/morning-example/morning.html) or [Markdown edition](docs/morning-example/morning.md). From the project root, regenerate the four local files without logging in.

```sh
npm run morning:render -- --record docs/morning-example/morning.json --out docs/morning-example
```

This replays the recorded First Light target comparison. It does not rerun the target tests or query today's gates. Review current main and candidate checks separately.

Tirion authored the renderer. Codex review and operator verification are separate from authorship. The operator prepares the sample and controls publication. Start with the digest-matched original ZIP, artifact and workflow run identified under Stage 4 operator publication below. Use its actual trial counts, the exact local proposal, pinned contract and original spec. Record `originalContext` as `expect(() => inRange(1, 5, 2))` only after checking the reversed-bounds test and absence of an equality assertion. Bind `proofBase` and source links to `3aef7aa1474296bb8cfc74ae96ce8add737d4c8c`.

Use the stored signal, author, guard and proposal checkpoints. Distinguish the author pause and fresh-process resume within that probe. Do not add the separate crash drill. Collect separate verified receipts for main `c126465c9386f9ce7ef55286f493966f8c5ff399` and candidate `59061e151c39c02e5c674b8341cf82fc21a58d6f`. Link the draft PR and its files separately. The later comparison and candidate scan belong in evidence links, not the probe interval. Neither receipt establishes readiness today.

## Recover an interrupted offline resume

Offline resume takes an exclusive empty directory lock before reading the checkpoint. A competing resume exits without calling an agent. A hard kill can leave the lock behind. Never infer that a lock is stale from its age. Work done since the last checkpoint can repeat after a crash. The lock does not guarantee exactly-once external effects.

From the same private checkout, stop automatic retries and confirm through the process supervisor that the original CLI and all other writers have exited. Prevent new launches until recovery is complete. If ownership is uncertain, leave the lock alone. In PowerShell, replace `ID` with the exact printed ID and verify the checkpoint first.

```powershell
$id = 'ID'
npm run verify -- --run-id $id
```

Stop if verification fails. Remove only the expected empty directory using the guarded command below. Stop on any error. Do not remove files, links, temporary checkpoints or nonempty directories.

```powershell
node -e "const f=require('node:fs'), id=process.argv[1], root='.first-light', lock=root+'/'+id+'.json.lock'; if (!/^workflow_run_[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) || !f.lstatSync(root).isDirectory() || !f.lstatSync(lock).isDirectory()) process.exit(1); f.rmdirSync(lock)" $id
```

If verification showed `finished`, do not resume. Otherwise run the following commands one at a time and stop if either fails.

```powershell
npm run resume -- --run-id $id
npm run verify -- --run-id $id
```

## Main branch analysis

On a push to this repository’s `main`, a fresh hosted runner scans the verified commit after the npm checks succeed. It downloads `coverage-lcov` from that run and checks that its root `lcov.info` lists exactly the tracked TypeScript sources under `src`. SonarQube Cloud analyzes `src` as source and `test` as tests. This scan does not cover the separate target. PRs run verification without the scanner or its token.

Keep automatic analysis off to avoid duplicate scans. The initial automatic scan reported `NONE`, not a computed gate result. The CI scanner waits up to 300 seconds for the unchanged Sonar way gate (ID `9`). Before recording a pass, match the `main` analysis revision to the workflow SHA in `/api/project_analyses/search` for `abhixhek7_first-light`. Use that analysis key as `analysisId` in `/api/qualitygates/project_status` on sonarcloud.io and require `projectStatus.status` to be `OK`. A missing scan, revision match or gate result is not a pass. Even an `OK` result applies only to that main revision, not to a candidate PR.

## Local shift commands

Run `npm run doctor` to check the pinned Node version and local core import. It does not check live credentials. Run `npm run shift -- --offline` for a complete fixture run without pausing. `npm run judge` runs the fresh-process recovery and concurrent resume checks, not the full suite.

A new offline shift accepts an inline pending task list and a fixture call budget. These commands show the empty list, a stop before work, a checkpoint pause and a complete run.

```text
npm run shift -- --offline --queue "[]"
npm run shift -- --offline --budget 0
npm run shift -- --offline --queue "[offline-recovery]" --budget 1
npm run shift -- --offline --budget 2
```

The only queue values are `[]` and `[offline-recovery]`. The latter is the default. An empty queue or zero budget exits 0 without a run or an agent call. With one call, boundary finishes and the shift exits 0 with its saved run ID. Use `npm run resume -- --run-id ID` to run decision without repeating boundary. Two calls complete the fixture and exit 0. The default budget is two. A larger cap does not add work.

Supply each option at most once. The budget accepts one to sixteen decimal digits up to 9007199254740991. Invalid options, unknown IDs and duplicate IDs exit 1 before work starts. Neither option applies to resume or to live probes. The budget does not manage live provider quotas.

`npm run runs` lists up to 20 recent local IDs by modification time. `npm run status` shows the newest one. Use `npm run status -- --run-id ID` to select one. For an offline ID, `npm run verify -- --run-id ID` checks the checksum, fixture identity and checkpoint shape. This detects inconsistent state, not malicious replacement by someone who can recompute the checksum. `npm run report -- --run-id ID` rebuilds `.first-light/ID.report.json` from the paused or finished checkpoint. Rerun it after an interruption. Neither command produces comparison evidence or opens a PR.

For the live example, follow the clone and sign-in requirements below, then run `npm --silent run shift -- --live --target PATH --tirion ABSOLUTE_EXE`. This asks one agent for a test in `src/math/inRange.spec.ts` and another for a guard change in `src/math/inRange.ts`. The candidate test should distinguish the documented rejection of equal bounds from the proposed changed behavior. Local proposal and handoff checks do not prove a hosted comparison. To test the proposal, manually dispatch the separate Stage 2 proof workflow as described below. The approved Stage 4 publisher and read-only candidate verifier are separate operator steps.

## Live probe

Run `npm --silent run probe -- --target PATH --tirion ABSOLUTE_EXE` from First Light. Use a separate clean ordinary target clone with trusted Git metadata and a trusted Tirion executable. Install trusted Git at `C:\Program Files\Git\cmd\git.exe` on Windows or `/usr/bin/git` on Linux. The probe does not use the caller’s PATH to locate Git. Its HEAD must match the latest public main analysis with an OK gate. The probe checks `if (minimum >= maximum) {` and its exact throw statement on source lines 48 and 49. It requires line 62 of the reference to read “Throws an error if the minimum is greater than or equal to the maximum.” Both outcomes of the documented guard must be covered. That evidence permits a proposal but does not prove an assertion gap.

Sign in to Tirion’s `chatgpt` profile beforehand. No Sonar token or model API key is needed. Each CLI process gets an empty temporary working directory and selected operating system paths rather than inherited token variables. Profile directories remain accessible for local authentication. This is not an operating system sandbox. The selected contract, spec and coverage evidence go to the test author. Only the pinned source goes to the guard author. Neither agent has tools.

The probe prints the proposal path under `.first-light` and saves Omega checkpoints alongside it. The proposal includes the Omega run ID. The probe refuses to reuse that run’s output directory. It neither edits nor executes target code.

## Resume a live handoff

Append `--pause-after-author` to the live probe command to stop after Omega saves the test author's accepted response. The command prints the path to `handoff.json` in `.first-light/probe-<ID>/`. Use the `runId` from that record in a new process. Supply the same target path and the same Tirion executable.

```text
npm --silent run probe -- --target PATH --tirion ABSOLUTE_EXE --pause-after-author
npm --silent run probe -- --target PATH --tirion ABSOLUTE_EXE --resume ID
```

Omega resumes at the guard agent after First Light rechecks the target and the Sonar analysis and verifies the saved workflow, evidence and checkpoint. The guard receives only the source. The proposal keeps the original run ID, and checkpoints from the resumed attempt record Omega's new attempt ID and its parent. Use the emitted `proposal.json` with the hosted comparison below.

A regular live shift does not need to drain. Use the original ID from the run directory and start `npm --silent run resume -- --run-id ID --live --target PATH --tirion ABSOLUTE_EXE`. Each new checkpoint commits the accepted outputs and recovery binding together. Resume checks the latest numbered checkpoint and any handoff before continuing. After the guard checkpoint it only writes the proposal. A completed proposal blocks resume.

Keep the checkout private. Both initial and resumed workers hold `.first-light/probe-ID/resume.lock`. After a hard kill, disable retries and prevent new launches. Use the supervisor to confirm every worker and child has exited. Never infer this from the lock age. Verify the exact original ID and inspect each directory component without following links. Remove only the empty `resume.lock` directory using nonrecursive directory removal. If ownership, path or process state is uncertain, stop. Leave checkpoints and temporary files untouched. Work interrupted before its checkpoint rename may repeat.

## Stage 2 comparison

The Linux proof runner requires trusted Git, tar and Docker executables on the fixed search path `/usr/bin:/bin`.

On `main` in this entry repository, manually dispatch **Stage 2 proof** with the complete `proposal.json` as the `proposal` string. A stale target revision, analysis or signal stops the comparison. The driver uses the proposal as data and does not call Tirion. It installs the archived target once. Only the pinned Yarn install uses the Docker bridge. It uses an immutable lockfile and skips builds. Each trial runs the complete Vitest suite with at most two workers in a read-only container without network access. Its empty, disposable `/work` has no Git metadata. Read-only mounts protect the archive entries, dependencies and variant files. A separate tmpfs covers `node_modules`. The distribution test can build new root exports and directories, pack them and install the local tarball in its temporary fixture. npm runs offline with audit and funding checks disabled. No trial reuses build output. Each writes a separate JSON report and has a 355-second process limit.

The pinned target uses Yarn 4.12 in PnP mode. Vite 8.1.3 discourages this mode and does not actively address PnP-specific bugs. Each trial accepts one exact copy of that compatibility advisory and logs a fixed notice. A duplicate or altered advisory is rejected. The notice does not change the required test outcomes.

Before the first trial, the driver runs Yarn pack with the original archived executable modes and the same offline mounts and restrictions as a clean trial. If pack fails, Yarn build runs in a separate clean backing for diagnosis. Each probe and trial gets a fresh runner-owned directory with mode `0700` mounted at `/scratch`. Yarn shims, the home directory and the XDG cache use that mount. Pack writes `/result/package.tgz` in its private preflight directory. The driver removes these directories after each run and never reads preflight output as evidence. Each probe has a 120-second limit. Neither contributes evidence and a failed pack always stops the comparison.

On rejection, offline packaging output and trial stderr may also yield bounded snippets made only of reviewed diagnostic words. Offline failure summaries also show the numeric exit code when available, whether a signal was reported and fixed labels for recognized errors, operations and paths in either output stream. These labels remain available when snippets are empty. Install output and reporter messages are never quoted. The driver inspects the bounded report even when stderr is rejected. Counts, failure categories and hashes of other failing suite paths help locate failures without printing target text. Stderr summaries contain fixed tags, ordered allowlisted words, line lengths and hashes. These summaries cannot turn a rejection into a pass.

The evidence rows cover the original suite on clean and mutated source, then the augmented suite on clean and mutated source, then an independent clean augmented rerun. Deltas are relative to the original clean suite. Inspect the run summary or download `stage-2-evidence` within three days. A missing artifact or failed job is not proof. A successful comparison supports only the proposed assertion for that target revision. It does not authorize a PR or establish readiness.

## Stage 4 candidate checks

Use the private publisher journal without editing it. `npm run status -- --run-id ID` and `npm run report -- --run-id ID` are local reads. `npm run verify -- --run-id ID` checks local evidence only. A saved verdict describes a past observation. Offline recovery tests do not authenticate hosted results.

Live main may be the original scanner revision, the lint repair `99f51e383524e31c5a335a618706efcb0ce23304`, or the reviewed Sonar repair `c126465c9386f9ce7ef55286f493966f8c5ff399`. For either repair, GitHub compare must show that the lint repair is one direct child of the scanner revision and modifies only `.github/scripts/stage4-candidate.mjs`. For the Sonar repair, a second compare must show one direct child of the lint repair. It must modify only `.github/scripts/stage4-candidate.mjs`, `.github/workflows/stage4-candidate-sonar.yml` and `vitest.config.mts` and add only `tests/stage4-candidate.test.mjs`.

Verify locally and ask for approval before pushing target main. After publication, use the existing manual scanner receipt path below without dispatching a new run. The verifier rechecks live main and the draft head before saving the verdict. The verdict records the original scanner base and the observed main separately. The repair SHA is not proof of green CI.

Before waiting, independently confirm the scanner revision `f462ef8ef882811719cde2479e068b9b935d1510` and the restricted artifact publisher job in the approved scanner workflow. Set `FIRST_LIGHT_APPROVED_BASE` to that full SHA and `FIRST_LIGHT_SCANNER_JOB` to that exact Actions job name. Do not derive trust from an artifact or a run under review. Job `156853914838` must successfully complete both `Candidate scan and existing quality gate` and `Record successful candidate scan`. The verifier checks the original ZIP against `sha256:461091726f0c83da85c7aa56715dc7e3121e1dacfa2b84bd3096855c01030494`. The receipt contains only `pr`, `headSha`, `baseSha`, `verifiedRun`, `scannerWorkflowId`, `scannerRunId` and `ceTaskId`. Supply a read-only `FIRST_LIGHT_GITHUB_TOKEN`. The public Sonar PR gate needs no Sonar token.

```powershell
npm run verify -- --run-id ID --wait-candidate
npm run verify -- --run-id ID --candidate-receipt ZIP --scanner-run-id 50824080513
```

Discovery announces waiting for the candidate head before checking scanner state. It lists successful `workflow_dispatch` scanner runs on target main at `f462ef8ef882811719cde2479e068b9b935d1510` with an available artifact. The manual dispatch has already been sent. Do not send another. Receipt verification requires that same scanner revision and event and must bind the receipt to successful Verify run `50822167130`. A verification failure reports the phase rather than the underlying error. Discovery does not download or accept a receipt. Stop discovery and download the original named artifact from the approved run. Use the second command with the unopened ZIP. Restart discovery with the same journal after interruption. Discovery stops after at most 24 polls. Missing evidence, timeouts and identity changes withhold proof. The verifier requires scanner job `156853914838` and takes CE task `AaKZCfAf9Ao4F0tscI87` from the authenticated receipt. It requires both an OK public gate for PR 1 and one latest successful `SonarCloud Code Analysis` check from `sonarqubecloud` on the exact candidate head with the canonical PR dashboard URL. It does not infer an analysis ID or accept a green main gate. Success prints the evidence and saves a local checksummed verdict. The original journal and draft PR stay unchanged.

## Stage 4 operator publication

Only the operator may publish the one approved test-only draft against `abhixhek7/first-light-target` main. Use the trusted entry checkout, a pristine pinned target and the existing `.first-light/probe-<ID>/proposal.json`. Supply the original `stage-2-evidence` ZIP as downloaded, not a repacked archive or extracted JSON. The publisher checks approved run `50729594138` directly. It must be a successful first-attempt proof dispatch on main at `f4a13d8afcb13ca58ca09ad615244d599850a3c3`. Artifact `17408357737` must match the downloaded ZIP and its approved SHA-256 `3a748d845b96f7e25416fd98aa9c6926d11a90959f21ddebe29b024c7ee4642a`. If that metadata is unavailable, stop. Do not dispatch another proof.

Before the first public write, run `node src/publish.ts --run-id ID --proof FILE --target PATH --check-only`. This checks the ZIP, proof binding and current remote state without creating a journal or publishing. It expects the pinned main revision and no publication branch or matching pull request. A failure reports only the phase. Omit `--check-only` only when ready to publish or resume an interrupted publication.

Use existing sign-in and no paid service. Supply `FIRST_LIGHT_GITHUB_TOKEN` only to the publisher process, never through checkout files. To avoid passing the token to npm, invoke `node src/publish.ts --run-id ID --proof FILE --target PATH` directly. The equivalent opt-in npm command is shown below. It needs read access to the entry workflow metadata and contents and pull request write access only on the approved target. Run from one trusted host and checkout with no other writer.

```
npm --silent run stage4:publish -- --run-id ID --proof FILE --target PATH
```

Use the full `workflow_run_<UUID>` from the proven proposal. The stable branch is `first-light/stage4-recovery-<UUID>`. For the authorized kill and restart, use the identical command and preserve the run directory. Compare process IDs, checkpoint, completed count and PR number. An issued write with no visible result stops for operator inspection. Never reset the journal to retry. An open draft and a green base do not establish candidate readiness. Candidate verification belongs to a separate trusted workflow. This publication command applies to the single approved Stage 4 draft.

## Limitations

The offline recovery example uses invented evidence and fixed replies to demonstrate checkpoint and resume behavior. It needs no credentials, does not inspect or edit the target, and calls neither Sonar nor a live model.

Target `main` CI run `50651266963` analyzed the pinned target commit `3aef7aa1474296bb8cfc74ae96ce8add737d4c8c`. Sonar analysis `e49bb0d0-9d84-4345-a249-404e96aba04f` reported gate `OK` for that revision. The gate describes the target before any proposed change. It does not show that a proposed assertion catches the mutation. That requires a successful Stage 2 comparison on the same revision. The historical morning edition links to the recorded five-trial comparison on that exact revision.

## Tool disclosures

Tirion was used for planning and authoring with ChatGPT under the `chatgpt` profile. Codex authored the Stage 3 recovery implementation at `73eeed7` and was also used for operator and reviewer work. Ollama `qwen2.5:3b` was used only for early probes.
