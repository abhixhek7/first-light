import assert from "node:assert/strict";
import test from "node:test";
import { compare, hash, report, spec, title } from "../src/compare.ts";
import {
	snippets,
	checkDiagnostics,
	prepare,
	offlineDiagnosis,
	processDiagnosis,
	reportDiagnosis,
	readEvidence,
} from "../src/proof.ts";
import {
	link,
	mkdir,
	mkdtemp,
	rm,
	symlink,
	truncate,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { file } from "../src/signal.ts";

const name = `inRange ${title}`;
function assertion(
	label: string,
	status = "passed",
	failureMessages: string[] = [],
) {
	return {
		ancestorTitles: ["inRange"],
		title: label,
		fullName: `inRange ${label}`,
		status,
		failureMessages,
	};
}
function fixture(added = false, failed = false) {
	const assertions = [
		assertion("existing"),
		assertion("existing"),
		assertion("later", "pending"),
	];
	if (added)
		assertions.push(
			assertion(
				title,
				failed ? "failed" : "passed",
				failed ? ["expected [Function] to throw an error"] : [],
			),
		);
	return {
		success: !failed,
		numFailedTestSuites: Number(failed),
		numTotalTestSuites: 2,
		numPassedTestSuites: failed ? 1 : 2,
		numPendingTestSuites: 0,
		numFailedTests: Number(failed),
		numPendingTests: 1,
		numTodoTests: 0,
		numPassedTests: 2 + Number(added && !failed),
		numTotalTests: assertions.length,
		testResults: [
			{
				name: `/work/${spec}`,
				message: "",
				status: failed ? "failed" : "passed",
				assertionResults: assertions,
			},
		],
	};
}
test("report preserves UTF-16 identity order and duplicates", () => {
	const r = fixture();
	const suite = r.testResults[0];
	assert.ok(suite);
	const labels = ["\ue000", "é", "😀", "e\u0301", "é"];
	r.testResults = labels.map((label) => ({
		...suite,
		name: `/work/${label}`,
		assertionResults: [assertion(label)],
	}));
	r.numTotalTestSuites = r.numPassedTestSuites = labels.length;
	r.numTotalTests = r.numPassedTests = labels.length;
	r.numPendingTests = 0;
	const result = report(r, 0, false, name);
	const expected = ["e\u0301", "é", "é", "😀", "\ue000"];
	assert.deepEqual(result.files, expected);
	assert.deepEqual(
		result.rows,
		expected.map((s) => JSON.stringify([s, `inRange ${s}`, "passed"])),
	);
});
test("only the new assertion distinguishes the sources across independent runs", () => {
	const runs = [0, 1, 2, 3, 4].map((i) =>
		report(fixture(i >= 2, i === 3), Number(i === 3), i === 3, name),
	);
	assert.deepEqual(
		compare(runs, name).map((r) => r.delta),
		[0, 0, 1, 1, 1],
	);
	for (const i of [0, 1, 2, 3, 4]) {
		const changed = structuredClone(runs);
		changed[i]?.rows.pop();
		assert.throws(() => compare(changed, name));
	}
});
test("wrong failure, inconsistent counters, suite error or exit mismatch is not evidence", () => {
	const read = (r: ReturnType<typeof fixture>, exit = 1) =>
		report(r, exit, true, name);
	const r = fixture(true, true);
	assert.throws(() => read(r, 0));
	assert.throws(() => read({ ...r, numPassedTests: 0 }));
	const suite = r.testResults[0];
	assert.ok(suite);
	suite.message = "collection failed";
	assert.throws(() => read(r));
	suite.message = "";
	suite.assertionResults.at(-1)?.failureMessages.splice(0, 1, "timeout");
	assert.throws(() => read(r));
});
test("Vitest assertion stacks are accepted only for the named mismatch", () => {
	const r = fixture(true, true);
	const a = r.testResults[0]?.assertionResults.at(-1);
	assert.ok(a);
	a.failureMessages = [
		"AssertionError: expected [Function] to throw an error\n    at /work/src/math/inRange.spec.ts:100:5\n    at runTest (runner.js:42:1)",
	];
	assert.equal(report(r, 1, true, name).failures, 1);
	assert.throws(() => report({ ...r, unhandledErrors: [{}] }, 1, true, name));
	a.failureMessages[0] += "\nError: worker lost";
	assert.throws(() => report(r, 1, true, name));
});
test("skip counters and full names must agree with assertions", () => {
	const r = fixture();
	const a = r.testResults[0]?.assertionResults.at(-1);
	assert.ok(a);
	a.status = "skipped";
	a.title = "";
	a.fullName = "inRange";
	assert.equal(report(r, 0, false, name).skipped, 1);
	assert.throws(() => report({ ...r, numPendingTests: 0 }, 0, false, name));
	a.fullName += " different";
	assert.throws(() => report(r, 0, false, name));
});
test("offline diagnosis classifies both streams without quoting paths", () => {
	for (const code of [126, 127]) {
		assert.deepEqual(
			offlineDiagnosis({
				code,
				stdout: "spawn /scratch/xfs-private/bash",
				stderr: "EACCES /work/.scripts/postbuild.sh",
			}),
			{
				exit: code,
				signal: false,
				offlineTags: [
					"EACCES",
					"spawn",
					"xfs",
					"scratch",
					"postbuild",
					"work",
					"bash",
				],
			},
		);
	}
	assert.deepEqual(offlineDiagnosis({ signal: "SIGTERM" }), {
		exit: null,
		signal: true,
		offlineTags: [],
	});
});

test("process diagnostics expose only known tags and lengths", () => {
	for (const [text, tag] of [
		["EROFS", "read-only-filesystem"],
		["EACCES", "write-permission"],
		["ENOSPC", "disk-full"],
		["no space left on device", "disk-full"],
		["YN0056", "missing-cache"],
		["MODULE_NOT_FOUND", "missing-module"],
		["ENOENT", "missing-loader"],
		["YN0028", "lock-mismatch"],
		["YN9999", "unknown"],
		["invalid mount", "mount"],
		["ECONNRESET", "network"],
		["odd Warning", "unknown-warning"],
		["ETIMEDOUT", "timeout"],
		["ENOMEM", "memory"],
		["pull access denied", "container-pull"],
		["unrecognized", "unknown"],
	] as const) {
		const stderr = `${text} private detail`;
		const { lines, ...summary } = processDiagnosis({
			stderr,
			stdout: "secret",
		});
		assert.equal(lines[0]?.sha256, hash(stderr));
		assert.equal(lines[0]?.length, stderr.length);
		assert.deepEqual(summary, {
			tags: [tag],
			stderrLength: stderr.length,
			stdoutLength: 6,
		});
	}
	assert.deepEqual(processDiagnosis({ killed: true }).tags, ["killed"]);
});
test("rejection fingerprints omit private paths and messages", () => {
	const stderr = "Vite private Rolldown WARNING node";
	assert.throws(() => checkDiagnostics(stderr));
	assert.deepEqual(processDiagnosis({ stderr }).lines, [
		{
			length: stderr.length,
			sha256: hash(stderr),
			words: ["vite", "rolldown", "warning", "node"],
		},
	]);
	const paths = [
		spec,
		"tests/check-dist.spec.ts",
		"tests/exec.spec.ts",
		"tests/private.spec.ts",
	];
	const summary = reportDiagnosis({
		numFailedTests: 4,
		numTotalTests: "private",
		testResults: paths.map((path) => ({
			name: `/work/${path}`,
			message: "private EACCES",
			assertionResults: [
				{
					status: "failed",
					failureMessages: ["ETIMEDOUT ERR_MODULE_NOT_FOUND"],
				},
			],
		})),
	});
	assert.deepEqual(summary.categories, {
		"check-dist": 1,
		exec: 1,
		inRange: 1,
		other: 1,
	});
	assert.deepEqual(summary.otherFiles, [hash("tests/private.spec.ts")]);
	assert.equal(summary.suiteErrors, 4);
	assert.equal(summary.counts.numFailedTests, 4);
	assert.deepEqual(
		new Set(summary.tags),
		new Set(["missing-module", "timeout", "write-permission"]),
	);
	assert.ok(!JSON.stringify(summary).includes("private"));
});
test("offline snippets retain only bounded diagnostic words", () => {
	const lines = [
		"::warning::error",
		"error KEY=vite",
		"error https://example.test",
		"error user@example.test",
		"error\x1b]hidden",
		`\x1b[31mError\x1b[0m permission denied /home/private/build ${"x".repeat(64)}`,
	];
	assert.deepEqual(snippets(lines.join("\n"), true), [
		"error permission denied",
	]);
	assert.deepEqual(
		snippets(
			"Error: git executable missing C:\\private\\bash /work/.yarn/vite/build",
			true,
		),
		["error git executable missing"],
	);
	assert.deepEqual(
		snippets("Vite warning: optimizer dependencies outdated (private)", false),
		["vite warning optimizer dependencies outdated"],
	);
	assert.deepEqual(snippets("error\x1b[2Jfailed\nerror\tdenied", true), []);
	assert.deepEqual(
		snippets("Vite CJS Node API deprecated\n".repeat(8), false),
		Array<string>(4).fill("vite cjs node api deprecated"),
	);
	assert.deepEqual(
		snippets(`failed pack\n${"archive entry\n".repeat(70)}`, true),
		["failed pack"],
	);
});
test("report rejection identifies the first failed check", () => {
	const r = fixture();
	const suite = r.testResults[0];
	assert.ok(suite);
	suite.message = "private detail";
	r.numTotalTests++;
	let stage = "";
	const read = () =>
		report(r, 0, false, name, (tag) => {
			stage = tag;
		});
	assert.throws(read);
	assert.equal(stage, "suite-message");
	suite.message = "";
	assert.throws(read);
	assert.equal(stage, "test-counters");
});
test("Vite PnP advisory is accepted once as an exact line", () => {
	const advisory =
		"Using Yarn PnP with Vite is discouraged and PnP-specific bugs will no longer be actively worked on. Please switch to a different nodeLinker mode or to a different package manager.";
	assert.equal(advisory.length, 179);
	assert.equal(
		hash(advisory),
		"3cfe8d2d2800aa18cb8e1a7e95cb9c360f05900cab5b71a98f17cc142ac1b6b8",
	);
	checkDiagnostics(`${advisory}\n`);
	for (const stderr of [
		`${advisory}\n${advisory}\n`,
		advisory.replace("discouraged", "unsupported"),
		` ${advisory}`,
		`${advisory} `,
		`${advisory}\nWorker exited`,
	]) {
		assert.throws(() => checkDiagnostics(stderr));
	}
});
test("loader warnings do not mask infrastructure failures", () => {
	const warning =
		"(node:12) ExperimentalWarning: custom loaders are experimental\n(Use `node --trace-warnings ...` to show where the warning was created)\n";
	checkDiagnostics(warning);
	for (const error of [
		"Unhandled Rejection",
		"Worker exited",
		"Error collecting tests",
	]) {
		assert.throws(() => checkDiagnostics(warning + error));
	}
});
test("report evidence requires exactly one bounded regular JSON file", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "proof-test-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const dir = join(root, "trial");
	await mkdir(dir);
	const path = join(dir, "result.json");
	const read = () => readEvidence(dir);
	await assert.rejects(read);
	await writeFile(path, "{}");
	assert.deepEqual(await read(), {});
	await writeFile(join(dir, "other"), "");
	await assert.rejects(read);
	await rm(join(dir, "other"));
	await writeFile(path, "{bad}");
	await assert.rejects(read);
	await truncate(path, 32 * 1024 * 1024 + 1);
	await assert.rejects(read);
	await writeFile(path, "{}");
	const outside = join(root, "outside");
	await link(path, outside);
	await assert.rejects(read);
	await rm(path);
	if (process.platform !== "win32") {
		await symlink(outside, path);
		await assert.rejects(read);
		await rm(path);
	}
	await mkdir(path);
	await assert.rejects(read);
});
test("prepare binds metadata and applies only the proposed lines", () => {
	const guard = "  if (minimum >= maximum) {";
	const s = {
		sha: "3aef7aa1474296bb8cfc74ae96ce8add737d4c8c",
		guard,
		source: "\n".repeat(47) + guard,
		contract: "",
		spec: "describe('inRange', () => {\n});\n",
		analysis: {
			key: "analysis",
			revision: "3aef7aa1474296bb8cfc74ae96ce8add737d4c8c",
			date: "2026-01-01",
		},
		evidence: { line: 48, lineHits: 2, conditions: 2, coveredConditions: 2 },
	};
	const p = {
		runId: "run",
		targetSha: s.sha,
		analysis: s.analysis,
		evidence: s.evidence,
		location: file,
		gate: "OK",
		decision: "withheld pending proof",
		replacement: guard.replace(">=", ">"),
		test: "it('rejects equal numeric bounds', () => { expect(() => inRange(1, 2, 2)).toThrow(); });",
	};
	const stale = {
		...s,
		sha: "1b061b0468303bf033ea8768f238496ea1324806",
		analysis: {
			...s.analysis,
			revision: "1b061b0468303bf033ea8768f238496ea1324806",
		},
	};
	assert.throws(() =>
		prepare(
			JSON.stringify({ ...p, targetSha: stale.sha, analysis: stale.analysis }),
			stale,
		),
	);
	const prepared = prepare(JSON.stringify(p), s);
	assert.equal(prepared.source, s.source.replace(guard, p.replacement));
	assert.equal(
		prepared.augmented,
		s.spec.replace("\n});", `\n  ${p.test}\n});`),
	);
	for (const change of [
		{ location: spec },
		{ replacement: guard },
		{ analysis: {} },
		{ extra: true },
		{ test: "" },
	])
		assert.throws(() => prepare(JSON.stringify({ ...p, ...change }), s));
});
