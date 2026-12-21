import { execFile } from "node:child_process";
import { constants } from "node:fs";
import {
	chmod,
	cp,
	lstat,
	mkdir,
	mkdtemp,
	open,
	readdir,
	readFile,
	realpath,
	rm,
	writeFile,
	appendFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
	isDeepStrictEqual,
	promisify,
	stripVTControlCharacters,
} from "node:util";
import {
	compare,
	hash,
	object,
	report,
	spec,
	title,
	trials,
} from "./compare.ts";
import { validateReplacement, validateTest } from "./live.ts";
import { acquire, file, requireValid as check } from "./signal.ts";

const target = ".first-light/target",
	yarn = ".yarn/releases/yarn-4.12.0.cjs";
const reviewed = "3aef7aa1474296bb8cfc74ae96ce8add737d4c8c";
const yarnDigest =
	"1fe4e1193cbcd13a48d8f436bb17d3c672b049a5e32a758aab9866a073db1702";
const image = "node:24.16.0-bookworm-slim";
const execute = promisify(execFile);
type Signal = Awaited<ReturnType<typeof acquire>>;
export function prepare(raw: string, s: Signal) {
	check(s.sha === reviewed && raw.length < 16000);
	const p = object(JSON.parse(raw));
	const { test, replacement, runId } = p;
	check(
		typeof runId === "string" &&
			/^[\w-]{1,128}$/u.test(runId) &&
			typeof test === "string" &&
			typeof replacement === "string",
	);
	check(
		isDeepStrictEqual(p, {
			runId,
			test,
			replacement,
			targetSha: s.sha,
			analysis: s.analysis,
			location: file,
			evidence: s.evidence,
			gate: "OK",
			decision: "withheld pending proof",
		}),
	);
	validateTest(test);
	check(validateReplacement(s.guard, replacement) === replacement);
	const lines = s.source.split("\n");
	check(
		lines[47] === s.guard && lines.filter((l) => l === s.guard).length === 1,
	);
	lines[47] = replacement;
	const describe = [
		...s.spec.matchAll(/^describe\('([^'\n]+)', \(\) => \{$/gm),
	];
	const end = s.spec.lastIndexOf("\n});");
	check(
		describe.length === 1 &&
			describe[0] &&
			end > describe[0].index &&
			/^\n\}\);\n?$/.test(s.spec.slice(end)),
	);
	return {
		runId,
		name: `${describe[0][1]} ${title}`,
		source: lines.join("\n"),
		augmented: `${s.spec.slice(0, end)}\n  ${test}${s.spec.slice(end)}`,
	};
}
function ordinal(a: string, b: string) {
	if (a === b) return 0;
	return a < b ? -1 : 1;
}
const mount = (src: string, dst: string, rw = false) => [
	"--mount",
	`type=bind,src=${src},dst=${dst}${rw ? "" : ",readonly"}`,
];
function container(
	user: string,
	work: string,
	extra: string[],
	installTmp?: string,
) {
	return [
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
		user,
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
		...mount(work, "/work", true),
		...extra,
		image,
	];
}
const options = {
	timeout: 300000,
	maxBuffer: 32 * 1024 * 1024,
	encoding: "utf8" as const,
	env: { PATH: "/usr/bin:/bin" },
};
type Run = (
	cmd: string,
	args: string[],
	opts: Omit<typeof options, "env"> & { env: NodeJS.ProcessEnv },
) => Promise<{ stdout: string; stderr: string }>;
const git = (run: Run, ...args: string[]) =>
	run("git", ["--no-replace-objects", "-C", target, ...args], {
		...options,
		env: {
			...options.env,
			GIT_NO_LAZY_FETCH: "1",
			GIT_CONFIG_GLOBAL: "/dev/null",
			GIT_CONFIG_NOSYSTEM: "1",
		},
	});
