// The kernel's kinds on the server: a plane comes with its fixed Policy thing (defaults from the architecture note),
// a job starts as a draft with the default mandate and Accept/Reject move it on; triggers default to a disabled timer;
// and the ledger tables (events, signals, runs, artifacts, approvals, costs) store their rows.
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type ThingKind, until } from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import {
	DEFAULT_DRAFT,
	DEFAULT_JOB,
	DEFAULT_POLICY,
	DEFAULT_TRIGGER,
	GateSink,
	JobKind,
	Plane,
	PolicyKind,
	TriggerKind,
} from "../contract.ts";
import { proactivePlugin } from "../plugin.ts";
import pluginServer from "../server.ts";
import { JobDoc, KernelStore, PolicyDoc, TriggerDoc } from "../store.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const BY = { kind: "plugin", plugin: proactivePlugin.name } as const;

/** Runs `fn` with a kind's server on a fresh host, closing it afterwards. */
async function withKind<K extends ThingKind>(kind: K, fn: (k: KindServer<K>) => Promise<void>): Promise<void> {
	const k = await kindServer({ name: proactivePlugin.name, root: ROOT, server: pluginServer }, kind, context);
	try {
		await fn(k);
	} finally {
		await k.close();
	}
}

it("makes a plane with its fixed Policy thing, defaulted, and configures it", async () => {
	await withKind(PolicyKind, async (k) => {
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
		const ann = await k.person("Ann");
		await k.role(plane, plane, { kind: "person", person: ann.person }, "editor");
		await k.role(plane, policy.thing, { kind: "person", person: ann.person }, "editor");
		await k.holding(ann, plane, policy.thing, async (ref, ctx) => {
			await until(ref.plane!, (value) => value === plane, within("the policy's plane", ctx));
			await until(ref.goals!, (value) => value === DEFAULT_POLICY.goals, within("the default goals", ctx));
			await until(ref.mode!, (value) => value === DEFAULT_POLICY.mode, within("the default mode", ctx));
			await until(
				ref.dailyJobs!,
				(value) => value === DEFAULT_POLICY.dailyJobs,
				within("the default daily jobs", ctx),
			);
			await ref.configure!({ goals: "ship the kernel", mode: "auto", dailyJobs: 20 }, ctx);
			await until(ref.goals!, (value) => value === "ship the kernel", within("the goals", ctx));
			await until(ref.mode!, (value) => value === "auto", within("the mode", ctx));
			await until(ref.dailyJobs!, (value) => value === 20, within("the daily jobs", ctx));
			await until(
				ref.dailyResearch!,
				(value) => value === DEFAULT_POLICY.dailyResearch,
				within("the kept daily research", ctx),
			);
		});
	});
});

it("starts a job as a draft with the default mandate, configures it and accepts it", async () => {
	await withKind(JobKind, async (k) => {
		const ann = await k.person("Ann");
		const job = await k.thingIn(k.pi, "Send the report");
		await k.role(k.pi, job, { kind: "person", person: ann.person }, "editor");
		await k.holding(ann, k.pi, job, async (ref, ctx) => {
			await until(ref.status!, (value) => value === "draft", within("the default status", ctx));
			await until(ref.risk!, (value) => value === DEFAULT_JOB.risk, within("the default risk", ctx));
			await until(ref.optIn!, (value) => value === DEFAULT_JOB.optIn, within("the default opt-in", ctx));
			await until(ref.plane!, (value) => value === k.pi, within("the job's plane", ctx));
			await ref.configure!(
				{
					objective: "Send the weekly report",
					checks: "the email is in Sent",
					scope: "the mail account",
					tools: ["email"],
					risk: "draft",
					optIn: true,
				},
				ctx,
			);
			await until(ref.objective!, (value) => value === "Send the weekly report", within("the objective", ctx));
			await until(ref.tools!, (value) => value.length === 1 && value[0] === "email", within("the tools", ctx));
			await until(ref.risk!, (value) => value === "draft", within("the risk", ctx));
			await ref.accept!(ctx);
			await until(ref.status!, (value) => value === "accepted", within("the accepted status", ctx));
			await assert.rejects(ref.reject!(ctx), /only a draft job can be rejected/);
		});
	});
});

