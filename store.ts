// The plugin's store: the old scheduler's task rows (`TasksStore`), and the kernel's records (`KernelStore`): each
// plane's policy, job and trigger state as a keyed document by its thing id (so the server's loops update them and the
// page reads them live), and the queue's ledger tables: events, signals, runs, artifacts, approvals and costs.
import {
	arr,
	bool,
	type FacetHost,
	int,
	keyed,
	method,
	obj,
	type PiRoamPrincipal,
	query,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import {
	DEFAULT_JOB,
	DEFAULT_POLICY,
	DEFAULT_TRIGGER,
	JobState,
	JobStatus,
	PolicyState,
	TriggerState,
} from "./contract.ts";
import { proactivePlugin } from "./plugin.ts";

/** One task's schedule: what to send, where, and when it last ran. */
const TaskRow = obj({
	task: str(),
	prompt: str(),
	session: str(),
	intervalMinutes: int(),
	lastRunAt: int(),
	day: str(),
	runsToday: int(),
});

/** The scheduler's tasks (see the file's head). */
export const TasksStore = proactivePlugin.local("store", {
	version: 1,
	params: {},
	members: {
		/** What each task says now; the timer asks this once per tick. */
		rows: method(obj({}), arr(TaskRow)),
		/** Records a task's fields; a row the task never had is made with no run yet. */
		upsert: method(obj({ task: str(), prompt: str(), session: str(), intervalMinutes: int() })),
		/** Records a run that was placed, on `day`, counting it. */
		ran: method(obj({ task: str(), at: int(), day: str() })),
		/** Forgets a task. Safe to repeat. */
		remove: method(obj({ task: str() })),
		/** Records a webhook delivery once; answers false when the request id was seen already. */
		claim: method(obj({ request: str(), task: str(), at: int() }), bool()),
	},
});

/** The scheduler object: no state of its own; it starts the timer when served. */
export const Scheduler = proactivePlugin.local("scheduler", { version: 1, params: {}, members: {} });

/** One row per webhook delivery, keyed by its request id: a retried delivery is not counted twice. */
const Hooks = proactivePlugin.table("hooks", {
	version: 1,
	columns: { request: str(), task: str(), at: int() },
	key: ["request"],
});

/** One row per task, keyed by the task's id. */
const Tasks = proactivePlugin.table("tasks", {
	version: 1,
	columns: {
		task: str(),
		prompt: str(),
		session: str(),
		intervalMinutes: int(),
		lastRunAt: int(),
		day: str(),
		runsToday: int(),
	},
	key: ["task"],
});

/** Serves `TasksStore` on `host`. */
export function serveStore(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(TasksStore, (_params, self) => {
		const tasks = self.table(Tasks);
		const hooks = self.table(Hooks);
		return {
			rows: (_args, ctx) => self.tx(async (tx) => (await tx.page(tasks, query(Tasks), 1000)).items, ctx),
			upsert: ({ task, prompt, session, intervalMinutes }, ctx) =>
				self.tx(async (tx) => {
					const known = await tx.get(tasks, { task });
					tx.put(tasks, {
						task,
						prompt,
						session,
						intervalMinutes,
						lastRunAt: known?.lastRunAt ?? 0,
						day: known?.day ?? "",
						runsToday: known?.runsToday ?? 0,
					});
					return null;
				}, ctx),
			ran: ({ task, at, day }, ctx) =>
				self.tx(async (tx) => {
					const known = await tx.get(tasks, { task });
					if (known === undefined) return null;
					tx.update(
						tasks,
						{ task },
						{
							lastRunAt: at,
							day,
							runsToday: known.day === day ? known.runsToday + 1 : 1,
						},
					);
					return null;
				}, ctx),
			claim: ({ request, task, at }, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(hooks, { request })) !== undefined) return false;
					tx.put(hooks, { request, task, at });
					return true;
				}, ctx),
			remove: ({ task }, ctx) =>
				self.tx(async (tx) => {
					tx.delete(tasks, { task });
					return null;
				}, ctx),
		};
	});
}

// ---------------------------------------------------------------------------------------------------------------------
// The kernel's state documents: one keyed document per kind, each key a thing's id. The server's loops and the page
// read the same record; a document's first write is its make.

/** One plane's policy, by its Policy thing's id. */
export const PolicyDoc = proactivePlugin.document("policy-state", {
	schema: PolicyState,
	version: 1,
	keyed: true,
	persist: true,
	initial: () => ({ ...DEFAULT_POLICY }),
	checkpointWhen: () => true,
});

