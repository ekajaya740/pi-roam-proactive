// The decision layer: the rules decider's scoring, judgment parsing (clamping, fences, missing cards), the HTTP
// decider's request and reply over a fake fetch, the environment's choice of decider, and triageOnce against the
// store: signals, jobs, observe and auto mode, the throttle point and the daily accept budget.
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { type KindServer, kindServer } from "@earendil-works/pi-roam/v1/testing";
import { DEFAULT_JOB, JobKind, Plane, PolicyKind, TriggerKind } from "../contract.ts";
import {
	BATCH_MAX,
	cardOf,
	type Decider,
	type DecisionContext,
	parseJudgments,
	ruleDecider,
	ruleJudgment,
	TRIAGE_PROFILE,
} from "../decision.ts";
import { emitEvent } from "../events.ts";
import { proactivePlugin } from "../plugin.ts";
import pluginServer from "../server.ts";
import { KernelStore } from "../store.ts";
import { deciderForPolicy, deciderFromEnv, httpDecider, triageOnce } from "../triage.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const BY = { kind: "plugin", plugin: proactivePlugin.name } as const;

it("the rules decider scores goal-term hits: ignore with none, draft with one or two, accept with three or more", async () => {
	const goals = "ship the kernel inbox triage";
	const cards = [
		cardOf({ event: "e1", source: "webhook", payload: '{"url":"https://example.com/x"}' }, "watch the kernel"),
		cardOf({ event: "e2", source: "webhook", payload: "unrelated weather report" }, "weather"),
		cardOf({ event: "e3", source: "timer", payload: "kernel inbox triage plan" }, "brief"),
	];
	const decider = ruleDecider();
	assert.equal(decider.name, "rules:v1");
	const result = await decider.decide({ plane: "p", goals, cards });
	assert.equal(result.cents, 0);
	assert.deepEqual(
		result.judgments.map((judgment) => judgment.decision),
		["draft", "ignore", "accept"],
	);
	assert.equal(result.judgments[0]?.relevance, 1);
	assert.equal(result.judgments[2]?.relevance, 3);
	const none = ruleJudgment(cards[0]!, "");
	assert.equal(none.decision, "ignore");
	assert.equal(none.reason, "no goals set");
	assert.equal(BATCH_MAX, 25);
});

it("parses judgments: clamps scores, reads fences, fills missing cards with ignore and drops bad values", () => {
	const cards = [
		cardOf({ event: "a", source: "webhook", payload: "x" }, "b"),
		cardOf({ event: "b", source: "webhook", payload: "y" }, "b"),
		cardOf({ event: "c", source: "webhook", payload: "z" }, "b"),
	];
	const reply =
		'```json\n{"judgments":[{"event":"a","decision":"accept","relevance":9,"materiality":-2,"economy":3.7,"reason":"  great   match ","objective":"Do the thing","checks":"tests pass","verify":"test -f out.txt","risk":"write","research":true},{"event":"b","decision":"launch","relevance":1,"risk":"nuke"}]}\n```';
	const judgments = parseJudgments(reply, cards);
	assert.deepEqual(judgments[0], {
		event: "a",
		decision: "accept",
		relevance: 5,
		materiality: 0,
		economy: 3,
		reason: "great match",
		objective: "Do the thing",
		checks: "tests pass",
		verify: "test -f out.txt",
		research: true,
		risk: "write",
	});
	assert.deepEqual(judgments[1], {
		event: "b",
		decision: "ignore",
		relevance: 1,
		materiality: 0,
		economy: 0,
		reason: "",
	});
	assert.deepEqual(judgments[2], {
		event: "c",
		decision: "ignore",
		relevance: 0,
		materiality: 0,
		economy: 0,
		reason: "no judgment returned",
	});
	assert.throws(() => parseJudgments("not json", cards), /not JSON/);
});