it("rejects a draft job and refuses to accept it afterwards", async () => {
	await withKind(JobKind, async (k) => {
		const ann = await k.person("Ann");
		const job = await k.thingIn(k.pi, "A bad idea");
		await k.role(k.pi, job, { kind: "person", person: ann.person }, "editor");
		await k.holding(ann, k.pi, job, async (ref, ctx) => {
			await ref.reject!(ctx);
			await until(ref.status!, (value) => value === "rejected", within("the rejected status", ctx));
			await assert.rejects(ref.accept!(ctx), /only a draft job can be accepted/);
		});
	});
});

it("starts a trigger as a disabled timer, and configures it", async () => {
	await withKind(TriggerKind, async (k) => {
		const ann = await k.person("Ann");
		const trigger = await k.thingIn(k.pi, "Morning check");
		await k.role(k.pi, trigger, { kind: "person", person: ann.person }, "editor");
		await k.holding(ann, k.pi, trigger, async (ref, ctx) => {
			await until(ref.source!, (value) => value === DEFAULT_TRIGGER.source, within("the default source", ctx));
			await until(ref.enabled!, (value) => value === DEFAULT_TRIGGER.enabled, within("the default switch", ctx));
			await until(ref.plane!, (value) => value === k.pi, within("the trigger's plane", ctx));
			await until(ref.lastFiredAt!, (value) => value === 0, within("the never-fired clock", ctx));
			await ref.configure!({ source: "webhook", brief: "a saved link", everyMinutes: 15, enabled: true }, ctx);
			await until(ref.source!, (value) => value === "webhook", within("the source", ctx));
			await until(ref.brief!, (value) => value === "a saved link", within("the brief", ctx));
			await until(ref.everyMinutes!, (value) => value === 15, within("the interval", ctx));
			await until(ref.enabled!, (value) => value === true, within("the switch", ctx));
		});
	});
});

it("lists the things' state for the server's scans, and puts and reads the ledger rows", async () => {
	await withKind(JobKind, async (k) => {
		const ann = await k.person("Ann");
		const job = await k.thingIn(k.pi, "Send the report");
		await k.role(k.pi, job, { kind: "person", person: ann.person }, "editor");
		await k.holding(ann, k.pi, job, async (ref, ctx) => {
			await ref.configure!({ objective: "Send the report" }, ctx);
			await until(ref.objective!, (value) => value === "Send the report", within("the objective", ctx));
		});
		await k.host.root(async (ctx) => {
			const store = await ctx.get(KernelStore, {});
			const jobs = await store.listJobs({}, ctx);
			assert.equal(jobs.length, 1);
			assert.equal(jobs[0]?.job, job);
			assert.equal(jobs[0]?.state.objective, "Send the report");
			assert.equal(jobs[0]?.state.status, "draft");

			const event = {
				event: "e1",
				plane: "p1",
				trigger: "t1",
				source: "webhook",
				dedupe: "h1",
				payload: "{}",
				receivedAt: 10,
			};
			assert.equal(await store.addEvent(event, ctx), true);
			assert.equal(await store.addEvent(event, ctx), false);
			await store.putSignal(
				{
					signal: "s1",
					plane: "p1",
					event: "e1",
					profile: "relevance",
					profileVersion: "1",
					model: "small",
					decision: "accept",
					relevance: 3,
					materiality: 2,
					economy: 1,
					reason: "matches the goals",
					cents: 1,
					at: 11,
					job,
				},
				ctx,
			);
			await store.putRun(
				{
					run: "r1",
					job,
					plane: "p1",
					attempt: 1,
					runner: "persistent",
					objective: "o1",
					session: "s1",
					status: "running",
					startedAt: 12,
					endedAt: 0,
					exitCode: 0,
					error: "",
					tokensIn: 0,
					tokensOut: 0,
					cents: 0,
				},
				ctx,
			);
			await store.putArtifact(
				{ artifact: "a1", job, run: "r1", kind: "file", uri: "file:///tmp/x", sha256: "abc", at: 13 },
				ctx,
			);
			await store.putApproval(
				{
					approval: "ap1",
					job,
					run: "r1",
					plane: "p1",
					action: "send",
					target: "the email",
					risk: "write",
					status: "pending",
					requestedAt: 14,
					decidedAt: 0,
					decidedBy: "",
					expiresAt: 15,
				},
				ctx,
			);
			await store.putCost(
				{ cost: "c1", job, run: "r1", plane: "p1", tokensIn: 100, tokensOut: 50, cents: 2, at: 16 },
				ctx,
			);

			assert.equal((await store.events({}, ctx))[0]?.dedupe, "h1");
			assert.equal((await store.signals({}, ctx))[0]?.decision, "accept");
			assert.equal((await store.runs({}, ctx))[0]?.runner, "persistent");
			assert.equal((await store.artifacts({}, ctx))[0]?.sha256, "abc");
			assert.equal((await store.approvals({}, ctx))[0]?.action, "send");
			assert.equal((await store.costs({}, ctx))[0]?.cents, 2);
		}, context);
	});
});

