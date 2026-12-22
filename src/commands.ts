import { spawnSync } from "node:child_process";
import { lstat, open, opendir } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { offline, signal } from "../test/fixture.ts";
import {
	digest,
	inspected,
	runIdPattern,
	writeCheckpoint,
} from "./checkpoint.ts";
import { bounded, draft } from "./candidate-evidence.ts";
import { allowedMain, candidate, candidateHead } from "./candidate.ts";
import { object } from "./compare.ts";
import { analysis, file, requireValid as check } from "./signal.ts";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import {
	type ProbeObserver,
	probe,
	validateReplacement,
	validateTest,
} from "./live.ts";
import { recoveryWorkflow } from "./workflow.ts";

import { failureReason } from "./morning.ts";
import { checkpointEdition } from "./morning-cli.ts";
const root = ".first-light";
function missing(error: unknown) {
	return error instanceof Error && "code" in error && error.code === "ENOENT";
}
async function directory() {
	try {
		if ((await lstat(root)).isDirectory()) return true;
	} catch (error) {
		if (missing(error)) return false;
	}
	throw Error("Run directory unavailable");
}
async function recent() {
	const rows: { id: string; time: number }[] = [];
	if (await directory()) {
		try {
			let count = 0;
			for await (const entry of await opendir(root)) {
				if (++count > 4096) throw Error();
				const live = entry.isDirectory() && entry.name.startsWith("probe-");
				const id = live ? entry.name.slice(6) : entry.name.slice(0, -5);
				if (
					(!live && !(entry.isFile() && entry.name.endsWith(".json"))) ||
					!runIdPattern.test(id)
				)
					continue;
				try {
					rows.push({
						id,
						time: (await lstat(`${root}/${entry.name}`)).mtimeMs,
					});
				} catch (error) {
					if (!missing(error)) throw error;
				}
			}
		} catch {
			throw Error("Cannot list local runs");
		}
	}
	return rows
		.sort((a, b) => b.time - a.time || a.id.localeCompare(b.id))
		.slice(0, 20);
}
async function state(id: string) {
	if (!runIdPattern.test(id)) throw Error("Invalid run ID");
	if (!(await directory())) throw Error("Checkpoint not found");
	try {
		const file = `${root}/${id}.json`;
		const info = await lstat(file);
		if (!info.isFile() || info.size > 262144) throw Error();
		const { workflow, agents } = recoveryWorkflow(offline, () => {});
		const handle = await open(file, "r");
		try {
			const bytes = Buffer.alloc(info.size + 1);
			let used = 0;
			while (used < bytes.length) {
				const { bytesRead } = await handle.read(
					bytes,
					used,
					bytes.length - used,
					used,
				);
				if (!bytesRead) break;
				used += bytesRead;
			}
			if (used !== info.size) throw Error();
			return inspected(
				bytes.toString("utf8", 0, used),
				id,
				digest({ workflow, agents }),
				signal,
			);
		} finally {
			await handle.close();
		}
	} catch (error) {
		throw Error(
			missing(error) ? "Checkpoint not found" : "Invalid local checkpoint",
		);
	}
}
async function localLive(id: string) {
	if (!runIdPattern.test(id)) throw Error("Invalid run ID");
	if (!(await directory())) return;
	const dir = `${root}/probe-${id}`;
	try {
		if (!(await lstat(dir)).isDirectory()) throw Error();
		for (const kind of ["proposal", "handoff"]) {
			try {
				if (!(await lstat(`${dir}/${kind}.json`)).isFile()) throw Error();
				return kind;
			} catch (error) {
				if (!missing(error)) throw error;
			}
		}
		return "incomplete probe";
	} catch (error) {
		if (!missing(error)) throw Error("Live run unavailable");
	}
}
async function liveSummary(
	id: string,
	kind: string,
	status: boolean,
	edition = false,
) {
	const dir = `${root}/probe-${id}`;
	let published = false;
	try {
		await lstat(`${dir}/publication-intent.json`);
		published = true;
	} catch (e) {
		if (!missing(e)) throw e;
	}
	if (published) {
		const d = await draft(id);
		let result = "Candidate proof pending.";
		try {
			const v = object(
					JSON.parse(
						(await bounded(`${dir}/candidate-verdict.json`, 4096)).toString(),
					),
				),
				r = object(v.record);
			check(
				v.checksum === digest(r) &&
					r.binding === d.binding &&
					r.pr === d.pr &&
					r.journalHead === d.head &&
					r.head === candidateHead &&
					r.gate === "OK" &&
					typeof r.base === "string" &&
					/^[a-f0-9]{40}$/.test(r.base),
			);
			const liveMain = Object.hasOwn(r, "liveMain") ? r.liveMain : r.base;
			check(allowedMain(liveMain));
			result = `Saved candidate PR gate OK for ${r.head} at scanner base ${r.base}. Observed main ${liveMain}. Not a main CI result. Remote freshness not checked.`;
		} catch (e) {
			if (!missing(e)) throw e;
		}
		if (edition) await regenerateLive(id, kind);
		return `${id} draft PR ${d.pr} completed=3 head=${d.head}. ${result} Readiness withheld.`;
	}
	if (edition && kind === "incomplete probe") {
		const n = await regenerateLive(id, kind);
		return n
			? `${id} live local checkpoint ${n}. Comparison not verified. PR readiness withheld.`
			: `${id} live local incomplete probe. Comparison not verified. PR readiness withheld.`;
	}
	if (kind === "incomplete probe") {
		let seq = 0,
			count = 0;
		for await (const entry of await opendir(dir)) {
			check(++count <= 4096);
			const match = /^checkpoint-([1-9]\d{0,3})\.json$/.exec(entry.name);
			if (match) seq = Math.max(seq, Number(match[1]));
		}
		if (seq) {
			const { checksum, ...record } = object(
				JSON.parse(
					(
						await bounded(`${dir}/checkpoint-${seq}.json`, 16 * 1024 * 1024)
					).toString(),
				),
			);
			check(
				checksum === digest(record) &&
					record.originalId === id &&
					record.sequence === seq,
			);
			return `${id} live local checkpoint ${seq}. Comparison not verified. PR readiness withheld.`;
		}
	}
	let proposal: { test: string; replacement: string } | undefined;
	if (!status) {
		check(kind === "proposal" || kind === "handoff");
		const v = object(
			JSON.parse(
				(
					await bounded(
						`${dir}/${kind}.json`,
						kind === "proposal" ? 16000 : 16 * 1024 * 1024,
					)
				).toString(),
			),
		);
		if (kind === "proposal") {
			check(
				v.runId === id &&
					typeof v.targetSha === "string" &&
					v.location === file &&
					v.gate === "OK" &&
					v.decision === "withheld pending proof" &&
					typeof v.test === "string" &&
					typeof v.replacement === "string",
			);
			analysis({ analyses: [v.analysis] }, v.targetSha);
			validateTest(v.test);
			validateReplacement("  if (minimum >= maximum) {", v.replacement);
			proposal = { test: v.test, replacement: v.replacement };
		} else {
			const r = object(v.record),
				c = object(r.checkpoint);
			check(
				v.checksum === digest(r) &&
					r.runId === id &&
					typeof r.test === "string" &&
					c.phase === "after_superstep" &&
					digest(c.nextNodeIds) === digest(["guard"]) &&
					Array.isArray(c.completedNodeIds) &&
					c.completedNodeIds.includes("author"),
			);
			validateTest(r.test);
			if (edition) await regenerateLive(id, kind, { handoff: c });
		}
	}
	if (edition && proposal) await regenerateLive(id, kind, { proposal });
	return `${id} live local ${kind}. Comparison not verified. PR readiness withheld.`;
}
async function regenerateLive(
	id: string,
	kind: string,
	{
		handoff,
		proposal,
	}: {
		handoff?: unknown;
		proposal?: { test: string; replacement: string };
	} = {},
) {
	const dir = `${root}/probe-${id}`;
	let seq = 0,
		count = 0,
		cp: unknown,
		completedProposal = false,
		record = `${dir}/${kind === "proposal" ? "proposal" : "invocation"}.json`;
	for await (const entry of await opendir(dir)) {
		check(++count <= 4096);
		const m = /^checkpoint-([1-9]\d{0,3})\.json$/.exec(entry.name);
		if (m) seq = Math.max(seq, Number(m[1]));
	}
	if (seq) {
		const path = `${dir}/checkpoint-${seq}.json`;
		const { checksum, ...v } = object(
			JSON.parse((await bounded(path, 16 * 1024 * 1024)).toString()),
		);
		if (checksum !== undefined) {
			check(
				checksum === digest(v) &&
					v.sequence === seq &&
					v.originalId === id &&
					typeof v.runId === "string" &&
					runIdPattern.test(v.runId) &&
					(v.runId === id ? v.resumedFrom === undefined : v.resumedFrom === id),
			);
			cp = v.checkpoint;
			record = path;
			if (proposal) {
				check(
					v.test === proposal.test && v.replacement === proposal.replacement,
				);
				// Older recovery ran the proposal write directly from a saved guard.
				completedProposal = object(cp).phase === "after_superstep";
			}
		} else if (handoff) {
			check(v.runId === id && digest(v.checkpoint) === digest(handoff));
			cp = handoff;
			record = `${dir}/handoff.json`;
		} else {
			check(
				kind === "proposal" &&
					typeof v.runId === "string" &&
					runIdPattern.test(v.runId),
			);
			// An unbound legacy checkpoint is not evidence. Use the validated handoff only.
			try {
				const h = object(
					JSON.parse(
						(await bounded(`${dir}/handoff.json`, 16 * 1024 * 1024)).toString(),
					),
				);
				const r = object(h.record),
					c = object(r.checkpoint);
				check(
					h.checksum === digest(r) &&
						r.runId === id &&
						typeof r.test === "string" &&
						c.phase === "after_superstep" &&
						digest(c.nextNodeIds) === digest(["guard"]),
				);
				validateTest(r.test);
				cp = c;
				record = `${dir}/handoff.json`;
			} catch (e) {
				if (!missing(e)) throw e;
			}
		}
	}
	if (kind !== "proposal") {
		try {
			const v = object(
				JSON.parse((await bounded(`${dir}/invocation.json`, 4096)).toString()),
			);
			const t = object(v.terminal);
			check(
				v.checksum === digest(t) &&
					t.id === id &&
					t.status === "failed" &&
					t.reason === failureReason(t.reason) &&
					(t.failedAt === undefined || typeof t.failedAt === "string") &&
					typeof t.invoked === "string",
			);
			if (t.seq === seq) {
				check(
					t.checkpointDigest === undefined ||
						t.checkpointDigest === (cp === undefined ? null : digest(cp)),
				);
				await checkpointEdition(id, cp, true, {
					record,
					status: "failed",
					reason: failureReason(t.reason),
					invoked: t.invoked,
					failedAt: t.failedAt,
				});
				return seq;
			}
		} catch (e) {
			if (!missing(e)) throw e;
		}
	}
	if (!seq && handoff) {
		cp = handoff;
		record = `${dir}/handoff.json`;
	}
	check(seq || handoff || kind === "proposal");
	await checkpointEdition(id, cp, true, {
		record,
		...(kind === "proposal" ? {} : { status: "partial" as const }),
		completedProposal,
	});
	return seq;
}
export async function offlineEdition(id: string) {
	const { checkpoint, reason } = await state(id);
	await checkpointEdition(id, checkpoint, false, { reason });
}
export function offlineShift(args: string[]) {
	if (args[0] !== "shift" || args[1] !== "--offline") return;
	const invalid = () => Error("Invalid offline shift options");
	if (args.length > 6 || args.length % 2) throw invalid();
	let queue: string[] | undefined;
	let budget: number | undefined;
	for (let i = 2; i < args.length; i += 2) {
		const value = args[i + 1];
		if (args[i] === "--queue" && queue === undefined) {
			if (value === "[]") queue = [];
			else if (value === "[offline-recovery]") queue = ["offline-recovery"];
			else throw invalid();
		} else if (args[i] === "--budget" && budget === undefined) {
			if (!value || value.length > 16 || /[^0-9]/.test(value)) throw invalid();
			budget = Number(value);
			if (!Number.isSafeInteger(budget)) throw invalid();
		} else throw invalid();
	}
	return { queue: queue ?? ["offline-recovery"], budget: budget ?? 2 };
}

