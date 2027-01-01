// The plugin's contract: the kernel — a plane workspace (`ekajaya.proactive.plane`, titled "Proactive agent") holding
// its policy, triggers and jobs. A trigger wakes the judgment layer; a job is one authorized unit of work with its
// checks, mandate, status and budgets.
import {
	arr,
	bool,
	editor,
	int,
	method,
	obj,
	oneOf,
	opt,
	participant,
	Server,
	type Static,
	str,
	viewer,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { proactivePlugin } from "./plugin.ts";

/** Where the plugin serves its board feed (`/x/ekajaya.proactive/board`), for `ekajaya.kanban` or any reader. */
export const BOARD_PATH = proactivePlugin.route("board");

// ---------------------------------------------------------------------------------------------------------------------
// The kernel. A plane is a workspace kind ("Proactive agent"), one per plane (Personal, a repo); inside it live its
// fixed Policy thing and its Triggers and Jobs. The state of each lives in the plugin's own store (keyed documents,
// `store.ts`) so the server's loops and the page read the same records.

/** The plane's overview view (`ekajaya.proactive.plane`): its jobs with status and its triggers. */
export const PlaneView = proactivePlugin.view("plane");

/** A plane (`ekajaya.proactive.plane`): a workspace holding a plane's policy, triggers, jobs and their sessions. */
export const Plane = proactivePlugin.workspace("plane", {
	leaf: false,
	make: { atLeast: editor, for: "people" },
	input: obj({}),
	showsThings: true,
});

/** What an action may do, lowest risk first: read, draft, write, spend, delete. */
export const RISK_CLASSES = ["read", "draft", "write", "spend", "delete"] as const;

/** One action's risk class (`RISK_CLASSES`). */
export const Risk = oneOf("read", "draft", "write", "spend", "delete");
/** One action's risk class (`RISK_CLASSES`). */
export type Risk = Static<typeof Risk>;

/** A plane's modes: observe (judge and draft only), auto (per-job opt-in may run unattended). */
export const PLANE_MODES = ["observe", "auto"] as const;

/** A plane's mode (`PLANE_MODES`). */
export const PlaneMode = oneOf("observe", "auto");
/** A plane's mode (`PLANE_MODES`). */
export type PlaneMode = Static<typeof PlaneMode>;

/** How long an unanswered approval waits before it expires as a no, unless the job or a decision model says otherwise. */
export const DEFAULT_APPROVAL_MINUTES = 15;

/** The longest an approval waits, in minutes (24 hours: the request type's ceiling). */
export const MAX_APPROVAL_MINUTES = 24 * 60;

/** A plane's policy (`ekajaya.proactive.policy`): its goals, mode and budget. One fixed thing in each plane. */
const policyFields = {
	/** The plane workspace the policy belongs to (set at its make). */
	plane: str(),
	/** What this plane is working on: the judgment layer's anchor for relevance. */
	goals: str(),
	/** House rules for jobs of this plane: appended to each job's objective (what to do, what to avoid). */
	playbook: str(),
	/** Observe: decisions are drafts only; auto: per-job opt-in may run unattended. */
	mode: PlaneMode,
	/** Most jobs accepted a day. */
	dailyJobs: int(),
	/** Most research jobs accepted a day. */
	dailyResearch: int(),
	/** Token budget of one job. */
	tokensPerJob: int(),
	/** Daily spend budget, in cents. */
	dailyCents: int(),
	/** At this percent of a daily cap, only explicit and goal-matched jobs run. */
	throttlePercent: int(),
	/** Minutes an unanswered approval waits before it expires as a no (a new job takes it as its default). */
	approvalMinutes: int(),
	/** The chat-completions endpoint of the plane's decision model ("" = the server env's, else rules). */
	deciderUrl: str(),
	/** The model name at `deciderUrl` ("" = the server env's, else rules). */
	deciderModel: str(),
};

/** A plane's policy state. */
export const PolicyState = obj(policyFields);
/** A plane's policy state. */
export type PolicyState = Static<typeof PolicyState>;

/** What a new plane's policy starts with (the architecture note's starting budget). */
export const DEFAULT_POLICY: PolicyState = {
	plane: "",
	goals: "",
	playbook: "",
	mode: "observe",
	dailyJobs: 50,
	dailyResearch: 10,
	tokensPerJob: 30_000,
	dailyCents: 200,
	throttlePercent: 80,
	approvalMinutes: DEFAULT_APPROVAL_MINUTES,
	deciderUrl: "",
	deciderModel: "",
};

/** A policy's one view (`ekajaya.proactive.policy`). */
export const PolicyView = proactivePlugin.view("policy");

/** What Configure changes on a policy: each field left out stays as it is. */
export const PolicyConfig = obj({
	goals: opt(str()),
	playbook: opt(str()),
	mode: opt(PlaneMode),
	dailyJobs: opt(int()),
	dailyResearch: opt(int()),
	tokensPerJob: opt(int()),
	dailyCents: opt(int()),
	throttlePercent: opt(int()),
	approvalMinutes: opt(int()),
	deciderUrl: opt(str()),
	deciderModel: opt(str()),
});

/** A plane's policy: Configure for an Editor; Read gives the fields. */
export const PolicyKind = proactivePlugin.thing("policy", {
	version: 1,
	state: { ...policyFields },
	methods: {
		/** Sets the fields given, leaving the others as they are. */
		configure: method(PolicyConfig),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: [
				"plane",
				"goals",
				"playbook",
				"mode",
				"dailyJobs",
				"dailyResearch",
				"tokensPerJob",
				"dailyCents",
				"throttlePercent",
				"approvalMinutes",
				"deciderUrl",
				"deciderModel",
			],
			atLeast: viewer,
		},
		write: {
			label: messages.message("tickWrite"),
			for: "people",
			gives: ["read", "configure"],
			atLeast: editor,
		},
	},
});

