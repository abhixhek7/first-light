import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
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
function path(id: string) {
	if (!/^workflow_run_[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id))
		throw Error("Invalid run ID");
	return `.first-light/${id}.json`;
}

export async function save(
	id: string,
	graph: string,
	input: Signal,
	checkpoint: AgentWorkflowCheckpoint,
) {
	const file = path(id);
	if (digest(checkpoint.state.input) !== digest(input))
		throw Error("Checkpoint input mismatch");
	const record = { id, graph, input: digest(input), checkpoint };
	await mkdir(".first-light", { recursive: true });
	await writeCheckpoint(file, { record, checksum: digest(record) });
}

export async function load(id: string, graph: string, input: Signal) {
	const text = await readFile(path(id), "utf8");
	const { record, checksum } = parseCheckpoint(text);
	if (checksum !== digest(record)) throw Error("Checkpoint checksum mismatch");
	if (
		record.id !== id ||
		record.graph !== graph ||
		record.input !== digest(input)
	)
		throw Error("Checkpoint identity mismatch");
	const cp: AgentWorkflowCheckpoint = record.checkpoint;
	if (
		cp.phase !== "after_superstep" ||
		!cp.nextNodeIds.length ||
		!cp.state.input ||
		digest(cp.state.input) !== record.input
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
