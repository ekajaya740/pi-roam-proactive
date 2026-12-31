// The plugin's server facet: the task kind of 0.1–0.3 (still served while the kernel replaces it), the board feed,
// the webhook and the scheduler; and the kernel — the plane workspace kind, whose make brings its fixed Policy thing,
// and the Policy, Job and Trigger kinds over the keyed state documents in `store.ts`.
import { defineFacet, invalid, type SessionId, until } from "@earendil-works/pi-roam/v1";
import { ServerRuntime, thingServer, workspaceServer } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { serveBoard } from "./board.ts";
import {
	DEFAULT_JOB,
	DEFAULT_POLICY,
	DEFAULT_TRIGGER,
	JobKind,
	Plane,
	PolicyKind,
	TaskKind,
	TriggerKind,
} from "./contract.ts";
import { proactivePlugin } from "./plugin.ts";
import { serveScheduler } from "./scheduler.ts";
import { Interval, Prompt, Session } from "./state.ts";
import { KernelStore, serveKernel, serveStore, TasksStore } from "./store.ts";
import { serveWebhook } from "./webhook.ts";

export default defineFacet((host) => {
	serveStore(host);
	serveKernel(host);
	serveBoard(host);
	serveWebhook(host);
	serveScheduler(host);
	thingServer(host, TaskKind, {
		values: [Prompt, Session, Interval],
		making: async ({ thing }, ctx) => {
			await (await ctx.get(TasksStore, {})).upsert(
				{ task: thing, prompt: "", session: "", intervalMinutes: 0 },
				ctx,
			);
		},
		made: async () => {},
		deleted: async (thing, ctx) => {
			await (await ctx.get(TasksStore, {})).remove({ task: thing }, ctx);
		},
		implement: ({ thing, self }) => {
			const runtime = self.registry(ServerRuntime);
			const store = self.get(TasksStore, {});
			const prompt = Prompt.at(self, thing);
			const session = Session.at(self, thing);
			const interval = Interval.at(self, thing);
			return {
				prompt: () => prompt.value,
				session: () => session.value,
				intervalMinutes: () => interval.value,
				configure: async ({ prompt: nextPrompt, session: nextSession, intervalMinutes }, ctx) => {
					const now = {
						prompt: await until(prompt.value, () => true, ctx),
						session: await until(session.value, () => true, ctx),
						intervalMinutes: await until(interval.value, () => true, ctx),
					};
					if (nextPrompt !== undefined) await prompt.update(() => nextPrompt, ctx);
					if (nextSession !== undefined) await session.update(() => nextSession, ctx);
					if (intervalMinutes !== undefined) await interval.update(() => intervalMinutes, ctx);
					const fields = {
						prompt: nextPrompt ?? now.prompt,
						session: nextSession ?? now.session,
						intervalMinutes: intervalMinutes ?? now.intervalMinutes,
					};
					await store.upsert({ task: thing, ...fields }, ctx);
					return null;
				},
				run: (ctx) =>
					runtime.value.host.root(async (root) => {
						const text = await until(prompt.value, () => true, root);
						const target = await until(session.value, () => true, root);
						if (text === "") throw invalid("args", "set a prompt first");
						if (target === "") throw invalid("args", "set a session first");
						await (await root.get(SessionControl, { session: target as unknown as SessionId })).send(
							{
								text,
								author: { kind: "plugin", plugin: proactivePlugin.name, name: "Proactive" },
								requestId: `${thing}:${Date.now()}`,
								whenBusy: "followUp",
							},
							root,
						);
						return null;
					}, ctx),
			};
		},
	});

	// The plane: a workspace per plane; its make brings its fixed Policy thing, where its budgets, goals and mode live.
	workspaceServer(host, Plane, {
		making: async () => ({
			things: [{ kind: PolicyKind, name: "Policy", fixed: true, input: {} }],
		}),
	});

	// The plane's policy: one fixed thing per plane, its state a keyed document in the kernel store.
	thingServer(host, PolicyKind, {
		making: async ({ thing }, ctx) => {
			await (await ctx.get(KernelStore, {})).savePolicy({ policy: thing, state: { ...DEFAULT_POLICY } }, ctx);
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(KernelStore, {})).retirePolicy({ policy: thing }, ctx);
		},
		implement: ({ thing, self }) => {
			const store = self.get(KernelStore, {});
			const record = store.policies.at(thing);
			const goals = self.derive([record], ([state]) => state.goals);
			const mode = self.derive([record], ([state]) => state.mode);
			const dailyJobs = self.derive([record], ([state]) => state.dailyJobs);
			const dailyResearch = self.derive([record], ([state]) => state.dailyResearch);
			const tokensPerJob = self.derive([record], ([state]) => state.tokensPerJob);
			const dailyCents = self.derive([record], ([state]) => state.dailyCents);
			const throttlePercent = self.derive([record], ([state]) => state.throttlePercent);
			return {
				goals: () => goals,
				mode: () => mode,
				dailyJobs: () => dailyJobs,
				dailyResearch: () => dailyResearch,
				tokensPerJob: () => tokensPerJob,
				dailyCents: () => dailyCents,
				throttlePercent: () => throttlePercent,
				configure: async (patch, ctx) => {
					const now = await until(record, () => true, ctx);
					await store.savePolicy(
						{
							policy: thing,
							state: {
								goals: patch.goals ?? now.goals,
								mode: patch.mode ?? now.mode,
								dailyJobs: patch.dailyJobs ?? now.dailyJobs,
								dailyResearch: patch.dailyResearch ?? now.dailyResearch,
								tokensPerJob: patch.tokensPerJob ?? now.tokensPerJob,
								dailyCents: patch.dailyCents ?? now.dailyCents,
								throttlePercent: patch.throttlePercent ?? now.throttlePercent,
							},
						},
						ctx,
					);
					return null;
				},
			};
		},
	});

	// A job: one authorized unit of work; Accept and Reject move a draft on, Configure edits its fields.
	thingServer(host, JobKind, {
		making: async ({ thing }, ctx) => {
			await (await ctx.get(KernelStore, {})).saveJob({ job: thing, state: { ...DEFAULT_JOB } }, ctx);
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(KernelStore, {})).retireJob({ job: thing }, ctx);
		},
		implement: ({ thing, self }) => {
			const store = self.get(KernelStore, {});
			const record = store.jobs.at(thing);
			const objective = self.derive([record], ([state]) => state.objective);
			const checks = self.derive([record], ([state]) => state.checks);
			const status = self.derive([record], ([state]) => state.status);
			const optIn = self.derive([record], ([state]) => state.optIn);
			const scope = self.derive([record], ([state]) => state.scope);
			const tools = self.derive([record], ([state]) => state.tools);
			const risk = self.derive([record], ([state]) => state.risk);
			const tokenBudget = self.derive([record], ([state]) => state.tokenBudget);
			const minuteBudget = self.derive([record], ([state]) => state.minuteBudget);
			const roundBudget = self.derive([record], ([state]) => state.roundBudget);
			const trigger = self.derive([record], ([state]) => state.trigger);
			const signal = self.derive([record], ([state]) => state.signal);
			const session = self.derive([record], ([state]) => state.session);
			return {
				objective: () => objective,
				checks: () => checks,
				status: () => status,
				optIn: () => optIn,
				scope: () => scope,
				tools: () => tools,
				risk: () => risk,
				tokenBudget: () => tokenBudget,
				minuteBudget: () => minuteBudget,
				roundBudget: () => roundBudget,
				trigger: () => trigger,
				signal: () => signal,
				session: () => session,
				configure: async (patch, ctx) => {
					const now = await until(record, () => true, ctx);
					await store.saveJob(
						{
							job: thing,
							state: {
								...now,
								objective: patch.objective ?? now.objective,
								checks: patch.checks ?? now.checks,
								scope: patch.scope ?? now.scope,
								tools: patch.tools ?? now.tools,
								risk: patch.risk ?? now.risk,
								tokenBudget: patch.tokenBudget ?? now.tokenBudget,
								minuteBudget: patch.minuteBudget ?? now.minuteBudget,
								roundBudget: patch.roundBudget ?? now.roundBudget,
								optIn: patch.optIn ?? now.optIn,
							},
						},
						ctx,
					);
					return null;
				},
				accept: async (ctx) => {
					const now = await until(record, () => true, ctx);
					if (now.status !== "draft") throw invalid("args", "only a draft job can be accepted");
					await store.setJobStatus({ job: thing, status: "accepted" }, ctx);
					return null;
				},
				reject: async (ctx) => {
					const now = await until(record, () => true, ctx);
					if (now.status !== "draft") throw invalid("args", "only a draft job can be rejected");
					await store.setJobStatus({ job: thing, status: "rejected" }, ctx);
					return null;
				},
			};
		},
	});

	// A trigger: what wakes the judgment layer (a timer tick or a webhook call) and the brief its events are judged by.
	thingServer(host, TriggerKind, {
		making: async ({ thing }, ctx) => {
			await (await ctx.get(KernelStore, {})).saveTrigger({ trigger: thing, state: { ...DEFAULT_TRIGGER } }, ctx);
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(KernelStore, {})).retireTrigger({ trigger: thing }, ctx);
		},
		implement: ({ thing, self }) => {
			const store = self.get(KernelStore, {});
			const record = store.triggers.at(thing);
			const source = self.derive([record], ([state]) => state.source);
			const brief = self.derive([record], ([state]) => state.brief);
			const everyMinutes = self.derive([record], ([state]) => state.everyMinutes);
			const enabled = self.derive([record], ([state]) => state.enabled);
			return {
				source: () => source,
				brief: () => brief,
				everyMinutes: () => everyMinutes,
				enabled: () => enabled,
				configure: async (patch, ctx) => {
					const now = await until(record, () => true, ctx);
					await store.saveTrigger(
						{
							trigger: thing,
							state: {
								source: patch.source ?? now.source,
								brief: patch.brief ?? now.brief,
								everyMinutes: patch.everyMinutes ?? now.everyMinutes,
								enabled: patch.enabled ?? now.enabled,
							},
						},
						ctx,
					);
					return null;
				},
			};
		},
	});
});
