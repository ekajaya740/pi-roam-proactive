// The plugin's server facet: the kernel — the plane workspace kind, whose make brings its fixed Policy thing, and the
// Policy, Job and Trigger kinds over the keyed state documents in `store.ts`; the trigger timer and webhook
// (`triggers.ts`), which only put deduped Events in the inbox; and the board feed of jobs (`board.ts`).
import {
	type Admission,
	type Admit,
	allow,
	type Ctx,
	constant,
	defineFacet,
	deny,
	invalid,
	type PiRoamPrincipal,
	type SessionId,
	until,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import {
	makeThing,
	ServerRuntime,
	serveRequestTypes,
	Things,
	thingServer,
	workspaceServer,
} from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { PersistentControl } from "ekajaya-persistent/contract";
import { serveBoard } from "./board.ts";
import {
	DEFAULT_DRAFT,
	DEFAULT_JOB,
	DEFAULT_POLICY,
	DEFAULT_TRIGGER,
	DraftKind,
	GateSink,
	JobKind,
	OutboxSink,
	Plane,
	PolicyKind,
	ToolApproval,
	TriggerKind,
} from "./contract.ts";
import { serveDispatch } from "./dispatch.ts";
import { proactivePlugin } from "./plugin.ts";
import { KernelStore, serveKernel } from "./store.ts";
import { serveTriage } from "./triage.ts";
import { serveHook, serveTriggerTimer } from "./triggers.ts";

export default defineFacet((host, self) => {
	serveRequestTypes(self, [ToolApproval]);
	// The outbox sink: a job session's `draft` tool places a Draft thing in the job's plane (worker or server only).
	host.serve(
		OutboxSink,
		(_params, _principal, _admitted, sink) => {
			const runtime = sink.registry(ServerRuntime);
			return {
				put: (args, ctx) =>
					runtime.value.host.root(async (root) => {
						const store = await root.get(KernelStore, {});
						const jobs = await store.listJobs({}, root);
						const job = jobs.find((row) => row.state.session === args.session && row.state.status === "running");
						if (job === undefined) throw invalid("args", "no running job in this session");
						const runs = await store.runs({}, root);
						const run = runs
							.filter((row) => row.job === job.job && row.status === "running")
							.sort((a, b) => b.startedAt - a.startedAt)[0];
						const things = await root.get(Things, {});
						const title = args.title.trim() === "" ? "Draft" : args.title.trim().slice(0, 80);
						const { thing } = await makeThing(
							things,
							DraftKind,
							{ workspace: job.state.plane as unknown as WorkspaceId, name: title, input: {}, by: SINK_BY },
							root,
						);
						await store.saveDraft(
							{
								draft: thing,
								state: {
									...DEFAULT_DRAFT,
									job: job.job,
									plane: job.state.plane,
									run: run?.run ?? "",
									kind: args.kind.trim().slice(0, 40),
									title: args.title.trim().slice(0, 200),
									content: args.content.slice(0, 8000),
									createdAt: Date.now(),
								},
							},
							root,
						);
						return { outbox: thing };
					}, ctx),
			};
		},
		{ admit: sinkAdmit },
	);
	// The gate sink: a job session's worker gate reports approvals; the server writes the approvals row and moves the
	// job between running and waiting.
	host.serve(
		GateSink,
		(_params, _principal, _admitted, sink) => {
			const runtime = sink.registry(ServerRuntime);
			return {
				raised: (args, ctx) =>
					runtime.value.host.root(async (root) => {
						const store = await root.get(KernelStore, {});
						const jobs = await store.listJobs({}, root);
						const job = jobs.find((row) => row.state.session === args.session);
						if (job === undefined) return {};
						const runs = await store.runs({}, root);
						const run = runs
							.filter((row) => row.job === job.job && row.status === "running")
							.sort((a, b) => b.startedAt - a.startedAt)[0];
						const now = Date.now();
						await store.putApproval(
							{
								approval: args.request,
								job: job.job,
								run: run?.run ?? "",
								plane: job.state.plane,
								action: args.tool.slice(0, 200),
								target: args.target.slice(0, 2000),
								risk: args.action,
								status: "pending",
								requestedAt: now,
								decidedAt: 0,
								decidedBy: "",
								expiresAt: args.expiresAt,
							},
							root,
						);
						if (job.state.status === "running") {
							await store.setJobStatus({ job: job.job, status: "waiting" }, root);
						}
						return {};
					}, ctx),
				settled: (args, ctx) =>
					runtime.value.host.root(async (root) => {
						const store = await root.get(KernelStore, {});
						const now = Date.now();
						const approvals = await store.approvals({}, root);
						const row = approvals.find((candidate) => candidate.approval === args.request);
						if (row === undefined) return {};
						await store.putApproval({ ...row, status: args.outcome, decidedAt: now }, root);
						const jobs = await store.listJobs({}, root);
						const job = jobs.find((candidate) => candidate.job === row.job);
						if (job !== undefined && job.state.status === "waiting") {
							const stillPending = approvals.some(
								(candidate) =>
									candidate.job === row.job &&
									candidate.approval !== row.approval &&
									candidate.status === "pending",
							);
							if (!stillPending) await store.setJobStatus({ job: job.job, status: "running" }, root);
						}
						return {};
					}, ctx),
			};
		},
		{ admit: gateAdmit },
	);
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
			const playbook = self.derive([record], ([state]) => state.playbook);
			const mode = self.derive([record], ([state]) => state.mode);
			const dailyJobs = self.derive([record], ([state]) => state.dailyJobs);
			const dailyResearch = self.derive([record], ([state]) => state.dailyResearch);
			const tokensPerJob = self.derive([record], ([state]) => state.tokensPerJob);
			const dailyCents = self.derive([record], ([state]) => state.dailyCents);
			const throttlePercent = self.derive([record], ([state]) => state.throttlePercent);
			const approvalMinutes = self.derive([record], ([state]) => state.approvalMinutes);
			const deciderUrl = self.derive([record], ([state]) => state.deciderUrl);
			const deciderModel = self.derive([record], ([state]) => state.deciderModel);
			return {
				plane: () => plane,
				goals: () => goals,
				playbook: () => playbook,
				mode: () => mode,
				dailyJobs: () => dailyJobs,
				dailyResearch: () => dailyResearch,
				tokensPerJob: () => tokensPerJob,
				dailyCents: () => dailyCents,
				throttlePercent: () => throttlePercent,
				approvalMinutes: () => approvalMinutes,
				deciderUrl: () => deciderUrl,
				deciderModel: () => deciderModel,
				configure: async (patch, ctx) => {
					const now = await until(record, () => true, ctx);
					await store.savePolicy(
						{
							policy: thing,
							state: {
								plane: now.plane,
								goals: patch.goals ?? now.goals,
								playbook: patch.playbook ?? now.playbook,
								mode: patch.mode ?? now.mode,
								dailyJobs: patch.dailyJobs ?? now.dailyJobs,
								dailyResearch: patch.dailyResearch ?? now.dailyResearch,
								tokensPerJob: patch.tokensPerJob ?? now.tokensPerJob,
								dailyCents: patch.dailyCents ?? now.dailyCents,
								throttlePercent: patch.throttlePercent ?? now.throttlePercent,
								approvalMinutes: patch.approvalMinutes ?? now.approvalMinutes,
								deciderUrl: patch.deciderUrl ?? now.deciderUrl,
								deciderModel: patch.deciderModel ?? now.deciderModel,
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
				{ job: thing, state: { ...DEFAULT_JOB, plane: workspace, createdAt: Date.now() } },
				ctx,
			);
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(KernelStore, {})).retireJob({ job: thing }, ctx);
		},
		implement: ({ thing, self }) => {
			const runtime = self.registry(ServerRuntime);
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
			const research = self.derive([record], ([state]) => state.research);
			const createdAt = self.derive([record], ([state]) => state.createdAt);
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
				research: () => research,
				createdAt: () => createdAt,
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
								research: patch.research ?? now.research,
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
				stop: async (ctx) => {
					const now = await until(record, () => true, ctx);
					if (now.status === "accepted") {
						await store.setJobStatus({ job: thing, status: "draft" }, ctx);
						return null;
					}
					if (now.status !== "running") throw invalid("args", "only an accepted or running job can be stopped");
					const runs = await store.runs({}, ctx);
					const run = runs.find((row) => row.job === thing && row.status === "running");
					if (run === undefined) {
						await store.setJobStatus({ job: thing, status: "stopped" }, ctx);
						return null;
					}
					// Stop the engine's objective; when the engine is away, end it here so the job isn't left running.
					let stopped = false;
					await runtime.value.host.root(async (root) => {
						try {
							const control = await root.get(PersistentControl, {});
							await control.stop({ objective: run.objective }, root);
							stopped = true;
						} catch (error) {
							console.error(`ekajaya.proactive: could not stop the run of job ${thing}`, error);
						}
					}, ctx);
					if (!stopped) {
						await store.saveJob({ job: thing, state: { ...now, status: "stopped" } }, ctx);
						await store.putRun(
							{ ...run, status: "failed", endedAt: Date.now(), error: "stopped (the engine is not here)" },
							ctx,
						);
					}
					return null;
				},
				retryJob: async (ctx) => {
					const now = await until(record, () => true, ctx);
					if (now.status !== "failed" && now.status !== "stopped" && now.status !== "rejected") {
						throw invalid("args", "only a failed, stopped or rejected job can be retried");
					}
					await store.saveJob({ job: thing, state: { ...now, status: "accepted", session: "" } }, ctx);
					return null;
				},
				history: async (_args, ctx) => {
					const [runs, receipts, costs, memories, drafts, approvals] = await Promise.all([
						store.runs({}, ctx),
						store.receipts({}, ctx),
						store.costs({}, ctx),
						store.memories({}, ctx),
						store.listDrafts({}, ctx),
						store.approvals({}, ctx),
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
						drafts: drafts
							.filter((row) => row.state.job === thing)
							.sort((a, b) => a.state.createdAt - b.state.createdAt)
							.map((row) => ({
								draft: row.draft,
								kind: row.state.kind,
								title: row.state.title,
								status: row.state.status,
								at: row.state.createdAt,
							})),
						approvals: approvals
							.filter((row) => row.job === thing)
							.sort((a, b) => a.requestedAt - b.requestedAt)
							.map((row) => ({
								approval: row.approval,
								action: row.action,
								target: row.target,
								risk: row.risk,
								status: row.status,
								requestedAt: row.requestedAt,
								decidedAt: row.decidedAt,
								expiresAt: row.expiresAt,
							})),
					};
				},
			};
		},
	});

	// A draft in the outbox: made by a job session's `draft` tool through the sink; Release or Discard for an Editor.
	thingServer(host, DraftKind, {
		making: async ({ thing }, ctx) => {
			await (await ctx.get(KernelStore, {})).saveDraft({ draft: thing, state: { ...DEFAULT_DRAFT } }, ctx);
		},
		deleted: async (thing, ctx) => {
			await (await ctx.get(KernelStore, {})).retireDraft({ draft: thing }, ctx);
		},
		implement: ({ thing, self }) => {
			const runtime = self.registry(ServerRuntime);
			const store = self.get(KernelStore, {});
			const record = store.drafts.at(thing);
			const job = self.derive([record], ([state]) => state.job);
			const plane = self.derive([record], ([state]) => state.plane);
			const run = self.derive([record], ([state]) => state.run);
			const kind = self.derive([record], ([state]) => state.kind);
			const title = self.derive([record], ([state]) => state.title);
			const content = self.derive([record], ([state]) => state.content);
			const status = self.derive([record], ([state]) => state.status);
			const createdAt = self.derive([record], ([state]) => state.createdAt);
			const decidedAt = self.derive([record], ([state]) => state.decidedAt);
			const decidedBy = self.derive([record], ([state]) => state.decidedBy);
			const decide = async (next: "released" | "discarded", ctx: Ctx<PiRoamPrincipal>): Promise<null> => {
				const now = await until(record, () => true, ctx);
				if (now.status !== "pending") throw invalid("args", `only a pending draft can be ${next}`);
				if (next === "released") {
					const jobs = await store.listJobs({}, ctx);
					const target = jobs.find((row) => row.job === now.job);
					const session = target?.state.session ?? "";
					if (session === "") throw invalid("args", "the draft's job has no session to carry it out");
					await runtime.value.host.root(async (root) => {
						await (await root.get(SessionControl, { session: session as unknown as SessionId })).send(
							{
								text: `A person released your draft "${now.title}" (${now.kind}):\n\n${now.content}\n\nCarry it out now.`,
								author: { kind: "plugin", plugin: proactivePlugin.name, name: "Proactive" },
								requestId: `release:${thing}`,
								whenBusy: "followUp",
							},
							root,
						);
					}, ctx);
				}
				const principal = ctx.principal;
				await store.saveDraft(
					{
						draft: thing,
						state: {
							...now,
							status: next,
							decidedAt: Date.now(),
							decidedBy: principal?.kind === "person" ? principal.person : "",
						},
					},
					ctx,
				);
				return null;
			};
			return {
				job: () => job,
				plane: () => plane,
				run: () => run,
				kind: () => kind,
				title: () => title,
				content: () => content,
				status: () => status,
				createdAt: () => createdAt,
				decidedAt: () => decidedAt,
				decidedBy: () => decidedBy,
				releaseDraft: (ctx) => decide("released", ctx),
				discardDraft: (ctx) => decide("discarded", ctx),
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

const SINK_OK: Admission<Record<string, never>> = allow({});
const SINK_NO: Admission<never> = deny("ekajaya.proactive: the outbox sink takes a session's worker only");
const sinkAdmit: Admit<typeof OutboxSink, PiRoamPrincipal> = (_params, principal) =>
	constant(principal.kind === "worker" || principal.kind === "server" ? SINK_OK : SINK_NO);

/** Who the outbox sink's makes are by: the plugin. */
const SINK_BY = { kind: "plugin", plugin: proactivePlugin.name } as const;

const gateAdmit: Admit<typeof GateSink, PiRoamPrincipal> = (_params, principal) =>
	constant(principal.kind === "worker" || principal.kind === "server" ? SINK_OK : SINK_NO);