/** One job's state, by its thing's id. */
export const JobDoc = proactivePlugin.document("job-state", {
	schema: JobState,
	version: 1,
	keyed: true,
	persist: true,
	initial: () => ({ ...DEFAULT_JOB }),
	checkpointWhen: () => true,
});

/** One trigger's state, by its thing's id. */
export const TriggerDoc = proactivePlugin.document("trigger-state", {
	schema: TriggerState,
	version: 1,
	keyed: true,
	persist: true,
	initial: () => ({ ...DEFAULT_TRIGGER }),
	checkpointWhen: () => true,
});

// ---------------------------------------------------------------------------------------------------------------------
// The queue's ledger tables. The job contract: Job (state document above), Run, Artifact, Approval, Cost; the inbox:
// Event and Signal.

/** One event in the inbox: what a trigger saw, deduped by `dedupe` before any model sees it. */
export const EventRow = obj({
	event: str(),
	plane: str(),
	trigger: str(),
	source: str(),
	dedupe: str(),
	payload: str(),
	receivedAt: int(),
});
/** One event in the inbox. */
export type EventRow = Static<typeof EventRow>;

/** One triage decision: the profile and model that judged an event, its scores, decision, cost and job. */
export const SignalRow = obj({
	signal: str(),
	plane: str(),
	event: str(),
	profile: str(),
	profileVersion: str(),
	model: str(),
	decision: str(),
	relevance: int(),
	materiality: int(),
	economy: int(),
	reason: str(),
	cents: int(),
	at: int(),
	job: str(),
});
/** One triage decision. */
export type SignalRow = Static<typeof SignalRow>;

/** One attempt to do a job (a persistent objective, or whatever runner runs it): its budget use and outcome. */
export const RunRow = obj({
	run: str(),
	job: str(),
	plane: str(),
	attempt: int(),
	runner: str(),
	objective: str(),
	session: str(),
	status: str(),
	startedAt: int(),
	endedAt: int(),
	exitCode: int(),
	error: str(),
	tokensIn: int(),
	tokensOut: int(),
	cents: int(),
});
/** One attempt to do a job. */
export type RunRow = Static<typeof RunRow>;

/** One thing a run produced: its kind, where it is, its hash. */
export const ArtifactRow = obj({
	artifact: str(),
	job: str(),
	run: str(),
	kind: str(),
	uri: str(),
	sha256: str(),
	at: int(),
});
/** One thing a run produced. */
export type ArtifactRow = Static<typeof ArtifactRow>;

/** A human yes for one action a job may take: send, book, publish, spend or delete. */
export const ApprovalRow = obj({
	approval: str(),
	job: str(),
	run: str(),
	plane: str(),
	action: str(),
	target: str(),
	risk: str(),
	status: str(),
	requestedAt: int(),
	decidedAt: int(),
	decidedBy: str(),
	expiresAt: int(),
});
/** A human yes for one action a job may take. */
export type ApprovalRow = Static<typeof ApprovalRow>;

/** One entry of a job's cost ledger: tokens and cents spent. */
export const CostRow = obj({
	cost: str(),
	job: str(),
	run: str(),
	plane: str(),
	tokensIn: int(),
	tokensOut: int(),
	cents: int(),
	at: int(),
});
/** One entry of a job's cost ledger. */
export type CostRow = Static<typeof CostRow>;

/** One event per row, keyed by its id. */
const Events = proactivePlugin.table("events", {
	version: 1,
	columns: {
		event: str(),
		plane: str(),
		trigger: str(),
		source: str(),
		dedupe: str(),
		payload: str(),
		receivedAt: int(),
	},
	key: ["event"],
});

/** One decision per row, keyed by its id. */
const Signals = proactivePlugin.table("signals", {
	version: 1,
	columns: {
		signal: str(),
		plane: str(),
		event: str(),
		profile: str(),
		profileVersion: str(),
		model: str(),
		decision: str(),
		relevance: int(),
		materiality: int(),
		economy: int(),
		reason: str(),
		cents: int(),
		at: int(),
		job: str(),
	},
	key: ["signal"],
});

