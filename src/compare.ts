import { createHash } from "node:crypto";
import { posix } from "node:path";
import { requireValid as check } from "./signal.ts";

export const spec = "src/math/inRange.spec.ts";
export const title = "rejects equal numeric bounds";
export const trials = [
	"original-clean",
	"original-mutant",
	"augmented-clean",
	"augmented-mutant",
	"augmented-clean-rerun",
] as const;
export const hash = (s: string | Buffer) =>
	createHash("sha256").update(s).digest("hex");
export function object(x: unknown): Record<string, unknown> {
	check(x !== null && typeof x === "object" && !Array.isArray(x));
	return x as Record<string, unknown>;
}
function list(x: unknown): unknown[] {
	check(Array.isArray(x));
	return x;
}
function mismatch(message: unknown) {
	if (typeof message !== "string") return false;
	const [first, ...frames] = message.split(/\r?\n/);
	return (
		/^(?:AssertionError: )?expected \[Function\] to throw an error$/.test(
			first ?? "",
		) && frames.every((line) => /^\s+at [^\r\n]+$/.test(line))
	);
}
function ordinal(a: string, b: string) {
	if (a === b) return 0;
	return a < b ? -1 : 1;
}
function identity(path: string, name: string, status: string) {
	return JSON.stringify([path, name, status]);
}
export function report(
	input: unknown,
	exit: number | null,
	failed: boolean,
	name: string,
	stage?: (category: string) => void,
) {
	stage?.("report-outcome");
	const r = object(input);
	check(exit === Number(failed) && r.success === !failed);
	const rows: string[] = [],
		files: string[] = [];
	let passed = 0,
		failures = 0,
		skipped = 0,
		todo = 0;
	stage?.("suite-shape");
	for (const suite of list(r.testResults).map(object)) {
		stage?.("suite-path");
		check(
			typeof suite.name === "string" &&
				suite.name.startsWith("/work/") &&
				posix.normalize(suite.name) === suite.name,
		);
		const path = suite.name.slice(6);
		files.push(path);
		let broken = false;
		stage?.("assertion-shape");
		for (const a of list(suite.assertionResults).map(object)) {
			stage?.("assertion-name");
			check(
				typeof a.fullName === "string" &&
					typeof a.title === "string" &&
					list(a.ancestorTitles).every((s) => typeof s === "string"),
			);
			const ancestors = list(a.ancestorTitles);
			check(
				(a.title ? [...ancestors, a.title] : ancestors).join(" ") ===
					a.fullName,
			);
			stage?.("failure-text");
			const messages = list(a.failureMessages);
			if (a.status === "failed") {
				stage?.("assertion-status");
				check(failed);
				stage?.("suite-path");
				check(path === spec);
				stage?.("assertion-name");
				check(a.fullName === name && a.title === title);
				stage?.("failure-text");
				check(messages.length === 1 && mismatch(messages[0]));
				broken = true;
				failures++;
			} else {
				check(messages.length === 0);
				if (a.status === "passed") passed++;
				else if (a.status === "pending" || a.status === "skipped") skipped++;
				else {
					stage?.("assertion-status");
					check(a.status === "todo");
					todo++;
				}
			}
			rows.push(identity(path, a.fullName, a.status));
		}
		stage?.("suite-status");
		check(suite.status === (broken ? "failed" : "passed"));
		stage?.("suite-message");
		check(suite.message === "" || (broken && mismatch(suite.message)));
	}
	stage?.("test-counters");
	check(
		failures === Number(failed) &&
			passed > 0 &&
			passed === r.numPassedTests &&
			failures === r.numFailedTests &&
			skipped === r.numPendingTests &&
			todo === r.numTodoTests &&
			rows.length === r.numTotalTests,
	);
	stage?.("suite-counters");
	const suiteCounts = [
		r.numTotalTestSuites,
		r.numPassedTestSuites,
		r.numPendingTestSuites,
		r.numFailedTestSuites,
	];
	check(
		suiteCounts.every(
			(n) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0,
		),
	);
	check(
		Number(r.numTotalTestSuites) >= files.length &&
			Number(r.numTotalTestSuites) ===
				Number(r.numPassedTestSuites) +
					Number(r.numPendingTestSuites) +
					Number(r.numFailedTestSuites),
	);
	stage?.("unhandled-errors");
	check(
		r.unhandledErrors === undefined || list(r.unhandledErrors).length === 0,
	);
	stage?.("suite-counters");
	check(
		failed ? Number(r.numFailedTestSuites) > 0 : r.numFailedTestSuites === 0,
	);
	return {
		suites: r.numTotalTestSuites,
		pendingSuites: r.numPendingTestSuites,
		rows: rows.sort(ordinal),
		files: files.sort(ordinal),
		passed,
		failures,
		skipped,
		todo,
	};
}
export function compare(runs: ReturnType<typeof report>[], name: string) {
	const base = runs[0];
	check(base && runs.length === 5);
	return runs.map((run, i) => {
		const expected = [...base.rows];
		for (const status of ["passed", "pending", "todo", "skipped", "failed"])
			check(!base.rows.includes(identity(spec, name, status)));
		if (i >= 2)
			expected.push(identity(spec, name, i === 3 ? "failed" : "passed"));
		check(
			run.suites === base.suites &&
				run.pendingSuites === base.pendingSuites &&
				JSON.stringify(run.files) === JSON.stringify(base.files) &&
				JSON.stringify(run.rows) === JSON.stringify(expected.sort(ordinal)),
		);
		if (i === 4) check(JSON.stringify(run) === JSON.stringify(runs[2]));
		return {
			trial: trials[i],
			passed: run.passed,
			failed: run.failures,
			skipped: run.skipped,
			todo: run.todo,
			delta: run.rows.length - base.rows.length,
			assertions: hash(JSON.stringify(run.rows)),
		};
	});
}
