import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { digest } from "../src/checkpoint.ts";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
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
});