/** One run per row, keyed by its id. */
const Runs = proactivePlugin.table("runs", {
	version: 1,
	columns: {
		run: str(),
		job: str(),
		plane: str(),
		attempt: int(),
		runner: str(),
		objective: str(),
		session: str(),
		status: str(),
		startedAt: int(),
		endedAt: int(),
		exitCode: int(),
		error: str(),
		tokensIn: int(),
		tokensOut: int(),
		cents: int(),
	},
	key: ["run"],
});

/** One artifact per row, keyed by its id. */
const Artifacts = proactivePlugin.table("artifacts", {
	version: 1,
	columns: {
		artifact: str(),
		job: str(),
		run: str(),
		kind: str(),
		uri: str(),
		sha256: str(),
		at: int(),
	},
	key: ["artifact"],
});

/** One approval per row, keyed by its id. */
const Approvals = proactivePlugin.table("approvals", {
	version: 1,
	columns: {
		approval: str(),
		job: str(),
		run: str(),
		plane: str(),
		action: str(),
		target: str(),
		risk: str(),
		status: str(),
		requestedAt: int(),
		decidedAt: int(),
		decidedBy: str(),
		expiresAt: int(),
	},
	key: ["approval"],
});

/** One cost entry per row, keyed by its id. */
const Costs = proactivePlugin.table("costs", {
	version: 1,
	columns: {
		cost: str(),
		job: str(),
		run: str(),
		plane: str(),
		tokensIn: int(),
		tokensOut: int(),
		cents: int(),
		at: int(),
	},
	key: ["cost"],
});

/** One policy, job or trigger record as a list answers it: its thing's id and its state. */
const PolicyEntry = obj({ policy: str(), state: PolicyState });
const JobEntry = obj({ job: str(), state: JobState });
const TriggerEntry = obj({ trigger: str(), state: TriggerState });

/** The kernel's store: the three state documents (keyed by thing id), their saves and lists, and the ledger tables. */
export const KernelStore = proactivePlugin.local("kernel", {
	version: 1,
	params: {},
	members: {
		policies: keyed(PolicyState),
		jobs: keyed(JobState),
		triggers: keyed(TriggerState),
		/** Writes policy thing `policy`'s state whole (the document is made if it never was). */
		savePolicy: method(obj({ policy: str(), state: PolicyState })),
		/** Writes job `job`'s state whole. */
		saveJob: method(obj({ job: str(), state: JobState })),
		/** Moves job `job`'s status alone. */
		setJobStatus: method(obj({ job: str(), status: JobStatus })),
		/** Writes trigger `trigger`'s state whole. */
		saveTrigger: method(obj({ trigger: str(), state: TriggerState })),
		/** Forgets policy thing `policy`. Safe to repeat. */
		retirePolicy: method(obj({ policy: str() })),
		/** Forgets job `job`. Safe to repeat. */
		retireJob: method(obj({ job: str() })),
		/** Forgets trigger `trigger`. Safe to repeat. */
		retireTrigger: method(obj({ trigger: str() })),
		/** Every policy, for the server's scans. */
		listPolicies: method(obj({}), arr(PolicyEntry)),
		/** Every job, for the server's scans and the board. */
		listJobs: method(obj({}), arr(JobEntry)),
		/** Every trigger, for the scheduler. */
		listTriggers: method(obj({}), arr(TriggerEntry)),
		/** Records one event of the inbox. */
		putEvent: method(EventRow),
		/** Every event. */
		events: method(obj({}), arr(EventRow)),
		/** Records one triage decision. */
		putSignal: method(SignalRow),
		/** Every decision. */
		signals: method(obj({}), arr(SignalRow)),
		/** Records one run (or updates it whole). */
		putRun: method(RunRow),
		/** Every run. */
		runs: method(obj({}), arr(RunRow)),
		/** Records one artifact. */
		putArtifact: method(ArtifactRow),
		/** Every artifact. */
		artifacts: method(obj({}), arr(ArtifactRow)),
		/** Records one approval. */
		putApproval: method(ApprovalRow),
		/** Every approval. */
		approvals: method(obj({}), arr(ApprovalRow)),
		/** Records one cost entry. */
		putCost: method(CostRow),
		/** Every cost entry. */
		costs: method(obj({}), arr(CostRow)),
	},
});

