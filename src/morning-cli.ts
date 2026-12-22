import { lstat, mkdir, realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { bounded } from "./candidate-evidence.ts";
import { digest, runIdPattern } from "./checkpoint.ts";
import { object } from "./compare.ts";
import { buildReport, type failureReasons } from "./morning.ts";
import { writeMorning } from "./morning-render.ts";

async function trusted(dir: string) {
	if (
		(await realpath(dir)) !== resolve(dir) ||
		!(await lstat(dir)).isDirectory()
	)
		throw Error("Expected trusted directory");
}
export async function checkpointEdition(
	id: string,
	raw: unknown,
	live: boolean,
	options: {
		record?: string;
		status?: "failed" | "partial" | "successful";
		reason?: (typeof failureReasons)[number] | "budget paused" | undefined;
		invoked?: string;
		failedAt?: string | undefined;
		completedProposal?: boolean;
	} = {},
) {
	try {
		if (!runIdPattern.test(id)) throw Error();
		const tasks = live
			? ["signal", "author", "guard", "proposal"]
			: ["signal", "boundary", "decision", "draft"];
		const record = options.record ?? `.first-light/${id}.json`;
		const cp = raw == null ? null : object(raw);
		const steps = cp ? object(cp.state).steps : [];
		if (!Array.isArray(steps) || steps.length > tasks.length) throw Error();
		const events = steps.flatMap((item, i) => {
			const step = object(item);
			if (step.nodeId !== tasks[i] || step.status !== "succeeded")
				throw Error();
			return [
				{ kind: "started", at: step.startedAt ?? null },
				{ kind: "completed", at: step.endedAt ?? null },
			].map((e) => ({ ...e, task: step.nodeId, evidence: record }));
		});
		if (
			cp &&
			digest(cp.completedNodeIds) !== digest(steps.map((s) => object(s).nodeId))
		)
			throw Error();
		if (options.completedProposal) {
			if (!live || steps.length < 3) throw Error();
			if (steps.length === 3) {
				events.push({
					kind: "completed",
					at: null,
					task: "proposal",
					evidence: `.first-light/probe-${id}/proposal.json`,
				});
			}
		}
		const status =
			options.status ??
			(cp?.phase === "finished" || options.completedProposal
				? "successful"
				: "partial");
		const outcome = events.at(-1)?.at;
		const report = buildReport({
			version: 1,
			runId: id,
			repo: `abhixhek7/first-light${live ? "-target" : ""}`,
			provenance: live ? "short live probe" : "offline fixture",
			status,
			reason: options.reason,
			start: events[0]?.at ?? options.invoked ?? null,
			end:
				status === "failed"
					? (options.failedAt ?? null)
					: status === "successful" && events[0]?.at
						? (outcome ?? null)
						: null,
			events,
			tasks,
			planned: tasks.length,
			record,
		});
		await trusted(".first-light");
		const dir = `.first-light/morning-${id}`;
		await mkdir(dir, { recursive: true, mode: 0o700 });
		await trusted(dir);
		await writeMorning(dir, report);
	} catch {
		throw Error("Cannot generate morning edition");
	}
}
if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(process.argv[1]).href
) {
	try {
		const [flag, file, out, dir, ...extra] = process.argv.slice(2);
		if (flag !== "--record" || !file || out !== "--out" || !dir || extra.length)
			throw Error();
		await trusted(dir);
		const data = object(
			JSON.parse((await bounded(file, 262144)).toString("utf8")),
		);
		if (data.version !== 1) throw Error();
		await writeMorning(dir, buildReport(data.evidence ?? data));
	} catch {
		console.error(
			"Cannot render frozen morning record. Use --record FILE --out EXISTING_DIRECTORY",
		);
		process.exitCode = 1;
	}
}
