import { offline, signal } from "../test/fixture.ts";
import { digest, load, save } from "./checkpoint.ts";
import { recoveryWorkflow } from "./workflow.ts";

async function main(args: string[]) {
	const fresh = args.length === 1 && args[0] === "recovery";
	if (
		!fresh &&
		!(args.length === 3 && args[0] === "resume" && args[1] === "--run-id")
	)
		throw Error("Use recovery or resume --run-id ID");
	let id = args[2];
	const drain = new AbortController();
	const { workflow, agents, runner } = recoveryWorkflow(
		offline,
		async (event) => {
			if (event.kind !== "workflow.checkpointed") return;
			if (!event.checkpoint) throw Error("Missing Omega checkpoint");
			id ??= event.workflowRunId;
			await save(id, graph, signal, event.checkpoint);
			if (fresh && event.checkpoint.nextNodeIds.includes("decision"))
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
		if (!drain.signal.aborted || run.status !== "waiting" || run.id !== id)
			throw Error(`Unexpected recovery outcome: ${run.status}`);
		console.log(`Paused after boundary. Run ID: ${id}`);
	} else {
		if (!id) throw Error("Missing run ID");
		const checkpoint = await load(id, graph, signal);
		const run = await runner.resume(
			workflow,
			{ input: checkpoint.state.input },
			{ checkpoint },
		);
		if (run.status !== "succeeded") throw Error(`Resume ended: ${run.status}`);
		console.log(`Run ${id}:`, run.output);
	}
}
await main(process.argv.slice(2)).catch((error) => {
	console.error(error.message);
	process.exitCode = 1;
});