it("migrates older job, policy and trigger documents: missing fields take the defaults", () => {
	const oldJob = {
		objective: "Send the report",
		checks: "",
		status: "draft",
		optIn: false,
		scope: "",
		tools: [],
		risk: "read",
		tokenBudget: 1,
		minuteBudget: 1,
		roundBudget: 1,
		trigger: "",
		signal: "",
		session: "",
	};
	assert.deepEqual(JobDoc.migrate(oldJob, 1, context), {
		...oldJob,
		plane: "",
		approvalMinutes: 15,
		verify: "",
		verifyCwd: "",
		research: false,
		createdAt: 0,
	});
	const v2Job = { ...oldJob, plane: "p1" };
	assert.deepEqual(JobDoc.migrate(v2Job, 2, context), {
		...v2Job,
		approvalMinutes: 15,
		verify: "",
		verifyCwd: "",
		research: false,
		createdAt: 0,
	});
	const v3Job = { ...oldJob, plane: "p1", approvalMinutes: 30 };
	assert.deepEqual(JobDoc.migrate(v3Job, 3, context), {
		...v3Job,
		verify: "",
		verifyCwd: "",
		research: false,
		createdAt: 0,
	});
	const v5Job = { ...oldJob, plane: "p1", approvalMinutes: 30, verify: "", verifyCwd: "" };
	assert.deepEqual(JobDoc.migrate(v5Job, 5, context), { ...v5Job, research: false, createdAt: 0 });
	const oldPolicy = {
		goals: "",
		mode: "observe",
		dailyJobs: 50,
		dailyResearch: 10,
		tokensPerJob: 30_000,
		dailyCents: 200,
		throttlePercent: 80,
	};
	assert.deepEqual(PolicyDoc.migrate(oldPolicy, 1, context), {
		...oldPolicy,
		plane: "",
		playbook: "",
		approvalMinutes: 15,
		deciderUrl: "",
		deciderModel: "",
	});
	const v2Policy = { ...oldPolicy, plane: "p1" };
	assert.deepEqual(PolicyDoc.migrate(v2Policy, 2, context), {
		...v2Policy,
		playbook: "",
		approvalMinutes: 15,
		deciderUrl: "",
		deciderModel: "",
	});
	const v3Policy = { ...oldPolicy, plane: "p1", approvalMinutes: 30 };
	assert.deepEqual(PolicyDoc.migrate(v3Policy, 3, context), {
		...v3Policy,
		playbook: "",
		deciderUrl: "",
		deciderModel: "",
	});
	const v4Policy = { ...v3Policy, deciderUrl: "", deciderModel: "" };
	assert.deepEqual(PolicyDoc.migrate(v4Policy, 4, context), { ...v4Policy, playbook: "" });
	const oldTrigger = { source: "timer", brief: "", everyMinutes: 0, enabled: false };
	assert.deepEqual(TriggerDoc.migrate(oldTrigger, 1, context), {
		...oldTrigger,
		plane: "",
		lastFiredAt: 0,
	});
});

