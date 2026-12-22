import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rm,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { base, branchFor, entry, github, repo } from "../src/github.ts";
import { bind, evidence, reconcile } from "../src/publication.ts";
import { hash, trials } from "../src/compare.ts";
import { prepare } from "../src/proof.ts";
import { journalValue } from "../src/candidate-evidence.ts";
import {
	checkReceiptFields,
	scannerSteps,
	candidateHead,
	publicCheck,
	followup,
	receiptVerifyId,
	scannerRun,
	snapshot,
} from "../src/candidate.ts";
import { file } from "../src/signal.ts";

// Keep the machine-wide lock and any attempted request inside the child.
const isolatePublisher = `
import net from 'node:net';
import { syncBuiltinESMExports } from 'node:module';
net.createServer = () => ({ once() {}, listen(_options, ready) { ready(); }, close() {} });
syncBuiltinESMExports();
globalThis.fetch = async () => {
	process.stderr.write('unexpected fetch\\n');
	throw Error('offline');
};`;

for (const phase of ["arguments", "setup", "archive"]) {
	test(`publisher withholds at ${phase} without creating receipts`, async (t) => {
		const cwd = await mkdtemp(join(tmpdir(), "publisher-"));
		t.after(() => rm(cwd, { recursive: true, force: true }));
		const run = "workflow_run_00000000-0000-4000-8000-000000000001";
		const probe = `probe-${run}`;
		await mkdir(join(cwd, ".first-light", probe), { recursive: true });
		await writeFile(join(cwd, "empty.zip"), "");
		const args = [
			"--run-id",
			run,
			"--proof",
			"empty.zip",
			"--target",
			"fixture",
		];
		if (phase === "arguments") args.push("--unknown");
		const cli = fileURLToPath(new URL("../src/publish.ts", import.meta.url));
		const env: NodeJS.ProcessEnv = {};
		if (process.env.NODE_V8_COVERAGE)
			env.NODE_V8_COVERAGE = process.env.NODE_V8_COVERAGE;
		if (phase === "archive") env.FIRST_LIGHT_GITHUB_TOKEN = "fixture-only";
		const result = spawnSync(
			process.execPath,
			[
				"--import",
				`data:text/javascript,${encodeURIComponent(isolatePublisher)}`,
				cli,
				...args,
			],
			{ cwd, env, encoding: "utf8", timeout: 10000, maxBuffer: 65536 },
		);
		assert.ifError(result.error);
		assert.equal(result.signal, null);
		assert.equal(result.status, 1);
		assert.equal(result.stdout, "");
		assert.deepEqual(JSON.parse(result.stderr), {
			stage: 4,
			result: "withheld",
			phase,
		});
		assert.deepEqual((await readdir(cwd)).sort(), [
			".first-light",
			"empty.zip",
		]);
		assert.deepEqual(await readdir(join(cwd, ".first-light")), [probe]);
		assert.deepEqual(await readdir(join(cwd, ".first-light", probe)), []);
		assert.equal(await readFile(join(cwd, "empty.zip"), "utf8"), "");
	});
}