it("httpDecider posts the profile prompt and cards, and reads judgments and usage.cost", async () => {
	let seen: { url: string; init: RequestInit } | undefined;
	const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
		seen = { url: String(url), init: init ?? {} };
		return new Response(
			JSON.stringify({
				choices: [
					{
						message: {
							content: JSON.stringify({
								judgments: [
									{
										event: "e1",
										decision: "draft",
										relevance: 2,
										materiality: 2,
										economy: 3,
										reason: "related",
										objective: "Check the thing",
									},
								],
							}),
						},
					},
				],
				usage: { cost: 0.012 },
			}),
			{ status: 200, headers: { "content-type": "application/json" } },
		);
	}) as typeof fetch;
	const decider = httpDecider({
		url: "http://127.0.0.1:11434/v1/chat/completions",
		model: "small-model",
		apiKey: "k",
		fetch: fakeFetch,
	});
	const cards = [cardOf({ event: "e1", source: "timer", payload: "{}" }, "brief")];
	const result = await decider.decide({ plane: "p", goals: "the goal", cards });
	assert.equal(decider.name, "http:small-model");
	assert.equal(result.cents, 1);
	assert.deepEqual(result.judgments, [
		{
			event: "e1",
			decision: "draft",
			relevance: 2,
			materiality: 2,
			economy: 3,
			reason: "related",
			objective: "Check the thing",
		},
	]);
	const request = seen as { url: string; init: RequestInit } | undefined;
	assert.equal(request?.url, "http://127.0.0.1:11434/v1/chat/completions");
	assert.equal((request?.init.headers as Record<string, string>).authorization, "Bearer k");
	const body = JSON.parse(String(request?.init.body)) as {
		model: string;
		messages: { role: string; content: string }[];
	};
	assert.equal(body.model, "small-model");
	assert.equal(body.messages.length, 2);
	assert.match(body.messages[0]!.content, /judgment layer/);
	assert.match(body.messages[0]!.content, /the goal/);
	assert.deepEqual(JSON.parse(body.messages[1]!.content), { cards });

	const failing = httpDecider({
		url: "http://127.0.0.1:1/chat/completions",
		model: "m",
		fetch: (async () => new Response("no", { status: 500 })) as typeof fetch,
	});
	await assert.rejects(failing.decide({ plane: "p", goals: "", cards }), /HTTP 500/);
});

it("picks the HTTP decider from the environment when URL and model are set, else the rules", () => {
	assert.equal(deciderFromEnv({}).name, "rules:v1");
	assert.equal(deciderFromEnv({ PI_ROAM_PROACTIVE_DECIDER_URL: "http://x" }).name, "rules:v1");
	assert.equal(
		deciderFromEnv({ PI_ROAM_PROACTIVE_DECIDER_URL: "http://x", PI_ROAM_PROACTIVE_DECIDER_MODEL: "m" }).name,
		"http:m",
	);
});

/** Runs `fn` with a kind server (a Job kind so jobs can be made), closing it afterwards. */
async function withServer(fn: (k: KindServer<typeof JobKind>) => Promise<void>): Promise<void> {
	const k = await kindServer({ name: proactivePlugin.name, root: ROOT, server: pluginServer }, JobKind, context);
	try {
		await fn(k);
	} finally {
		await k.close();
	}
}

/** Makes a plane with its policy (goals set, observe mode) and a webhook trigger in it. */
async function seed(k: KindServer<typeof JobKind>) {
	const things = await k.host.get(Things, {}, context);
	const { workspace: plane } = await makeWorkspace(
		things,
		Plane,
		{ workspace: k.pi, name: "Personal", input: {}, by: BY },
		context,
	);
	const places = await k.things.placesIn(plane, context);
	const policy = places.find((place) => place.kind === PolicyKind.name);
	assert.ok(policy, "the plane has its Policy thing");
	const trigger = await k.things.make(
		{ kind: TriggerKind.name, workspace: plane, name: "Hook", input: {}, by: BY },
		context,
	);
	await k.host.root(async (ctx) => {
		const store = await ctx.get(KernelStore, {});
		const policyRow = (await store.listPolicies({}, ctx)).find((row) => row.policy === policy.thing)!;
		await store.savePolicy(
			{
				policy: policy.thing,
				state: {
					...policyRow.state,
					goals: "ship the kernel inbox triage",
					mode: "observe",
					dailyJobs: 10,
					dailyCents: 200,
					throttlePercent: 80,
					tokensPerJob: 5000,
					approvalMinutes: 30,
				},
			},
			ctx,
		);
		const triggerRow = (await store.listTriggers({}, ctx)).find((row) => row.trigger === trigger)!;
		await store.saveTrigger(
			{
				trigger,
				state: { ...triggerRow.state, source: "webhook", brief: "watch for news", enabled: true },
			},
			ctx,
		);
	}, context);
	return { plane, policy: policy.thing, trigger };
}