it("prunes ledger rows older than the cutoff and keeps newer ones", async () => {
	await withKind(JobKind, async (k) => {
		await k.host.root(async (ctx) => {
			const store = await ctx.get(KernelStore, {});
			const event = (id: string, at: number) => ({
				event: id,
				plane: "p",
				trigger: "t",
				source: "webhook",
				dedupe: id,
				payload: "{}",
				receivedAt: at,
			});
			await store.addEvent(event("old", 1_000), ctx);
			await store.addEvent(event("new", 5_000), ctx);
			await store.putCost(
				{ cost: "old-cost", job: "j", run: "r", plane: "p", tokensIn: 0, tokensOut: 0, cents: 1, at: 1_000 },
				ctx,
			);
			await store.prune({ before: 3_000 }, ctx);
			const left = await store.events({}, ctx);
			assert.deepEqual(
				left.map((row) => row.event),
				["new"],
			);
			assert.equal((await store.costs({}, ctx)).length, 0);
		}, context);
	});
});

it("gives a job's history: its runs, receipts, costs and memory notes, oldest first", async () => {
	await withKind(JobKind, async (k) => {
		const ann = await k.person("Ann");
		const job = await k.thingIn(k.pi, "History job");
		await k.role(k.pi, job, { kind: "person", person: ann.person }, "viewer");
		await k.host.root(async (ctx) => {
			const store = await ctx.get(KernelStore, {});
			const run = {
				run: "run-1",
				job,
				plane: k.pi,
				attempt: 1,
				runner: "persistent",
				objective: "obj-1",
				session: "s1",
				status: "done",
				startedAt: 10,
				endedAt: 20,
				exitCode: 0,
				error: "",
				tokensIn: 0,
				tokensOut: 0,
				cents: 3,
			};
			await store.putRun(run, ctx);
			await store.putReceipt(
				{
					receipt: "rec-1",
					job,
					run: "run-1",
					plane: k.pi,
					outcome: "done",
					verified: true,
					verify: "true",
					error: "",
					cents: 3,
					at: 20,
				},
				ctx,
			);
			await store.putCost(
				{ cost: "c-1", job, run: "run-1", plane: k.pi, tokensIn: 0, tokensOut: 0, cents: 3, at: 20 },
				ctx,
			);
			await store.putMemory({ memory: "m-1", job, plane: k.pi, name: "Memory — History job", at: 20 }, ctx);
			await store.putApproval(
				{
					approval: "ap-1",
					job,
					run: "run-1",
					plane: k.pi,
					action: "bash",
					target: "rm x",
					risk: "write",
					status: "approved",
					requestedAt: 12,
					decidedAt: 13,
					decidedBy: "",
					expiresAt: 99,
				},
				ctx,
			);
			await store.saveDraft(
				{
					draft: "d-1",
					state: {
						...DEFAULT_DRAFT,
						job,
						plane: k.pi,
						kind: "note",
						title: "A draft",
						content: "hello",
						createdAt: 30,
					},
				},
				ctx,
			);
		}, context);
		await k.holding(ann, k.pi, job, async (ref, ctx) => {
			const history = await ref.history!({}, ctx);
			assert.equal(history.runs.length, 1);
			assert.equal(history.runs[0]?.status, "done");
			assert.equal(history.runs[0]?.cents, 3);
			assert.equal(history.receipts[0]?.verified, true);
			assert.equal(history.receipts[0]?.outcome, "done");
			assert.equal(history.costs[0]?.cents, 3);
			assert.equal(history.memories[0]?.name, "Memory — History job");
			assert.equal(history.drafts.length, 1);
			assert.equal(history.drafts[0]?.title, "A draft");
			assert.equal(history.drafts[0]?.status, "pending");
			assert.equal(history.approvals.length, 1);
			assert.equal(history.approvals[0]?.status, "approved");
			assert.equal(history.approvals[0]?.target, "rm x");
		});
	});
});

