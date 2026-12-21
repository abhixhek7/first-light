import { constants } from "node:fs";
import { rename, open, realpath } from "node:fs/promises";
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";
import { base, branchFor, entry, github, repo } from "./github.ts";
import { hash } from "./compare.ts";
import { acquire, requireValid as check } from "./signal.ts";

async function bounded(path: string, max: number) {
	check((await realpath(path)) === resolve(path));
	const f = await open(
		path,
		constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
	);
	try {
		const s = await f.stat();
		check(s.isFile() && s.nlink === 1 && s.size > 0 && s.size <= max);
		const b = Buffer.alloc(s.size + 1);
		let pos = 0;
		while (pos < b.length) {
			const { bytesRead } = await f.read(b, pos, b.length - pos, null);
			if (!bytesRead) break;
			pos += bytesRead;
		}
		check(pos === s.size);
		return b.subarray(0, pos);
	} finally {
		await f.close();
	}
}
let phase = "arguments";
async function main() {
	const args = process.argv.slice(2),
		[, id, , proof, , target] = args,
		checkOnly = args.length === 7 && args[6] === "--check-only";
	check(
		(args.length === 6 || checkOnly) &&
			args[0] === "--run-id" &&
			args[2] === "--proof" &&
			args[4] === "--target" &&
			id &&
			proof &&
			target,
	);
	phase = "setup";
	const branch = branchFor(id),
		dir = resolve(".first-light", `probe-${id}`);
	check((await realpath(dir)) === dir);
	const token = process.env.FIRST_LIGHT_GITHUB_TOKEN;
	delete process.env.FIRST_LIGHT_GITHUB_TOKEN;
	check(token);
	const api = github(token),
		{ bind, evidence, reconcile } = await import("./publication.ts");
	// Machine-local exclusive lock released by the kernel on process death.
	const lock = createServer((socket) => socket.destroy());
	await new Promise<void>((ok, no) => {
		lock.once("error", no);
		lock.listen({ host: "127.0.0.1", port: 49847, exclusive: true }, ok);
	});
	try {
		phase = "archive";
		const zip = await bounded(proof, 65536),
			digest = hash(zip);
		phase = "authentication";
		const run = await api.authenticate(digest);
		phase = "evidence";
		const receipt = evidence(zip);
		phase = "proposal";
		const raw = new TextDecoder("utf-8", {
			fatal: true,
			ignoreBOM: true,
		}).decode(await bounded(join(dir, "proposal.json"), 16000));
		phase = "target-signal";
		const signal = await acquire(target);
		phase = "proof-binding";
		const desired = bind(receipt, run, id, raw, signal),
			remote = api.target(id, signal.spec, desired);
		if (checkOnly) {
			phase = "remote-base";
			await remote.main();
			phase = "remote-branch";
			const head = await remote.head();
			phase = "remote-pull";
			const pr = await remote.pulls(head);
			check(pr === null);
			phase = "remote-branch";
			check(head === null);
			console.log(
				JSON.stringify({ stage: 4, checkOnly: true, result: "ready" }),
			);
			return;
		}
		phase = "journal";
		const intent = JSON.stringify({
				version: 1,
				id,
				repo,
				branch,
				base,
				entry,
				run,
				digest,
				proposal: hash(raw),
				spec: hash(desired),
				analysis: signal.analysis.key,
			}),
			binding = hash(intent);
		const get = async (key: string) => {
			const bytes = await bounded(
				join(dir, `publication-${key}.json`),
				4096,
			).catch((e: NodeJS.ErrnoException) => {
				if (e.code === "ENOENT") return null;
				throw e;
			});
			if (!bytes) return null;
			const record = JSON.parse(bytes.toString("utf8"));
			check(
				typeof record.value === "string" &&
					record.checksum ===
						hash(JSON.stringify([binding, key, record.value])),
			);
			return record.value as string;
		};
		const put = async (key: string, value: string) => {
			const old = await get(key);
			if (old !== null) {
				check(old === value);
				return;
			}
			const temp = join(dir, `publication-${randomUUID()}.tmp`),
				end = join(dir, `publication-${key}.json`),
				f = await open(temp, "wx", 0o600);
			try {
				await f.writeFile(
					JSON.stringify({
						value,
						checksum: hash(JSON.stringify([binding, key, value])),
					}),
				);
				await f.sync();
			} finally {
				await f.close();
			}
			await rename(temp, end);
		};
		await put("intent", intent);
		const previous = (await get("origin")) ?? String(process.pid);
		check(/^[1-9][0-9]{0,10}$/.test(previous));
		await put("origin", previous);
		phase = "reconciliation";
		await reconcile(remote, { get, put }, (completed, pr) =>
			console.log(
				JSON.stringify({
					stage: 4,
					originalProcess: Number(previous),
					currentProcess: process.pid,
					checkpoint: ["intent", "ref", "commit", "draft"][completed],
					completed,
					next: [
						"create ref",
						"commit assertion",
						"open draft",
						"operator verification",
					][completed],
					pr,
				}),
			),
		);
	} finally {
		lock.close();
	}
}
await main().catch(() => {
	console.error(JSON.stringify({ stage: 4, result: "withheld", phase }));
	process.exitCode = 1;
});