async function addEvent(
	k: KindServer<typeof JobKind>,
	args: { plane: string; trigger: string; dedupe: string; payload: string; now: number },
): Promise<void> {
	await k.host.root(async (ctx) => {
		const store = await ctx.get(KernelStore, {});
		await emitEvent(store, { ...args, source: "webhook" }, ctx);
	}, context);
}

it("triage writes signals and draft jobs in observe mode, and never judges an event twice", async () => {
	await withServer(async (k) => {
		const { plane, trigger } = await seed(k);
		const now = Date.now();
		await addEvent(k, { plane, trigger, dedupe: "hook:1", payload: "kernel inbox triage plan", now });
		await addEvent(k, { plane, trigger, dedupe: "hook:2", payload: "unrelated weather", now });
		await triageOnce(k.host, context, ruleDecider(), now);
		await k.host.root(async (ctx) => {
			const store = await ctx.get(KernelStore, {});
			const signals = await store.signals({}, ctx);
			assert.equal(signals.length, 2);
			assert.deepEqual(signals.map((signal) => signal.decision).sort(), ["accept", "ignore"]);
			assert.ok(
				signals.every(
					(signal) =>
						signal.profile === TRIAGE_PROFILE.name &&
						signal.profileVersion === TRIAGE_PROFILE.version &&
						signal.model === "rules:v1",
				),
			);
			const jobs = await store.listJobs({}, ctx);
			assert.equal(jobs.length, 1);
			const job = jobs[0]!;
			assert.equal(job.state.plane, plane);
			assert.equal(job.state.status, "draft");
			assert.equal(job.state.optIn, false);
			assert.equal(job.state.trigger, trigger);
			assert.equal(job.state.tokenBudget, 5000);
			assert.equal(job.state.approvalMinutes, 30);
			assert.equal(job.state.objective, "watch for news");
			const accepted = signals.find((signal) => signal.decision === "accept")!;
			assert.equal(accepted.job, job.job);

			await triageOnce(k.host, context, ruleDecider(), now + 1000);
			assert.equal((await store.signals({}, ctx)).length, 2);
			assert.equal((await store.listJobs({}, ctx)).length, 1);
		}, context);
	});
});

it("appends the plane's playbook to a job's objective", async () => {
	await withServer(async (k) => {
		const { plane, policy, trigger } = await seed(k);
		await k.host.root(async (ctx) => {
			const store = await ctx.get(KernelStore, {});
			const row = (await store.listPolicies({}, ctx)).find((r) => r.policy === policy)!;
			await store.savePolicy({ policy, state: { ...row.state, playbook: "Never create placeholders." } }, ctx);
		}, context);
		const now = Date.now();
		await addEvent(k, { plane, trigger, dedupe: "hook:1", payload: "kernel inbox triage plan", now });
		await triageOnce(k.host, context, ruleDecider(), now);
		await k.host.root(async (ctx) => {
			const store = await ctx.get(KernelStore, {});
			const jobs = await store.listJobs({}, ctx);
			assert.equal(jobs.length, 1);
			assert.equal(
				jobs[0]!.state.objective,
				"watch for news\n\nHouse rules for this plane:\nNever create placeholders.",
			);
		}, context);
	});
});

