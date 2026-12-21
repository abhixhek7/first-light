import { isDeepStrictEqual } from "node:util";
import { inflateRawSync } from "node:zlib";
import { hash, object, trials } from "./compare.ts";
import { base, branchFor, type github } from "./github.ts";
import { prepare } from "./proof.ts";
import { type acquire, requireValid as check } from "./signal.ts";

// Only call after matching the SHA-256 of the complete archive against GitHub.
export function evidence(zip: Buffer) {
	check(
		zip.length <= 65536 &&
			zip.readUInt32LE() === 0x04034b50 &&
			zip.readUInt16LE(6) % 2 === 0,
	);
	const length = zip.readUInt16LE(26),
		start = 30 + length + zip.readUInt16LE(28);
	check(
		zip.subarray(30, 30 + length).toString() === "proof-evidence.json" &&
			start < zip.length,
	);
	const method = zip.readUInt16LE(8);
	check(method === 8 || method === 0);
	const data =
		method === 8
			? inflateRawSync(zip.subarray(start), { maxOutputLength: 16384 })
			: zip.subarray(start, start + zip.readUInt32LE(18));
	check(data.length <= 16384);
	return object(
		JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data)),
	);
}
export function bind(
	r: Record<string, unknown>,
	run: string,
	id: string,
	raw: string,
	s: Awaited<ReturnType<typeof acquire>>,
) {
	const p = prepare(raw, s);
	branchFor(id);
	check(
		p.runId === id &&
			r.proposalRun === id &&
			r.run === run &&
			r.link ===
				`https://github.com/abhixhek7/first-light/actions/runs/${run}` &&
			r.commit === base &&
			r.gate === "OK" &&
			r.analysis === s.analysis.key &&
			r.analysis === "e49bb0d0-9d84-4345-a249-404e96aba04f" &&
			r.proposalDigest === hash(raw) &&
			r.sourceDigest === hash(p.source) &&
			r.specDigest === hash(p.augmented) &&
			r.yarnDigest ===
				"1fe4e1193cbcd13a48d8f436bb17d3c672b049a5e32a758aab9866a073db1702" &&
			r.decision ===
				"Comparison proven. Review the proposed assertion. PR and readiness withheld.",
	);
	check(
		Array.isArray(r.runs) &&
			r.runs.length === 5 &&
			Array.isArray(r.outcomes) &&
			r.outcomes.length === 5,
	);
	const rows = r.runs.map(object),
		first = rows[0];
	check(first);
	check(
		typeof first.passed === "number" &&
			Number.isSafeInteger(first.passed) &&
			first.passed > 0 &&
			[first.skipped, first.todo].every(
				(n) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0,
			),
	);
	const identities = new Set<unknown>();
	for (const [i, row] of rows.entries()) {
		const delta = Number(i >= 2),
			failed = Number(i === 3);
		check(
			typeof row.assertions === "string" &&
				/^[a-f0-9]{64}$/.test(row.assertions) &&
				isDeepStrictEqual(row, {
					trial: trials[i],
					assertions: row.assertions,
					passed: first.passed + delta - failed,
					failed,
					skipped: first.skipped,
					todo: first.todo,
					delta,
				}) &&
				r.outcomes[i] ===
					`${trials[i]} — ${row.passed} passed, ${failed} failed, ${row.skipped} skipped, ${row.todo} todo`,
		);
		if (i === 1 || i === 4)
			check(row.assertions === rows[i === 1 ? 0 : 2]?.assertions);
		identities.add(row.assertions);
	}
	check(identities.size === 3);
	return p.augmented;
}
type Remote = ReturnType<ReturnType<typeof github>["target"]>;
export type Journal = {
	get: (key: string) => Promise<string | null>;
	put: (key: string, value: string) => Promise<void>;
};
export async function reconcile(
	remote: Remote,
	j: Journal,
	show: (count: number, identity: string) => void,
) {
	for (let step = 0; step < 4; step++) {
		await remote.main();
		const head = await remote.head(),
			pr = await remote.pulls(head);
		const savedHead = await j.get("commit"),
			savedPr = await j.get("draft"),
			savedRef = await j.get("ref");
		check(
			(savedRef === null || (savedRef === base && head)) &&
				(savedHead === null || savedHead === head) &&
				(savedPr === null || (pr && savedPr === String(pr))),
		);
		if (head !== null && head !== base) await remote.verify(head);
		check(!pr || (head && head !== base));
		const count = pr ? 3 : head === null ? 0 : head === base ? 1 : 2;
		// Never adopt an unexplained remote change. A pending write is durable even
		// when the response or its subsequent local receipt is lost.
		for (const [i, key] of ["ref", "commit", "draft"].entries())
			if (count > i) {
				check((await j.get(`attempt-${key}`)) === "issued");
				const value = [base, head, String(pr)][i];
				check(value);
				await j.put(key, value);
			}
		show(count, pr ? String(pr) : "none");
		if (pr) {
			await remote.main();
			check(
				(await remote.head()) === head && (await remote.pulls(head)) === pr,
			);
			return pr;
		}
		const key = ["ref", "commit", "draft"][count];
		check(key);
		check((await j.get(`attempt-${key}`)) === null);
		await j.put(`attempt-${key}`, "issued");
		await remote.main();
		check(
			(await remote.head()) === head && (await remote.pulls(head)) === null,
		);
		if (count === 0) await remote.createRef();
		else if (count === 1) await remote.commit();
		else await remote.draft();
	}
	throw Error("Publication withheld");
}
