import { setTimeout as sleep } from "node:timers/promises";
import { digest, writeCheckpoint } from "./checkpoint.ts";
import { bounded, draft, receipt } from "./candidate-evidence.ts";
import { hash, object, spec } from "./compare.ts";
import { base, repo } from "./github.ts";
import { requireValid as check } from "./signal.ts";

const scanner = "stage4-candidate-sonar.yml",
	verify = "verify.yml";
const workflow = (name: string) => `.github/workflows/${name}`;
const files = [
	workflow(scanner),
	workflow(verify),
	".github/scripts/stage4-candidate.mjs",
];
const rowId = (n: unknown) => {
	check(
		(typeof n === "number" || typeof n === "string") &&
			/^[1-9]\d{0,13}$/.test(String(n)),
	);
	return Number(n);
};
const key = (s: unknown) => {
	check(typeof s === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(s));
	return s;
};
async function request(
	url: string,
	token?: string,
): Promise<Record<string, unknown>> {
	const r = await fetch(url, {
		redirect: "error",
		signal: AbortSignal.timeout(12000),
		headers: token ? { Authorization: `Bearer ${token}` } : {},
	});
	check(r.ok && r.body && !r.headers.get("link")?.includes('rel="next"'));
	const chunks: Uint8Array[] = [];
	let size = 0;
	const reader = r.body.getReader();
	for (;;) {
		const chunk = await reader.read();
		if (chunk.done) break;
		size += chunk.value.length;
		check(size <= 512 * 1024);
		chunks.push(chunk.value);
	}
	const value: unknown = JSON.parse(Buffer.concat(chunks).toString());
	return Array.isArray(value) ? { items: value } : object(value);
}
type Get = (path: string) => Promise<Record<string, unknown>>;
type Draft = Awaited<ReturnType<typeof draft>>;
export async function snapshot(d: Draft, get: Get) {
	const p = await get(`pulls/${d.pr}`),
		h = object(p.head),
		b = object(p.base);
	check(
		p.number === d.pr &&
			p.state === "open" &&
			p.draft === true &&
			p.merged_at === null &&
			h.ref === d.branch &&
			typeof h.sha === "string" &&
			/^[0-9a-f]{40}$/.test(h.sha) &&
			b.ref === "main" &&
			[h, b].every((x) => object(x.repo).full_name === repo),
	);
	const current = "7e56e8d37c7e9f5f200a7b5a002f95f6b83d044a";
	check(
		d.head === "ff4965bf931948d1fde33872787b6af41f126893" &&
			h.sha === "59061e151c39c02e5c674b8341cf82fc21a58d6f" &&
			(b.sha === base || b.sha === current),
	);
	for (const [branch, sha] of [
		["main", current],
		[d.branch, h.sha],
	]) {
		const ref = await get(`git/ref/heads/${branch}`),
			o = object(ref.object);
		check(
			ref.ref === `refs/heads/${branch}` &&
				o.type === "commit" &&
				o.sha === sha,
		);
	}
	{
		const diff = await get(`compare/${base}...${current}`);
		check(
			diff.status === "ahead" &&
				object(diff.merge_base_commit).sha === base &&
				Array.isArray(diff.files) &&
				diff.files.length > 0 &&
				diff.files.length <= 3 &&
				diff.files
					.map(object)
					.every(
						(f) =>
							files.includes(String(f.filename)) &&
							(f.status === "modified" || f.status === "added"),
					),
		);
	}
	const c = await get(`commits/${d.head}?per_page=2`);
	check(
		c.sha === d.head &&
			Array.isArray(c.parents) &&
			c.parents.length === 1 &&
			object(c.parents[0]).sha === base &&
			Array.isArray(c.files) &&
			c.files.length === 1 &&
			object(c.files[0]).filename === spec &&
			object(c.files[0]).status === "modified",
	);
	const content = await get(`contents/${spec}?ref=${d.head}`);
	check(
		content.type === "file" &&
			content.path === spec &&
			content.encoding === "base64" &&
			typeof content.content === "string" &&
			hash(Buffer.from(content.content, "base64")) === d.spec,
	);
	const head = h.sha;
	function onlySpec(rows: unknown) {
		check(Array.isArray(rows) && rows.length === 1);
		const f = object(rows[0]);
		check(f.filename === spec && f.status === "modified");
	}
	const changed = await get(`pulls/${d.pr}/files?per_page=2`);
	onlySpec(changed.items);
	{
		const child = await get(`commits/${head}?per_page=2`);
		check(
			child.sha === head &&
				Array.isArray(child.parents) &&
				child.parents.length === 1 &&
				object(child.parents[0]).sha === d.head,
		);
		onlySpec(child.files);
		const bytes = async (sha: string) => {
			const f = await get(`contents/${spec}?ref=${sha}`);
			check(
				f.type === "file" &&
					f.path === spec &&
					f.encoding === "base64" &&
					typeof f.content === "string",
			);
			return Buffer.from(f.content, "base64");
		};
		check((await bytes(head)).equals(followup(await bytes(base))));
	}
	return { current, head };
}
export function followup(pinned: Buffer) {
	const end = Buffer.from("});\n");
	check(
		!pinned.includes(13) && pinned.subarray(-5).equals(Buffer.from("\n});\n")),
	);
	return Buffer.concat([
		pinned.subarray(0, -end.length),
		Buffer.from(
			"\n  it('rejects equal numeric bounds', () => {\n    expect(() => inRange(1, 5, 5)).toThrow(\n      'The maximum value must be greater than the minimum value.'\n    );\n  });\n",
		),
		end,
	]);
}
async function successful(
	get: Get,
	id: number,
	name: string,
	event: string,
	branch: string,
	sha: string,
) {
	const w = await get(`actions/workflows/${name}`),
		r = await get(`actions/runs/${id}`);
	check(
		w.path === workflow(name) &&
			typeof w.name === "string" &&
			w.name.length > 0 &&
			r.name === w.name &&
			r.workflow_id === rowId(w.id) &&
			r.id === id &&
			r.path === w.path &&
			r.event === event &&
			r.head_branch === branch &&
			r.head_sha === sha &&
			r.status === "completed" &&
			r.conclusion === "success" &&
			r.run_attempt === 1 &&
			[r.repository, r.head_repository].every(
				(x) => object(x).full_name === repo,
			),
	);
	return r;
}
export async function candidate(id: string, options: string[]) {
	const waiting = options[0] === "--wait-candidate";
	const rest = waiting ? options.slice(1) : options;
	check(
		(waiting && rest.length === 0) ||
			(rest.length === 4 &&
				rest[0] === "--candidate-receipt" &&
				rest[1] &&
				rest[2] === "--scanner-run-id"),
	);
	const explicit = rest.length ? rowId(rest[3]) : undefined;
	const token = process.env.FIRST_LIGHT_GITHUB_TOKEN;
	check(token && !/\s/.test(token));
	const get: Get = (path) =>
		request(`https://api.github.com/repos/${repo}/${path}`, token);
	const initial = await draft(id),
		{ current, head } = await snapshot(initial, get);
	const d = { ...initial, head };
	const unchanged = async () => {
		const latest = await snapshot(initial, get);
		return latest.current === current && latest.head === head;
	};
	// Both pins come from the operator's reviewed restricted publisher, never from the artifact.
	const approvedJob = process.env.FIRST_LIGHT_SCANNER_JOB;
	check(
		current === process.env.FIRST_LIGHT_APPROVED_BASE &&
			approvedJob &&
			approvedJob.length <= 128,
	);
	const deadline = Date.now() + 300000;
	for (let i = 0; i < (waiting ? 24 : 1); i++) {
		check(Date.now() < deadline);
		if (i > 0) check(await unchanged());
		console.log(
			`Candidate proof withheld while waiting for analysis of ${d.head}.`,
		);
		const run = explicit;
		if (!run) {
			const list = await get(
				`actions/workflows/${scanner}/runs?event=workflow_run&head_sha=${current}&status=success&per_page=20`,
			);
			check(Array.isArray(list.workflow_runs));
			for (const r of list.workflow_runs.map(object)) {
				check(Date.now() < deadline);
				const n = rowId(r.id);
				await successful(get, n, scanner, "workflow_run", "main", current);
				const a = await artifacts(get, n);
				if (a)
					console.log(
						`Scanner artifact available for inspection. scanner-run-id=${n}`,
					);
			}
		} else {
			const r = await successful(
				get,
				run,
				scanner,
				"workflow_run",
				"main",
				current,
			);
			const jobs = await get(`actions/runs/${run}/attempts/1/jobs?per_page=50`);
			check(
				Array.isArray(jobs.jobs) &&
					jobs.jobs.length > 0 &&
					jobs.jobs.length === jobs.total_count &&
					jobs.jobs.map(object).filter((j) => j.name === approvedJob).length ===
						1 &&
					jobs.jobs
						.map(object)
						.every(
							(j) =>
								j.run_id === run &&
								j.head_sha === current &&
								j.workflow_name === r.name &&
								typeof j.name === "string" &&
								j.name.length > 0 &&
								j.status === "completed" &&
								j.conclusion === "success",
						),
			);
			const a = await artifacts(get, run);
			if (a && rest[1]) {
				const zip = await bounded(rest[1], 65536);
				check(a.size_in_bytes === zip.length);
				const proof = receipt(zip, a.digest);
				check(
					rowId(proof.pr) === d.pr &&
						proof.headSha === d.head &&
						proof.baseSha === current &&
						rowId(proof.scannerRunId) === run &&
						rowId(proof.scannerWorkflowId) === r.workflow_id,
				);
				const verifiedRun = rowId(proof.verifiedRun),
					v = await successful(
						get,
						verifiedRun,
						verify,
						"pull_request",
						d.branch,
						d.head,
					);
				check(
					v.name === "Verify" &&
						Array.isArray(v.pull_requests) &&
						v.pull_requests.length === 1,
				);
				const pr = object(v.pull_requests[0]);
				const recorded = object(pr.base);
				check(
					pr.number === d.pr &&
						object(pr.head).sha === d.head &&
						recorded.ref === "main" &&
						rowId(object(recorded.repo).id) ===
							rowId(object(v.repository).id) &&
						(recorded.sha === base || recorded.sha === current),
				);
				const ceTaskId = key(proof.ceTaskId),
					sonar = (path: string) =>
						request(
							`https://sonarcloud.io/api/${path}`,
							process.env.FIRST_LIGHT_SONAR_TOKEN,
						);
				const task = object((await sonar(`ce/task?id=${ceTaskId}`)).task);
				check(
					task.id === ceTaskId &&
						task.type === "REPORT" &&
						task.status === "SUCCESS" &&
						task.componentKey === "abhixhek7_first-light-target",
				);
				const analysisId = key(task.analysisId);
				check(
					object(
						(
							await sonar(
								`qualitygates/project_status?analysisId=${analysisId}`,
							)
						).projectStatus,
					).status === "OK",
				);
				check(
					(await unchanged()) && digest(await draft(id)) === digest(initial),
				);
				const record = {
					binding: d.binding,
					head: d.head,
					base: current,
					pr: d.pr,
					verifiedRun,
					scannerRunId: run,
					ceTaskId,
					analysisId,
					artifact: a.digest,
					gate: "OK",
				};
				await writeCheckpoint(`${d.dir}/candidate-verdict.json`, {
					record,
					checksum: digest(record),
				});
				return `Candidate analysis verified for ${d.head}. Readiness withheld.`;
			}
		}
		if (waiting && i < 23) await sleep(10000);
	}
	throw Error("Candidate proof withheld");
}
async function artifacts(get: Get, n: number) {
	const name = "stage4-candidate-receipt",
		list = await get(`actions/runs/${n}/artifacts?name=${name}&per_page=2`);
	check(
		Array.isArray(list.artifacts) &&
			list.total_count === list.artifacts.length &&
			list.artifacts.length <= 1,
	);
	if (!list.artifacts.length) return;
	const a = object(list.artifacts[0]);
	check(
		a.name === name &&
			a.expired === false &&
			object(a.workflow_run).id === n &&
			typeof a.digest === "string" &&
			/^sha256:[a-f0-9]{64}$/.test(a.digest),
	);
	return a;
}
