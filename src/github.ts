import { createHash } from "node:crypto";
import { object, spec } from "./compare.ts";
import { requireValid as check } from "./signal.ts";

export const repo = "abhixhek7/first-light-target";
export const base = "3aef7aa1474296bb8cfc74ae96ce8add737d4c8c";
export const entry = "f4a13d8afcb13ca58ca09ad615244d599850a3c3";
const origin = "https://api.github.com/repos/";
const proofRepo = "abhixhek7/first-light";
const sha = (v: unknown): v is string =>
	typeof v === "string" && /^[a-f0-9]{40}$/u.test(v);
export function branchFor(id: string) {
	check(
		/^workflow_run_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
			id,
		),
	);
	return "first-light/stage4-recovery-" + id.slice(13);
}
function blob(text: string) {
	return createHash("sha1")
		.update(`blob ${Buffer.byteLength(text)}\0`)
		.update(text)
		.digest("hex");
}
export function github(token: string) {
	check(token && !/\s/.test(token));
	let budget = 96;
	async function request(
		repository: string,
		path: string,
		method = "GET",
		payload?: unknown,
		missing = false,
	) {
		check(--budget >= 0);
		const r = await fetch(origin + repository + "/" + path, {
			method,
			redirect: "error",
			signal: AbortSignal.timeout(15000),
			headers: {
				Authorization: `Bearer ${token}`,
				Accept: "application/vnd.github+json",
				"Content-Type": "application/json",
			},
			...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
		});
		if (missing && r.status === 404) {
			await r.body?.cancel();
			return null;
		}
		check(r.ok && !r.headers.get("link")?.includes('rel="next"') && r.body);
		const chunks: Uint8Array[] = [];
		let bytes = 0;
		for await (const chunk of r.body) {
			bytes += chunk.length;
			check(bytes <= 262144);
			chunks.push(chunk);
		}
		const decoded: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
		check(decoded !== null);
		return decoded;
	}
	return {
		async authenticate(digest: string) {
			const approved = 50729594138;
			check(
				digest ===
					"3a748d845b96f7e25416fd98aa9c6926d11a90959f21ddebe29b024c7ee4642a",
			);
			const r = object(await request(proofRepo, `actions/runs/${approved}`));
			check(
				r.id === approved &&
					r.name === "Stage 2 proof" &&
					r.head_sha === entry &&
					r.head_branch === "main" &&
					r.path === ".github/workflows/proof.yml" &&
					r.event === "workflow_dispatch" &&
					r.status === "completed" &&
					r.conclusion === "success" &&
					object(r.repository).full_name === proofRepo &&
					object(r.head_repository).full_name === proofRepo &&
					r.run_attempt === 1,
			);
			const a = object(
				await request(
					proofRepo,
					`actions/runs/${r.id}/artifacts?name=stage-2-evidence&per_page=2`,
				),
			);
			check(
				a.total_count === 1 &&
					Array.isArray(a.artifacts) &&
					a.artifacts.length === 1,
			);
			const artifact = object(a.artifacts[0]);
			check(
				artifact.id === 17408357737 &&
					artifact.name === "stage-2-evidence" &&
					artifact.digest === `sha256:${digest}` &&
					object(artifact.workflow_run).id === r.id,
			);
			return String(r.id);
		},
		target(id: string, original: string, desired: string) {
			const branch = branchFor(id),
				contents = `contents/${spec}`;
			const get = (path: string) => request(repo, path);
			async function checkTree(root: string, desiredText: string) {
				let tree = root;
				for (const part of spec.split("/")) {
					check(sha(tree));
					const t = object(await get(`git/trees/${tree}`));
					check(
						t.sha === tree && t.truncated === false && Array.isArray(t.tree),
					);
					const entries = t.tree.map(object).filter((x) => x.path === part);
					check(entries.length === 1);
					const e = entries[0];
					check(e && sha(e.sha));
					tree = e.sha;
					if (part === "inRange.spec.ts")
						check(
							e.type === "blob" &&
								e.mode === "100644" &&
								tree === blob(desiredText),
						);
					else check(e.type === "tree" && e.mode === "040000");
				}
			}
			async function ref(name: string, missing = false) {
				const value = await request(
					repo,
					`git/ref/heads/${name}`,
					"GET",
					undefined,
					missing,
				);
				if (value === null && missing) return null;
				const r = object(value),
					o = object(r.object);
				check(
					r.ref === `refs/heads/${name}` && o.type === "commit" && sha(o.sha),
				);
				return o.sha;
			}
			return {
				async main() {
					check((await ref("main")) === base);
				},
				head: () => ref(branch, true),
				async pulls(head: string | null) {
					const rows = await get(
						`pulls?state=all&head=abhixhek7%3A${encodeURIComponent(branch)}&base=main&per_page=2`,
					);
					check(Array.isArray(rows) && rows.length <= 1);
					if (!rows.length) return null;
					const p = object(rows[0]),
						h = object(p.head),
						b = object(p.base);
					check(
						p.state === "open" &&
							p.draft === true &&
							p.merged_at === null &&
							h.ref === branch &&
							h.sha === head &&
							b.ref === "main" &&
							b.sha === base &&
							[h, b].every((x) => object(x.repo).full_name === repo) &&
							typeof p.number === "number" &&
							Number.isSafeInteger(p.number) &&
							p.number > 0,
					);
					return p.number;
				},
				async createRef() {
					await request(repo, "git/refs", "POST", {
						ref: `refs/heads/${branch}`,
						sha: base,
					});
				},
				async commit() {
					await request(repo, contents, "PUT", {
						branch,
						sha: blob(original),
						message: "Test equal numeric bounds",
						content: Buffer.from(desired).toString("base64"),
					});
				},
				async verify(head: string) {
					check(sha(head) && head !== base);
					const c = object(await get(`commits/${head}?per_page=2`));
					check(
						c.sha === head &&
							Array.isArray(c.parents) &&
							c.parents.length === 1 &&
							object(c.parents[0]).sha === base &&
							Array.isArray(c.files) &&
							c.files.length === 1,
					);
					const tree = object(object(c.commit).tree).sha;
					check(sha(tree));
					await checkTree(tree, desired);
					const f = object(c.files[0]);
					check(
						f.filename === spec &&
							f.status === "modified" &&
							f.sha === blob(desired),
					);
					const content = object(await get(`${contents}?ref=${head}`));
					check(
						content.type === "file" &&
							content.sha === blob(desired) &&
							content.encoding === "base64" &&
							typeof content.content === "string" &&
							content.content.replace(/\n/g, "") ===
								Buffer.from(desired).toString("base64"),
					);
				},
				async draft() {
					await request(repo, "pulls", "POST", {
						head: branch,
						base: "main",
						draft: true,
						title: "Test equal numeric bounds",
						body: "Stage 4 assertion only. Candidate verification is pending.",
					});
				},
			};
		},
	};
}
