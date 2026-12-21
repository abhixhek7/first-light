import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { inflateRawSync } from "node:zlib";
import { hash, object } from "./compare.ts";
import { base, branchFor, entry, repo } from "./github.ts";
import { requireValid as check } from "./signal.ts";

export async function bounded(path: string, max: number) {
	const absolute = resolve(path);
	const canonical = await realpath(path);
	if (process.platform === "win32") {
		check(canonical.toLowerCase() === absolute.toLowerCase());
		for (let part = absolute; ; part = dirname(part)) {
			check(!(await lstat(part)).isSymbolicLink());
			if (dirname(part) === part) break;
		}
	} else check(canonical === absolute);
	const f = await open(
		absolute,
		constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
	);
	try {
		const s = await f.stat();
		check(s.isFile() && s.nlink === 1 && s.size > 0 && s.size <= max);
		const bytes = Buffer.alloc(s.size + 1);
		let n = 0;
		while (n < bytes.length) {
			const { bytesRead } = await f.read(bytes, n, bytes.length - n, n);
			if (!bytesRead) break;
			n += bytesRead;
		}
		check(n === s.size);
		return bytes.subarray(0, n);
	} finally {
		await f.close();
	}
}
export function journalValue(raw: unknown, binding: string, key: string) {
	const r = object(raw);
	check(
		typeof r.value === "string" &&
			r.checksum === hash(JSON.stringify([binding, key, r.value])),
	);
	return r.value;
}
export async function draft(id: string) {
	check(id === "workflow_run_762b8e25-3765-470a-b785-1d42f016e8b0");
	const dir = `.first-light/probe-${id}`,
		branch = branchFor(id);
	const read = async (key: string) =>
		object(
			JSON.parse(
				(await bounded(`${dir}/publication-${key}.json`, 4096)).toString(),
			),
		);
	const envelope = await read("intent");
	check(typeof envelope.value === "string");
	const binding = hash(envelope.value),
		intent = object(JSON.parse(journalValue(envelope, binding, "intent")));
	check(
		intent.version === 1 &&
			intent.id === id &&
			intent.repo === repo &&
			intent.base === base &&
			intent.branch === branch &&
			intent.entry === entry &&
			intent.run === "50729594138" &&
			intent.digest ===
				"3a748d845b96f7e25416fd98aa9c6926d11a90959f21ddebe29b024c7ee4642a" &&
			intent.analysis === "e49bb0d0-9d84-4345-a249-404e96aba04f" &&
			intent.proposal === hash(await bounded(`${dir}/proposal.json`, 16000)) &&
			typeof intent.spec === "string" &&
			/^[a-f0-9]{64}$/.test(intent.spec),
	);
	const get = async (key: string) =>
		journalValue(await read(key), binding, key);
	for (const key of ["ref", "commit", "draft"])
		check((await get(`attempt-${key}`)) === "issued");
	const head = await get("commit"),
		number = await get("draft");
	check(
		(await get("ref")) === base &&
			head === "ff4965bf931948d1fde33872787b6af41f126893" &&
			number === "1",
	);
	return { binding, branch, head, pr: Number(number), dir, spec: intent.spec };
}
export function receipt(zip: Buffer, digest: unknown) {
	check(digest === `sha256:${hash(zip)}` && zip.length <= 65536);
	const end = zip.length - 22,
		name = Buffer.from("stage4-receipt.json");
	check(
		zip.readUInt32LE(end) === 0x06054b50 &&
			zip.readUInt32LE(end + 4) === 0 &&
			zip.readUInt16LE(end + 8) === 1 &&
			zip.readUInt16LE(end + 10) === 1 &&
			zip.readUInt16LE(end + 20) === 0,
	);
	const c = zip.readUInt32LE(end + 16),
		size = zip.readUInt32LE(c + 20),
		plain = zip.readUInt32LE(c + 24);
	check(
		c + zip.readUInt32LE(end + 12) === end &&
			zip.readUInt32LE(c) === 0x02014b50 &&
			zip.readUInt32LE(c + 42) === 0 &&
			c +
				46 +
				name.length +
				zip.readUInt16LE(c + 30) +
				zip.readUInt16LE(c + 32) ===
				end &&
			zip.readUInt16LE(c + 28) === name.length &&
			zip.subarray(c + 46, c + 46 + name.length).equals(name),
	);
	check(
		zip.readUInt32LE() === 0x04034b50 &&
			zip.readUInt16LE(26) === name.length &&
			zip.subarray(30, 30 + name.length).equals(name),
	);
	const start = 30 + name.length + zip.readUInt16LE(28),
		method = zip.readUInt16LE(8);
	check(
		plain > 0 &&
			plain <= 16384 &&
			start + size <= c &&
			method === zip.readUInt16LE(c + 10) &&
			(method === 0 || method === 8) &&
			!(zip.readUInt16LE(6) & 1),
	);
	const data = zip.subarray(start, start + size),
		bytes =
			method === 8 ? inflateRawSync(data, { maxOutputLength: 16384 }) : data;
	check(bytes.length === plain);
	return object(
		JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
	);
}