it("in auto mode an accept queues the job until the throttle point, then drafts", async () => {
	await withServer(async (k) => {
		const { plane, policy, trigger } = await seed(k);
		await k.host.root(async (ctx) => {
			const store = await ctx.get(KernelStore, {});
			const row = (await store.listPolicies({}, ctx)).find((r) => r.policy === policy)!;
			await store.savePolicy(
				{ policy, state: { ...row.state, mode: "auto", dailyJobs: 2, throttlePercent: 50 } },
				ctx,
			);
		}, context);
		const now = Date.now();
		await addEvent(k, { plane, trigger, dedupe: "hook:1", payload: "kernel inbox triage one", now });
		await addEvent(k, { plane, trigger, dedupe: "hook:2", payload: "kernel inbox triage two", now });
		await triageOnce(k.host, context, ruleDecider(), now);
		await k.host.root(async (ctx) => {
			const store = await ctx.get(KernelStore, {});
			const jobs = await store.listJobs({}, ctx);
			assert.equal(jobs.length, 2);
			assert.deepEqual(jobs.map((job) => job.state.status).sort(), ["accepted", "draft"]);
			const accepted = jobs.find((job) => job.state.status === "accepted")!;
			assert.equal(accepted.state.optIn, true);
			const drafted = jobs.find((job) => job.state.status === "draft")!;
			assert.equal(drafted.state.optIn, false);
		}, context);
	});
});

it("stops triaging a plane when its daily accept budget is spent", async () => {
	await withServer(async (k) => {
		const { plane, policy, trigger } = await seed(k);
		await k.host.root(async (ctx) => {
			const store = await ctx.get(KernelStore, {});
			const row = (await store.listPolicies({}, ctx)).find((r) => r.policy === policy)!;
			await store.savePolicy({ policy, state: { ...row.state, dailyJobs: 1 } }, ctx);
		}, context);
		const now = Date.now();
		await addEvent(k, { plane, trigger, dedupe: "hook:1", payload: "kernel inbox triage one", now });
		await triageOnce(k.host, context, ruleDecider(), now);
		await addEvent(k, { plane, trigger, dedupe: "hook:2", payload: "kernel inbox triage two", now: now + 1 });
		await triageOnce(k.host, context, ruleDecider(), now + 1000);
		await k.host.root(async (ctx) => {
			const store = await ctx.get(KernelStore, {});
			assert.equal((await store.signals({}, ctx)).length, 1);
			assert.equal((await store.listJobs({}, ctx)).length, 1);
		}, context);
	});
});

it("triage carries the plane's recent finished runs into the decider's context as memory", async () => {
	await withServer(async (k) => {
		const { plane, trigger } = await seed(k);
		const now = Date.now();
		const job = await k.thingIn(plane, "Done thing");
		await k.host.root(async (ctx) => {
			const store = await ctx.get(KernelStore, {});
			await store.saveJob(
				{ job, state: { ...DEFAULT_JOB, plane, objective: "Send the report once", status: "done" } },
				ctx,
			);
			await store.putReceipt(
				{
					receipt: "r1",
					job,
					run: "run1",
					plane,
					outcome: "done",
					verified: true,
					verify: "true",
					error: "",
					cents: 0,
					at: now,
				},
				ctx,
			);
		}, context);
		await addEvent(k, { plane, trigger, dedupe: "hook:1", payload: "unrelated weather", now });
		let seen: DecisionContext | undefined;
		const decider: Decider = {
			name: "capture",
			async decide(input) {
				seen = input;
				return {
					judgments: input.cards.map((card) => ({
						event: card.event,
						decision: "ignore" as const,
						relevance: 0,
						materiality: 0,
						economy: 0,
						reason: "no",
					})),
					cents: 0,
				};
			},
		};
		await triageOnce(k.host, context, decider, now);
		assert.deepEqual(seen?.recent, ["Send the report once — done"]);
	});
});

