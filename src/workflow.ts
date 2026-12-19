import {
	AgentWorkflowRunner,
	OmegaRuntime,
	ProviderRegistry,
	agentStep,
	defineWorkflow,
	inputStep,
	outputStep,
	type AgentSpec,
	type AgentWorkflowStreamEventHandler,
	type ModelProvider,
} from "@future-agi/omega-core";

export type Signal = {
	targetSha: string;
	file: string;
	contract: string;
	lines: { line: number; hits: number }[];
};

export function recoveryWorkflow(
	provider: ModelProvider,
	onEvent: AgentWorkflowStreamEventHandler,
) {
	const agent = (id: string, instructions: string): AgentSpec => ({
		id,
		name: id,
		model: provider.id,
		tools: [],
		instructions,
	});
	const boundary = agent(
		"boundary",
		"Propose one test boundary for the stated contract. Cite the file and line evidence. Do not claim a test ran.",
	);
	const decision = agent(
		"decision",
		"Write a short draft morning decision from the original signal alone. Say what still needs testing. Make no release or review claims.",
	);
	const agents = [boundary, decision];
	const { workflow } = defineWorkflow({
		name: "First Light recovery",
		steps: [
			inputStep("signal"),
			agentStep("boundary", boundary),
			agentStep("decision", decision, { inputFrom: "input" }),
			outputStep("draft", { inputFrom: "nodes.decision.content" }),
		],
	});
	const runtime = new OmegaRuntime({
		providers: new ProviderRegistry().register(provider),
	});
	return {
		workflow,
		agents,
		runner: new AgentWorkflowRunner({ runtime, agents, onEvent }),
	};
}
