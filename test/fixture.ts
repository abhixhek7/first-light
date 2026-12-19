import type { ModelProvider } from "@future-agi/omega-core";
import type { Signal } from "../src/workflow.ts";

// Invented evidence for recovery only. It does not describe the target repository.
export const signal: Signal = {
	targetSha: "f".repeat(40),
	file: "fixture/first.ts",
	contract: "An empty list returns undefined.",
	lines: [{ line: 4, hits: 0 }],
};
export const offline: ModelProvider = {
	id: "offline-recovery",
	supports: ["text"],
	async generate({ agent, messages }) {
		const evidence = JSON.stringify(messages.filter((m) => m.role === "user"));
		if (
			!evidence.includes(signal.targetSha) ||
			!evidence.includes(signal.contract)
		)
			throw Error("Missing fixture evidence");
		console.log(`Offline fixture call: ${agent.id}`);
		const location = `${signal.file}:${signal.lines[0]?.line}`;
		if (agent.id === "boundary")
			return {
				content: `Offline test boundary: pass an empty list at ${location} and expect undefined.`,
			};
		if (agent.id === "decision")
			return {
				content: `Offline draft: check the empty-list contract next. The fixture reports no hits at ${location}.`,
			};
		throw Error("Unknown fixture agent");
	},
};
