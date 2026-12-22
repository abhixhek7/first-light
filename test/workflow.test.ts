import assert from "node:assert/strict";
import { fork, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
	mkdir,
	mkdtemp,
	realpath,
	readdir,
	readFile,
	rm,
	utimes,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { digest } from "../src/checkpoint.ts";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
test("local commands inspect only validated recovery state", async (t) => {
	const cwd = await mkdtemp(join(tmpdir(), "first-light-cli-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));
	const root = join(cwd, ".first-light");
	await mkdir(root);
	function invoke(ok: boolean, ...args: string[]) {
		const r = spawnSync(process.execPath, [cli, ...args], {
			cwd,
			encoding: "utf8",
			timeout: 60000,
		});
		assert.ifError(r.error);
		assert.equal(r.status, ok ? 0 : 1, r.stderr);
		if (!ok) assert.doesNotMatch(r.stdout, /Offline fixture call:/);
		return (ok ? r.stdout : r.stderr).trim();
	}
	assert.equal(invoke(true, "status"), "No local runs");
	assert.equal(invoke(true, "runs"), "No local runs");
	assert.match(invoke(true, "doctor"), /local Omega core loaded/);
	assert.match(
		invoke(false, "shift", "--live", "--target", ".", "--tirion", "relative"),
		/ABSOLUTE_EXE/,
	);
	const shift = (ok: boolean, ...args: string[]) =>
		invoke(ok, "shift", "--offline", ...args);
	assert.equal(
		shift(true, "--queue", "[]"),
		"Offline queue empty. No run started.",
	);
	assert.equal(
		shift(true, "--budget", "0"),
		"Offline fixture budget exhausted. No run started.",
	);
	for (const args of [
		["--queue", "[unknown]"],
		["--queue", "[offline-recovery,offline-recovery]"],
		["--queue", "[]", "--queue", "[]"],
		["--queue"],
		["--budget", "-1"],
		["--queue", "[]", "--budget", "1.5"],
		["--budget", "9007199254740992"],
	])
		assert.equal(shift(false, ...args), "Invalid offline shift options");
	assert.deepEqual(await readdir(root), []);
	assert.match(
		invoke(
			false,
			"shift",
			"--live",
			"--target",
			join(cwd, "absent"),
			"--tirion",
			process.execPath,
		),
		/Live probe failed/,
	);
	const failedId = invoke(true, "runs");
	const failedPath = join(root, `morning-${failedId}`, "morning.json");
	const failedBytes = await readFile(failedPath, "utf8");
	const failed = JSON.parse(failedBytes).evidence;
	assert.equal(failed.reason, "checkout");
	assert.equal(failed.status, "failed");
	assert.ok(failed.end && failed.end >= failed.start);
	invoke(true, "report", "--run-id", failedId);
	assert.equal(await readFile(failedPath, "utf8"), failedBytes);
	const terminalFile = join(root, `probe-${failedId}`, "invocation.json");
	const { terminal } = JSON.parse(await readFile(terminalFile, "utf8"));
	terminal.checkpointDigest = digest({ unrelated: true });
	await writeFile(
		terminalFile,
		JSON.stringify({ terminal, checksum: digest(terminal) }),
	);
	assert.equal(
		invoke(false, "report", "--run-id", failedId),
		"Invalid live evidence",
	);
	assert.equal(await readFile(failedPath, "utf8"), failedBytes);
	const paused = shift(true, "--queue", "[offline-recovery]", "--budget", "1");
	assert.match(paused, /budget exhausted/);
	assert.deepEqual(paused.match(/Offline fixture call: \w+/g), [
		"Offline fixture call: boundary",
	]);
	const pausedId = /Run ID: (\S+)/.exec(paused)?.[1];
	assert.ok(pausedId);
	const edition = async (id: string) =>
		JSON.parse(
			await readFile(join(root, `morning-${id}`, "morning.json"), "utf8"),
		);
	const pausedEdition = await edition(pausedId);
	assert.equal(pausedEdition.evidence.status, "partial");
	assert.equal(pausedEdition.evidence.reason, "budget paused");
	assert.equal(pausedEdition.evidence.end, null);
	invoke(true, "report", "--run-id", pausedId);
	assert.deepEqual(await edition(pausedId), pausedEdition);
	assert.deepEqual(pausedEdition.unresolved, ["decision", "draft"]);
	const saved = JSON.parse(invoke(true, "verify", "--run-id", pausedId));
	assert.deepEqual(saved.completedIds, ["signal", "boundary"]);
	assert.equal(saved.next, "decision");
	const resumed = invoke(true, "resume", "--run-id", pausedId);
	assert.equal((await edition(pausedId)).evidence.status, "successful");
	assert.deepEqual(resumed.match(/Offline fixture call: \w+/g), [
		"Offline fixture call: decision",
	]);
	for (const finished of [false, true]) {
		const output = finished
			? invoke(true, "shift", "--offline")
			: invoke(true, "recovery");
		const id = /Run ID: (\S+)/.exec(output)?.[1];
		assert.ok(id);
		const args = ["--run-id", id];
		const expected = {
			id,
			mode: "offline",
			phase: finished ? "finished" : "after_superstep",
			completedCount: finished ? 4 : 2,
			completedIds: finished
				? ["signal", "boundary", "decision", "draft"]
				: ["signal", "boundary"],
			next: finished ? null : "decision",
			proof: "pending",
			pr: "pending",
		};
		for (const name of ["status", "verify", "report"])
			assert.deepEqual(JSON.parse(invoke(true, name, ...args)), expected);
		const artifact = join(root, `${id}.report.json`);
		const bytes = await readFile(artifact, "utf8");
		assert.deepEqual(JSON.parse(bytes), expected);
		await rm(artifact);
		await writeFile(`${artifact}.abandoned.tmp`, "unfinished");
		invoke(true, "report", ...args);
		assert.equal(await readFile(artifact, "utf8"), bytes);
		assert.ok(invoke(true, "runs").split(/\r?\n/).includes(id));
		const file = join(root, `${id}.json`);
		const envelope = JSON.parse(await readFile(file, "utf8"));
		envelope.record.checkpoint.completedNodeIds[0] = "untrusted";
		for (const repairChecksum of [false, true]) {
			if (repairChecksum) envelope.checksum = digest(envelope.record);
			await writeFile(file, JSON.stringify(envelope));
			assert.equal(
				invoke(false, "verify", ...args),
				"Invalid local checkpoint",
			);
		}
	}
	const live = "workflow_run_00000000-0000-4000-8000-000000000000";
	const dir = join(root, `probe-${live}`);
	await mkdir(dir);
	for (const kind of ["handoff", "proposal"]) {
		await writeFile(join(dir, `${kind}.json`), "not proof");
		await utimes(dir, 2000000000, 2000000000);
		assert.equal(invoke(true, "runs").split(/\r?\n/)[0], live);
		assert.equal(
			invoke(true, "status"),
			`${live} live local ${kind}. Comparison not verified. PR readiness withheld.`,
		);
	}
});

test("judge isolates child temp variables and cleans up after child failure", async (t) => {
	const root = await realpath(await mkdtemp(join(tmpdir(), "judge-test-")));
	t.after(() => rm(root, { recursive: true, force: true }));
	const preload = join(root, "inspect.cjs");
	await writeFile(
		preload,
		`
const cp = require('node:child_process');
const fs = require('node:fs');
cp.spawnSync = (_exe, _args, {env}) => {
  fs.writeFileSync('observed.json', JSON.stringify(env));
  fs.writeFileSync(require('node:path').join(env.TEMP, 'child-file'), 'fixture');
  return {status: 1};
};
require('node:module').syncBuiltinESMExports();
`,
	);
	const paths = new Set<string>();
	for (let i = 0; i < 2; i++) {
		const r = spawnSync(
			process.execPath,
			["--require", preload, cli, "judge"],
			{
				cwd: root,
				env: {
					PATH: process.env.PATH,
					SystemRoot: process.env.SystemRoot,
					TEMP: root,
					TMP: root,
					TMPDIR: root,
					FIXTURE_MARKER: "excluded",
				},
				encoding: "utf8",
			},
		);
		assert.ifError(r.error);
		assert.equal(r.status, 1);
		assert.match(r.stderr, /Local recovery check failed/);
		const env = JSON.parse(await readFile(join(root, "observed.json"), "utf8"));
		assert.equal(env.FIXTURE_MARKER, undefined);
		assert.equal(env.TEMP, env.TMP);
		assert.equal(env.TEMP, env.TMPDIR);
		assert.equal(dirname(env.TEMP), root);
		paths.add(env.TEMP);
		assert.deepEqual((await readdir(root)).sort(), [
			"inspect.cjs",
			"observed.json",
		]);
	}
	assert.equal(paths.size, 2);
});

test("a new process resumes the saved boundary without calling its agent again", async (t) => {
	const cwd = await mkdtemp(join(tmpdir(), "first-light-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));
	const run = (...args: string[]) => {
		const result = spawnSync(process.execPath, [cli, ...args], {
			cwd,
			encoding: "utf8",
			timeout: 60000,
		});
		if (result.error) throw result.error;
		const diagnostic = `${args.join(" ")}: status=${result.status} signal=${result.signal}\nstdout: ${result.stdout}\nstderr: ${result.stderr}`;
		return { ...result, diagnostic };
	};
	const first = run("recovery");
	assert.equal(first.status, 0, first.diagnostic);
	assert.deepEqual(first.stdout.match(/Offline fixture call: \w+/g), [
		"Offline fixture call: boundary",
	]);
	const id = /Run ID: (\S+)/.exec(first.stdout)?.[1];
	assert.ok(id, first.diagnostic);
	const file = join(cwd, ".first-light", `${id}.json`);
	const original = await readFile(file, "utf8");
	const resume = (key = id) => run("resume", "--run-id", key);
	const reject = (reason: RegExp, key = id) => {
		const result = resume(key);
		assert.equal(result.status, 1, result.diagnostic);
		assert.match(result.stderr.trim(), reason, result.diagnostic);
		assert.doesNotMatch(result.stdout, /Offline fixture call:/);
	};
	reject(/^Invalid run ID$/, "../outside");
	reject(/ENOENT/, "workflow_run_00000000-0000-4000-8000-000000000000");
	await writeFile(file, "not checkpoint JSON");
	reject(/^Invalid checkpoint JSON$/);
	const damaged = JSON.parse(original);
	damaged.record.checkpoint.nextNodeIds = ["boundary"];
	await writeFile(file, JSON.stringify(damaged));
	reject(/^Checkpoint checksum mismatch$/);
	for (const field of ["id", "graph", "input"]) {
		const envelope = JSON.parse(original);
		envelope.record[field] += "-changed";
		envelope.checksum = digest(envelope.record);
		await writeFile(file, JSON.stringify(envelope));
		reject(/^Checkpoint identity mismatch$/);
	}
	await writeFile(file, original);
	const second = resume();
	assert.equal(second.status, 0, second.diagnostic);
	assert.deepEqual(second.stdout.match(/Offline fixture call: \w+/g), [
		"Offline fixture call: decision",
	]);
	assert.match(second.stdout, /Offline draft: check the empty-list contract/);
	const finished = JSON.parse(await readFile(file, "utf8"));
	assert.equal(finished.record.id, id);
	assert.equal(finished.record.checkpoint.phase, "finished");
	reject(/^Not a resumable recovery checkpoint$/);
	assert.ok(
		!(await readdir(join(cwd, ".first-light"))).includes(`${id}.json.lock`),
	);
});

test("concurrent offline resume rejects the second decision worker", async (t) => {
	const cwd = await mkdtemp(join(tmpdir(), "first-light-contention-"));
	t.after(() => rm(cwd, { recursive: true, force: true }));
	const run = (...args: string[]) =>
		spawnSync(process.execPath, [cli, ...args], {
			cwd,
			encoding: "utf8",
			timeout: 60000,
		});
	const paused = run("recovery");
	assert.ifError(paused.error);
	assert.equal(paused.status, 0, paused.stderr);
	const id = /Run ID: (\S+)/.exec(paused.stdout)?.[1];
	assert.ok(id);
	const args = ["resume", "--run-id", id];
	const preload = join(cwd, "hold.cjs");
	await writeFile(
		preload,
		`
const fs = require('node:fs/promises');
const rename = fs.rename;
let held = false;
fs.rename = async (src, dst) => {
  if (!held && dst === '.first-light/' + process.argv.at(-1) + '.json') {
    held = true;
    const release = new Promise(resolve => process.once('message', resolve));
    process.send('held');
    await release;
    process.disconnect();
  }
  return rename(src, dst);
};
require('node:module').syncBuiltinESMExports();
`,
	);
	const first = fork(cli, args, {
		cwd,
		execArgv: ["--require", preload],
		silent: true,
		timeout: 120000,
	});
	let stdout = "";
	first.stdout?.on("data", (chunk) => {
		stdout += chunk;
	});
	const closed = once(first, "close");
	try {
		assert.deepEqual(
			await Promise.race([once(first, "message").then(([msg]) => msg), closed]),
			"held",
		);
		const other = run(...args);
		assert.ifError(other.error);
		assert.equal(other.status, 1);
		assert.equal(other.stderr.trim(), "Resume lock already exists");
		assert.doesNotMatch(other.stdout, /Offline fixture call:/);
		first.send("release");
		assert.deepEqual(await closed, [0, null]);
	} finally {
		if (first.exitCode === null && first.signalCode === null) first.kill();
		await closed;
	}
	assert.deepEqual(stdout.match(/Offline fixture call: \w+/g), [
		"Offline fixture call: decision",
	]);
	const verified = run("verify", "--run-id", id);
	assert.ifError(verified.error);
	assert.equal(verified.status, 0, verified.stderr);
	assert.deepEqual(JSON.parse(verified.stdout).completedIds, [
		"signal",
		"boundary",
		"decision",
		"draft",
	]);
	assert.ok(
		!(await readdir(join(cwd, ".first-light"))).includes(`${id}.json.lock`),
	);
});
