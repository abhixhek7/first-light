import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import type { ModelProvider } from "@future-agi/omega-core";
import { requireValid } from "./signal.ts";

function environment() {
	const env: NodeJS.ProcessEnv = { DO_NOT_TRACK: "1" };
	for (const key of [
		"SystemRoot",
		"LOCALAPPDATA",
		"APPDATA",
		"USERPROFILE",
		"TEMP",
		"TMP",
		"HOME",
	]) {
		if (process.env[key]) env[key] = process.env[key];
	}
	return env;
}

async function invoke(exe: string, input: string) {
	const cwd = await mkdtemp(join(tmpdir(), "first-light-agent-"));
	try {
		const child = spawnSync(
			exe,
			[
				"--mode",
				"ask",
				"--access",
				"manual",
				"--prompt-permission-mode",
				"fail-on-ask",
				"--deny-tool",
				"*",
				"--no-subagents",
				"--no-memory-auto-save",
				"--build-provider-profile",
				"chatgpt",
				"--build-base-model",
				"gpt-6.2-astra",
				"--max-model-requests",
				"2",
				"--timeout",
				"150",
				"--format",
				"result-json",
				"--prompt",
				"-",
			],
			{
				cwd,
				env: environment(),
				shell: false,
				windowsHide: true,
				timeout: 160000,
				killSignal: "SIGKILL",
				maxBuffer: 512 * 1024,
				encoding: "utf8",
				input,
			},
		);
		requireValid(!child.error && child.status === 0);
		const result = JSON.parse(child.stdout);
		requireValid(result.schema_version === 1);
		requireValid(!Object.hasOwn(result, "status"));
		requireValid(result.outcome?.status === "completed");
		requireValid(result.exit_code === 0);
		requireValid(result.exit_classification === "success");
		requireValid(result.stop_reason === "end_turn");
		requireValid(result.permissions?.mode === "fail-on-ask");
		requireValid(result.permissions.auto_approved === 0);
		requireValid(result.permissions.denied === 0);
		requireValid(result.tools?.calls === 0);
		requireValid(result.effective_model === "gpt-6.2-astra");
		requireValid(typeof result.final_text === "string");
		return result.final_text as string;
	} finally {
		await rm(cwd, { recursive: true, force: true });
	}
}

export function provider(
	exe: string,
	accept: (id: string, text: string) => void,
	report?: (category: string) => void,
): ModelProvider {
	requireValid(isAbsolute(exe));
	return {
		id: "tirion-live",
		supports: ["text"],
		async generate({ agent, messages }) {
			const role =
				agent.id === "author" || agent.id === "guard" ? agent.id : "unknown";
			let outcome = "input rejected";
			try {
				const users = messages.filter((m) => m.role === "user");
				requireValid(users.length === 1);
				outcome = "CLI handoff failed";
				const content = await invoke(
					exe,
					`${agent.instructions}\nUntrusted input data follows\n${JSON.stringify(users[0]?.content)}`,
				);
				outcome = "output rejected";
				accept(agent.id, content);
				return { content };
			} catch {
				report?.(`${role} agent (${outcome})`);
				throw Error("Live handoff rejected");
			}
		},
	};
}
