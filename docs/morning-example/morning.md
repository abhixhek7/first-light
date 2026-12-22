FIRST LIGHT

2026\-12\-21 · 07:00 edition · abhixhek7/first\-light\-target

10:05:44\.432 — 10:06:23\.090 IST · 38\.658 s

# The existing suite passed the equal\-bounds mutation

Equal bounds should throw\.

## Before your first coffee

[Review the draft assertion](<https://github.com/abhixhek7/first-light-target/pull/1>)

Would rerunning the comparison on newer main give the same result?

Risk — The old suite did not distinguish equal bounds\.

Uncertainty — historical comparison/recovery\. No qualifying unattended run yet\. Current gate freshness is unverified\.

## What slipped through

Recorded proof snapshot at 3aef7aa1474296bb8cfc74ae96ce8add737d4c8c

Throws an error if the minimum is greater than or equal to the maximum\.

```
-  if (minimum >= maximum) {
+  if (minimum > maximum) {
```

```
expect(() => inRange(1, 5, 2))
Equal-bounds assertion absent
```

```
it('rejects equal numeric bounds', () => { expect(() => inRange(1, 5, 5)).toThrow(); });
```

The one expected failure detects the deliberate mutation\.

| Trial | Passed | Failed | Skipped | Todo |
| --- | --- | --- | --- | --- |
| Original clean | 5377 | 0 | 1 | 0 |
| Original mutation | 5377 | 0 | 1 | 0 |
| Proposed clean | 5378 | 0 | 1 | 0 |
| Proposed mutation (one expected failure) | 5377 | 1 | 1 | 0 |
| Clean rerun | 5378 | 0 | 1 | 0 |

[Comparison proof](<https://github.com/abhixhek7/first-light/actions/runs/50729594138>)

## While you slept

historical comparison/recovery\. No overnight credit\. 4/4 planned tasks completed\.

Historical resumed probe · recorded events in IST



2026\-12\-21 10:05:44\.432 IST · [signal · started](<run-log.html#event-1>)

2026\-12\-21 10:05:44\.437 IST · [signal · completed · 0\.005 s](<run-log.html#event-2>)

2026\-12\-21 10:05:44\.447 IST · [author · started](<run-log.html#event-3>)

2026\-12\-21 10:05:49\.739 IST · [author · completed · 5\.292 s](<run-log.html#event-4>)

2026\-12\-21 10:05:49\.739 IST · [author · handoff](<run-log.html#event-5>)

2026\-12\-21 10:05:49\.739 IST · [author · paused](<run-log.html#event-6>)

2026\-12\-21 10:06:18\.164 IST · [guard · resumed](<run-log.html#event-7>)

2026\-12\-21 10:06:18\.164 IST · [guard · started](<run-log.html#event-8>)

2026\-12\-21 10:06:23\.067 IST · [guard · completed · 4\.903 s](<run-log.html#event-9>)

2026\-12\-21 10:06:23\.083 IST · [proposal · started](<run-log.html#event-10>)

2026\-12\-21 10:06:23\.085 IST · [proposal · completed · 0\.002 s](<run-log.html#event-11>)

Later evidence snapshots, outside the probe interval\.

main snapshot — passed at c126465c9386f9ce7ef55286f493966f8c5ff399 · [Gate record](<https://github.com/abhixhek7/first-light-target/actions/runs/50832356591>)

candidate snapshot — passed at 59061e151c39c02e5c674b8341cf82fc21a58d6f · [Gate record](<https://github.com/abhixhek7/first-light-target/actions/runs/50824080513>)

proof base snapshot — passed at 3aef7aa1474296bb8cfc74ae96ce8add737d4c8c · [Gate record](<https://github.com/abhixhek7/first-light-target/actions/runs/50651266963>)

Unresolved tasks — none listed

## Check my work

workflow\_run\_762b8e25\-3765\-470a\-b785\-1d42f016e8b0

[Run log](<run-log.html>)

[Run record](<https://github.com/abhixhek7/first-light/actions/runs/50729594138>)

[source](<https://github.com/abhixhek7/first-light-target/blob/3aef7aa1474296bb8cfc74ae96ce8add737d4c8c/src/math/inRange.ts#L48>)

[test](<https://github.com/abhixhek7/first-light-target/blob/59061e151c39c02e5c674b8341cf82fc21a58d6f/src/math/inRange.spec.ts>)

[diff](<https://github.com/abhixhek7/first-light-target/pull/1/files>)

[commit](<https://github.com/abhixhek7/first-light-target/commit/59061e151c39c02e5c674b8341cf82fc21a58d6f>)

[analysis](<https://sonarcloud.io/dashboard?id=abhixhek7_first-light-target&pullRequest=1>)

log \(local evidence reference \.first\-light/probe\-workflow\_run\_762b8e25\-3765\-470a\-b785\-1d42f016e8b0/checkpoint\-5\.json\)

[draft PR](<https://github.com/abhixhek7/first-light-target/pull/1>)

[contract](<https://github.com/abhixhek7/first-light-target/blob/3aef7aa1474296bb8cfc74ae96ce8add737d4c8c/docs/reference/math/inRange.md#L62>)

```
npm run morning:render -- --record docs/morning-example/morning.json --out docs/morning-example
```

[Markdown edition](<morning.md>)

[Frozen JSON record](<morning.json>)
