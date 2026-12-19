# First Light

First Light helps maintainers decide what to test next. Coverage alone does not show whether a test catches a change in behavior.

The separate [First Light test target](https://github.com/abhixhek7/first-light-target) is based on [es-toolkit](https://github.com/toss/es-toolkit) by Toss and its contributors. First Light includes no es-toolkit source. The target retains its own MIT license and notices.

## Setup

Use Node.js 24.16.0 and npm 11.13.0. Run `npm ci --ignore-scripts`.

Run `npm run recovery` to try the offline example. The first agent proposes a test case. Omega saves its progress under `.first-light` and stops. Copy the printed run ID. In the same directory, run `npm run resume -- --run-id ID` with that ID. A second agent reads the original evidence and writes a short draft. It does not repeat the first agent's work.

Run `npm run lint`, `npm run typecheck`, and `npm test` for local checks. Use `npm run coverage` to run the tests with coverage and write `lcov.info`.

## Limitations

The example uses invented evidence and fixed offline replies. It does not inspect the target, edit source, or call a live model. No scanner or worker has run against the target. There are no target coverage results or quality findings to report. The example needs no credentials. Future scans, private analysis, and live model access need separate authorization and isolation from target code.

## Tool disclosures

Tirion was used for planning and authoring with ChatGPT under the `chatgpt` profile. Codex was used for operator and reviewer work. Ollama `qwen2.5:3b` was used only for early probes.