/** A job's status: proposed, accepted (queued), running, waiting on an approval, done, failed, stopped, or rejected. */
export const JOB_STATUSES = [
	"draft",
	"accepted",
	"running",
	"waiting",
	"done",
	"failed",
	"stopped",
	"rejected",
] as const;

/** A job's status (`JOB_STATUSES`). */
export const JobStatus = oneOf("draft", "accepted", "running", "waiting", "done", "failed", "stopped", "rejected");
/** A job's status (`JOB_STATUSES`). */
export type JobStatus = Static<typeof JobStatus>;

/** A job's state (`ekajaya.proactive.job`): objective, checks, status, and its mandate (scope, tools, risk, budget). */
const jobFields = {
	/** The plane workspace the job lives in (set at its make). */
	plane: str(),
	/** What the job is for, in one or more lines. */
	objective: str(),
	/** How it is proven done, in words: the checks a person reads. */
	checks: str(),
	/** The shell command that proves the job done (persistent runs it with `sh -c`, exit 0 = done; "" = none). */
	verify: str(),
	/** The folder the verify command runs in ("" = the server's working folder). */
	verifyCwd: str(),
	/** Where it is in its life (see `JOB_STATUSES`). */
	status: JobStatus,
	/** Allowed to run unattended when the plane's mode is auto. */
	optIn: bool(),
	/** The mandate's scope: what it may touch (a folder, a repo, an account). */
	scope: str(),
	/** The mandate's tool allowlist. */
	tools: arr(str()),
	/** The mandate's risk class: the highest action class allowed unattended. */
	risk: Risk,
	/** Token budget of the job's run. */
	tokenBudget: int(),
	/** Wall-clock budget of the job's run, in minutes. */
	minuteBudget: int(),
	/** Round budget of the job's run. */
	roundBudget: int(),
	/** Minutes an unanswered approval for this job waits before it expires as a no. */
	approvalMinutes: int(),
	/** Whether the job is research (counts against the plane's `dailyResearch`). */
	research: bool(),
	/** When the job was created, in ms (0 for old documents). */
	createdAt: int(),
	/** The trigger that produced it ("" when made by hand). */
	trigger: str(),
	/** The signal that produced it ("" when made by hand). */
	signal: str(),
	/** The job's session, once dispatch made one ("" until then). */
	session: str(),
};

