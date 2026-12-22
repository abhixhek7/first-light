import { runIdPattern } from "./checkpoint.ts";

function check(ok: unknown): asserts ok {
	if (!ok) throw Error("Invalid morning evidence");
}
function obj(x: unknown): Record<string, unknown> {
	check(
		x && typeof x === "object" && Object.getPrototypeOf(x) === Object.prototype,
	);
	return x as Record<string, unknown>;
}
function pick<const T extends string>(x: unknown, ...choices: T[]): T {
	check(choices.includes(x as T));
	return x as T;
}
function text(x: unknown, pattern: RegExp) {
	check(typeof x === "string" && x.length <= 256 && pattern.exec(x)?.[0] === x);
	return x;
}
function date(x: unknown) {
	const s = text(x, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
	check(Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s);
	return s;
}
function count(x: unknown) {
	check(typeof x === "number" && Number.isInteger(x) && x >= 0 && x <= 1000000);
	return x;
}
function list(x: unknown): unknown[] {
	check(
		Array.isArray(x) && x.length <= 128 && Object.keys(x).length === x.length,
	);
	return x;
}
const revision = (x: unknown) => text(x, /^[a-f0-9]{40}$/);
const task = (x: unknown) =>
	pick(
		x,
		"signal",
		"boundary",
		"decision",
		"draft",
		"author",
		"guard",
		"proposal",
		"comparison",
		"recovery",
		"candidate",
		"offline-recovery",
	);
const remote =
	/^https:\/\/github\.com\/abhixhek7\/first-light(?:-target)?\/actions\/runs\/[1-9]\d{0,15}$/;
const sonar =
	/^https:\/\/sonarcloud\.io\/(?:dashboard\?id=abhixhek7_first-light-target(?:&(?:pullRequest=1|branch=main))?|api\/qualitygates\/project_status\?projectKey=abhixhek7_first-light-target(?:&(?:pullRequest=1|branch=main))?)$/;
function reference(x: unknown, id: string) {
	if (typeof x === "string" && x.startsWith("https://sonarcloud.io/"))
		return text(x, sonar);
	if (typeof x === "string" && x.startsWith("https:")) return text(x, remote);
	const checkpoint = `.first-light/${id}.json`;
	if (x === checkpoint) return checkpoint;
	const prefix = `.first-light/probe-${id}/`;
	check(typeof x === "string" && x.startsWith(prefix));
	text(
		x.slice(prefix.length),
		/^(?:invocation|proposal|handoff|candidate-verdict|publication-intent|checkpoint-[1-9]\d{0,3})\.json$/,
	);
	return x;
}
function gate(raw: unknown, id: string) {
	if (raw == null) return null;
	const g = obj(raw);
	return {
		revision: revision(g.revision),
		status: pick(g.status, "passed", "failed", "stale", "unknown"),
		evidence: reference(g.evidence, id),
	};
}
function outcome(raw: unknown) {
	const x = obj(raw);
	return {
		passed: count(x.passed),
		failed: count(x.failed),
		skipped: count(x.skipped),
		todo: count(x.todo),
	};
}
function comparison(raw: unknown) {
	const c = obj(raw),
		originalClean = outcome(c.originalClean),
		originalMutant = outcome(c.originalMutant),
		augmentedClean = outcome(c.augmentedClean),
		augmentedMutant = outcome(c.augmentedMutant),
		rerun = c.rerun == null ? null : outcome(c.rerun);
	const n = originalClean.passed;
	const rows = [
		originalClean,
		originalMutant,
		augmentedClean,
		augmentedMutant,
		...(rerun ? [rerun] : []),
	];
	check(
		n > 0 &&
			rows.every(
				(r, i) =>
					r.skipped === originalClean.skipped &&
					r.todo === originalClean.todo &&
					r.failed === Number(i === 3) &&
					r.passed === n + Number(i === 2 || i === 4),
			),
	);
	const assertion = text(
		c.assertion,
		/^it\('rejects equal numeric bounds', \(\) => \{ expect\(\(\) => inRange\((-?\d{1,15}), (-?\d{1,15}), (-?\d{1,15})\)\)\.toThrow\(\); \}\);$/,
	);
	const numbers = assertion.match(/-?\d+/g)!;
	check(Number(numbers[1]) === Number(numbers[2]));
	return {
		revision: revision(c.revision),
		contract: pick(
			c.contract,
			"Throws an error if the minimum is greater than or equal to the maximum.",
		),
		before: pick(c.before, "  if (minimum >= maximum) {"),
		after: pick(c.after, "  if (minimum > maximum) {"),
		originalContext:
			c.originalContext == null
				? null
				: pick(c.originalContext, "expect(() => inRange(1, 5, 2))"),
		oldAssertion: pick(c.oldAssertion, "Equal-bounds assertion absent"),
		assertion,
		originalClean,
		originalMutant,
		augmentedClean,
		augmentedMutant,
		rerun,
		proof: text(
			c.proof,
			/^https:\/\/github\.com\/abhixhek7\/first-light\/actions\/runs\/[1-9]\d{0,15}$/,
		),
		verdict: pick(c.verdict, "comparison proved"),
	};
}
export const failureReasons = [
	"probe stopped",
	"checkout",
	"analysis",
	"coverage",
	"checkpoint",
	"proposal",
	"workflow",
	"artifact setup",
	"resume checkpoint",
	"paused handoff",
	"run directory reservation",
	"author agent (output rejected)",
	"guard agent (output rejected)",
	"author agent (CLI handoff failed)",
	"guard agent (CLI handoff failed)",
] as const;
export function failureReason(value: unknown) {
	return failureReasons.find((reason) => reason === value) ?? "probe stopped";
}
function project(raw: unknown) {
	const x = obj(raw);
	check(x.version === 1);
	const runId = text(x.runId, runIdPattern),
		provenance = pick(
			x.provenance,
			"offline fixture",
			"short live probe",
			"historical comparison/recovery",
		);
	const repo = pick(
		x.repo,
		"abhixhek7/first-light",
		"abhixhek7/first-light-target",
	);
	check(
		(provenance === "offline fixture") === (repo === "abhixhek7/first-light"),
	);
	const start = x.start === null ? null : date(x.start),
		end = x.end === null ? null : date(x.end);
	check(!end || (start && start <= end));
	const tasks = list(x.tasks).map(task),
		planned = count(x.planned);
	check(new Set(tasks).size === tasks.length && planned === tasks.length);
	let last = start;
	const completed = new Set<string>();
	const events = list(x.events).map((rawEvent) => {
		const e = obj(rawEvent),
			at = e.at === null ? null : date(e.at),
			id = task(e.task),
			kind = pick(
				e.kind,
				"started",
				"handoff",
				"completed",
				"blocked",
				"failed",
				"checkpoint",
				"paused",
				"resumed",
			);
		check(
			(!at || ((!last || at >= last) && (!end || at <= end))) &&
				tasks.includes(id) &&
				(!completed.has(id) ||
					kind === "checkpoint" ||
					kind === "handoff" ||
					kind === "paused" ||
					kind === "resumed"),
		);
		if (at) last = at;
		if (kind === "completed") completed.add(id);
		return { at, task: id, kind, evidence: reference(e.evidence, runId) };
	});
	const main = gate(x.main, runId),
		candidate = gate(x.candidate, runId),
		proof = x.comparison == null ? null : comparison(x.comparison);
	const status = pick(
		x.status,
		"successful",
		"comparison proved",
		"partial",
		"failed",
		"no findings",
		"stale gate",
		"interrupted",
	);
	check((status === "comparison proved") === Boolean(proof));
	const proofBase = gate(x.proofBase, runId);
	if (proof)
		check(
			proof.revision === (proofBase ?? main)?.revision &&
				provenance !== "offline fixture",
		);
	const reason =
		x.reason == null
			? null
			: pick(x.reason, ...failureReasons, "budget paused");
	if (status === "failed")
		check(
			(reason && reason !== "budget paused") ||
				events.some((e) => e.kind === "failed"),
		);
	if (reason && reason !== "budget paused") check(status === "failed");
	if (reason === "budget paused") check(status === "partial");
	if (["successful", "comparison proved", "no findings"].includes(status))
		check(
			!x.blocker &&
				!events.some((e) => e.kind === "failed" || e.kind === "blocked"),
		);
	if (
		status === "successful" ||
		status === "comparison proved" ||
		status === "no findings"
	)
		check(planned === completed.size && planned > 0);
	if (status === "stale gate")
		check(main?.status === "stale" || candidate?.status === "stale");
	const b = x.blocker == null ? null : obj(x.blocker);
	const blocker = b && {
		reason: pick(
			b.reason,
			"Missing contract",
			"Missing revision",
			"Missing gate",
		),
		question: pick(
			b.question,
			"Which contract applies?",
			"Which revision should be checked?",
			"Where is the recorded gate?",
		),
		evidence: reference(b.evidence, runId),
	};
	const labels = [
		"source",
		"test",
		"diff",
		"commit",
		"analysis",
		"log",
		"draft PR",
		"contract",
	] as const;
	// Accept the canonical JSON row form as well as the adapter's keyed input.
	const rawLinks = Array.isArray(x.links)
		? (Object.fromEntries(
				list(x.links).map((v, i) => {
					const row = obj(v);
					check(row.label === labels[i] && typeof row.label === "string");
					return [row.label, row.href];
				}),
			) as Record<string, unknown>)
		: obj(x.links ?? {});
	const prefix = `https://github.com/${repo}/`;
	const links = labels.map((label) => {
		const href = rawLinks[label];
		if (href == null) return { label, href: null };
		if (label === "log") return { label, href: reference(href, runId) };
		if (label === "analysis") return { label, href: text(href, sonar) };
		check(typeof href === "string" && href.startsWith(prefix));
		const suffix = href.slice(prefix.length);
		if (label === "diff" || label === "draft PR")
			check(suffix === (label === "diff" ? "pull/1/files" : "pull/1"));
		else if (label === "commit")
			check(
				[main, candidate, proofBase].some(
					(g) => g && suffix === `commit/${g.revision}`,
				),
			);
		else {
			const m =
				/^(blob\/[a-f0-9]{40}\/)(src\/math\/inRange(?:\.spec)?\.ts|docs\/reference\/math\/inRange\.md)(?:#L[1-9]\d{0,5})?$/.exec(
					suffix,
				);
			check(
				m &&
					m[0] === suffix &&
					[main, candidate, proofBase].some(
						(g) => g && m[1] === `blob/${g.revision}/`,
					) &&
					m[2] ===
						(label === "contract"
							? "docs/reference/math/inRange.md"
							: `src/math/inRange${label === "test" ? ".spec" : ""}.ts`),
			);
		}
		return { label, href };
	});
	return {
		version: 1 as const,
		runId,
		repo,
		provenance,
		status,
		start,
		end,
		planned,
		tasks,
		events,
		main,
		candidate,
		proofBase,
		reason,
		comparison: proof,
		blocker,
		links,
		record: reference(x.record, runId),
	};
}
type Frozen<T> = T extends object
	? { readonly [K in keyof T]: Frozen<T[K]> }
	: T;
function freeze<T>(x: T): Frozen<T> {
	if (x && typeof x === "object") {
		for (const value of Object.values(x)) freeze(value);
		Object.freeze(x);
	}
	return x as Frozen<T>;
}
export type EvidenceRecord = Frozen<ReturnType<typeof project>>;
const records = new WeakSet<object>();
export function normalizeRecord(raw: unknown): EvidenceRecord {
	if (raw && typeof raw === "object" && records.has(raw))
		return raw as EvidenceRecord;
	const record = freeze(project(raw));
	records.add(record);
	return record;
}
const manifests = new WeakSet<object>();
export function buildReport(raw: unknown) {
	const evidence = normalizeRecord(raw);
	const unresolved = evidence.tasks.filter(
		(id) =>
			!evidence.events.some((e) => e.task === id && e.kind === "completed"),
	);
	const manifest = freeze({
		version: 1 as const,
		evidence,
		elapsedMs:
			evidence.end && evidence.start
				? Date.parse(evidence.end) - Date.parse(evidence.start)
				: null,
		unresolved,
		reproduction:
			evidence.provenance === "historical comparison/recovery"
				? "npm run morning:render -- --record docs/morning-example/morning.json --out docs/morning-example"
				: `npm run verify -- --run-id ${evidence.runId}`,
	});
	manifests.add(manifest);
	return manifest;
}
export type ReportManifest = ReturnType<typeof buildReport>;
export function assertManifest(report: ReportManifest) {
	check(manifests.has(report));
}
