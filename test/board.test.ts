// The board feed: columns by how a task runs (scheduled, manual, incomplete), one card per task with its next and
// last run.
import assert from "node:assert/strict";
import { it } from "node:test";
import { buildBoard, cardOf, type TaskSummary } from "../board.ts";

const T0 = 1_700_000_000_000;
const MIN = 60_000;

function row(overrides: Partial<TaskSummary> = {}): TaskSummary {
	return {
		task: "t-1",
		prompt: "Check the inbox",
		session: "session-1",
		intervalMinutes: 30,
		lastRunAt: 0,
		day: "",
		runsToday: 0,
		...overrides,
	};
}

it("puts each task in its column: scheduled, manual or incomplete, in that order", () => {
	const board = buildBoard(
		[
			row({ task: "a" }),
			row({ task: "b", intervalMinutes: 0 }),
			row({ task: "c", prompt: "" }),
			row({ task: "d", session: "" }),
		],
		new Map([["a", "Inbox check"]]),
		T0,
	);
	assert.equal(board.version, 1);
	assert.deepEqual(
		board.columns.map((column) => column.id),
		["scheduled", "manual", "incomplete"],
	);
	assert.deepEqual(
		board.columns.map((column) => column.cards.length),
		[1, 1, 2],
	);
	const scheduled = board.columns[0]?.cards[0];
	assert.equal(scheduled?.title, "Inbox check");
	assert.equal(scheduled?.subtitle, "Check the inbox");
	assert.equal(scheduled?.tone, "info");
	assert.deepEqual(scheduled?.badges, ["every 30 min"]);
	assert.deepEqual(scheduled?.details, [
		{ label: "Next run", value: "on the next tick" },
		{ label: "Session", value: "session-" },
	]);
	assert.deepEqual(scheduled?.open, { workspace: "session-1", thing: "a" });
});

it("tells when a scheduled task is next due and when it last ran", () => {
	const card = cardOf(row({ lastRunAt: T0 - 10 * MIN, day: "2023-11-14", runsToday: 3 }), undefined, T0);
	assert.equal(card.title, "Check the inbox");
	assert.equal(card.subtitle, undefined);
	assert.deepEqual(card.badges, ["every 30 min", "3 of 48 today"]);
	assert.deepEqual(card.details?.[0], { label: "Next run", value: "in 20 min" });
	assert.deepEqual(card.details?.[1], { label: "Last run", value: "10 min ago" });
});

it("says a manual task runs only with Run, and has no tone or deadline", () => {
	const card = cardOf(row({ intervalMinutes: 0 }), undefined, T0);
	assert.equal(card.tone, undefined);
	assert.deepEqual(card.badges, ["manual only"]);
	assert.deepEqual(card.details, [
		{ label: "Next run", value: "only with Run" },
		{ label: "Session", value: "session-" },
	]);
});

it("tells what an incomplete task is missing, and opens nothing without a session", () => {
	const card = cardOf(row({ prompt: "", session: "" }), "Weekly report", T0);
	assert.equal(card.title, "Weekly report");
	assert.equal(card.tone, "warn");
	assert.equal(card.body, "Set a prompt and a session for this task.");
	assert.equal(card.open, undefined);
	assert.deepEqual(card.details, undefined);
});
