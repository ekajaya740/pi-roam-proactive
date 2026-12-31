// How long an approval waits: the job's approvalMinutes by default, or minutes a decision model judges for the call
// when the decider endpoint is set; a failed or non-JSON reply falls back to the job's minutes.
import assert from "node:assert/strict";
import { it } from "node:test";
import {
	APPROVAL_WAIT_PROFILE,
	approvalWaitPrompt,
	clampApprovalMinutes,
	judgeApprovalWait,
	parseApprovalWait,
} from "../approval-wait.ts";

it("clamps approval minutes to 1..1440, with the default for a non-number", () => {
	assert.equal(clampApprovalMinutes(undefined), 15);
	assert.equal(clampApprovalMinutes("10"), 15);
	assert.equal(clampApprovalMinutes(0), 1);
	assert.equal(clampApprovalMinutes(-5), 1);
	assert.equal(clampApprovalMinutes(30), 30);
	assert.equal(clampApprovalMinutes(99999), 1440);
	assert.equal(APPROVAL_WAIT_PROFILE.name, "approval-wait");
});

it("parses the wait judge's reply: a JSON object with minutes, clamped to 1..240, tolerating fences", () => {
	assert.equal(parseApprovalWait('{"minutes": 30, "reason": "urgent"}'), 30);
	assert.equal(parseApprovalWait('```json\n{"minutes": 300}\n```'), 240);
	assert.equal(parseApprovalWait('here: {"minutes": 0}'), 1);
	assert.equal(parseApprovalWait('{"reason": "no minutes"}'), undefined);
	assert.equal(parseApprovalWait("not json at all"), undefined);
	assert.equal(parseApprovalWait("[1,2]"), undefined);
	assert.match(approvalWaitPrompt(), /minutes/);
});

it("falls back to the job's minutes when no endpoint is configured", async () => {
	const result = await judgeApprovalWait(
		{ job: "Send the report", tool: "bash", action: "write", target: "rm x", fallbackMinutes: 30 },
		{ env: {} },
	);
	assert.deepEqual(result, { minutes: 30, judged: false });
});

it("asks the decision model when the endpoint is set and takes the minutes it judges", async () => {
	let seen: { url: string; init: RequestInit } | undefined;
	const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
		seen = { url: String(url), init: init ?? {} };
		return new Response(
			JSON.stringify({ choices: [{ message: { content: '{"minutes": 5, "reason": "time-sensitive"}' } }] }),
			{ status: 200, headers: { "content-type": "application/json" } },
		);
	}) as typeof fetch;
	const result = await judgeApprovalWait(
		{ job: "Send the report", tool: "send", action: "spend", target: "the client", fallbackMinutes: 30 },
		{
			env: {
				PI_ROAM_PROACTIVE_DECIDER_URL: "http://127.0.0.1:11434/v1/chat/completions",
				PI_ROAM_PROACTIVE_DECIDER_MODEL: "small-model",
				PI_ROAM_PROACTIVE_DECIDER_KEY: "k",
			},
			fetch: fakeFetch,
		},
	);
	assert.deepEqual(result, { minutes: 5, judged: true });
	const request = seen as { url: string; init: RequestInit } | undefined;
	assert.equal(request?.url, "http://127.0.0.1:11434/v1/chat/completions");
	assert.equal((request?.init.headers as Record<string, string>).authorization, "Bearer k");
	const body = JSON.parse(String(request?.init.body)) as { model: string; messages: { content: string }[] };
	assert.equal(body.model, "small-model");
	assert.match(body.messages[0]!.content, /wait judge/);
	assert.match(body.messages[1]!.content, /defaultMinutes/);
});

it("falls back to the job's minutes when the endpoint fails or answers nonsense", async () => {
	const input = {
		job: "Send the report",
		tool: "bash",
		action: "write" as const,
		target: "rm x",
		fallbackMinutes: 30,
	};
	const env = {
		PI_ROAM_PROACTIVE_DECIDER_URL: "http://127.0.0.1:1/chat/completions",
		PI_ROAM_PROACTIVE_DECIDER_MODEL: "m",
	};
	const failing = (async () => new Response("no", { status: 500 })) as typeof fetch;
	assert.deepEqual(await judgeApprovalWait(input, { env, fetch: failing }), { minutes: 30, judged: false });
	const nonsense = (async () =>
		new Response(JSON.stringify({ choices: [{ message: { content: "maybe later" } }] }), {
			status: 200,
		})) as typeof fetch;
	assert.deepEqual(await judgeApprovalWait(input, { env, fetch: nonsense }), { minutes: 30, judged: false });
});

it("uses the plane's endpoint when given, over the environment", async () => {
	let seen = "";
	const fakeFetch = (async (url: string | URL | Request) => {
		seen = String(url);
		return new Response(JSON.stringify({ choices: [{ message: { content: '{"minutes": 9}' } }] }), {
			status: 200,
			headers: { "content-type": "application/json" },
		});
	}) as typeof fetch;
	const result = await judgeApprovalWait(
		{ job: "x", tool: "bash", action: "write", target: "rm", fallbackMinutes: 15 },
		{ env: {}, fetch: fakeFetch, endpoint: { url: "http://plane-endpoint/v1/chat/completions", model: "m" } },
	);
	assert.deepEqual(result, { minutes: 9, judged: true });
	assert.equal(seen, "http://plane-endpoint/v1/chat/completions");
});