it("stops an accepted or running job, and retries a stopped, failed or rejected one", async () => {
	await withKind(JobKind, async (k) => {
		const ann = await k.person("Ann");
		const job = await k.thingIn(k.pi, "Controlled job");
		await k.role(k.pi, job, { kind: "person", person: ann.person }, "editor");
		await k.holding(ann, k.pi, job, async (ref, ctx) => {
			await ref.accept!(ctx);
			await until(ref.status!, (value) => value === "accepted", within("accepted", ctx));
			await ref.stop!(ctx);
			await until(ref.status!, (value) => value === "draft", within("back to draft", ctx));
			await assert.rejects(ref.retryJob!(ctx), /only a failed, stopped or rejected job can be retried/);
			await ref.reject!(ctx);
			await until(ref.status!, (value) => value === "rejected", within("rejected", ctx));
			await ref.retryJob!(ctx);
			await until(ref.status!, (value) => value === "accepted", within("accepted again", ctx));
		});
	});
	await withKind(JobKind, async (k) => {
		const ann = await k.person("Ann");
		const job = await k.thingIn(k.pi, "Running job");
		await k.host.root(async (ctx) => {
			const store = await ctx.get(KernelStore, {});
			await store.saveJob(
				{ job, state: { ...DEFAULT_JOB, plane: k.pi, objective: "Run", status: "running", session: "s1" } },
				ctx,
			);
			await store.putRun(
				{
					run: "run-1",
					job,
					plane: k.pi,
					attempt: 1,
					runner: "persistent",
					objective: "obj-1",
					session: "s1",
					status: "running",
					startedAt: 10,
					endedAt: 0,
					exitCode: 0,
					error: "",
					tokensIn: 0,
					tokensOut: 0,
					cents: 0,
				},
				ctx,
			);
		}, context);
		await k.role(k.pi, job, { kind: "person", person: ann.person }, "editor");
		await k.holding(ann, k.pi, job, async (ref, ctx) => {
			// the engine isn't served here: stop ends the job here and fails its run
			await ref.stop!(ctx);
			await until(ref.status!, (value) => value === "stopped", within("stopped", ctx));
			await ref.retryJob!(ctx);
			await until(ref.status!, (value) => value === "accepted", within("accepted after retry", ctx));
			await until(ref.session!, (value) => value === "", within("session cleared", ctx));
		});
	});
});

it("reports an approval through the gate sink: waiting while pending, running again once settled", async () => {
	await withKind(JobKind, async (k) => {
		const job = await k.thingIn(k.pi, "Gated job");
		await k.host.root(async (ctx) => {
			const store = await ctx.get(KernelStore, {});
			await store.saveJob(
				{ job, state: { ...DEFAULT_JOB, plane: k.pi, objective: "Do", status: "running", session: "s1" } },
				ctx,
			);
			await store.putRun(
				{
					run: "r1",
					job,
					plane: k.pi,
					attempt: 1,
					runner: "persistent",
					objective: "obj-1",
					session: "s1",
					status: "running",
					startedAt: 1,
					endedAt: 0,
					exitCode: 0,
					error: "",
					tokensIn: 0,
					tokensOut: 0,
					cents: 0,
				},
				ctx,
			);
			const sink = await ctx.get(GateSink, {});
			await sink.raised(
				{ session: "s1", request: "req-1", tool: "bash", action: "write", target: "rm x", expiresAt: 99 },
				ctx,
			);
			assert.equal((await store.listJobs({}, ctx))[0]?.state.status, "waiting");
			const approvals = await store.approvals({}, ctx);
			assert.equal(approvals.length, 1);
			assert.equal(approvals[0]?.approval, "req-1");
			assert.equal(approvals[0]?.status, "pending");
			assert.equal(approvals[0]?.job, job);
			assert.equal(approvals[0]?.run, "r1");
			assert.equal(approvals[0]?.action, "bash");
			assert.equal(approvals[0]?.risk, "write");
			await sink.settled({ session: "s1", request: "req-1", outcome: "approved" }, ctx);
			const after = await store.approvals({}, ctx);
			assert.equal(after[0]?.status, "approved");
			assert.ok((after[0]?.decidedAt ?? 0) > 0);
			assert.equal((await store.listJobs({}, ctx))[0]?.state.status, "running");
		}, context);
	});
});

it("registers its kinds under the plugin's names", () => {
	assert.equal(Plane.name, "ekajaya.proactive.plane");
	assert.equal(PolicyKind.name, "ekajaya.proactive.policy");
	assert.equal(JobKind.name, "ekajaya.proactive.job");
	assert.equal(TriggerKind.name, "ekajaya.proactive.trigger");
});