async function editionProbe(args: string[]) {
	const invoked = new Date().toISOString();
	let id: string | undefined,
		cp: unknown,
		seq = 0,
		acquiring = false;
	const observe: ProbeObserver = (original, n, checkpoint) => {
		id = original;
		seq = n;
		cp = checkpoint;
	};
	let phase: string | undefined;
	const stopped = async () => {
		if (!id) return;
		const terminal = {
			id,
			seq,
			checkpointDigest: cp === undefined ? null : digest(cp),
			invoked,
			failedAt: new Date().toISOString(),
			status: "failed" as const,
			reason: failureReason(phase),
		};
		try {
			await writeCheckpoint(`${root}/probe-${id}/invocation.json`, {
				terminal,
				checksum: digest(terminal),
			});
			await checkpointEdition(id, cp, true, {
				...terminal,
				record: `${root}/probe-${id}/${seq ? `checkpoint-${seq}` : "invocation"}.json`,
			});
		} catch {
			throw Error("Cannot generate morning edition");
		}
	};
	let output: string;
	try {
		output = await probe(
			args,
			(name) => {
				acquiring = true;
				phase = name;
			},
			root,
			observe,
			stopped,
		);
	} catch (error) {
		if (
			error instanceof Error &&
			error.message === "Cannot generate morning edition"
		)
			throw error;
		if (!id && acquiring && !args.includes("--resume")) {
			await mkdir(root, { recursive: true });
			check((await realpath(root)) === resolve(root));
			id = `workflow_run_${randomUUID()}`;
			await mkdir(`${root}/probe-${id}`, { mode: 0o700 });
			await stopped();
		}
		throw Error("Live probe failed");
	}
	check(id);
	await checkpointEdition(id, cp, true, {
		record: `${root}/probe-${id}/checkpoint-${seq}.json`,
	});
	return output;
}
export async function command([name, ...args]: string[]) {
	if (name === "resume" && args.includes("--live")) {
		const [flag, id, mode, ...options] = args;
		if (
			flag !== "--run-id" ||
			!id ||
			!runIdPattern.test(id) ||
			mode !== "--live" ||
			options.length !== 4
		)
			throw Error("Invalid live resume options");
		try {
			console.log(await editionProbe([...options, "--resume", id]));
		} catch (error) {
			if (
				error instanceof Error &&
				error.message === "Cannot generate morning edition"
			)
				throw error;
			throw Error("Live resume failed");
		}
		return true;
	}
	if (name === "shift") {
		const [mode, targetFlag, target, exeFlag, exe] = args;
		if (
			args.length !== 5 ||
			mode !== "--live" ||
			targetFlag !== "--target" ||
			!target ||
			exeFlag !== "--tirion" ||
			!exe ||
			!isAbsolute(exe)
		)
			throw Error(
				"Use shift --offline or shift --live --target PATH --tirion ABSOLUTE_EXE",
			);
		console.log(await editionProbe(args.slice(1)));
		console.log("Hosted comparison pending. PR readiness withheld.");
	} else if (name === "verify" || name === "status" || name === "report") {
		let id = args[1];
		if (name === "status" && !args.length) {
			id = (await recent())[0]?.id;
			if (!id) {
				console.log("No local runs");
				return true;
			}
		} else if (
			name === "verify" &&
			args.length > 2 &&
			args[0] === "--run-id" &&
			id
		) {
			console.log(await candidate(id, args.slice(2)));
			return true;
		} else if (args.length !== 2 || args[0] !== "--run-id" || !id)
			throw Error(`Use ${name} --run-id ID`);
		const live = await localLive(id);
		if (live) {
			try {
				console.log(
					await liveSummary(id, live, name === "status", name === "report"),
				);
			} catch {
				throw Error("Invalid live evidence");
			}
		} else {
			const { summary, checkpoint, reason } = await state(id);
			if (name === "report") {
				try {
					await checkpointEdition(id, checkpoint, false, { reason });
					await writeCheckpoint(`${root}/${id}.report.json`, summary);
				} catch {
					throw Error("Cannot write recovery report");
				}
			}
			console.log(JSON.stringify(summary));
		}
	} else if (name === "doctor" || name === "runs" || name === "judge") {
		if (args.length) throw Error(`Use ${name} without arguments`);
		if (name === "runs")
			console.log(
				(await recent()).map((row) => row.id).join("\n") || "No local runs",
			);
		if (name === "doctor") {
			if (process.versions.node !== "24.16.0")
				throw Error("Expected Node 24.16.0");
			console.log("Node 24.16.0 and local Omega core loaded");
		}
		if (name === "judge") {
			const file = fileURLToPath(
				new URL("../test/workflow.test.ts", import.meta.url),
			);
			const temp = await mkdtemp(
				resolve(await realpath(tmpdir()), "first-light-judge-"),
			);
			let result: import("node:child_process").SpawnSyncReturns<Buffer>;
			try {
				result = spawnSync(
					process.execPath,
					[
						"--test",
						"--test-reporter=tap",
						"--test-name-pattern=^(a new process resumes the saved boundary without calling its agent again|concurrent offline resume rejects the second decision worker)$",
						file,
					],
					{
						timeout: 180000,
						env: {
							PATH: process.env.PATH,
							SystemRoot: process.env.SystemRoot,
							TEMP: temp,
							TMP: temp,
							TMPDIR: temp,
						},
					},
				);
			} finally {
				await rm(temp, { recursive: true, force: true });
			}
			if (
				result.error ||
				result.status !== 0 ||
				!/^ok \d+ - a new process resumes the saved boundary without calling its agent again\r?$/m.test(
					result.stdout.toString(),
				) ||
				!/^ok \d+ - concurrent offline resume rejects the second decision worker\r?$/m.test(
					result.stdout.toString(),
				) ||
				!/^# pass 2\r?$/m.test(result.stdout.toString())
			)
				throw Error("Local recovery check failed");
			console.log("Fresh-process recovery check passed locally");
		}
	} else return false;
	return true;
}