async function install(
	run: Run,
	user: string,
	work: string,
	digest: string,
	installTmp: string,
) {
	check(hash(await readFile(join(work, yarn))) === digest);
	await run(
		"docker",
		[
			...container(user, work, [], installTmp),
			"node",
			yarn,
			"install",
			"--immutable",
			"--mode=skip-build",
		],
		options,
	).catch((error: unknown) => {
		console.error(JSON.stringify(processDiagnosis(error)));
		throw error;
	});
}
async function snapshot(run: Run, root: string, clean: string, s: Signal) {
	const tar = join(root, "tree.tar");
	const tree = await git(run, "ls-tree", "-rz", s.sha);
	check(
		tree.stdout
			.split("\0")
			.every((e) => !e || /^100(?:644|755) blob [a-f0-9]{40}\t/.test(e)),
	);
	await git(
		run,
		"-c",
		"tar.umask=0022",
		"archive",
		"--format=tar",
		"-o",
		tar,
		s.sha,
	);
	await mkdir(clean);
	await run("tar", ["-xpf", tar, "-C", clean], options);
	for (const [path, text] of [
		[file, s.source],
		[spec, s.spec],
	] as const)
		check((await readFile(join(clean, path), "utf8")) === text);
}
async function dependencies(work: string, clean: string) {
	const mounts = new Map<string, string[]>();
	for (const path of [
		".pnp.cjs",
		".pnp.loader.mjs",
		".yarn/cache",
		".yarn/unplugged",
		".yarn/install-state.gz",
	]) {
		const src = join(work, path);
		const stat = await lstat(src).catch(() => undefined);
		if (!stat) {
			check(path !== ".pnp.cjs" && path !== ".yarn/cache");
			continue;
		}
		check(
			path === ".yarn/cache" || path === ".yarn/unplugged"
				? stat.isDirectory()
				: stat.isFile(),
		);
		check((await realpath(src)) === src);
		const dst = join(clean, path);
		if (stat.isDirectory()) await mkdir(dst, { recursive: true });
		else await writeFile(dst, "", { flag: "a" });
		mounts.set(path, mount(src, `/work/${path}`));
	}
	return mounts;
}
export async function readEvidence(dir: string) {
	const entries = await readdir(dir);
	check(entries.length === 1 && entries[0] === "result.json");
	const handle = await open(
		join(dir, "result.json"),
		constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
	);
	try {
		const stat = await handle.stat();
		check(
			stat.isFile() &&
				stat.nlink === 1 &&
				stat.size > 0 &&
				stat.size <= 32 * 1024 * 1024,
		);
		const bytes = Buffer.alloc(stat.size + 1);
		let offset = 0;
		while (offset < bytes.length) {
			const { bytesRead } = await handle.read(
				bytes,
				offset,
				bytes.length - offset,
				null,
			);
			if (!bytesRead) break;
			offset += bytesRead;
		}
		check(offset === stat.size);
		return JSON.parse(
			new TextDecoder("utf-8", { fatal: true }).decode(
				bytes.subarray(0, offset),
			),
		) as unknown;
	} finally {
		await handle.close();
	}
}
export function checkDiagnostics(stderr: unknown) {
	check(typeof stderr === "string");
	const warnings =
		/^\(node:\d+\) (?:\[DEP\d+\] )?(?:Experimental|Deprecation)Warning: [^\r\n]+$/;
	const pnpAdvisory =
		"Using Yarn PnP with Vite is discouraged and PnP-specific bugs will no longer be actively worked on. Please switch to a different nodeLinker mode or to a different package manager.";
	let sawPnpAdvisory = false;
	for (const line of stderr.split(/\r?\n/)) {
		if (line === pnpAdvisory) {
			check(!sawPnpAdvisory);
			sawPnpAdvisory = true;
			console.error("Observed Vite advisory about Yarn PnP support");
			continue;
		}
		check(
			!line.trim() ||
				warnings.test(line) ||
				/^\(Use `node --trace-(?:warnings|deprecation) \.\.\.` to show where the warning was created\)$/.test(
					line,
				) ||
				/^--import 'data:text\/javascript,[^\r\n]+'$/.test(line),
		);
	}
}
export function snippets(value: unknown, packaging: boolean) {
	if (typeof value !== "string") return [];
	const text = packaging ? value.slice(-65536) : value.slice(0, 4096);
	const lines = text.split("\n");
	if (packaging && value.length > text.length) lines.shift();
	const vocabulary =
		/\b(?:error|warning|failed|cannot|not|found|missing|permission|denied|command|build|pack|prepack|postbuild\.sh|tsdown|vite|yarn|deprecated|deprecation|commonjs|cjs|esm|node|api|read-only|file|system|eacces|enoent|erofs|module|resolve|unsupported|plugin|config|git|bash|corepack|executable|tsc|binary|package|version|engine|workspace|install|load|cache|access|killed|write|mkdir|symlink|busy|exception|sourcemap|optimizer|dependency|dependencies|prebundling|include|browserslist|baseline-browser-mapping|data|outdated|old|months|update|latest|log|path)\b/gi;
	const safe = (packaging ? lines : lines.slice(0, 4)).flatMap((raw) => {
		if (raw.length > 1024) return [];
		const plain = raw.replace(/^➤ /u, "");
		const parts = plain.split("\x1b");
		if (
			parts.some(
				(part, i) =>
					/[^ -~]/.test(part) || (i > 0 && !/^\[[0-9;]*m/.test(part)),
			)
		)
			return [];
		const line = stripVTControlCharacters(plain).trimEnd();
		if (
			/[^\x20-\x7e]|::|##\[|@|=|:\/\/|token|password|credential|secret|bearer|authorization/i.test(
				line,
			)
		)
			return [];
		if (
			packaging &&
			!/error|fail|denied|not found|missing|enoent|erofs|eacces/i.test(line)
		)
			return [];
		const words = line
			.split(/\s+/)
			.filter(
				(word) =>
					word.length < 48 && !word.includes("/") && !word.includes("\\"),
			)
			.join(" ")
			.match(vocabulary);
		return words ? [words.slice(0, 20).join(" ").toLowerCase()] : [];
	});
	return safe.slice(-4);
}
async function trial(
	run: Run,
	args: string[],
	dir: string,
	failed: boolean,
	name: string,
) {
	const result = await run(
		"docker",
		[
			...args,
			"node",
			yarn,
			"vitest",
			"run",
			"--maxWorkers=2",
			"--silent",
			"--reporter=json",
			"--outputFile=/result/result.json",
		],
		{ ...options, timeout: 355000 },
	).then(
		(r) => ({
			process: { ...r, code: 0 },
			stderr: r.stderr,
			code: 0,
			valid: true,
		}),
		(e: unknown) => {
			const r = object(e);
			return {
				code: 1,
				valid:
					r.code === 1 &&
					!r.signal &&
					!r.killed &&
					typeof r.stdout === "string",
				process: r,
				stderr: r.stderr,
			};
		},
	);
	let stage = "report-file";
	try {
		const input = await readEvidence(dir);
		console.error(JSON.stringify(reportDiagnosis(input)));
		stage = "process";
		check(result.valid);
		stage = "diagnostics";
		checkDiagnostics(result.stderr);
		console.error("validate reporter outcome");
		const row = report(input, result.code, failed, name, (category) => {
			stage = category;
		});
		console.error(
			`accepted passed=${row.passed} failed=${row.failures} skipped=${row.skipped} todo=${row.todo}`,
		);
		return row;
	} catch (error) {
		if (result.valid)
			console.error(
				`offline trial ${JSON.stringify(snippets(result.stderr, false))}`,
			);
		console.error(
			JSON.stringify({
				stage,
				...processDiagnosis(result.process),
				...offlineDiagnosis(result.process),
			}),
		);
		throw error;
	}
}
const signatures: ReadonlyArray<readonly [string, RegExp]> = [
	["write-permission", /EACCES|EPERM|permission denied/i],
	["read-only-filesystem", /EROFS|read-only file system/i],
	[
		"missing-cache",
		/\bYN0056\b|cache (?:entry (?:is )?)?(?:missing|not found)/i,
	],
	["disk-full", /ENOSPC|no space left/i],
	["memory", /ENOMEM|out of memory|cannot allocate memory/i],
	["missing-module", /MODULE_NOT_FOUND|cannot find (?:package|module)/i],
	["missing-loader", /ENOENT|no such file or directory|loader not found/i],
	["lock-mismatch", /\bYN0028\b|lockfile would have been modified/i],
	["mount", /invalid mount|mount denied|mounts denied|bind source path/i],
	[
		"network",
		/ENOTFOUND|EAI_AGAIN|ENETUNREACH|ECONN(?:RESET|REFUSED)|network is unreachable/i,
	],
	["timeout", /ETIMEDOUT|timed? ?out/i],
	["resource-limit", /resource temporarily unavailable|maxbuffer/i],
	[
		"container-pull",
		/pull access denied|failed to pull|manifest unknown|unable to find image/i,
	],
];
function suiteCategory(path: string) {
	if (path === spec) return "inRange";
	if (path === "tests/check-dist.spec.ts") return "check-dist";
	if (/(?:^|\/)exec\.spec\.ts$/u.test(path)) return "exec";
	return "other";
}
function inspectMessage(text: unknown, tags: Set<string>) {
	if (typeof text !== "string") return;
	for (const [tag, pattern] of signatures)
		if (pattern.test(text)) tags.add(tag);
}
function inspectFailures(results: unknown, tags: Set<string>) {
	if (!Array.isArray(results)) return false;
	let failed = false;
	for (const assertion of results) {
		if (assertion?.status !== "failed") continue;
		failed = true;
		if (Array.isArray(assertion.failureMessages))
			for (const message of assertion.failureMessages)
				inspectMessage(message, tags);
	}
	return failed;
}
export function reportDiagnosis(input: unknown) {
	const r = object(input);
	const counts = Object.fromEntries(
		[
			"numTotalTests",
			"numPassedTests",
			"numFailedTests",
			"numPendingTests",
			"numTodoTests",
			"numTotalTestSuites",
			"numPassedTestSuites",
			"numFailedTestSuites",
			"numPendingTestSuites",
		].map((k) => [k, Number.isSafeInteger(r[k]) ? r[k] : null]),
	);
	const categories = { "check-dist": 0, exec: 0, inRange: 0, other: 0 };
	const tags = new Set<string>();
	const otherFiles = new Set<string>();
	let suiteErrors = 0;
	for (const suite of Array.isArray(r.testResults) ? r.testResults : []) {
		if (suite?.message) {
			suiteErrors++;
			inspectMessage(suite.message, tags);
		}
		const failed = inspectFailures(suite?.assertionResults, tags);
		if (typeof suite?.name !== "string") continue;
		if (!failed && !suite.message && suite.status !== "failed") continue;
		const path = suite.name.replace(/^\/work\//u, "");
		const category = suiteCategory(path);
		categories[category]++;
		if (category === "other" && otherFiles.size < 32)
			otherFiles.add(hash(path));
	}
	return {
		counts,
		categories,
		suiteErrors,
		tags: [...tags],
		otherFiles: [...otherFiles],
	};
}
const offlinePatterns: ReadonlyArray<readonly [string, RegExp]> = [
	["EACCES", /\bEACCES\b/i],
	["EPERM", /\bEPERM\b/i],
	["EROFS", /\bEROFS\b/i],
	["ENOENT", /\bENOENT\b/i],
	["spawn", /\bspawn(?:Sync)?\b/i],
	["open", /\bopen\b/i],
	["mkdir", /\bmkdir\b/i],
	["unlink", /\bunlink\b/i],
	["copyfile", /\bcopyfile\b/i],
	["xfs", /xfs-/i],
	["tmp", /\/tmp\b/i],
	["scratch", /\/scratch\b/i],
	["root", /\/root\b/i],
	["unplugged", /\.yarn\/unplugged\b/i],
	["yarn-cache", /\.yarn\/cache\b/i],
	["pnp", /\.pnp\b/i],
	["postbuild", /\.scripts\/postbuild\.sh\b/i],
	["js", /\.js\b/i],
	["node_modules", /\bnode_modules\b/i],
	["work", /\/work\b/i],
	["cache", /\.cache\b/i],
	["dist", /\/dist\b/i],
	["config", /\.config\b/i],
	["tsdown-dir", /\.tsdown\b/i],
	["tsdown", /\btsdown\b/i],
	["rolldown", /\brolldown\b/i],
	["build", /\bbuild\b/i],
	["vite", /\bvite\b/i],
	["cwd", /\bcwd\b/i],
	["git", /\.git\b/i],
	["bash", /\bbash\b/i],
];
export function offlineDiagnosis(error: unknown) {
	const r = object(error);
	const fields = [r.stdout, r.stderr];
	return {
		exit: Number.isSafeInteger(r.code) ? r.code : null,
		signal: Boolean(r.signal),
		offlineTags: offlinePatterns
			.filter(([, pattern]) =>
				fields.some(
					(field) => typeof field === "string" && pattern.test(field),
				),
			)
			.map(([label]) => label),
	};
}
export function processDiagnosis(error: unknown) {
	const r = (error ?? {}) as Record<string, unknown>;
	const stdout = typeof r.stdout === "string" ? r.stdout : "";
	const stderr = typeof r.stderr === "string" ? r.stderr : "";
	const fields = [stdout, stderr, typeof r.code === "string" ? r.code : ""];
	const tags = signatures
		.filter(([, pattern]) => fields.some((s) => pattern.test(s)))
		.map(([tag]) => tag);
	if (r.signal || r.killed || r.code === 137) tags.push("killed");
	if (r.code === 137) tags.push("resource-limit-suspected");
	if (!tags.length)
		tags.push(/warning/i.test(stderr) ? "unknown-warning" : "unknown");
	const keywords =
		/\b(?:node|vite|rolldown|vitest|yarn|warning|experimentalwarning|deprecationwarning|deprecated|experimental|loader|plugin|bundle|EACCES|EPERM|EROFS|ENOENT|ETIMEDOUT|ERR_MODULE_NOT_FOUND|MODULE_NOT_FOUND|YN0056|YN0028)\b/gi;
	const lines = stderr
		.split(/\r?\n/u, 16)
		.filter(Boolean)
		.map((line) => ({
			length: line.length,
			sha256: hash(line),
			words: Array.from(line.slice(0, 4096).matchAll(keywords), (m) =>
				m[0].toLowerCase(),
			).slice(0, 16),
		}));
	return {
		tags,
		stdoutLength: stdout.length,
		stderrLength: stderr.length,
		lines,
	};
}
async function proof(raw: string, outcomes: string[]) {
	console.error("acquire");
	check((await git(execute, "rev-parse", "HEAD")).stdout.trim() === reviewed);
	check(hash(await readFile(join(target, yarn))) === yarnDigest);
	const s = await acquire(target);
	const uid = process.getuid?.(),
		gid = process.getgid?.();
	check(uid && gid);
	return runProof(raw, outcomes, s, execute, `${uid}:${gid}`, yarnDigest);
}
export async function runProof(
	raw: string,
	outcomes: string[],
	s: Signal,
	run: Run,
	user: string,
	digest: string,
) {
	console.error("proposal");
	const p = prepare(raw, s);
	const root = await mkdtemp(join(await realpath(tmpdir()), "first-light-"));
	try {
		const clean = join(root, "clean"),
			work = join(root, "install");
		console.error("snapshot");
		await chmod(root, 0o711);
		await snapshot(run, root, clean, s);
		await cp(clean, work, { recursive: true });
		console.error("install");
		const installTmp = join(root, "install-tmp");
		await mkdir(installTmp, { mode: 0o700 });
		try {
			await install(run, user, work, digest, installTmp);
		} finally {
			await rm(installTmp, { recursive: true, force: true });
		}
		console.error("dependencies");
		const mounts = await dependencies(work, clean);
		const layers = (await readdir(clean)).sort(ordinal).flatMap((entry) => {
			check(!/[,"\r\n]/u.test(entry) && entry !== ".git");
			if (entry === "node_modules" || mounts.has(entry)) return [];
			return mount(join(clean, entry), `/work/${entry}`);
		});
		const variant = async (path: string, text: string, dest: string) => {
			const src = join(root, path);
			await writeFile(src, text, { flag: "wx" });
			return mount(src, `/work/${dest}`);
		};
		const mutant = await variant("mutant", p.source, file),
			augmented = await variant("augmented", p.augmented, spec);
		const isolated = async <T>(
			overlays: string[],
			action: (args: string[], dir: string) => Promise<T>,
		) => {
			const dir = await mkdtemp(join(root, "result-"));
			const backing = await mkdtemp(join(root, "trial-"));
			const scratch = await mkdtemp(join(root, "scratch-"));
			try {
				return await action(
					container(user, backing, [
						...mount(scratch, "/scratch", true),
						...layers,
						...[...mounts.values()].flat(),
						"--tmpfs",
						"/work/node_modules:rw,size=256m,mode=1777",
						...overlays,
						...mount(dir, "/result", true),
					]),
					dir,
				);
			} finally {
				for (const path of [scratch, dir, backing])
					await rm(path, { recursive: true, force: true });
			}
		};
		const probe = (command: "pack" | "build") =>
			isolated([], async (args) => {
				try {
					await run(
						"docker",
						[
							...args,
							"node",
							yarn,
							command,
							...(command === "pack" ? ["--out", "/result/package.tgz"] : []),
						],
						{ ...options, timeout: 120000 },
					);
				} catch (error) {
					const r = object(error);
					const lines =
						r.code === 1 && !r.signal && !r.killed
							? [
									...snippets(r.stdout, true),
									...snippets(r.stderr, true),
								].slice(-4)
							: [];
					console.error(
						`offline ${command} ${JSON.stringify({ tags: processDiagnosis(error).tags, ...offlineDiagnosis(error), lines })}`,
					);
					throw error;
				}
			});
		try {
			await probe("pack");
		} catch (error) {
			await probe("build").catch(() =>
				console.error("offline build diagnostic failed"),
			);
			throw error;
		}
		const runs = [];
		for (const [i, overlays] of [
			[],
			mutant,
			augmented,
			[...mutant, ...augmented],
			augmented,
		].entries()) {
			console.error(trials[i]);
			outcomes[i] = `${trials[i]} — no accepted result`;
			const row = await isolated(overlays, (args, dir) =>
				trial(run, args, dir, i === 3, p.name),
			);
			runs.push(row);
			outcomes[i] =
				`${trials[i]} — ${row.passed} passed, ${row.failures} failed, ${row.skipped} skipped, ${row.todo} todo`;
		}
		console.error("compare");
		return {
			yarnDigest: digest,
			sourceDigest: hash(p.source),
			specDigest: hash(p.augmented),
			proposalRun: p.runId,
			proposalDigest: hash(raw),
			commit: s.sha,
			analysis: s.analysis.key,
			gate: "OK",
			runs: compare(runs, p.name),
		};
	} finally {
		await rm(root, { recursive: true, force: true });
	}
}
async function main() {
	const id = process.env.GITHUB_RUN_ID,
		summary = process.env.GITHUB_STEP_SUMMARY;
	check(id && /^\d+$/.test(id) && summary);
	const link = `https://github.com/abhixhek7/first-light/actions/runs/${id}`;
	const outcomes = trials.map((t) => `${t} — not started`);
	const result = await proof(process.env.PROPOSAL ?? "", outcomes).catch(
		(e: unknown) => {
			const frame =
				e instanceof Error &&
				e.stack
					?.split("\n")
					.filter((l) => /^\s+at /.test(l))
					.map((l) =>
						/\/src\/(proof|compare|signal|live)\.ts:(\d+):\d+\)?$/.exec(l),
					)
					.find(Boolean);
			const code =
				e instanceof Error && "code" in e && Number.isSafeInteger(e.code)
					? e.code
					: "unavailable";
			console.error(
				`rejected type=${e instanceof SyntaxError ? "SyntaxError" : e instanceof TypeError ? "TypeError" : "Error"} exit=${code} source=${frame ? `${frame[1]}.ts#${frame[2]}` : "unavailable"}`,
			);
			return undefined;
		},
	);
	const decision = result
		? "Comparison proven. Review the proposed assertion. PR and readiness withheld."
		: "Comparison not proven. Inspect the first rejected step in the run log. PR and readiness withheld.";
	const json = JSON.stringify({ run: id, link, decision, outcomes, ...result });
	await writeFile("proof-evidence.json", json, { flag: "wx" });
	await appendFile(
		summary,
		`\n\`\`\`json\n${json}\n\`\`\`\n\n[Morning decision evidence](${link}) · ${decision}\n\n${outcomes.map((line) => `- ${line}`).join("\n")}\n`,
	);
	check(result);
}
if (
	process.argv[1] &&
	import.meta.url === pathToFileURL(process.argv[1]).href
) {
	await main().catch(() => {
		console.error("Proof withheld");
		process.exitCode = 1;
	});
}
