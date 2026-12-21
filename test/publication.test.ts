import assert from "node:assert/strict";
import test from "node:test";
import { base, branchFor, entry, github, repo } from "../src/github.ts";
import { bind, evidence, reconcile } from "../src/publication.ts";
import { hash, trials } from "../src/compare.ts";
import { prepare } from "../src/proof.ts";
import { createHash } from "node:crypto";
import { journalValue } from "../src/candidate-evidence.ts";
import { followup, snapshot } from "../src/candidate.ts";
import { file } from "../src/signal.ts";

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
	const main = "7e56e8d37c7e9f5f200a7b5a002f95f6b83d044a",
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
	const run = (recorded: string) =>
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
				["main", main],
				[d.branch, head],
			])
				if (path === `git/ref/heads/${branch}`)
					return {
						ref: `refs/heads/${branch}`,
						object: { type: "commit", sha },
					};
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
		assert.deepEqual(await run(recorded), { current: main, head });
	await assert.rejects(run(head));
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
test("write adapter can only create the pinned ref and replace the spec with a blob precondition", async (t) => {
	const branch = branchFor(id),
		original = "before",
		desired = "after",
		target = github("unused").target(id, original, desired);
	const expected = [
		["POST", "git/refs", { ref: `refs/heads/${branch}`, sha: base }],
		[
			"PUT",
			"contents/src/math/inRange.spec.ts",
			{
				branch,
				message: "Test equal numeric bounds",
				sha: createHash("sha1").update("blob 6\0before").digest("hex"),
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
		assert.deepEqual(JSON.parse(String(opts.body)), call[2]);
		return Response.json({});
	});
	await target.createRef();
	await target.commit();
	assert.deepEqual(expected, []);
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