/** Serves `KernelStore` on `host`. */
export function serveKernel(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(KernelStore, (_params, self) => {
		const policies = self.document(PolicyDoc);
		const jobs = self.document(JobDoc);
		const triggers = self.document(TriggerDoc);
		const events = self.table(Events);
		const signals = self.table(Signals);
		const runs = self.table(Runs);
		const artifacts = self.table(Artifacts);
		const approvals = self.table(Approvals);
		const costs = self.table(Costs);
		return {
			policies,
			jobs,
			triggers,
			savePolicy: ({ policy, state }, ctx) =>
				policies.change(
					policy,
					(draft) => {
						draft.goals = state.goals;
						draft.mode = state.mode;
						draft.dailyJobs = state.dailyJobs;
						draft.dailyResearch = state.dailyResearch;
						draft.tokensPerJob = state.tokensPerJob;
						draft.dailyCents = state.dailyCents;
						draft.throttlePercent = state.throttlePercent;
						return null;
					},
					ctx,
				),
			saveJob: ({ job, state }, ctx) =>
				jobs.change(
					job,
					(draft) => {
						draft.objective = state.objective;
						draft.checks = state.checks;
						draft.status = state.status;
						draft.optIn = state.optIn;
						draft.scope = state.scope;
						draft.tools = [...state.tools];
						draft.risk = state.risk;
						draft.tokenBudget = state.tokenBudget;
						draft.minuteBudget = state.minuteBudget;
						draft.roundBudget = state.roundBudget;
						draft.trigger = state.trigger;
						draft.signal = state.signal;
						draft.session = state.session;
						return null;
					},
					ctx,
				),
			setJobStatus: ({ job, status }, ctx) =>
				jobs.change(
					job,
					(draft) => {
						draft.status = status;
						return null;
					},
					ctx,
				),
			saveTrigger: ({ trigger, state }, ctx) =>
				triggers.change(
					trigger,
					(draft) => {
						draft.source = state.source;
						draft.brief = state.brief;
						draft.everyMinutes = state.everyMinutes;
						draft.enabled = state.enabled;
						return null;
					},
					ctx,
				),
			retirePolicy: async ({ policy }, ctx) => {
				await policies.retire(policy, ctx);
				return null;
			},
			retireJob: async ({ job }, ctx) => {
				await jobs.retire(job, ctx);
				return null;
			},
			retireTrigger: async ({ trigger }, ctx) => {
				await triggers.retire(trigger, ctx);
				return null;
			},
			listPolicies: async (_args, ctx) => {
				const rows: Static<typeof PolicyEntry>[] = [];
				for await (const policy of policies.keys(ctx)) {
					const state = await policies.get(policy, ctx);
					if (state !== undefined) rows.push({ policy, state });
				}
				return rows;
			},
			listJobs: async (_args, ctx) => {
				const rows: Static<typeof JobEntry>[] = [];
				for await (const job of jobs.keys(ctx)) {
					const state = await jobs.get(job, ctx);
					if (state !== undefined) rows.push({ job, state });
				}
				return rows;
			},
			listTriggers: async (_args, ctx) => {
				const rows: Static<typeof TriggerEntry>[] = [];
				for await (const trigger of triggers.keys(ctx)) {
					const state = await triggers.get(trigger, ctx);
					if (state !== undefined) rows.push({ trigger, state });
				}
				return rows;
			},
			putEvent: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(events, row);
					return null;
				}, ctx),
			events: (_args, ctx) => self.tx(async (tx) => (await tx.page(events, query(Events), 1000)).items, ctx),
			putSignal: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(signals, row);
					return null;
				}, ctx),
			signals: (_args, ctx) => self.tx(async (tx) => (await tx.page(signals, query(Signals), 1000)).items, ctx),
			putRun: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(runs, row);
					return null;
				}, ctx),
			runs: (_args, ctx) => self.tx(async (tx) => (await tx.page(runs, query(Runs), 1000)).items, ctx),
			putArtifact: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(artifacts, row);
					return null;
				}, ctx),
			artifacts: (_args, ctx) =>
				self.tx(async (tx) => (await tx.page(artifacts, query(Artifacts), 1000)).items, ctx),
			putApproval: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(approvals, row);
					return null;
				}, ctx),
			approvals: (_args, ctx) =>
				self.tx(async (tx) => (await tx.page(approvals, query(Approvals), 1000)).items, ctx),
			putCost: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(costs, row);
					return null;
				}, ctx),
			costs: (_args, ctx) => self.tx(async (tx) => (await tx.page(costs, query(Costs), 1000)).items, ctx),
		};
	});
}
