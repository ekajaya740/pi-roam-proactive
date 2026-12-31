// The board feed: columns by job status (draft, accepted, running, waiting, done, failed, rejected), one card per
// job with its risk, mandate and plane.
import assert from "node:assert/strict";
import { it } from "node:test";
import { buildBoard, cardOf, type JobSummary } from "../board.ts";
import { DEFAULT_JOB } from "../contract.ts";

function row(overrides: Partial<JobSummary["state"]> = {}, id = "j-1"): JobSummary {
	return {
		job: id,
		state: { ...DEFAULT_JOB, objective: "Send the weekly report", plane: "plane-1", ...overrides },
	};
}

it("puts each job in its status's column, in order, with its work state", () => {
	const board = buildBoard(
		[
			row({ status: "draft" }, "a"),
			row({ status: "accepted" }, "b"),
			row({ status: "running" }, "c"),
			row({ status: "waiting" }, "d"),
			row({ status: "done" }, "e"),
			row({ status: "failed" }, "f"),
			row({ status: "stopped" }, "h"),
			row({ status: "rejected" }, "g"),
		],
		new Map([["c", "CI fix"]]),
		1_000,
	);
	assert.equal(board.version, 1);
	assert.equal(board.title, "Proactive jobs");
	assert.deepEqual(
		board.columns.map((column) => column.id),
		["draft", "accepted", "running", "waiting", "done", "failed", "stopped", "rejected"],
	);
	assert.deepEqual(
		board.columns.map((column) => column.cards.length),
		[1, 1, 1, 1, 1, 1, 1, 1],
	);
	const running = board.columns[2]?.cards[0];
	assert.equal(running?.title, "CI fix");
	assert.equal(running?.subtitle, "Send the weekly report");
	assert.equal(running?.state, "working");
});

it("opens a card on its job thing in its plane, and shows its risk and mandate", () => {
	const card = cardOf(
		row({
			plane: "plane-1",
			risk: "draft",
			optIn: true,
			scope: "the mail account",
			tokenBudget: 500,
			minuteBudget: 5,
			roundBudget: 2,
		}),
		undefined,
	);
	assert.equal(card.title, "Send the weekly report");
	assert.deepEqual(card.badges, ["risk: draft", "opt-in"]);
	assert.deepEqual(card.details, [
		{ label: "Scope", value: "the mail account" },
		{ label: "Plane", value: "plane-1" },
		{ label: "Tokens", value: "500" },
		{ label: "Minutes", value: "5" },
		{ label: "Rounds", value: "2" },
	]);
	assert.deepEqual(card.open, { workspace: "plane-1", thing: "j-1" });
	assert.equal(card.state, "idle");
});

it("marks a job with no objective and leaves open off without a plane", () => {
	const card = cardOf({ job: "j-2", state: { ...DEFAULT_JOB, objective: "", plane: "" } }, undefined);
	assert.equal(card.title, "(untitled)");
	assert.equal(card.body, "Set an objective for this job.");
	assert.equal(card.tone, "warn");
	assert.equal(card.open, undefined);
});

it("falls back to the objective when the job has no name", () => {
	const card = cardOf(row(), "");
	assert.equal(card.title, "Send the weekly report");
	assert.equal(card.subtitle, undefined);
});