const id = "workflow_run_762b8e25-3765-470a-b785-1d42f016e8b0";
test("draft receipts cannot move between intents or journal steps", () => {
	const binding = hash("one"),
		value = "7",
		record = {
			value,
			checksum: hash(JSON.stringify([binding, "draft", value])),
		};
	assert.equal(journalValue(record, binding, "draft"), value);
	assert.throws(() => journalValue(record, hash("two"), "draft"));
	assert.throws(() => journalValue(record, binding, "ref"));
	assert.throws(() =>
		journalValue({ ...record, value: "8" }, binding, "draft"),
	);
});
test("candidate snapshot rejects stale refs and foreign draft heads", async () => {
	const d = {
		binding: "",
		dir: "",
		spec: "",
		pr: 7,
		branch: branchFor(id),
		head: "ff4965bf931948d1fde33872787b6af41f126893" as const,
	};
	const h = {
		repo: { full_name: repo },
		sha: "59061e151c39c02e5c674b8341cf82fc21a58d6f",
		ref: d.branch,
	};
	const pr = {
		number: 7,
		state: "open",
		draft: true,
		merged_at: null,
		head: h,
		base: { ...h, ref: "main", sha: base },
	};
	await assert.rejects(
		snapshot(d, async (path) =>
			path === "pulls/7"
				? pr
				: { ref: "refs/heads/main", object: { type: "commit", sha: d.head } },
		),
	);
	await assert.rejects(
		snapshot(d, async () => ({
			...pr,
			head: { ...h, repo: { full_name: "foreign" } },
		})),
	);
});
test("follow-up preserves pinned bytes and adds the exact error expectation", () => {
	const pinned = Buffer.from("describe('inRange', () => {\n});\n");
	assert.deepEqual(
		followup(pinned),
		Buffer.from(
			[
				"describe('inRange', () => {",
				"",
				"  it('rejects equal numeric bounds', () => {",
				"    expect(() => inRange(1, 5, 5)).toThrow(",
				"      'The maximum value must be greater than the minimum value.'",
				"    );",
				"  });",
				"});",
				"",
			].join("\n"),
		),
	);
	assert.throws(() =>
		followup(Buffer.from("describe('inRange', () => {\r\n});\r\n")),
	);
});
test("candidate snapshot accepts both recorded bases only against pinned live refs", async () => {
	const main = "f462ef8ef882811719cde2479e068b9b935d1510",
		head = "59061e151c39c02e5c674b8341cf82fc21a58d6f";
	const pinned = Buffer.from("describe('inRange', () => {\n});\n"),
		parent = Buffer.from("parent");
	const d = {
		binding: "",
		dir: "",
		spec: hash(parent),
		pr: 7,
		branch: branchFor(id),
		head: "ff4965bf931948d1fde33872787b6af41f126893" as const,
	};
	const spec = "src/math/inRange.spec.ts",
		files = [{ filename: spec, status: "modified" }],
		repository = { full_name: repo };
	const lintFix = "99f51e383524e31c5a335a618706efcb0ce23304";
	const modified = {
		filename: ".github/scripts/stage4-candidate.mjs",
		status: "modified",
	};
	const comparison = {
		status: "ahead",
		merge_base_commit: { sha: main },
		ahead_by: 1,
		behind_by: 0,
		total_commits: 1,
		commits: [{ sha: lintFix, parents: [{ sha: main }] }],
		files: [modified],
	};
	const sonarFix = "c126465c9386f9ce7ef55286f493966f8c5ff399";
	const repair = {
		...comparison,
		merge_base_commit: { sha: lintFix },
		commits: [{ sha: sonarFix, parents: [{ sha: lintFix }] }],
		files: [
			{ filename: "tests/stage4-candidate.test.mjs", status: "added" },
			{ filename: "vitest.config.mts", status: "modified" },
			{
				filename: ".github/workflows/stage4-candidate-sonar.yml",
				status: "modified",
			},
			modified,
		],
	};
	const run = (
		recorded: string,
		liveMain = main,
		diff = comparison,
		next = repair,
	) =>
		snapshot(d, async (path) => {
			if (path === "pulls/7")
				return {
					number: 7,
					state: "open",
					draft: true,
					merged_at: null,
					head: { ref: d.branch, sha: head, repo: repository },
					base: { ref: "main", sha: recorded, repo: repository },
				};
			for (const [branch, sha] of [
				["main", liveMain],
				[d.branch, head],
			])
				if (path === `git/ref/heads/${branch}`)
					return {
						ref: `refs/heads/${branch}`,
						object: { type: "commit", sha },
					};
			if (path === `compare/${lintFix}...${sonarFix}`) return next;
			if (path === `compare/${main}...${lintFix}`) return diff;
			if (path === `compare/${base}...${main}`)
				return {
					status: "ahead",
					merge_base_commit: { sha: base },
					files: [
						{ filename: ".github/workflows/verify.yml", status: "modified" },
					],
				};
			if (path === "pulls/7/files?per_page=2") return { items: files };
			for (const [sha, ancestor] of [
				[d.head, base],
				[head, d.head],
			])
				if (path === `commits/${sha}?per_page=2`)
					return { sha, parents: [{ sha: ancestor }], files };
			for (const [sha, bytes] of [
				[base, pinned],
				[d.head, parent],
				[head, followup(pinned)],
			] as const)
				if (path === `contents/${spec}?ref=${sha}`)
					return {
						type: "file",
						path: spec,
						encoding: "base64",
						content: bytes.toString("base64"),
					};
			throw Error(`Unexpected fixture request ${path}`);
		});
	for (const recorded of [base, main])
		for (const liveMain of [main, lintFix, sonarFix])
			assert.deepEqual(await run(recorded, liveMain), {
				current: main,
				liveMain,
				head,
			});
	await assert.rejects(run(main, head));
	for (const change of [
		{ ahead_by: 2 },
		{ commits: [{ sha: lintFix, parents: [{ sha: base }] }] },
		{ files: [{ ...modified, filename: spec }] },
		{ files: [{ ...modified, status: "added" }] },
		{ files: [modified, ...files] },
	])
		await assert.rejects(run(main, lintFix, { ...comparison, ...change }));
	await assert.rejects(run(main, sonarFix, { ...comparison, behind_by: 1 }));
	for (const change of [
		{ merge_base_commit: { sha: main } },
		{ ahead_by: 2 },
		{
			commits: [{ sha: sonarFix, parents: [{ sha: lintFix }, { sha: main }] }],
		},
		{ commits: [{ sha: head, parents: [{ sha: lintFix }] }] },
		{ files: repair.files.slice(1) },
		{ files: [...repair.files, ...files] },
		{ files: [modified, ...repair.files.slice(1)] },
		{
			files: [
				{ filename: "tests/stage4-candidate.test.mjs", status: "modified" },
				...repair.files.slice(1),
			],
		},
	])
		await assert.rejects(
			run(main, sonarFix, comparison, { ...repair, ...change }),
		);
	await assert.rejects(run(head));
	await assert.rejects(run("7e56e8d37c7e9f5f200a7b5a002f95f6b83d044a"));
});
test("candidate proof requires the pinned manual scanner and Verify run", async () => {
	const workflow = {
		name: "Scanner",
		id: 4,
		path: ".github/workflows/stage4-candidate-sonar.yml",
	};
	const repository = { full_name: repo };
	const run = {
		...workflow,
		id: 50824080513,
		workflow_id: 4,
		head_branch: "main",
		head_sha: "f462ef8ef882811719cde2479e068b9b935d1510",
		event: "workflow_dispatch",
		status: "completed",
		conclusion: "success",
		run_attempt: 1,
		repository,
		head_repository: repository,
	};
	const read = (change: Partial<typeof run>) =>
		scannerRun(async (path) => {
			if (path === "actions/workflows/stage4-candidate-sonar.yml")
				return workflow;
			assert.equal(path, `actions/runs/${run.id}`);
			return { ...run, ...change };
		}, run.id);
	assert.deepEqual(await read({}), run);
	await assert.rejects(read({ event: "workflow_run" }));
	await assert.rejects(read({ head_sha: base }));
	assert.equal(receiptVerifyId("50822167130"), 50822167130);
	assert.throws(() => receiptVerifyId(50822167131));
});
test("only one successful Sonar check on the candidate can support its PR gate", () => {
	const row = {
		id: 1,
		name: "SonarCloud Code Analysis",
		app: { slug: "sonarqubecloud" },
		head_sha: candidateHead,
		status: "completed",
		conclusion: "success",
		details_url:
			"https://sonarcloud.io/dashboard?id=abhixhek7_first-light-target&pullRequest=1",
	};
	const read = (...rows: (typeof row)[]) =>
		publicCheck({ total_count: rows.length, check_runs: rows });
	assert.equal(read(row).id, 1);
	assert.throws(() => read());
	assert.throws(() => read(row, row));
	for (const change of [
		{ head_sha: base },
		{ app: { slug: "other" } },
		{ name: "Verify" },
		{ status: "queued" },
		{ conclusion: "failure" },
		{ details_url: row.details_url.split("&")[0]! },
	])
		assert.throws(() => read({ ...row, ...change }));
});
test("candidate receipt requires exactly the seven publisher fields", () => {
	const keys = [
		"pr",
		"headSha",
		"baseSha",
		"verifiedRun",
		"scannerWorkflowId",
		"scannerRunId",
		"ceTaskId",
	];
	const shape = Object.fromEntries(keys.map((k) => [k, null]));
	checkReceiptFields(shape);
	assert.throws(() => checkReceiptFields({ ...shape, stage: "candidate" }));
	for (const k of keys) {
		const incomplete = { ...shape };
		delete incomplete[k];
		assert.throws(() => checkReceiptFields(incomplete));
	}
});
test("both successful steps must belong to the pinned job", () => {
	const names = [
		"Candidate scan and existing quality gate",
		"Record successful candidate scan",
	];
	const steps = names.map((name) => ({
		name,
		status: "completed",
		conclusion: "success",
	}));
	const job = { id: 156853914838, steps };
	assert.deepEqual(scannerSteps(job), names);
	assert.throws(() => scannerSteps({ ...job, id: 1 }));
	for (const s of steps) {
		const others = steps.filter((step) => step !== s);
		for (const invalid of [
			others,
			[...steps, s],
			[...others, { ...s, conclusion: "skipped" }],
		])
			assert.throws(() => scannerSteps({ ...job, steps: invalid }));
	}
});
function fixture() {
	const guard = "  if (minimum >= maximum) {",
		analysis = {
			key: "e49bb0d0-9d84-4345-a249-404e96aba04f",
			revision: base,
			date: "2026-12-20T16:40:25+0000",
		};
	const signal = {
		sha: base,
		guard,
		source: "\n".repeat(47) + guard,
		spec: "describe('inRange', () => {\n});\n",
		contract: "",
		analysis,
		evidence: { line: 48, lineHits: 1, conditions: 2, coveredConditions: 2 },
	};
	const raw = JSON.stringify({
		runId: id,
		targetSha: base,
		analysis,
		location: file,
		evidence: signal.evidence,
		gate: "OK",
		test: "it('rejects equal numeric bounds', () => { expect(() => inRange(1, 5, 5)).toThrow(); });",
		replacement: "  if (minimum > maximum) {",
		decision: "withheld pending proof",
	});
	const p = prepare(raw, signal),
		runs = trials.map((trial, i) => ({
			trial,
			passed: i === 2 || i === 4 ? 3 : 2,
			failed: Number(i === 3),
			skipped: 0,
			todo: 0,
			delta: Number(i >= 2),
			assertions: hash(i < 2 ? "original" : i === 3 ? "failed" : "passed"),
		}));
	const r = {
		run: "123",
		link: "https://github.com/abhixhek7/first-light/actions/runs/123",
		proposalRun: id,
		commit: base,
		gate: "OK",
		analysis: analysis.key,
		proposalDigest: hash(raw),
		sourceDigest: hash(p.source),
		specDigest: hash(p.augmented),
		yarnDigest:
			"1fe4e1193cbcd13a48d8f436bb17d3c672b049a5e32a758aab9866a073db1702",
		decision:
			"Comparison proven. Review the proposed assertion. PR and readiness withheld.",
		runs,
		outcomes: runs.map(
			(x) =>
				`${x.trial} — ${x.passed} passed, ${x.failed} failed, 0 skipped, 0 todo`,
		),
	};
	return { raw, signal, r, p };
}
test("only the prepared spec bound to the authenticated evidence is returned", () => {
	const { r, raw, signal, p } = fixture(),
		read = (v: Record<string, unknown>) => bind(v, "123", id, raw, signal);
	assert.equal(read(r), p.augmented);
	for (const key of [
		"proposalRun",
		"run",
		"commit",
		"analysis",
		"gate",
		"proposalDigest",
		"specDigest",
		"sourceDigest",
		"outcomes",
		"runs",
	])
		assert.throws(() => read({ ...r, [key]: null }));
	for (const change of [
		{ delta: 2 },
		{ assertions: hash("different") },
		{ passed: 1 },
	])
		assert.throws(() =>
			read({
				...r,
				runs: r.runs.map((x, i) => (i === 4 ? { ...x, ...change } : x)),
			}),
		);
	assert.throws(() => evidence(Buffer.from("{}")));
	assert.throws(() =>
		bind(r, "123", id, raw, { ...signal, sha: "a".repeat(40) }),
	);
});
test("fresh reconciliation adopts a successful POST despite lost response and receipt", async (t) => {
	const records = new Map<string, string>(),
		j = {
			get: async (k: string) => records.get(k) ?? null,
			put: async (k: string, v: string) => {
				records.set(k, v);
			},
		};
	let head: string | null = null,
		pr: number | null = null,
		posts = 0;
	const draft = github("unused").target(id, "base spec", "desired spec").draft;
	t.mock.method(
		globalThis,
		"fetch",
		async (url: string, options: RequestInit) => {
			assert.equal(url, `https://api.github.com/repos/${repo}/pulls`);
			assert.equal(options.redirect, "error");
			assert.equal(options.method, "POST");
			const body = JSON.parse(String(options.body));
			assert.equal(body.draft, true);
			assert.equal(body.base, "main");
			assert.equal(body.head, branchFor(id));
			posts++;
			pr = 71;
			throw Error("response lost");
		},
	);
	const remote = {
		main: async () => {},
		head: async () => head,
		pulls: async () => pr,
		createRef: async () => {
			head = base;
		},
		commit: async () => {
			head = "a".repeat(40);
		},
		verify: async (h: string) => {
			assert.equal(h, "a".repeat(40));
		},
		draft,
	};
	const restart = () => reconcile({ ...remote }, { ...j }, () => {});
	await assert.rejects(restart(), /response lost/);
	assert.equal(records.has("draft"), false);
	assert.equal(await restart(), 71);
	records.delete("draft");
	assert.equal(await restart(), 71);
	assert.equal(posts, 1);
	pr = 72;
	await assert.rejects(restart());
	assert.equal(posts, 1);
});
const specPath = "src/math/inRange.spec.ts";
const baseFile = {
	type: "file",
	path: specPath,
	encoding: "base64",
	content: "YmVm\nb3Jl\n",
	sha: "b".repeat(40),
};
test("write adapter can only create the pinned ref and replace the spec with a blob precondition", async (t) => {
	const branch = branchFor(id),
		original = "before",
		desired = "after",
		target = github("unused").target(id, original, desired);
	const expected = [
		["POST", "git/refs", { ref: `refs/heads/${branch}`, sha: base }],
		["GET", `contents/${specPath}?ref=${base}`],
		[
			"PUT",
			"contents/src/math/inRange.spec.ts",
			{
				branch,
				message: "Test equal numeric bounds",
				sha: baseFile.sha,
				content: Buffer.from(desired).toString("base64"),
			},
		],
	];
	t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
		const call = expected.shift();
		assert.ok(call);
		assert.equal(url, `https://api.github.com/repos/${repo}/${call[1]}`);
		assert.equal(opts.method, call[0]);
		assert.equal(opts.redirect, "error");
		if (opts.method === "GET") {
			assert.equal(opts.body, undefined);
			return Response.json(baseFile);
		}
		assert.deepEqual(JSON.parse(String(opts.body)), call[2]);
		return Response.json({});
	});
	await target.createRef();
	await target.commit();
	assert.deepEqual(expected, []);
});
test("invalid pinned contents prevent the write", async (t) => {
	let response = baseFile;
	const calls: unknown[] = [];
	t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
		calls.push([opts.method, url]);
		return Response.json(response);
	});
	for (const change of [
		{ content: "c3RhbGU=" },
		{ sha: "bad" },
		{ path: "another.ts" },
		{ type: "dir" },
		{ encoding: "utf8" },
	]) {
		response = { ...baseFile, ...change };
		await assert.rejects(
			github("unused").target(id, "before", "after").commit(),
		);
		assert.deepEqual(calls.splice(0), [
			[
				"GET",
				`https://api.github.com/repos/${repo}/contents/${specPath}?ref=${base}`,
			],
		]);
	}
});
test("candidate verification binds tree, file metadata and pinned contents", async (t) => {
	const head = "a".repeat(40);
	const blobId = "c".repeat(40);
	const root = "1".repeat(40);
	const contents = { ...baseFile, sha: blobId, content: "YWZ0\nZXI=" };
	const metadata = { filename: specPath, status: "modified", sha: blobId };
	const commit = {
		sha: head,
		parents: [{ sha: base }],
		commit: { tree: { sha: root } },
		files: [metadata],
	};
	const rows = new Map<string, unknown>([
		[`commits/${head}?per_page=2`, commit],
		[`contents/${specPath}?ref=${head}`, contents],
	]);
	let tree = root;
	for (const [i, path] of specPath.split("/").entries()) {
		const leaf = i === 2;
		const sha = leaf ? blobId : String(i + 2).repeat(40);
		rows.set(`git/trees/${tree}`, {
			sha: tree,
			truncated: false,
			tree: [
				{
					path,
					sha,
					type: leaf ? "blob" : "tree",
					mode: leaf ? "100644" : "040000",
				},
			],
		});
		tree = sha;
	}
	t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
		assert.equal(opts.method, "GET");
		return Response.json(
			rows.get(url.slice(`https://api.github.com/repos/${repo}/`.length)),
		);
	});
	const target = github("unused").target(id, "before", "after");
	await target.verify(head);
	metadata.sha = baseFile.sha;
	await assert.rejects(target.verify(head));
	metadata.sha = blobId;
	contents.sha = baseFile.sha;
	await assert.rejects(target.verify(head));
	contents.sha = blobId;
	contents.content = baseFile.content;
	await assert.rejects(target.verify(head));
});
test("archive digest must belong to the exact successful pinned dispatch", async (t) => {
	const repository = { full_name: "abhixhek7/first-light" },
		digest = "3a748d845b96f7e25416fd98aa9c6926d11a90959f21ddebe29b024c7ee4642a";
	const run = {
		id: 50729594138,
		name: "Stage 2 proof",
		head_sha: entry,
		head_branch: "main",
		path: ".github/workflows/proof.yml",
		event: "workflow_dispatch",
		status: "completed",
		conclusion: "success",
		run_attempt: 1,
		repository,
		head_repository: repository,
	};
	const artifact = {
		id: 17408357737,
		workflow_run: { id: run.id },
		name: "stage-2-evidence",
		digest: `sha256:${digest}`,
	};
	let current = { ...run },
		returned = { ...artifact };
	t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
		assert.equal(opts.method, "GET");
		assert.equal(opts.redirect, "error");
		assert.ok(
			url.startsWith(
				"https://api.github.com/repos/abhixhek7/first-light/actions/",
			),
		);
		if (url.endsWith("/runs/50729594138")) return Response.json(current);
		assert.ok(
			url.endsWith(
				"/runs/50729594138/artifacts?name=stage-2-evidence&per_page=2",
			),
		);
		return Response.json({ total_count: 1, artifacts: [returned] });
	});
	const api = github("unused");
	assert.equal(await api.authenticate(digest), "50729594138");
	await assert.rejects(api.authenticate(hash("edited")));
	for (const change of [
		{ id: 1 },
		{ digest: `sha256:${hash("edited")}` },
		{ workflow_run: { id: 50725602335 } },
	]) {
		returned = { ...artifact, ...change };
		await assert.rejects(api.authenticate(digest));
	}
	returned = artifact;
	for (const change of [
		{ id: 50725602335 },
		{ head_sha: base },
		{ conclusion: "failure" },
		{ event: "pull_request" },
		{ head_repository: { full_name: "another/repo" } },
		{ run_attempt: 2 },
	]) {
		current = { ...run, ...change };
		await assert.rejects(api.authenticate(digest));
	}
});
test("scope excludes other branches and existing closed or foreign pulls", async (t) => {
	const api = github("unused");
	for (const v of ["main", "../main", id + "/other"])
		assert.throws(() => api.target(v, "", ""));
	const target = api.target(id, "a", "b"),
		h = "a".repeat(40),
		head = { ref: branchFor(id), sha: h, repo: { full_name: repo } },
		b = { ref: "main", sha: base, repo: { full_name: repo } };
	let item = {
		draft: true,
		state: "closed",
		merged_at: null,
		number: 1,
		head,
		base: b,
	};
	t.mock.method(globalThis, "fetch", async (url: string) => {
		assert.ok(
			url.startsWith(
				`https://api.github.com/repos/${repo}/pulls?state=all&head=abhixhek7%3A`,
			),
		);
		return Response.json([item]);
	});
	await assert.rejects(target.pulls(h));
	item = {
		...item,
		state: "open",
		head: { ...head, repo: { full_name: "other/repo" } },
	};
	await assert.rejects(target.pulls(h));
});
