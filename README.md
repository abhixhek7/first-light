# First Light

First Light is an MIT-licensed project for evaluating proposed regression tests. The goal is to help maintainers see whether a test catches a specific change in behavior and still passes on the unchanged code, rather than judging it by coverage alone.

The planned test target is [es-toolkit](https://github.com/toss/es-toolkit), a separate project maintained by Toss and its contributors. First Light includes no es-toolkit source. The target retains its own MIT license and notices.

## Setup

First Light uses Node.js 24.16.0 and npm 11.13.0. With a lockfile matching `package.json`, `npm ci` installs the dependencies and `npm run lint` checks the scaffold. The first test checkpoint will use `node:test` with Node’s built-in `--experimental-test-coverage` and `--test-reporter=lcov` to produce `lcov.info`.

## Limitations

This checkpoint contains tooling configuration only. There is no workflow, test suite or CI pipeline, and no scanner or worker has run. There are no coverage results or quality gate findings to report. The scaffold uses no credentials. Future scanner, private analysis and provider access require separate authorization and isolation from target code.

## Tool disclosures

Tirion was used for planning and authoring with ChatGPT under the `chatgpt` profile. Codex was used for operator and reviewer work. Ollama `qwen2.5:3b` was used only for early probes.
