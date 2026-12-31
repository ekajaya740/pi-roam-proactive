// The memory note's Markdown: the job, the decision that made it, the outcome, the verify command and its result,
// the cost and the session.
import assert from "node:assert/strict";
import { it } from "node:test";
import { DEFAULT_JOB } from "../contract.ts";
import { memoryMarkdown } from "../receipts.ts";
import type { RunRow } from "../store.ts";

const RUN: RunRow = {
	run: "r1",
	job: "j1",
	plane: "p1",
	attempt: 1,
	runner: "persistent",
	objective: "o1",
	session: "s1",
	status: "running",
	startedAt: 1000,
	endedAt: 0,
	exitCode: 0,
	error: "",
	tokensIn: 0,
	tokensOut: 0,
	cents: 0,
};

it("writes the decision, the outcome, the verify result and the cost", () => {
	const markdown = memoryMarkdown({
		job: "j1",
		state: {
			...DEFAULT_JOB,
			plane: "p1",
			objective: "Send the weekly report",
			verify: "test -f out.txt",
		},
		run: RUN,
		outcome: "done",
		error: "",
		cents: 7,
		now: 0,
		decision: { decision: "accept", reason: "matches 3 goal terms", relevance: 3, materiality: 2, economy: 4 },
	});
	assert.match(markdown, /^# Memory — Send the weekly report/);
	assert.match(markdown, /- Outcome: done/);
	assert.match(markdown, /- Verify: passed \(`test -f out\.txt`\)/);
	assert.match(markdown, /- Cost: 7 cents/);
	assert.match(markdown, /- Run: r1 \(attempt 1\)/);
	assert.match(markdown, /accept — matches 3 goal terms \(relevance 3, materiality 2, economy 4\)/);
});

it("says a failed verify and an error, and a hand-made job without a signal", () => {
	const markdown = memoryMarkdown({
		job: "j2",
		state: { ...DEFAULT_JOB, plane: "p1", objective: "Fix the build", verify: "npm test" },
		run: RUN,
		outcome: "verify-failed",
		error: "tests failed: 2 failing",
		cents: 0,
		now: 0,
	});
	assert.match(markdown, /- Outcome: verify-failed/);
	assert.match(markdown, /- Verify: failed \(`npm test`\)/);
	assert.match(markdown, /Made by hand \(no signal\)\./);
	assert.match(markdown, /tests failed: 2 failing/);
	const noVerify = memoryMarkdown({
		job: "j3",
		state: { ...DEFAULT_JOB, plane: "p1", objective: "Look around" },
		run: RUN,
		outcome: "done",
		error: "",
		cents: 0,
		now: 0,
	});
	assert.match(noVerify, /- Verify: none/);
});
