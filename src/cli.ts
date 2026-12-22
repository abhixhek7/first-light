import { offline, signal } from "../test/fixture.ts";
import { acquireResume, digest, load, save } from "./checkpoint.ts";
import { command, offlineEdition, offlineShift } from "./commands.ts";
import { recoveryWorkflow } from "./workflow.ts";

async function main(args: string[]) {
	const shift = offlineShift(args);
	if (shift && !shift.queue.length) {
		console.log("Offline queue empty. No run started.");
		return;
	}
	if (shift?.budget === 0) {
		console.log("Offline fixture budget exhausted. No run started.");
		return;
	}
	if (!shift && (await command(args))) return;
	const fresh = shift || (args.length === 1 && args[0] === "recovery");
	if (
		!fresh &&
		!(args.length === 3 && args[0] === "resume" && args[1] === "--run-id")
	)
		throw Error("Use recovery or resume --run-id ID");
	let id = fresh ? undefined : args[2];
	let remaining = shift?.budget ?? 0;
	const drain = new AbortController();
	const { workflow, agents, runner } = recoveryWorkflow(
		shift
			? {
					...offline,
					generate(request) {
						if (!remaining) throw Error("Offline fixture budget exhausted");
						remaining--;
						return offline.generate(request);
					},
				}
			: offline,
		async (event) => {
			if (event.kind !== "workflow.checkpointed") return;
			if (!event.checkpoint) throw Error("Missing Omega checkpoint");
			id ??= event.workflowRunId;
			await save(
				id,
				graph,
				signal,
				event.checkpoint,
				Boolean(
					shift &&
						!remaining &&
						event.checkpoint.nextNodeIds.includes("decision"),
				),
			);
			if (
				fresh &&
				(!shift || !remaining) &&
				event.checkpoint.nextNodeIds.includes("decision")
			)
				drain.abort();
		},
	);
	const graph = digest({ workflow, agents });
	console.log(
		"Offline deterministic recovery fixture. No live model or target scan.",
	);
	if (fresh) {
		const run = await runner.run(workflow, {
			input: signal,
			drain: drain.signal,
		});
		if (shift && !drain.signal.aborted) {
			if (run.status !== "succeeded" || run.id !== id)
				throw Error("Offline shift failed");
			await offlineEdition(run.id);
			console.log(`Finished offline. Run ID: ${id}`);
			return;
		}
		if (!drain.signal.aborted || run.status !== "waiting" || run.id !== id)
			throw Error(`Unexpected recovery outcome: ${run.status}`);
		if (shift) await offlineEdition(run.id);
		if (shift) console.log("Offline fixture budget exhausted.");
		console.log(`Paused after boundary. Run ID: ${id}`);
	} else {
		if (!id) throw Error("Missing run ID");
		const release = await acquireResume(id);
		try {
			const checkpoint = await load(id, graph, signal);
			const run = await runner.resume(
				workflow,
				{ input: checkpoint.state.input },
				{ checkpoint },
			);
			if (run.status !== "succeeded")
				throw Error(`Resume ended: ${run.status}`);
			await offlineEdition(id);
			console.log(`Run ${id}:`, run.output);
		} finally {
			await release();
		}
	}
}
await main(process.argv.slice(2)).catch((error) => {
	console.error(error.message);
	process.exitCode = 1;
});
