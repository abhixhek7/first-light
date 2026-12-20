import assert from "node:assert/strict";
import {
	access,
	mkdir,
	readFile,
	readdir,
	realpath,
	stat,
	writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import test from "node:test";
import { hash, spec, title, trials } from "../src/compare.ts";
import { runProof } from "../src/proof.ts";
import { file } from "../src/signal.ts";

const sha = "3aef7aa1474296bb8cfc74ae96ce8add737d4c8c";
const yarn = ".yarn/releases/yarn-4.12.0.cjs";
const guard = "  if (minimum >= maximum) {";
const signal = {
	sha,
	guard,
	source: "\n".repeat(47) + guard,
	contract: "",
	spec: "describe('inRange', () => {\n});\n",
	analysis: { key: "analysis", revision: sha, date: "2026-01-01" },
	evidence: { line: 48, lineHits: 2, conditions: 2, coveredConditions: 2 },
};
const proposal = {
	runId: "offline",
	targetSha: sha,
	analysis: signal.analysis,
	evidence: signal.evidence,
	location: file,
	gate: "OK",
	decision: "withheld pending proof",
	replacement: guard.replace(">=", ">"),
	test: `it('${title}', () => { expect(() => inRange(1, 2, 2)).toThrow(); });`,
};
function evidence(added: boolean, failed: boolean, drift: boolean) {
	const labels = [drift ? "different" : "existing", ...(added ? [title] : [])];
	return {
		success: !failed,
		numFailedTestSuites: +failed,
		numTotalTestSuites: 1,
		numPassedTestSuites: +!failed,
		numPendingTestSuites: 0,
		numFailedTests: +failed,
		numPendingTests: 0,
		numTodoTests: 0,
		numPassedTests: labels.length - +failed,
		numTotalTests: labels.length,
		testResults: [
			{
				name: `/work/${spec}`,
				message: "",
				status: failed ? "failed" : "passed",
				assertionResults: labels.map((label) => ({
					ancestorTitles: ["inRange"],
					title: label,
					fullName: `inRange ${label}`,
					status: failed && label === title ? "failed" : "passed",
					failureMessages:
						failed && label === title
							? ["expected [Function] to throw an error"]
							: [],
				})),
			},
		],
	};
}
const mount = (src: string, dst: string, writable = false) => [
	"--mount",
	`type=bind,src=${src},dst=${dst}${writable ? "" : ",readonly"}`,
];
const prefix = (installTmp?: string) => [
	"run",
	"--rm",
	"--network",
	installTmp ? "bridge" : "none",
	"--read-only",
	"--cap-drop",
	"ALL",
	"--security-opt",
	"no-new-privileges",
	"--user",
	"123:456",
	"--pids-limit",
	"512",
	"--memory",
	"5g",
	"--cpus",
	"2",
	...(installTmp
		? mount(installTmp, "/tmp", true)
		: ["--tmpfs", "/tmp:rw,size=512m,mode=1777"]),
	"-e",
	installTmp ? "HOME=/tmp" : "HOME=/scratch",
	"-e",
	"YARN_ENABLE_SCRIPTS=false",
	"-e",
	"YARN_ENABLE_TELEMETRY=false",
	"-e",
	"YARN_ENABLE_GLOBAL_CACHE=false",
	...(installTmp
		? []
		: [
				"-e",
				"TMPDIR=/scratch",
				"-e",
				"XDG_CACHE_HOME=/scratch",
				"-e",
				"npm_config_offline=true",
				"-e",
				"npm_config_audit=false",
				"-e",
				"npm_config_fund=false",
			]),
	"-w",
	"/work",
];
const node = ["node:24.16.0-bookworm-slim", "node", yarn];
const tree = new Map([
	[file, signal.source],
	[spec, signal.spec],
	["package.json", "{}"],
	["node_modules/placeholder", ""],
	[".scripts/postbuild.sh", ""],
	["benchmarks/input", ""],
	["tests/check-dist.spec.ts", ""],
	[yarn, "tiny yarn"],
]);
type Mode =
	| "success"
	| "pack"
	| "build"
	| "digest"
	| "exit"
	| "interrupt"
	| "invalid"
	| "stderr"
	| "drift";
function harness(mode: Mode) {
	const scratches = new Set<string>();
	const backings = new Set<string>();
	const probes = new Set<string>();
	const dirs = new Set<string>();
	const commands: string[] = [];
	let root = "";
	const run: Parameters<typeof runProof>[3] = async (cmd, args, opts) => {
		commands.push(cmd);
		const env = { PATH: "/usr/bin:/bin" };
		const ok = { stdout: "", stderr: "" };
		if (cmd === "git") {
			assert.deepEqual(opts.env, {
				...env,
				GIT_NO_LAZY_FETCH: "1",
				GIT_CONFIG_GLOBAL: "/dev/null",
				GIT_CONFIG_NOSYSTEM: "1",
			});
			const git = ["--no-replace-objects", "-C", ".first-light/target"];
			if (commands.length === 1) {
				assert.deepEqual(args, [...git, "ls-tree", "-rz", sha]);
				return {
					...ok,
					stdout: [...tree.keys()]
						.map((path) => `100644 blob ${"a".repeat(40)}\t${path}\0`)
						.join(""),
				};
			}
			const tar = args.at(-2);
			assert.ok(tar);
			root = dirname(tar);
			assert.equal(root, await realpath(root));
			assert.deepEqual(args, [
				...git,
				"-c",
				"tar.umask=0022",
				"archive",
				"--format=tar",
				"-o",
				join(root, "tree.tar"),
				sha,
			]);
			return ok;
		}
		assert.deepEqual(opts.env, env);
		const clean = join(root, "clean"),
			work = join(root, "install");
		if (cmd === "tar") {
			assert.deepEqual(args, ["-xpf", join(root, "tree.tar"), "-C", clean]);
			for (const [path, text] of tree) {
				await mkdir(dirname(join(clean, path)), { recursive: true });
				await writeFile(
					join(clean, path),
					path === yarn && mode === "digest" ? "changed" : text,
				);
			}
			return ok;
		}
		assert.equal(cmd, "docker");
		const installTmp = join(root, "install-tmp");
		if (commands.length === 4) {
			assert.equal(await realpath(installTmp), installTmp);
			assert.deepEqual(await readdir(installTmp), []);
			if (process.getuid) {
				const info = await stat(installTmp);
				assert.equal(info.uid, process.getuid());
				assert.equal(info.mode & 0o777, 0o700);
			}
			await writeFile(join(installTmp, "mirror"), "temporary");
			assert.deepEqual(args, [
				...prefix(installTmp),
				...mount(work, "/work", true),
				...node,
				"install",
				"--immutable",
				"--mode=skip-build",
			]);
			await mkdir(join(work, ".yarn/cache"));
			await writeFile(join(work, ".pnp.cjs"), "dependencies");
			return ok;
		}
		await assert.rejects(access(installTmp), { code: "ENOENT" });
		const i = dirs.size,
			mutant = i === 1 || i === 3,
			added = i >= 2;
		const result = args.find((arg) => arg.endsWith(",dst=/result"));
		assert.ok(result);
		const dir = result.slice("type=bind,src=".length, -",dst=/result".length);
		assert.equal(dirname(dir), root);
		assert.equal(dirs.has(dir), false);
		assert.deepEqual(await readdir(dir), []);
		const backing = args
			.find((arg) => arg.endsWith(",dst=/work"))
			?.slice("type=bind,src=".length, -",dst=/work".length);
		assert.ok(backing);
		assert.equal(dirname(backing), root);
		assert.deepEqual(await readdir(backing), []);
		assert.equal(backings.has(backing), false);
		for (const previous of backings)
			await assert.rejects(access(previous), { code: "ENOENT" });
		const scratch = args
			.find((arg) => arg.endsWith(",dst=/scratch"))
			?.slice("type=bind,src=".length, -",dst=/scratch".length);
		assert.ok(scratch);
		assert.equal(dirname(scratch), root);
		assert.equal(await realpath(scratch), scratch);
		assert.ok(![dir, backing].includes(scratch));
		assert.deepEqual(await readdir(scratch), []);
		if (process.getuid) {
			const info = await stat(scratch);
			assert.equal(info.uid, process.getuid());
			assert.equal(info.mode & 0o777, 0o700);
		}
		for (const previous of scratches)
			await assert.rejects(access(previous), { code: "ENOENT" });
		scratches.add(scratch);
		await writeFile(join(scratch, "shim"), "temporary");
		backings.add(backing);
		await writeFile(join(backing, "index.js"), "generated");
		const packFailure = mode === "pack" || mode === "build";
		const probe =
			commands.length === 5 || (packFailure && commands.length === 6);
		for (const prior of probes) {
			assert.notEqual(dir, prior);
			await assert.rejects(access(prior), { code: "ENOENT" });
		}
		assert.equal(opts.timeout, probe ? 120000 : 355000);
		const probeArgs =
			commands.length === 5
				? ["pack", "--out", "/result/package.tgz"]
				: ["build"];
		(probe ? probes : dirs).add(dir);
		assert.deepEqual(args, [
			...prefix(),
			...mount(backing, "/work", true),
			...mount(scratch, "/scratch", true),
			...[
				".scripts",
				".yarn",
				"benchmarks",
				"package.json",
				"src",
				"tests",
			].flatMap((entry) => mount(join(clean, entry), `/work/${entry}`)),
			...mount(join(work, ".pnp.cjs"), "/work/.pnp.cjs"),
			...mount(join(work, ".yarn/cache"), "/work/.yarn/cache"),
			"--tmpfs",
			"/work/node_modules:rw,size=256m,mode=1777",
			...(mutant ? mount(join(root, "mutant"), `/work/${file}`) : []),
			...(added ? mount(join(root, "augmented"), `/work/${spec}`) : []),
			...mount(dir, "/result", true),
			...node,
			...(probe
				? probeArgs
				: [
						"vitest",
						"run",
						"--maxWorkers=2",
						"--silent",
						"--reporter=json",
						"--outputFile=/result/result.json",
					]),
		]);
		if (probe) {
			if (commands.length === 5 && packFailure)
				throw Object.assign(new Error("pack rejected"), ok, { code: 1 });
			if (mode === "build")
				throw Object.assign(new Error("build rejected"), ok, { code: 126 });
			return ok;
		}
		assert.equal(
			await readFile(mutant ? join(root, "mutant") : join(clean, file), "utf8"),
			mutant
				? signal.source.replace(guard, proposal.replacement)
				: signal.source,
		);
		assert.equal(
			await readFile(
				added ? join(root, "augmented") : join(clean, spec),
				"utf8",
			),
			added
				? signal.spec.replace("\n});", `\n  ${proposal.test}\n});`)
				: signal.spec,
		);
		const failed = i === 3;
		await writeFile(
			join(dir, "result.json"),
			mode === "invalid"
				? "{"
				: JSON.stringify(evidence(added, failed, mode === "drift" && i === 4)),
		);
		if (mode === "stderr") return { ...ok, stderr: "private diagnostic" };
		if (failed)
			throw Object.assign(new Error("vitest"), ok, {
				code: mode === "exit" ? 2 : 1,
				signal: mode === "interrupt" ? "SIGTERM" : null,
			});
		return ok;
	};
	return { run, commands, dirs, root: () => root };
}
for (const [mode, count] of [
	["success", 5],
	["digest", 0],
	["pack", 0],
	["build", 0],
	["exit", 4],
	["interrupt", 4],
	["invalid", 1],
	["stderr", 1],
	["drift", 5],
] as const) {
	test(`offline proof runner ${mode}`, async () => {
		const h = harness(mode);
		const outcomes: string[] = [];
		const proof = runProof(
			JSON.stringify(proposal),
			outcomes,
			signal,
			h.run,
			"123:456",
			hash("tiny yarn"),
		);
		const packFailure = mode === "pack" || mode === "build";
		if (mode === "success") {
			const result = await proof;
			assert.deepEqual(
				result.runs.map((row) => row.trial),
				[...trials],
			);
			assert.deepEqual(
				result.runs.map((row) => row.delta),
				[0, 0, 1, 1, 1],
			);
			assert.equal(result.runs[2]?.assertions, result.runs[4]?.assertions);
		} else {
			const rejection = packFailure ? /pack rejected/ : /Probe input rejected/;
			await assert.rejects(proof, mode === "invalid" ? SyntaxError : rejection);
			if (mode === "exit" || mode === "interrupt" || mode === "invalid") {
				assert.equal(
					outcomes.at(-1),
					`${trials[count - 1]} — no accepted result`,
				);
			}
		}
		assert.equal(h.dirs.size, count);
		const dockerCount = packFailure ? 3 : count + 2;
		assert.deepEqual(h.commands, [
			"git",
			"git",
			"tar",
			...Array<string>(mode === "digest" ? 0 : dockerCount).fill("docker"),
		]);
		assert.ok(h.root());
		await assert.rejects(access(h.root()), { code: "ENOENT" });
	});
}
