import assert from "node:assert/strict";
import test from "node:test";
import { validateReplacement, validateTest } from "../src/live.ts";
import { analysis, coverage, guardLine } from "../src/signal.ts";

const guard = "  if (minimum >= maximum) {";
const next =
	"    throw new Error('The maximum value must be greater than the minimum value.');";
test("coverage is bound to the guard and requires both recorded outcomes", () => {
	const row = {
		line: 48,
		code: guard,
		lineHits: 7,
		conditions: 2,
		coveredConditions: 2,
	};
	const verify = (change: Record<string, unknown>) =>
		coverage(
			{
				sources: [
					{ ...row, ...change },
					{ line: 49, code: next },
				],
			},
			guard,
			next,
		);
	assert.equal(
		verify({
			code: '<span class="k">if</span> (<span class="sym-8 sym">minimum</span> &gt;= <span class="sym-9 sym">maximum</span>) <span class="sym-12 sym">{</span>',
		}).lineHits,
		7,
	);
	for (const bad of [
		{ lineHits: 0 },
		{ lineHits: "7" },
		{ conditions: undefined },
		{ coveredConditions: 1 },
		{ line: 49 },
		{ code: "if (other) {" },
	])
		assert.throws(() => verify(bad));
	assert.throws(() => coverage({}, guard, next));
});

test("analysis needs a dated key for the pinned commit", () => {
	const revision = "a".repeat(40);
	const row = { key: "example-id", revision, date: "2026-01-01T00:00:00Z" };
	const verify = (change: Record<string, unknown>) =>
		analysis({ analyses: [{ ...row, ...change }] }, revision);
	assert.equal(verify({}).revision, revision);
	for (const bad of [{ revision: "b".repeat(40) }, { key: "" }, { date: null }])
		assert.throws(() => verify(bad));
});

test("only the documented comparison can change", () => {
	const source = `${"\n".repeat(47)}${guard}\n${next}`;
	const contract = `${"\n".repeat(61)}Throws an error if the minimum is greater than or equal to the maximum.`;
	assert.equal(guardLine(source, contract).guard, guard);
	assert.throws(() => guardLine(source, `\n${contract}`));
	assert.throws(() =>
		guardLine(source.replace("    throw", "  throw"), contract),
	);
	assert.throws(() => guardLine(source, "inRange returns false"));
	const change = guard.replace(">=", ">");
	assert.equal(validateReplacement(guard, change), change);
	assert.equal(validateReplacement(guard, change.trim()), change);
	assert.equal(validateReplacement(guard, `\t ${change} \t`), change);
	for (const invalid of [
		`\u00a0${change}`,
		`${change}\v`,
		`${change}\t extra()`,
		guard,
		`${change}\nextra()`,
		`${change}\n`,
		`${change} extra`,
	])
		assert.throws(() => validateReplacement(guard, invalid));
});

test("accept one complete integer assertion and no other code", () => {
	const valid =
		"it('rejects equal numeric bounds', () => { expect(() => inRange(2, -1, -1)).toThrow(); });";
	validateTest(valid);
	for (const bad of [
		"declined",
		`${valid}\n`,
		`${valid} extra()`,
		valid.replace("-1, -1", "1, -1"),
		valid.replace("2,", "2.5,"),
		valid.replace("2,", "Infinity,"),
		valid.replace("2,", "9007199254740992,"),
	])
		assert.throws(() => validateTest(bad));
});