/** A job's state. */
export const JobState = obj(jobFields);
/** A job's state. */
export type JobState = Static<typeof JobState>;

/** What a new job starts with: draft, no opt-in, read-only, the default mandate budget. */
export const DEFAULT_JOB: JobState = {
	plane: "",
	objective: "",
	checks: "",
	verify: "",
	verifyCwd: "",
	status: "draft",
	optIn: false,
	scope: "",
	tools: [],
	risk: "read",
	tokenBudget: 30_000,
	minuteBudget: 30,
	roundBudget: 10,
	approvalMinutes: DEFAULT_APPROVAL_MINUTES,
	research: false,
	createdAt: 0,
	trigger: "",
	signal: "",
	session: "",
};

/** A job's one view (`ekajaya.proactive.job`). */
export const JobView = proactivePlugin.view("job");

/** What Configure changes on a job: each field left out stays as it is. */
export const JobConfig = obj({
	objective: opt(str()),
	checks: opt(str()),
	verify: opt(str()),
	verifyCwd: opt(str()),
	scope: opt(str()),
	tools: opt(arr(str())),
	risk: opt(Risk),
	tokenBudget: opt(int()),
	minuteBudget: opt(int()),
	roundBudget: opt(int()),
	approvalMinutes: opt(int()),
	research: opt(bool()),
	optIn: opt(bool()),
});

/** One run of a job, as the job's history shows it. */
export const RunInfo = obj({
	run: str(),
	attempt: int(),
	status: str(),
	startedAt: int(),
	endedAt: int(),
	error: str(),
	cents: int(),
	session: str(),
});

/** One receipt of a finished run, as the job's history shows it. */
export const ReceiptInfo = obj({
	receipt: str(),
	run: str(),
	outcome: str(),
	verified: bool(),
	verify: str(),
	error: str(),
	cents: int(),
	at: int(),
});

/** One cost entry, as the job's history shows it. */
export const CostInfo = obj({ cost: str(), run: str(), cents: int(), at: int() });

/** One memory note of the job (a Markdown document in the plane), as the job's history shows it. */
export const MemoryInfo = obj({ memory: str(), name: str(), at: int() });

/** One outbox draft of the job, as the job's history shows it. */
export const DraftInfo = obj({ draft: str(), kind: str(), title: str(), status: str(), at: int() });

/** One approval for an action of the job (its tool call beyond the mandate risk), as the history shows it. */
export const ApprovalInfo = obj({
	approval: str(),
	action: str(),
	target: str(),
	risk: str(),
	status: str(),
	requestedAt: int(),
	decidedAt: int(),
	expiresAt: int(),
});

/** A job's history: its runs, receipts, costs, memory notes, drafts and approvals, oldest first. */
export const JobHistory = obj({
	runs: arr(RunInfo),
	receipts: arr(ReceiptInfo),
	costs: arr(CostInfo),
	memories: arr(MemoryInfo),
	drafts: arr(DraftInfo),
	approvals: arr(ApprovalInfo),
});
/** A job's history. */
export type JobHistory = Static<typeof JobHistory>;

/** One authorized unit of work: Configure, Accept, Reject and History; Read gives the fields and the history. */
export const JobKind = proactivePlugin.thing("job", {
	version: 1,
	make: { atLeast: editor, for: "people" },
	state: { ...jobFields },
	methods: {
		/** Sets the fields given, leaving the others as they are. */
		configure: method(JobConfig),
		/** Accepts a draft job: its status becomes accepted (queued). */
		accept: method(),
		/** Rejects a draft job: its status becomes rejected. */
		reject: method(),
		/** Stops a job: an accepted job goes back to draft; a running job's run is stopped. */
		stop: method(),
		/** Retries a failed, stopped or rejected job: it is queued (accepted) again for a new run. */
		retryJob: method(),
		/** The job's history: its runs, receipts, costs, memory notes and drafts. */
		history: method(obj({}), JobHistory),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: [
				"plane",
				"objective",
				"checks",
				"verify",
				"verifyCwd",
				"status",
				"optIn",
				"scope",
				"tools",
				"risk",
				"tokenBudget",
				"minuteBudget",
				"roundBudget",
				"approvalMinutes",
				"research",
				"createdAt",
				"trigger",
				"signal",
				"session",
				"history",
			],
			atLeast: viewer,
		},
		write: {
			label: messages.message("tickWrite"),
			for: "people",
			gives: ["read", "configure", "accept", "reject", "stop", "retryJob"],
			atLeast: editor,
		},
	},
});

