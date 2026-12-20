import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

const project = "abhixhek7_first-light-target";
export const file = "src/math/inRange.ts";
const component = `${project}:${file}`;

export function requireValid(condition: unknown): asserts condition {
	if (!condition) throw Error("Probe input rejected");
}

function record(value: unknown): Record<string, unknown> {
	requireValid(value && typeof value === "object" && !Array.isArray(value));
	return value as Record<string, unknown>;
}

export function analysis(value: unknown, sha: string) {
	const rows = record(value).analyses;
	requireValid(Array.isArray(rows) && rows.length === 1);
	const { key, revision, date } = record(rows[0]);
	requireValid(/^[a-f0-9]{40}$/.test(sha) && revision === sha);
	requireValid(typeof key === "string" && /^[\w-]+$/.test(key));
	requireValid(typeof date === "string" && Number.isFinite(Date.parse(date)));
	return { key, revision: sha, date };
}

export function coverage(value: unknown, guard: string, next: string) {
	const rows = record(value).sources;
	requireValid(Array.isArray(rows) && rows.length === 2);
	const row = record(rows[0]);
	for (const [i, text] of [guard, next].entries()) {
		const { line, code } = record(rows[i]);
		requireValid(line === 48 + i && typeof code === "string");
		const plain = code
			.replace(/<\/?span(?: class="[\w -]+")?>/g, "")
			.replaceAll("&gt;", ">")
			.replaceAll("&lt;", "<")
			.replaceAll("&quot;", '"')
			.replaceAll("&#39;", "'")
			.replaceAll("&amp;", "&");
		requireValid(plain.trim() === text.trim());
	}
	const { lineHits, conditions, coveredConditions } = row;
	requireValid(
		typeof lineHits === "number" &&
			Number.isSafeInteger(lineHits) &&
			lineHits > 0,
	);
	requireValid(conditions === 2 && coveredConditions === conditions);
	return { line: 48, lineHits, conditions, coveredConditions };
}

async function get(
	path: string,
	params: Record<string, string>,
): Promise<unknown> {
	const url = new URL(`/api/${path}`, "https://sonarcloud.io");
	url.search = new URLSearchParams(params).toString();
	const response = await fetch(url, {
		redirect: "error",
		signal: AbortSignal.timeout(15000),
	});
	requireValid(response.ok);
	return response.json();
}

const windows = process.platform === "win32";
const gitBinary = windows
	? String.raw`C:\Program Files\Git\cmd\git.exe`
	: "/usr/bin/git";
const gitPath = windows
	? String.raw`C:\Program Files\Git\cmd;C:\Windows\System32`
	: "/usr/bin:/bin";

function checkout(target: string) {
	const git = (...args: string[]) =>
		execFileSync(
			gitBinary,
			[
				"-C",
				target,
				"--no-optional-locks",
				"--no-replace-objects",
				"-c",
				"core.fsmonitor=false",
				"-c",
				"core.untrackedCache=false",
				...args,
			],
			{
				encoding: "utf8",
				timeout: 15000,
				maxBuffer: 1024 * 1024,
				stdio: ["ignore", "pipe", "pipe"],
				env: {
					PATH: gitPath,
					SystemRoot: process.env.SystemRoot,
					GIT_CONFIG_NOSYSTEM: "1",
					GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null",
					GIT_NO_LAZY_FETCH: "1",
				},
			},
		);
	requireValid(
		resolve(git("rev-parse", "--show-toplevel").trim()) === resolve(target),
	);
	const keys = git(
		"config",
		"--local",
		"--no-includes",
		"--name-only",
		"--list",
	).split(/\r?\n/);
	requireValid(
		!keys.some((k) =>
			/^(?:include|filter\.|extensions\.|core\.(?:worktree|sparsecheckout|ignorestat)|submodule\.)/i.test(
				k,
			),
		),
	);
	requireValid(
		!git("ls-files", "--stage", "-z")
			.split("\0")
			.some((entry) => entry.startsWith("160000 ")),
	);
	requireValid(
		!git("ls-files", "-v", "-z")
			.split("\0")
			.some((line) => line && !line.startsWith("H ")),
	);
	requireValid(
		!git(
			"status",
			"--porcelain=v1",
			"--untracked-files=all",
			"--ignore-submodules=none",
		),
	);
	const sha = git("rev-parse", "--verify", "HEAD^{commit}").trim();
	requireValid(/^[a-f0-9]{40}$/.test(sha));
	const blob = (path: string) => git("show", `${sha}:${path}`);
	return {
		sha,
		source: blob(file),
		contract: blob("docs/reference/math/inRange.md"),
		spec: blob("src/math/inRange.spec.ts"),
	};
}

export function guardLine(source: string, contract: string) {
	const lines = source.split(/\r?\n/);
	const guard = lines[47];
	const next = lines[48];
	requireValid(guard === "  if (minimum >= maximum) {");
	requireValid(
		next ===
			"    throw new Error('The maximum value must be greater than the minimum value.');",
	);
	requireValid(
		contract.split(/\r?\n/)[61] ===
			"Throws an error if the minimum is greater than or equal to the maximum.",
	);
	return { guard, next };
}

export async function acquire(
	target: string,
	phase: (name: "analysis" | "coverage") => void = () => {},
) {
	const { sha, source, contract, spec } = checkout(target);
	const { guard, next } = guardLine(source, contract);
	requireValid(spec.includes("inRange("));
	const latest = async () =>
		analysis(
			await get("project_analyses/search", {
				project,
				branch: "main",
				ps: "1",
			}),
			sha,
		);
	phase("analysis");
	const first = await latest();
	const gate = record(
		await get("qualitygates/project_status", { analysisId: first.key }),
	);
	requireValid(record(gate.projectStatus).status === "OK");
	phase("coverage");
	const evidence = coverage(
		await get("sources/lines", {
			key: component,
			branch: "main",
			from: "48",
			to: "49",
		}),
		guard,
		next,
	);
	phase("analysis");
	requireValid(JSON.stringify(first) === JSON.stringify(await latest()));
	return { sha, analysis: first, evidence, guard, source, contract, spec };
}
