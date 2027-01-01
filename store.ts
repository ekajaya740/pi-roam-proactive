// The plugin's store (`KernelStore`): each plane's policy, job and trigger state as a keyed document by its thing id
// (so the server's loops update them and the page reads them live), and the ledger tables: events, signals, runs,
// artifacts, approvals and costs.
import {
	arr,
	bool,
	type FacetHost,
	int,
	keyed,
	lt,
	method,
	obj,
	type PiRoamPrincipal,
	query,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import {
	DEFAULT_DRAFT,
	DEFAULT_JOB,
	DEFAULT_POLICY,
	DEFAULT_TRIGGER,
	DraftState,
	JobState,
	JobStatus,
	PolicyState,
	TriggerState,
} from "./contract.ts";
import { proactivePlugin } from "./plugin.ts";

// ---------------------------------------------------------------------------------------------------------------------
// The kernel's state documents: one keyed document per kind, each key a thing's id. The server's loops and the page
// read the same record; a document's first write is its make.

/**
 * One plane's policy, by its Policy thing's id. Version 2 added `plane`; version 3 `approvalMinutes`; version 4
 * `deciderUrl` and `deciderModel`; version 5 `playbook`. An older document reads with the defaults for the fields it
 * lacks.
 */
export const PolicyDoc = proactivePlugin.document("policy-state", {
	schema: PolicyState,
	version: 5,
	keyed: true,
	persist: true,
	initial: () => ({ ...DEFAULT_POLICY }),
	migrate: (old) => ({ ...DEFAULT_POLICY, ...(old as Partial<PolicyState>) }),
	checkpointWhen: () => true,
});

/**
 * One job's state, by its thing's id. Version 2 added `plane`; version 3 `approvalMinutes`; version 4 `verify` and
 * `verifyCwd`; version 5 the `stopped` status; version 6 `research` and `createdAt`. An older document reads with the
 * defaults for the fields it lacks.
 */
export const JobDoc = proactivePlugin.document("job-state", {
	schema: JobState,
	version: 6,
	keyed: true,
	persist: true,
	initial: () => ({ ...DEFAULT_JOB }),
	migrate: (old) => ({ ...DEFAULT_JOB, ...(old as Partial<JobState>) }),
	checkpointWhen: () => true,
});

/**
 * One trigger's state, by its thing's id. Version 2 adds `plane` (the workspace the trigger lives in) and
 * `lastFiredAt`; a version 1 document reads with `plane: ""` and `lastFiredAt: 0`.
 */
export const TriggerDoc = proactivePlugin.document("trigger-state", {
	schema: TriggerState,
	version: 2,
	keyed: true,
	persist: true,
	initial: () => ({ ...DEFAULT_TRIGGER }),
	migrate: (old) => ({
		...(old as unknown as Omit<TriggerState, "plane" | "lastFiredAt">),
		plane: "",
		lastFiredAt: 0,
	}),
	checkpointWhen: () => true,
});

/** One draft in the outbox, by its Draft thing's id. */
export const DraftDoc = proactivePlugin.document("draft-state", {
	schema: DraftState,
	version: 1,
	keyed: true,
	persist: true,
	initial: () => ({ ...DEFAULT_DRAFT }),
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

/** A finished run's receipt: what came of it, whether its verify command passed, its cost. */
export const ReceiptRow = obj({
	receipt: str(),
	job: str(),
	run: str(),
	plane: str(),
	outcome: str(),
	verified: bool(),
	verify: str(),
	error: str(),
	cents: int(),
	at: int(),
});
/** A finished run's receipt. */
export type ReceiptRow = Static<typeof ReceiptRow>;

/** One memory note of a job: the Markdown document made for its finished run. */
export const MemoryRow = obj({
	memory: str(),
	job: str(),
	plane: str(),
	name: str(),
	at: int(),
});
/** One memory note of a job. */
export type MemoryRow = Static<typeof MemoryRow>;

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

/** One memory note per row, keyed by its document's thing id. */
const Memories = proactivePlugin.table("memories", {
	version: 1,
	columns: { memory: str(), job: str(), plane: str(), name: str(), at: int() },
	key: ["memory"],
});

/** One receipt per row, keyed by its id. */
const Receipts = proactivePlugin.table("receipts", {
	version: 1,
	columns: {
		receipt: str(),
		job: str(),
		run: str(),
		plane: str(),
		outcome: str(),
		verified: bool(),
		verify: str(),
		error: str(),
		cents: int(),
		at: int(),
	},
	key: ["receipt"],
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
const DraftEntry = obj({ draft: str(), state: DraftState });

/** The kernel's store: the three state documents (keyed by thing id), their saves and lists, and the ledger tables. */
export const KernelStore = proactivePlugin.local("kernel", {
	version: 1,
	params: {},
	members: {
		policies: keyed(PolicyState),
		jobs: keyed(JobState),
		triggers: keyed(TriggerState),
		drafts: keyed(DraftState),
		/** Writes draft `draft`'s state whole. */
		saveDraft: method(obj({ draft: str(), state: DraftState })),
		/** Forgets draft `draft`. Safe to repeat. */
		retireDraft: method(obj({ draft: str() })),
		/** Every draft, for the server's scans and the job's history. */
		listDrafts: method(obj({}), arr(DraftEntry)),
		/** Writes policy thing `policy`'s state whole (the document is made if it never was). */
		savePolicy: method(obj({ policy: str(), state: PolicyState })),
		/** Writes job `job`'s state whole. */
		saveJob: method(obj({ job: str(), state: JobState })),
		/** Moves job `job`'s status alone. */
		setJobStatus: method(obj({ job: str(), status: JobStatus })),
		/** Writes trigger `trigger`'s state whole. */
		saveTrigger: method(obj({ trigger: str(), state: TriggerState })),
		/** Notes that trigger `trigger`'s timer fired at `at`. */
		noteTriggerFired: method(obj({ trigger: str(), at: int() })),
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
		/** Every trigger, for the timer and the webhook. */
		listTriggers: method(obj({}), arr(TriggerEntry)),
		/** Records one event of the inbox; answers false when an event with its id is there already (a duplicate). */
		addEvent: method(EventRow, bool()),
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
		/** Records one finished run's receipt. */
		putReceipt: method(ReceiptRow),
		/** Every receipt. */
		receipts: method(obj({}), arr(ReceiptRow)),
		/** Deletes ledger rows older than `before` (events, signals, runs, artifacts, approvals, costs, receipts). */
		prune: method(obj({ before: int() })),
		/** Records one memory note (its document's thing id, the job it belongs to). */
		putMemory: method(MemoryRow),
		/** Every memory note. */
		memories: method(obj({}), arr(MemoryRow)),
	},
});

/** Serves `KernelStore` on `host`. */
export function serveKernel(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(KernelStore, (_params, self) => {
		const policies = self.document(PolicyDoc);
		const jobs = self.document(JobDoc);
		const triggers = self.document(TriggerDoc);
		const drafts = self.document(DraftDoc);
		const events = self.table(Events);
		const signals = self.table(Signals);
		const runs = self.table(Runs);
		const artifacts = self.table(Artifacts);
		const approvals = self.table(Approvals);
		const costs = self.table(Costs);
		const receipts = self.table(Receipts);
		const memories = self.table(Memories);
		return {
			policies,
			jobs,
			triggers,
			drafts,
			savePolicy: ({ policy, state }, ctx) =>
				policies.change(
					policy,
					(draft) => {
						draft.plane = state.plane;
						draft.goals = state.goals;
						draft.playbook = state.playbook;
						draft.mode = state.mode;
						draft.dailyJobs = state.dailyJobs;
						draft.dailyResearch = state.dailyResearch;
						draft.tokensPerJob = state.tokensPerJob;
						draft.dailyCents = state.dailyCents;
						draft.throttlePercent = state.throttlePercent;
						draft.approvalMinutes = state.approvalMinutes;
						draft.deciderUrl = state.deciderUrl;
						draft.deciderModel = state.deciderModel;
						return null;
					},
					ctx,
				),
			saveJob: ({ job, state }, ctx) =>
				jobs.change(
					job,
					(draft) => {
						draft.plane = state.plane;
						draft.objective = state.objective;
						draft.checks = state.checks;
						draft.verify = state.verify;
						draft.verifyCwd = state.verifyCwd;
						draft.status = state.status;
						draft.optIn = state.optIn;
						draft.scope = state.scope;
						draft.tools = [...state.tools];
						draft.risk = state.risk;
						draft.tokenBudget = state.tokenBudget;
						draft.minuteBudget = state.minuteBudget;
						draft.roundBudget = state.roundBudget;
						draft.approvalMinutes = state.approvalMinutes;
						draft.research = state.research;
						draft.createdAt = state.createdAt;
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
			saveDraft: ({ draft, state }, ctx) =>
				drafts.change(
					draft,
					(d) => {
						d.job = state.job;
						d.plane = state.plane;
						d.run = state.run;
						d.kind = state.kind;
						d.title = state.title;
						d.content = state.content;
						d.status = state.status;
						d.createdAt = state.createdAt;
						d.decidedAt = state.decidedAt;
						d.decidedBy = state.decidedBy;
						return null;
					},
					ctx,
				),
			retireDraft: async ({ draft }, ctx) => {
				await drafts.retire(draft, ctx);
				return null;
			},
			listDrafts: async (_args, ctx) => {
				const rows: Static<typeof DraftEntry>[] = [];
				for await (const draft of drafts.keys(ctx)) {
					const state = await drafts.get(draft, ctx);
					if (state !== undefined) rows.push({ draft, state });
				}
				return rows;
			},
			saveTrigger: ({ trigger, state }, ctx) =>
				triggers.change(
					trigger,
					(draft) => {
						draft.source = state.source;
						draft.brief = state.brief;
						draft.everyMinutes = state.everyMinutes;
						draft.enabled = state.enabled;
						draft.plane = state.plane;
						draft.lastFiredAt = state.lastFiredAt;
						return null;
					},
					ctx,
				),
			noteTriggerFired: ({ trigger, at }, ctx) =>
				triggers.change(
					trigger,
					(draft) => {
						draft.lastFiredAt = at;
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
			addEvent: (row, ctx) =>
				self.tx(async (tx) => {
					if ((await tx.get(events, { event: row.event })) !== undefined) return false;
					tx.put(events, row);
					return true;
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
			putReceipt: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(receipts, row);
					return null;
				}, ctx),
			receipts: (_args, ctx) => self.tx(async (tx) => (await tx.page(receipts, query(Receipts), 1000)).items, ctx),
			prune: ({ before }, ctx) =>
				self.tx(async (tx) => {
					tx.deleteWhere(events, (row) => lt(row.receivedAt, before));
					tx.deleteWhere(signals, (row) => lt(row.at, before));
					tx.deleteWhere(runs, (row) => lt(row.startedAt, before));
					tx.deleteWhere(artifacts, (row) => lt(row.at, before));
					tx.deleteWhere(approvals, (row) => lt(row.requestedAt, before));
					tx.deleteWhere(costs, (row) => lt(row.at, before));
					tx.deleteWhere(receipts, (row) => lt(row.at, before));
					return null;
				}, ctx),
			putMemory: (row, ctx) =>
				self.tx(async (tx) => {
					tx.put(memories, row);
					return null;
				}, ctx),
			memories: (_args, ctx) => self.tx(async (tx) => (await tx.page(memories, query(Memories), 1000)).items, ctx),
		};
	});
}