/** What wakes the judgment layer: a timer or a webhook. */
export const TRIGGER_SOURCES = ["timer", "webhook"] as const;

/** A trigger's source (`TRIGGER_SOURCES`). */
export const TriggerSource = oneOf("timer", "webhook");
/** A trigger's source (`TRIGGER_SOURCES`). */
export type TriggerSource = Static<typeof TriggerSource>;

/** A trigger's state (`ekajaya.proactive.trigger`): where events come from and the brief they are judged by. */
const triggerFields = {
	/** How events arrive: a timer tick or a webhook call. */
	source: TriggerSource,
	/** What to look for and why: the judgment layer's brief for this trigger's events. */
	brief: str(),
	/** For a timer: minutes between wakes (0: no schedule). */
	everyMinutes: int(),
	/** Whether the trigger is live. */
	enabled: bool(),
	/** The plane workspace the trigger lives in (set at its make); its events carry it. */
	plane: str(),
	/** When the timer last fired (0: never yet). */
	lastFiredAt: int(),
};

/** A trigger's state. */
export const TriggerState = obj(triggerFields);
/** A trigger's state. */
export type TriggerState = Static<typeof TriggerState>;

/** What a new trigger starts with: a disabled timer, no brief, no schedule. */
export const DEFAULT_TRIGGER: TriggerState = {
	source: "timer",
	brief: "",
	everyMinutes: 0,
	enabled: false,
	plane: "",
	lastFiredAt: 0,
};

/** A trigger's one view (`ekajaya.proactive.trigger`). */
export const TriggerView = proactivePlugin.view("trigger");

/** What Configure changes on a trigger: each field left out stays as it is. */
export const TriggerConfig = obj({
	source: opt(TriggerSource),
	brief: opt(str()),
	everyMinutes: opt(int()),
	enabled: opt(bool()),
});

/** A trigger: what wakes the judgment layer. Configure for an Editor; Read gives the fields. */
export const TriggerKind = proactivePlugin.thing("trigger", {
	version: 1,
	make: { atLeast: editor, for: "people" },
	state: { ...triggerFields },
	methods: {
		/** Sets the fields given, leaving the others as they are. */
		configure: method(TriggerConfig),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["source", "brief", "everyMinutes", "enabled", "plane", "lastFiredAt"],
			atLeast: viewer,
		},
		write: {
			label: messages.message("tickWrite"),
			for: "people",
			gives: ["read", "configure"],
			atLeast: editor,
		},
	},
});

/**
 * A tool call beyond the job's mandate risk: a person (Participant or above in the session) says yes or no on its
 * card under the parked call or in the Inbox; the first answer settles it. Unanswered, it expires as a no after the
 * wait the gate gives it (`job.approvalMinutes`, or the minutes a decision model judges for the call; at most 24
 * hours, the type's ceiling here). Raised by the gate on the session's worker (`worker.ts`) from the call it parks;
 * `notice: false`, so the answer wakes the parked call instead of starting a turn.
 */
export const ToolApproval = proactivePlugin.request("approval", {
	version: 1,
	input: obj({
		/** The job, by its objective's first line. */
		job: str({ max: 200 }),
		/** The tool the agent called (its installed name). */
		tool: str({ max: 200 }),
		/** The action class: read, draft, write, spend or delete. */
		action: str({ max: 40 }),
		/** What the call touches (a command, a path, its arguments as JSON), shown to the person. */
		target: str({ max: 2000 }),
	}),
	answer: obj({ allow: bool() }),
	answeredBy: { atLeast: participant },
	raisedBy: "agents",
	workerRaise: true,
	notice: false,
	title: messages.message("approvalTitle"),
	describe: ({ action, tool, target }) => `${action}: ${tool} — ${target}`,
	waiting: "Waiting for a person to approve an action beyond the job's mandate",
	lasts: MAX_APPROVAL_MINUTES * 60 * 1000,
});