it("uses the plane policy's decider endpoint when set (its url and model), else the fallback", async () => {
	await withServer(async (k) => {
		const { plane, policy, trigger } = await seed(k);
		await k.host.root(async (ctx) => {
			const store = await ctx.get(KernelStore, {});
			const row = (await store.listPolicies({}, ctx)).find((r) => r.policy === policy)!;
			await store.savePolicy(
				{
					policy,
					state: { ...row.state, deciderUrl: "http://127.0.0.1:1/chat/completions", deciderModel: "small" },
				},
				ctx,
			);
		}, context);
		await k.host.root(async (ctx) => {
			const store = await ctx.get(KernelStore, {});
			const row = (await store.listPolicies({}, ctx)).find((r) => r.policy === policy)!;
			const fallback = ruleDecider();
			assert.equal(deciderForPolicy(row.state, fallback).name, "http:small");
			assert.equal(deciderForPolicy({ ...row.state, deciderUrl: "" }, fallback).name, "rules:v1");
		}, context);
		const now = Date.now();
		await addEvent(k, { plane, trigger, dedupe: "hook:1", payload: "kernel inbox triage plan", now });
		const fakeFetch = (async () =>
			new Response(
				JSON.stringify({
					choices: [
						{
							message: {
								content: JSON.stringify({
									judgments: [
										{
											event: "",
											decision: "ignore",
											relevance: 0,
											materiality: 0,
											economy: 0,
											reason: "http decider used",
										},
									],
								}),
							},
						},
					],
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			)) as typeof fetch;
		// The card's event id is unknown up front: answer every card by id from the request body.
		const answeringFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
			const body = JSON.parse(String(init?.body)) as { messages: { content: string }[] };
			const { cards } = JSON.parse(body.messages[1]!.content) as { cards: { event: string }[] };
			return new Response(
				JSON.stringify({
					choices: [
						{
							message: {
								content: JSON.stringify({
									judgments: cards.map((card) => ({
										event: card.event,
										decision: "ignore",
										relevance: 0,
										materiality: 0,
										economy: 0,
										reason: "http decider used",
									})),
								}),
							},
						},
					],
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		}) as typeof fetch;
		void fakeFetch;
		await triageOnce(k.host, context, ruleDecider(), now, { fetch: answeringFetch });
		await k.host.root(async (ctx) => {
			const store = await ctx.get(KernelStore, {});
			const signals = await store.signals({}, ctx);
			assert.equal(signals.length, 1);
			assert.equal(signals[0]?.model, "http:small");
			assert.equal(signals[0]?.reason, "http decider used");
		}, context);
	});
});

it("ignores research judgments past the plane's dailyResearch budget", async () => {
	await withServer(async (k) => {
		const { plane, policy, trigger } = await seed(k);
		await k.host.root(async (ctx) => {
			const store = await ctx.get(KernelStore, {});
			const row = (await store.listPolicies({}, ctx)).find((r) => r.policy === policy)!;
			await store.savePolicy({ policy, state: { ...row.state, dailyResearch: 0 } }, ctx);
		}, context);
		const now = Date.now();
		await addEvent(k, { plane, trigger, dedupe: "hook:1", payload: "research this topic", now });
		const researchDecider: Decider = {
			name: "fake",
			async decide(input) {
				return {
					judgments: input.cards.map((card) => ({
						event: card.event,
						decision: "accept" as const,
						relevance: 3,
						materiality: 2,
						economy: 4,
						reason: "looks like research",
						research: true,
					})),
					cents: 0,
				};
			},
		};
		await triageOnce(k.host, context, researchDecider, now);
		await k.host.root(async (ctx) => {
			const store = await ctx.get(KernelStore, {});
			const signals = await store.signals({}, ctx);
			assert.equal(signals.length, 1);
			assert.equal(signals[0]?.decision, "ignore");
			assert.match(signals[0]?.reason ?? "", /daily research budget spent/);
			assert.equal((await store.listJobs({}, ctx)).length, 0);
		}, context);
	});
});
