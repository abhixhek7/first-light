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

## Limitations

The example uses invented evidence and fixed offline replies. It does not inspect the target, edit source, or call a live model. [Target CI](https://github.com/abhixhek7/first-light-target/actions/runs/50516242240) produced LCOV for commit `283cf76a6de0dc66d642385b1b89ef58a0efe768`. There is no live Sonar import or proof of a candidate yet. The example needs no credentials. Future scans, private analysis, and live model access need separate authorization and isolation from target code.

## Tool disclosures

Tirion was used for planning and authoring with ChatGPT under the `chatgpt` profile. Codex was used for operator and reviewer work. Ollama `qwen2.5:3b` was used only for early probes.
