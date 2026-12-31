// The plugin's server facet: the kernel — the plane workspace kind, whose make brings its fixed Policy thing, and the
// Policy, Job and Trigger kinds over the keyed state documents in `store.ts`; the trigger timer and webhook
// (`triggers.ts`), which only put deduped Events in the inbox; and the board feed of jobs (`board.ts`).
import { defineFacet, invalid, until } from "@earendil-works/pi-roam/v1";
import { serveRequestTypes, thingServer, workspaceServer } from "@earendil-works/pi-roam/v1/server";
import { serveBoard } from "./board.ts";
import {
	DEFAULT_JOB,
	DEFAULT_POLICY,
	DEFAULT_TRIGGER,
	JobKind,
	Plane,
	PolicyKind,
	ToolApproval,
	TriggerKind,
} from "./contract.ts";
import { serveDispatch } from "./dispatch.ts";
import { KernelStore, serveKernel } from "./store.ts";
import { serveTriage } from "./triage.ts";
import { serveHook, serveTriggerTimer } from "./triggers.ts";

export default defineFacet((host, self) => {
	serveRequestTypes(self, [ToolApproval]);
	serveKernel(host);
	serveBoard(host);
	serveTriggerTimer(host);
	serveHook(host);
	serveTriage(host);
	serveDispatch(host);

	// The plane: a workspace per plane; its make brings its fixed Policy thing, where its budgets, goals and mode live.
	workspaceServer(host, Plane, {
		making: async () => ({
			things: [{ kind: PolicyKind, name: "Policy", fixed: true, input: {} }],
		}),
	});

	// The plane's policy: one fixed thing per plane, its state a keyed document in the kernel store.
	thingServer(host, PolicyKind, {
		making: async ({ thing, workspace }, ctx) => {
			await (await ctx.get(KernelStore, {})).savePolicy(
				{ policy: thing, state: { ...DEFAULT_POLICY, plane: workspace } },
				ctx,
			);
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(KernelStore, {})).retirePolicy({ policy: thing }, ctx);
		},
		implement: ({ thing, self }) => {
			const store = self.get(KernelStore, {});
			const record = store.policies.at(thing);
			const plane = self.derive([record], ([state]) => state.plane);
			const goals = self.derive([record], ([state]) => state.goals);
			const mode = self.derive([record], ([state]) => state.mode);
			const dailyJobs = self.derive([record], ([state]) => state.dailyJobs);
			const dailyResearch = self.derive([record], ([state]) => state.dailyResearch);
			const tokensPerJob = self.derive([record], ([state]) => state.tokensPerJob);
			const dailyCents = self.derive([record], ([state]) => state.dailyCents);
			const throttlePercent = self.derive([record], ([state]) => state.throttlePercent);
			const approvalMinutes = self.derive([record], ([state]) => state.approvalMinutes);
			return {
				plane: () => plane,
				goals: () => goals,
				mode: () => mode,
				dailyJobs: () => dailyJobs,
				dailyResearch: () => dailyResearch,
				tokensPerJob: () => tokensPerJob,
				dailyCents: () => dailyCents,
				throttlePercent: () => throttlePercent,
				approvalMinutes: () => approvalMinutes,
				configure: async (patch, ctx) => {
					const now = await until(record, () => true, ctx);
					await store.savePolicy(
						{
							policy: thing,
							state: {
								plane: now.plane,
								goals: patch.goals ?? now.goals,
								mode: patch.mode ?? now.mode,
								dailyJobs: patch.dailyJobs ?? now.dailyJobs,
								dailyResearch: patch.dailyResearch ?? now.dailyResearch,
								tokensPerJob: patch.tokensPerJob ?? now.tokensPerJob,
								dailyCents: patch.dailyCents ?? now.dailyCents,
								throttlePercent: patch.throttlePercent ?? now.throttlePercent,
								approvalMinutes: patch.approvalMinutes ?? now.approvalMinutes,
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
		making: async ({ thing, workspace }, ctx) => {
			await (await ctx.get(KernelStore, {})).saveJob(
				{ job: thing, state: { ...DEFAULT_JOB, plane: workspace } },
				ctx,
			);
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(KernelStore, {})).retireJob({ job: thing }, ctx);
		},
		implement: ({ thing, self }) => {
			const store = self.get(KernelStore, {});
			const record = store.jobs.at(thing);
			const plane = self.derive([record], ([state]) => state.plane);
			const objective = self.derive([record], ([state]) => state.objective);
			const checks = self.derive([record], ([state]) => state.checks);
			const verify = self.derive([record], ([state]) => state.verify);
			const verifyCwd = self.derive([record], ([state]) => state.verifyCwd);
			const status = self.derive([record], ([state]) => state.status);
			const optIn = self.derive([record], ([state]) => state.optIn);
			const scope = self.derive([record], ([state]) => state.scope);
			const tools = self.derive([record], ([state]) => state.tools);
			const risk = self.derive([record], ([state]) => state.risk);
			const tokenBudget = self.derive([record], ([state]) => state.tokenBudget);
			const minuteBudget = self.derive([record], ([state]) => state.minuteBudget);
			const roundBudget = self.derive([record], ([state]) => state.roundBudget);
			const approvalMinutes = self.derive([record], ([state]) => state.approvalMinutes);
			const trigger = self.derive([record], ([state]) => state.trigger);
			const signal = self.derive([record], ([state]) => state.signal);
			const session = self.derive([record], ([state]) => state.session);
			return {
				plane: () => plane,
				objective: () => objective,
				checks: () => checks,
				verify: () => verify,
				verifyCwd: () => verifyCwd,
				status: () => status,
				optIn: () => optIn,
				scope: () => scope,
				tools: () => tools,
				risk: () => risk,
				tokenBudget: () => tokenBudget,
				minuteBudget: () => minuteBudget,
				roundBudget: () => roundBudget,
				approvalMinutes: () => approvalMinutes,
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
								verify: patch.verify ?? now.verify,
								verifyCwd: patch.verifyCwd ?? now.verifyCwd,
								scope: patch.scope ?? now.scope,
								tools: patch.tools ?? now.tools,
								risk: patch.risk ?? now.risk,
								tokenBudget: patch.tokenBudget ?? now.tokenBudget,
								minuteBudget: patch.minuteBudget ?? now.minuteBudget,
								roundBudget: patch.roundBudget ?? now.roundBudget,
								approvalMinutes: patch.approvalMinutes ?? now.approvalMinutes,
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
				history: async (_args, ctx) => {
					const [runs, receipts, costs, memories] = await Promise.all([
						store.runs({}, ctx),
						store.receipts({}, ctx),
						store.costs({}, ctx),
						store.memories({}, ctx),
					]);
					return {
						runs: runs
							.filter((row) => row.job === thing)
							.sort((a, b) => a.startedAt - b.startedAt)
							.map((row) => ({
								run: row.run,
								attempt: row.attempt,
								status: row.status,
								startedAt: row.startedAt,
								endedAt: row.endedAt,
								error: row.error,
								cents: row.cents,
								session: row.session,
							})),
						receipts: receipts
							.filter((row) => row.job === thing)
							.sort((a, b) => a.at - b.at)
							.map((row) => ({
								receipt: row.receipt,
								run: row.run,
								outcome: row.outcome,
								verified: row.verified,
								verify: row.verify,
								error: row.error,
								cents: row.cents,
								at: row.at,
							})),
						costs: costs
							.filter((row) => row.job === thing)
							.sort((a, b) => a.at - b.at)
							.map((row) => ({ cost: row.cost, run: row.run, cents: row.cents, at: row.at })),
						memories: memories
							.filter((row) => row.job === thing)
							.sort((a, b) => a.at - b.at)
							.map((row) => ({ memory: row.memory, name: row.name, at: row.at })),
					};
				},
			};
		},
	});

	// A trigger: what wakes the judgment layer (a timer tick or a webhook call) and the brief its events are judged by.
	thingServer(host, TriggerKind, {
		making: async ({ thing, workspace }, ctx) => {
			await (await ctx.get(KernelStore, {})).saveTrigger(
				{ trigger: thing, state: { ...DEFAULT_TRIGGER, plane: workspace } },
				ctx,
			);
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
			const plane = self.derive([record], ([state]) => state.plane);
			const lastFiredAt = self.derive([record], ([state]) => state.lastFiredAt);
			return {
				source: () => source,
				brief: () => brief,
				everyMinutes: () => everyMinutes,
				enabled: () => enabled,
				plane: () => plane,
				lastFiredAt: () => lastFiredAt,
				configure: async (patch, ctx) => {
					const now = await until(record, () => true, ctx);
					await store.saveTrigger(
						{
							trigger: thing,
							state: {
								...now,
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
