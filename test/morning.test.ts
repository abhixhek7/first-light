import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildReport, normalizeRecord } from "../src/morning.ts";
import { renderMorning, writeMorning } from "../src/morning-render.ts";

// Synthetic inputs exercise the schema, not the historical target.
const runId = "workflow_run_00000000-0000-4000-8000-000000000001";
const record = `.first-light/probe-${runId}/proposal.json`;
const at = "2025-02-28T12:01:00.000Z";
const revision = "a".repeat(40);
const gate = { revision, status: "stale", evidence: record };
const event = { task: "author", kind: "completed", at, evidence: record };
const input = {
	version: 1,
	runId,
	record,
	provenance: "short live probe",
	repo: "abhixhek7/first-light-target",
	status: "partial",
	tasks: ["author"],
	planned: 1,
	start: "2025-02-28T12:00:00.000Z",
	end: at,
	events: [],
	links: {},
};
const row = { passed: 3, failed: 0, skipped: 1, todo: 0 };
const comparison = {
	revision,
	contract:
		"Throws an error if the minimum is greater than or equal to the maximum.",
	before: "  if (minimum >= maximum) {",
	after: "  if (minimum > maximum) {",
	oldAssertion: "Equal-bounds assertion absent",
	assertion:
		"it('rejects equal numeric bounds', () => { expect(() => inRange(3, 2, 2)).toThrow(); });",
	originalClean: row,
	originalMutant: row,
	augmentedClean: { ...row, passed: 4 },
	augmentedMutant: { ...row, failed: 1 },
	proof: "https://github.com/abhixhek7/first-light/actions/runs/12",
	verdict: "comparison proved",
};
const historical = {
	...input,
	status: "comparison proved",
	provenance: "historical comparison/recovery",
	main: gate,
	events: [event],
	comparison,
};

test("all edition statuses render from the recorded interval", () => {
	for (const status of [
		"successful",
		"no findings",
		"partial",
		"failed",
		"interrupted",
		"stale gate",
		"comparison proved",
	]) {
		const m = buildReport(
			status === "comparison proved"
				? historical
				: {
						...input,
						main: gate,
						events:
							status === "failed" ? [{ ...event, kind: "failed" }] : [event],
						status,
					},
		);
		assert.equal(m.elapsedMs, 60000);
		const out = renderMorning(m);
		assert.deepEqual(JSON.parse(out.json), m);
		assert.match(out.markdown, /No overnight credit/);
		assert.equal(
			out.html.includes("What slipped through"),
			status === "comparison proved",
		);
	}
	const incomplete = renderMorning(buildReport(input));
	assert.match(incomplete.html, /0\/1 planned tasks/);
	assert.match(incomplete.html, /candidate snapshot — unavailable/);
	assert.doesNotMatch(incomplete.html, /What we left alone/);
});
test("frozen projection discards unreviewed fields and is repeatable", async (t) => {
	const raw = {
		...historical,
		agent: "<script>bad()</script>```",
		links: { raw: "file:///tmp/secret" },
	};
	const normalized = normalizeRecord(raw),
		m = buildReport(normalized);
	assert.ok(Object.isFrozen(normalized.events[0]));
	const out = renderMorning(m);
	assert.equal(
		m.reproduction,
		"npm run morning:render -- --record docs/morning-example/morning.json --out docs/morning-example",
	);
	assert.match(out.html, /href="run-log.html#event-1"/);
	assert.match(out.html, /class="rail"/);
	assert.deepEqual(
		out,
		renderMorning(buildReport(JSON.parse(out.json).evidence)),
	);
	assert.doesNotMatch(Object.values(out).join(""), /bad\(\)|tmp\/secret/);
	assert.match(out.html, /minimum &gt;= maximum/);
	assert.throws(() => renderMorning({ ...m }));
	const dir = await mkdtemp(join(tmpdir(), "first-light-morning-"));
	t.after(() => rm(dir, { force: true, recursive: true }));
	const sample = "docs/morning-example";
	await mkdir(join(dir, sample), { recursive: true });
	await writeMorning(join(dir, sample), m);
	const cli = fileURLToPath(new URL("../src/morning-cli.ts", import.meta.url));
	const replay = spawnSync(
		process.execPath,
		[cli, "--record", `${sample}/morning.json`, "--out", sample],
		{ cwd: dir, encoding: "utf8", timeout: 60000 },
	);
	assert.ifError(replay.error);
	assert.equal(replay.status, 0, replay.stderr);
	assert.equal(
		await readFile(join(dir, sample, "run-log.html"), "utf8"),
		out.log,
	);
	for (const [name, value] of [
		["html", out.html],
		["json", out.json],
		["md", out.markdown],
	] as const)
		assert.equal(
			await readFile(join(dir, sample, `morning.${name}`), "utf8"),
			value,
		);
});
test("rejects injected references, false denominators and invalid chronology", () => {
	for (const patch of [
		{ tasks: ["author", "author"], planned: 2 },
		{ planned: 2 },
		{ events: [event, event] },
		{ events: [{ ...event, task: "guard" }] },
		{ events: [event, { ...event, at: input.start, kind: "started" }] },
		{ end: "2025-02-30T00:00:00.000Z" },
		{ runId: runId + "\n" },
		{ links: { source: "https://evil.example/link" } },
		{ record: record + "/../secret" },
		{ record: "javascript:alert(1)" },
		{
			blocker: {
				reason: "Missing revision",
				question: "```",
				evidence: record,
			},
		},
	])
		assert.throws(() => buildReport({ ...input, ...patch }));
});
test("comparison cannot be inferred from a green gate or a missing or inconsistent trial", () => {
	for (const patch of [
		{ comparison: null },
		{ main: null },
		{ provenance: "offline fixture", repo: "abhixhek7/first-light" },
		...[
			{ revision: "b".repeat(40) },
			{ originalMutant: null },
			{ augmentedMutant: row },
			{ augmentedClean: row },
			{ rerun: row },
			{ assertion: comparison.assertion.replace("2, 2", "2, 1") },
			{ proof: record },
			{ verdict: "ready" },
			{ before: "```" },
		].map((change) => ({ comparison: { ...comparison, ...change } })),
	])
		assert.throws(() => buildReport({ ...historical, ...patch }));
});