/** A draft's status: waiting for a person, released (carried out), or discarded. */
export const DRAFT_STATUSES = ["pending", "released", "discarded"] as const;

/** A draft's status (`DRAFT_STATUSES`). */
export const DraftStatus = oneOf("pending", "released", "discarded");
/** A draft's status (`DRAFT_STATUSES`). */
export type DraftStatus = Static<typeof DraftStatus>;

/**
 * A draft in the outbox (`ekajaya.proactive.draft`): something a run wrote for a person to release — a message, a
 * hold, a note, a change — kept in the plane instead of being done. Releasing it tells the job's session to carry it
 * out; discarding it ends it.
 */
const draftFields = {
	/** The job that drafted it. */
	job: str(),
	/** The plane workspace it lives in (and the job's). */
	plane: str(),
	/** The run that drafted it ("" when unknown). */
	run: str(),
	/** What kind of thing it is: message, hold, note, ... */
	kind: str(),
	/** One line naming it. */
	title: str(),
	/** The exact draft: what will be carried out or sent when a person releases it. */
	content: str(),
	/** Pending, released or discarded. */
	status: DraftStatus,
	/** When it was drafted. */
	createdAt: int(),
	/** When a person released or discarded it (0 while pending). */
	decidedAt: int(),
	/** Who decided it (their person id; "" while pending). */
	decidedBy: str(),
};

/** A draft's state. */
export const DraftState = obj(draftFields);
/** A draft's state. */
export type DraftState = Static<typeof DraftState>;

/** What a new draft starts with. */
export const DEFAULT_DRAFT: DraftState = {
	job: "",
	plane: "",
	run: "",
	kind: "",
	title: "",
	content: "",
	status: "pending",
	createdAt: 0,
	decidedAt: 0,
	decidedBy: "",
};

/** A draft's one view (`ekajaya.proactive.draft`). */
export const DraftView = proactivePlugin.view("draft");

/** A draft in the outbox: Release and Discard for an Editor; Read gives the fields. */
export const DraftKind = proactivePlugin.thing("draft", {
	version: 1,
	state: { ...draftFields },
	methods: {
		/** Releases a pending draft: tells the job's session to carry it out now. */
		releaseDraft: method(),
		/** Discards a pending draft: it is never carried out. */
		discardDraft: method(),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["job", "plane", "run", "kind", "title", "content", "status", "createdAt", "decidedAt", "decidedBy"],
			atLeast: viewer,
		},
		write: {
			label: messages.message("tickWrite"),
			for: "people",
			gives: ["read", "releaseDraft", "discardDraft"],
			atLeast: editor,
		},
	},
});

/**
 * The outbox sink (`ekajaya.proactive.outbox-sink`): the door a job session's worker tool (`draft`) puts a draft
 * through. The server resolves the job and run from the session, makes the Draft thing in the job's plane; the
 * session worker only (or the server).
 */
export const OutboxSink = proactivePlugin.remote("outbox-sink", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** Places a draft of `session`'s running job; answers its Draft thing id. */
		put: method(
			obj({ session: str(), kind: str({ max: 40 }), title: str({ max: 200 }), content: str({ max: 8000 }) }),
			obj({ outbox: str() }),
		),
	},
});

/**
 * The gate sink (`ekajaya.proactive.gate-sink`): the door a job session's worker gate reports approvals through. The
 * server resolves the session's running job, writes the `approvals` ledger row, and moves the job to `waiting` while
 * an approval is pending (back to `running` once none is). Session worker or server only.
 */
export const GateSink = proactivePlugin.remote("gate-sink", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({}),
	methods: {
		/** An approval request was raised for the session's running job. */
		raised: method(
			obj({
				session: str(),
				request: str(),
				tool: str({ max: 200 }),
				action: str({ max: 40 }),
				target: str({ max: 2000 }),
				expiresAt: int(),
			}),
			obj({}),
		),
		/** The approval request settled: approved, denied, declined, expired or closed. */
		settled: method(obj({ session: str(), request: str(), outcome: str({ max: 40 }) }), obj({})),
	},
});
