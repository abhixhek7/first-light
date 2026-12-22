import { randomUUID } from "node:crypto";
import { lstat, writeFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { assertManifest, type ReportManifest } from "./morning.ts";

const esc = (s: string) =>
	s
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;")
		.replaceAll("'", "&#39;");
const md = (s: string) => esc(s).replace(/[\\`*_{}\[\]()#+.!|~-]/g, "\\$&");
function fence(s: string) {
	const f = "`".repeat(
		Math.max(3, ...Array.from(s.matchAll(/`+/g), (m) => m[0].length + 1)),
	);
	return `${f}\n${s}\n${f}`;
}
const style = `*{box-sizing:border-box}html{background:#f8f3e7;color:#211c17;font:17px/1.55 system-ui,sans-serif}body{font-variant-numeric:tabular-nums;max-width:54rem;margin:auto;padding:clamp(1rem,4vw,4rem);overflow-wrap:anywhere}header,section{padding:1.5rem 0;border-bottom:1px solid #897d69}h1,h2,.result{font-family:Georgia,serif;line-height:1.1}h1{font-size:clamp(2rem,6vw,4.2rem);margin:.25em 0;letter-spacing:-.05em}h2,.result{font-size:clamp(1.7rem,4vw,3rem)}a,summary{color:#a23d14}a:focus-visible,summary:focus-visible{outline:3px solid #a23d14;outline-offset:3px}.skip:not(:focus){position:absolute;clip-path:inset(100%)}.coffee{border-top:4px solid #a23d14}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:1.5rem}pre{white-space:pre-wrap;overflow-wrap:anywhere}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:.4rem;border-bottom:1px solid #897d69}.rail{position:relative;margin:1rem .5rem;height:1px;background:#897d69}.rail i{position:absolute;width:.55rem;height:.55rem;background:#a23d14;border-radius:50%;transform:translate(-50%,-50%)}@media(max-width:42rem){.grid{display:block}td,th{padding:.2rem;font-size:.94rem}}header{padding:.6rem 0 1rem}header small{display:block}header p,.coffee p{margin:.45rem 0}.coffee{border-top:1px solid #b65c33;padding:1rem 0}.coffee h2{font-size:1.35rem;margin:0 0 .6rem}section>a{display:block;margin:.4rem 0}thead th,td{white-space:nowrap}td{text-align:right}.entry{display:grid;grid-template-columns:6rem 1fr;gap:.5rem;margin:.35rem 0}.rail{margin:1.4rem .5rem}@media(max-width:42rem){th,td{font-size:.82rem;padding:.3rem .2rem}}@media print{html{background:white;color:black}.skip,.rail,details{display:none}section{break-inside:avoid}body{padding:0}}@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto}}`;
const ist = (s: string | null) =>
	!s
		? "time unavailable"
		: new Date(Date.parse(s) + 19800000)
				.toISOString()
				.replace("T", " ")
				.replace("Z", " IST");
const headlines = {
	successful: "Planned work completed",
	"comparison proved": "The existing suite passed the equal-bounds mutation",
	partial: "Work at the last recorded checkpoint",
	failed: "The run failed",
	"no findings": "The run recorded no findings",
	"stale gate": "The recorded gate is stale",
	interrupted: "The run was interrupted",
} as const;

// Both editions use the same editorial projection. Only markup differs.
function edition(r: ReportManifest, html: boolean) {
	assertManifest(r);
	const e = r.evidence,
		c = e.comparison,
		t = html ? esc : md;
	const p = (s: string) => (html ? `<p>${t(s)}</p>` : t(s));
	const code = (s: string) =>
		html ? `<pre><code>${esc(s)}</code></pre>` : fence(s);
	const link = (label: string, url: string) =>
		url.startsWith(".first-light/")
			? t(`${label} (local evidence reference ${url})`)
			: html
				? `<a href="${esc(url)}">${esc(label)}</a>`
				: `[${md(label)}](<${url}>)`;
	const section = (title: string, body: string[], cls = "") =>
		html
			? `<section class="${cls}"><h2>${title}</h2>${body.join("\n")}</section>`
			: `## ${title}\n\n${body.join("\n\n")}`;
	const parts: string[] = [];
	const day = e.start ? ist(e.start).slice(0, 10) : "Date unavailable";
	const clock = (s: string) =>
		ist(s)
			.slice(11, 23)
			.replace(/\.000$/, "");
	const endLabel = e.end
		? ist(e.end).startsWith(day)
			? clock(e.end)
			: ist(e.end).replace(" IST", "")
		: "finish not recorded";
	const meta = `${day} · 07:00 edition · ${e.repo}`;
	const interval = `${e.start ? clock(e.start) : "Start unavailable"} — ${endLabel} IST${r.elapsedMs === null ? "" : ` · ${r.elapsedMs / 1000} s`}`;
	const headline = headlines[e.status];
	const hypothesis = c
		? "Equal bounds should throw."
		: e.provenance === "offline fixture"
			? "Deterministic fixture. Did the saved workflow reach its draft?"
			: "Did the short probe record a reviewable proposal?";
	parts.push(
		html
			? `<header><strong>First Light</strong><small>${esc(meta)}</small><small>${esc(interval)}</small><h1>${esc(headline)}</h1>${p(hypothesis)}</header>`
			: `FIRST LIGHT\n\n${t(meta)}\n\n${t(interval)}\n\n# ${t(headline)}\n\n${p(hypothesis)}`,
	);
	const draft = e.links.find((l) => l.label === "draft PR")?.href;
	parts.push(
		section(
			"Before your first coffee",
			[
				link(
					draft
						? "Review the draft assertion"
						: c
							? "Review the comparison proof"
							: "Inspect the recorded run",
					draft ?? c?.proof ?? "morning.json",
				),
				...(c
					? [
							p(
								"Would rerunning the comparison on newer main give the same result?",
							),
						]
					: []),
				p(
					"Risk — " +
						(c
							? "The old suite did not distinguish equal bounds."
							: "This record cannot establish readiness."),
				),
				p(
					`Uncertainty — ${e.provenance}. No qualifying unattended run yet. Current gate freshness is unverified.`,
				),
			],
			"coffee",
		),
	);
	if (c) {
		const rows = [
			["Original clean", c.originalClean],
			["Original mutation", c.originalMutant],
			["Proposed clean", c.augmentedClean],
			["Proposed mutation (one expected failure)", c.augmentedMutant],
			...(c.rerun ? [["Clean rerun", c.rerun] as const] : []),
		] as const;
		const headers = ["Trial", "Passed", "Failed", "Skipped", "Todo"];
		const cells = rows.map(([name, v]) => [
			name,
			v.passed,
			v.failed,
			v.skipped,
			v.todo,
		]);
		const table = html
			? `<table><thead><tr>${headers.map((h) => `<th scope="col">${h}</th>`).join("")}</tr></thead><tbody>${cells.map(([n, ...vs]) => `<tr><th scope="row" aria-label="${n}">${String(n).replace(" (one expected failure)", "")}</th>${vs.map((v) => `<td>${v}</td>`).join("")}</tr>`).join("")}</tbody></table>`
			: [headers, headers.map(() => "---"), ...cells]
					.map((row) => `| ${row.join(" | ")} |`)
					.join("\n");
		const views = [
			[c.originalContext, c.oldAssertion].filter(Boolean).join("\n"),
			c.assertion,
		];
		parts.push(
			section("What slipped through", [
				p(`Recorded proof snapshot at ${c.revision}`),
				p(c.contract),
				code(`-${c.before}\n+${c.after}`),
				code(views[0]!),
				code(c.assertion),
				p("The one expected failure detects the deliberate mutation."),
				table,
				...(!c.rerun ? [p("Clean rerun unavailable.")] : []),
				...(html
					? [
							`<div class="grid">${views
								.map(
									(v, i) =>
										`<details><summary>${i ? "Proposed" : "Original"} recorded view</summary>${code(v)}${cells
											.slice(i ? 2 : 0, i ? undefined : 2)
											.map(([n, a, b, s, todo]) =>
												p(
													`${n} — ${a} passed, ${b} failed, ${s} skipped, ${todo} todo`,
												),
											)
											.join("")}</details>`,
								)
								.join("")}</div>`,
						]
					: []),
				link("Comparison proof", c.proof),
			]),
		);
	}
	if (e.blocker)
		parts.push(
			section("What we left alone", [
				p(e.blocker.reason),
				p(e.blocker.question),
				link("Blocker record", e.blocker.evidence),
			]),
		);
	const times = e.events.flatMap((v) => (v.at ? [Date.parse(v.at)] : []));
	const first = times[0],
		last = times.at(-1);
	const rail =
		html && first !== undefined && last !== undefined
			? `<div class="rail" aria-hidden="true">${[...new Set(times)].map((n) => `<i style="left:${last === first ? 50 : (100 * (n - first)) / (last - first)}%"></i>`).join("")}</div>`
			: "";
	const timeline = e.events.map((v, i) => {
		const when = v.at ? clock(v.at) : "Unknown time";
		const began =
			v.kind === "completed"
				? e.events
						.slice(0, i)
						.findLast((row) => row.task === v.task && row.kind === "started")
						?.at
				: null;
		const duration =
			began && v.at
				? ` · ${(Date.parse(v.at) - Date.parse(began)) / 1000} s`
				: "";
		const entry = link(
			`${v.task} · ${v.kind}${duration}`,
			`run-log.html#event-${i + 1}`,
		);
		return html
			? `<div class="entry"><span title="${ist(v.at)}">${when}</span>${entry}</div>`
			: `${t(ist(v.at))} · ${entry}`;
	});
	const gates = (["main", "candidate", "proofBase"] as const).map((k) => {
		const g = e[k];
		return `${t(`${k === "proofBase" ? "proof base" : k} snapshot — ${g ? `${g.status} at ${g.revision}` : "unavailable"}`)}${g ? " · " + link("Gate record", g.evidence) : ""}`;
	});
	parts.push(
		section("While you slept", [
			p(
				`${e.provenance}. No overnight credit. ${e.planned - r.unresolved.length}/${e.planned} planned tasks completed.`,
			),
			...(e.reason
				? [
						p(
							e.status === "failed"
								? `Probe stopped during ${e.reason === "probe stopped" ? "an unrecorded phase" : e.reason}.`
								: e.reason,
						),
					]
				: []),
			...(e.status === "interrupted"
				? [p("Progress reflects the last recorded checkpoint.")]
				: []),
			...(c ? [p("Historical resumed probe · recorded events in IST")] : []),
			rail,
			...timeline,
			...(!timeline.length ? [p("Timed events unavailable.")] : []),
			...(c
				? [p("Later evidence snapshots, outside the probe interval.")]
				: []),
			...gates.map((s) => (html ? `<p>${s}</p>` : s)),
			p(`Unresolved tasks — ${r.unresolved.join(", ") || "none listed"}`),
		]),
	);
	parts.push(
		section("Check my work", [
			p(e.runId),
			link("Run log", "run-log.html"),
			link("Run record", e.record),
			...e.links.map((l) =>
				l.href ? link(l.label, l.href) : p(`${l.label} unavailable`),
			),
			code(r.reproduction),
			link("Markdown edition", "morning.md"),
			link("Frozen JSON record", "morning.json"),
		]),
	);
	const body = parts.join("\n\n");
	return html
		? `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>FIRST LIGHT · 07:00</title><style>${style}</style></head><body><a class="skip" href="#edition">Skip to edition</a><main id="edition"><article>${body}</article></main></body></html>\n`
		: body + "\n";
}
export function renderMorning(report: ReportManifest) {
	assertManifest(report);
	const log = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Recorded events</title><style>${style}</style><main><h1>Recorded events</h1><ol>${report.evidence.events.map((e, i) => `<li id="event-${i + 1}">${esc(ist(e.at))} · ${esc(e.task)} · ${esc(e.kind)}<br>Evidence reference · ${esc(e.evidence)}</li>`).join("")}</ol></main></html>\n`;
	return {
		log,
		html: edition(report, true),
		markdown: edition(report, false),
		json: JSON.stringify(report, null, 2) + "\n",
	};
}
export async function writeMorning(directory: string, report: ReportManifest) {
	const out = renderMorning(report);
	if (!(await lstat(directory)).isDirectory())
		throw Error("Expected trusted output directory");
	for (const [name, data] of [
		["run-log.html", out.log],
		["morning.json", out.json],
		["morning.md", out.markdown],
		["morning.html", out.html],
	] as const) {
		const tmp = join(directory, `.morning-${randomUUID()}.tmp`);
		try {
			await writeFile(tmp, data, { flag: "wx", mode: 0o600 });
			await rename(tmp, join(directory, name));
		} finally {
			await rm(tmp, { force: true });
		}
	}
}
