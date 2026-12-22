import { createHash, randomUUID } from "node:crypto";
import {
	lstat,
	mkdir,
	open,
	rename,
	rm,
	rmdir,
	writeFile,
} from "node:fs/promises";
import type { AgentWorkflowCheckpoint } from "@future-agi/omega-core";
import type { Signal } from "./workflow.ts";

export const digest = (value: unknown) =>
	createHash("sha256").update(JSON.stringify(value)).digest("hex");

export async function writeCheckpoint(file: string, value: unknown) {
	const tmp = `${file}.${randomUUID()}.tmp`;
	try {
		await writeFile(tmp, JSON.stringify(value), { flag: "wx", mode: 0o600 });
		await rename(tmp, file);
	} finally {
		await rm(tmp, { force: true });
	}
}
export const runIdPattern =
	/^workflow_run_[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
function path(id: string) {
	if (!runIdPattern.test(id)) throw Error("Invalid run ID");
	return `.first-light/${id}.json`;
}

export async function acquireResume(id: string) {
	const lock = `${path(id)}.lock`;
	try {
		if (!(await lstat(".first-light")).isDirectory()) throw Error();
		await mkdir(lock, { mode: 0o700 });
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		if (code === "ENOENT") throw Error("ENOENT: checkpoint not found");
		if (code === "EEXIST") throw Error("Resume lock already exists");
		throw Error("Resume lock unavailable");
	}
	return async () => {
		try {
			await rmdir(lock);
		} catch {
			throw Error("Cannot release resume lock");
		}
	};
}

async function readLocal(file: string) {
	try {
		const info = await lstat(file);
		if (!info.isFile() || info.size > 262144) throw Error();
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
			return bytes.toString("utf8", 0, used);
		} finally {
			await handle.close();
		}
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT")
			throw Error("ENOENT: checkpoint not found");
		throw Error("Invalid local checkpoint");
	}
}

export async function save(
	id: string,
	graph: string,
	input: Signal,
	checkpoint: AgentWorkflowCheckpoint,
	budgetPaused = false,
) {
	const file = path(id);
	if (digest(checkpoint.state.input) !== digest(input))
		throw Error("Checkpoint input mismatch");
	const record = {
		id,
		graph,
		input: digest(input),
		checkpoint,
		...(budgetPaused && { reason: "budget paused" }),
	};
	try {
		await mkdir(".first-light", { recursive: true });
		await writeCheckpoint(file, { record, checksum: digest(record) });
	} catch {
		throw Error("Cannot write recovery checkpoint");
	}
}

function checked(text: string, id: string, graph: string, input: Signal) {
	const { record, checksum } = parseCheckpoint(text);
	if (checksum !== digest(record)) throw Error("Checkpoint checksum mismatch");
	if (
		record.id !== id ||
		record.graph !== graph ||
		record.input !== digest(input)
	)
		throw Error("Checkpoint identity mismatch");
	return record;
}

export function inspect(
	text: string,
	id: string,
	graph: string,
	input: Signal,
) {
	return inspected(text, id, graph, input).summary;
}

export function inspected(
	text: string,
	id: string,
	graph: string,
	input: Signal,
) {
	const record = checked(text, id, graph, input);
	const cp = record.checkpoint as AgentWorkflowCheckpoint;
	const nodes = ["signal", "boundary", "decision", "draft"];
	const outputs = cp.state.nodes;
	const steps = cp.state.steps;
	if (
		!outputs ||
		typeof outputs !== "object" ||
		Array.isArray(outputs) ||
		!Array.isArray(steps)
	)
		throw Error("Invalid checkpoint state");
	const n = cp.completedNodeIds.length;
	const finished = cp.phase === "finished";
	if (
		!(finished ? n === 4 : cp.phase === "after_superstep" && n > 0 && n < 4) ||
		digest(cp.completedNodeIds) !== digest(nodes.slice(0, n)) ||
		digest(cp.nextNodeIds) !== digest(nodes.slice(n, n + 1)) ||
		digest(cp.state.input) !== digest(input) ||
		digest(outputs.signal) !== digest(input) ||
		steps.length !== n ||
		!steps.every(
			(step, i) =>
				step &&
				typeof step === "object" &&
				!Array.isArray(step) &&
				typeof step.nodeId === "string" &&
				step.nodeId === nodes[i] &&
				step.status === "succeeded" &&
				digest(step.output) === digest(outputs[step.nodeId]),
		) ||
		(finished && typeof outputs.draft !== "string")
	)
		throw Error("Invalid checkpoint shape");
	if (
		Object.keys(outputs).length !== n ||
		!nodes.slice(0, n).every((node) => Object.hasOwn(outputs, node))
	)
		throw Error("Invalid checkpoint outputs");
	for (const node of ["boundary", "decision"] as const) {
		if (!Object.hasOwn(outputs, node)) continue;
		const value = outputs[node];
		if (
			!value ||
			typeof value !== "object" ||
			!("content" in value) ||
			typeof value.content !== "string"
		)
			throw Error("Invalid agent output");
	}
	const reason =
		record.reason === "budget paused" && !finished && n === 2
			? ("budget paused" as const)
			: undefined;
	return {
		checkpoint: cp,
		reason,
		summary: {
			id,
			mode: "offline",
			phase: finished ? "finished" : "after_superstep",
			completedCount: n,
			completedIds: nodes.slice(0, n),
			next: nodes[n] ?? null,
			proof: "pending",
			pr: "pending",
		},
	};
}

export async function load(id: string, graph: string, input: Signal) {
	const cp = checked(await readLocal(path(id)), id, graph, input)
		.checkpoint as AgentWorkflowCheckpoint;
	if (
		cp.phase !== "after_superstep" ||
		!cp.nextNodeIds.length ||
		!cp.state.input ||
		digest(cp.state.input) !== digest(input)
	)
		throw Error("Not a resumable recovery checkpoint");
	return { ...cp, state: { ...cp.state, input: cp.state.input } };
}

function parseCheckpoint(text: string) {
	try {
		return JSON.parse(text);
	} catch {
		throw Error("Invalid checkpoint JSON");
	}
}
