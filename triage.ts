// The triage loop: once per tick, each plane's untriaged events become compact cards, go to the decider in one batch
// of up to `BATCH_MAX`, and each judgment is written to the decision log (`signals`) and, for draft or accept, a Job
// in the plane. The plane's policy gates it: `dailyJobs` accepted a day, `dailyCents` spent a day, `throttlePercent`;
// `mode: "observe"` keeps every job a draft (a human's yes), `mode: "auto"` lets an `accept` queue a job directly
// until the throttle point. The decider is rules by default, or an OpenAI-compatible chat-completions endpoint named
// by `PI_ROAM_PROACTIVE_DECIDER_URL`, `PI_ROAM_PROACTIVE_DECIDER_MODEL` and `PI_ROAM_PROACTIVE_DECIDER_KEY`.
import {
	type Context,
	type FacetHost,
	type PiRoamPrincipal,
	type Reference,
	uuidv7,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { makeThing, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { DEFAULT_JOB, JobKind, type JobState, type PolicyState } from "./contract.ts";
import {
	BATCH_MAX,
	cardOf,
	type Decider,
	type EventCard,
	type Judgment,
	parseJudgments,
	ruleDecider,
	TRIAGE_PROFILE,
	triageSystemPrompt,
} from "./decision.ts";
import { proactivePlugin } from "./plugin.ts";
import { type EventRow, KernelStore } from "./store.ts";

/** How often the triage loop looks for untriaged events, in milliseconds. */
export const TRIAGE_TICK_MS = 15_000;

/** How many recent finished runs of the plane triage carries into its context as memory. */
export const RECENT_MEMORY = 8;

/** The triage loop: no state of its own; it starts the timer when served. */
export const TriageLoop = proactivePlugin.local("triage", { version: 1, params: {}, members: {} });

/** The local day of `ms` as `YYYY-MM-DD` (the day the budget counters roll over). */
export function dayOf(ms: number): string {
	const date = new Date(ms);
	const month = String(date.getMonth() + 1).padStart(2, "0");
	const day = String(date.getDate()).padStart(2, "0");
	return `${date.getFullYear()}-${month}-${day}`;
}

/** What an OpenAI-compatible chat-completions decider is given. */
export type HttpDeciderOptions = {
	/** The full chat-completions URL, e.g. `http://127.0.0.1:11434/v1/chat/completions`. */
	readonly url: string;
	/** The model name the endpoint knows. */
	readonly model: string;
	/** A bearer key when the endpoint needs one. */
	readonly apiKey?: string;
	/** The fetch to use (tests pass their own). */
	readonly fetch?: typeof fetch;
};

/**
 * A decider that calls one small model over an OpenAI-compatible chat-completions endpoint with the triage profile's
 * system prompt and the cards as JSON, and reads its `{ judgments: [...] }` reply. `usage.cost` (dollars), when the
 * endpoint reports it, becomes the call's cents.
 */
export function httpDecider(options: HttpDeciderOptions): Decider {
	const doFetch = options.fetch ?? fetch;
	return {
		name: `http:${options.model}`,
		async decide({ goals, cards, recent }) {
			const headers: Record<string, string> = { "content-type": "application/json" };
			if (options.apiKey !== undefined && options.apiKey !== "") {
				headers.authorization = `Bearer ${options.apiKey}`;
			}
			const response = await doFetch(options.url, {
				method: "POST",
				headers,
				body: JSON.stringify({
					model: options.model,
					temperature: 0,
					messages: [
						{ role: "system", content: triageSystemPrompt(goals, recent) },
						{ role: "user", content: JSON.stringify({ cards }) },
					],
				}),
			});
			if (!response.ok) throw new Error(`decider: HTTP ${response.status}`);
			const payload = (await response.json()) as {
				choices?: { message?: { content?: unknown } }[];
				usage?: { cost?: unknown };
			};
			const content = payload.choices?.[0]?.message?.content;
			if (typeof content !== "string") throw new Error("decider: the reply has no message content");
			const cost = payload.usage?.cost;
			const cents = typeof cost === "number" && Number.isFinite(cost) ? Math.round(cost * 100) : 0;
			return { judgments: parseJudgments(content, cards), cents };
		},
	};
}

/** The decider the server starts with: the HTTP model when its URL and model are set in the environment, else rules. */
export function deciderFromEnv(env: NodeJS.ProcessEnv = process.env, fetchImpl?: typeof fetch): Decider {
	const url = env.PI_ROAM_PROACTIVE_DECIDER_URL?.trim() ?? "";
	const model = env.PI_ROAM_PROACTIVE_DECIDER_MODEL?.trim() ?? "";
	if (url !== "" && model !== "") {
		return httpDecider({
			url,
			model,
			...(env.PI_ROAM_PROACTIVE_DECIDER_KEY?.trim() ? { apiKey: env.PI_ROAM_PROACTIVE_DECIDER_KEY.trim() } : {}),
			...(fetchImpl === undefined ? {} : { fetch: fetchImpl }),
		});
	}
	return ruleDecider();
}

/** Starts the triage loop; stops with the facet. */
export function serveTriage(host: FacetHost<PiRoamPrincipal>): void {
	const decider = deciderFromEnv();
	host.serve(TriageLoop, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		let running = false;
		self.open(
			async (context) => {
				const tick = () => {
					if (running) return;
					running = true;
					void triageOnce(runtime.value.host, context, decider, Date.now())
						.catch((error: unknown) => console.error("ekajaya.proactive: triage tick failed", error))
						.finally(() => {
							running = false;
						});
				};
				const timer = setInterval(tick, TRIAGE_TICK_MS);
				return { stop: () => clearInterval(timer) };
			},
			(handle) => handle.stop(),
		);
		return {};
	});
}

/** The plugin's make of things: an automated source, cleaned up with it. */
const BY = { kind: "plugin", plugin: proactivePlugin.name } as const;

/**
 * One pass of the judgment layer: for each plane with untriaged events and budget left, one batch of cards goes to
 * the decider; each judgment becomes a Signal row, and a draft or accept decision makes a Job in the plane.
 */
export async function triageOnce(
	host: ServerRuntime["host"],
	ctx: Context,
	decider: Decider,
	now: number,
): Promise<void> {
	await host.root(async (root) => {
		const store = await root.get(KernelStore, {});
		const things = await root.get(Things, {});
		const policies = await store.listPolicies({}, root);
		const triggers = await store.listTriggers({}, root);
		const events = await store.events({}, root);
		const signals = await store.signals({}, root);
		const costs = await store.costs({}, root);
		const jobs = await store.listJobs({}, root);
		const receipts = await store.receipts({}, root);
		const objectives = new Map(jobs.map((row) => [row.job, firstLine(row.state.objective, 80)]));
		if (policies.length === 0 || events.length === 0) return;
		const triaged = new Set(signals.map((signal) => signal.event));
		const briefs = new Map(triggers.map((row) => [row.trigger, row.state.brief]));
		const today = dayOf(now);
		for (const { state: policy } of policies) {
			const plane = policy.plane;
			if (plane === "") continue;
			const todays = signals.filter((signal) => signal.plane === plane && dayOf(signal.at) === today);
			let used = todays.filter((signal) => signal.decision === "accept").length;
			const spentToday =
				todays.reduce((sum, signal) => sum + signal.cents, 0) +
				costs
					.filter((cost) => cost.plane === plane && dayOf(cost.at) === today)
					.reduce((sum, cost) => sum + cost.cents, 0);
			if (used >= policy.dailyJobs || spentToday >= policy.dailyCents) continue;
			const recent = receipts
				.filter((receipt) => receipt.plane === plane)
				.sort((a, b) => b.at - a.at || (a.receipt < b.receipt ? -1 : 1))
				.slice(0, RECENT_MEMORY)
				.map((receipt) => `${objectives.get(receipt.job) ?? receipt.job} — ${receipt.outcome}`);
			const pending = events
				.filter((event) => event.plane === plane && !triaged.has(event.event))
				.sort((a, b) => a.receivedAt - b.receivedAt || (a.event < b.event ? -1 : 1))
				.slice(0, BATCH_MAX);
			if (pending.length === 0) continue;
			const cards = pending.map((event) => cardOf(event, briefs.get(event.trigger) ?? ""));
			let decisions: Awaited<ReturnType<Decider["decide"]>>;
			try {
				decisions = await decider.decide({ plane, goals: policy.goals, cards, recent });
			} catch (error) {
				console.error(`ekajaya.proactive: triage of plane ${plane} failed`, error);
				continue;
			}
			const byEvent = new Map(decisions.judgments.map((judgment) => [judgment.event, judgment]));
			const cardByEvent = new Map(cards.map((card) => [card.event, card]));
			let cents = decisions.cents;
			const throttleAt = Math.floor((policy.dailyJobs * policy.throttlePercent) / 100);
			for (const event of pending) {
				const card = cardByEvent.get(event.event)!;
				const judgment =
					byEvent.get(event.event) ??
					({
						event: event.event,
						decision: "ignore",
						relevance: 0,
						materiality: 0,
						economy: 0,
						reason: "no judgment returned",
					} as const);
				const signal = uuidv7();
				let job = "";
				if (judgment.decision !== "ignore") {
					const accepted = judgment.decision === "accept" && policy.mode === "auto" && used < throttleAt;
					if (judgment.decision === "accept") used += 1;
					try {
						job = await makeJob(things, store, { card, event, judgment, policy, signal, accepted }, root);
					} catch (error) {
						console.error(`ekajaya.proactive: could not make a job for event ${event.event}`, error);
					}
				}
				await store.putSignal(
					{
						signal,
						plane,
						event: event.event,
						profile: TRIAGE_PROFILE.name,
						profileVersion: TRIAGE_PROFILE.version,
						model: decider.name,
						decision: judgment.decision,
						relevance: judgment.relevance,
						materiality: judgment.materiality,
						economy: judgment.economy,
						reason: judgment.reason,
						cents,
						at: now,
						job,
					},
					root,
				);
				// The call's cost is booked once, on the batch's first signal.
				cents = 0;
			}
		}
	}, ctx);
}

/** What making a job from one judgment needs. */
type JobArgs = {
	readonly card: EventCard;
	readonly event: EventRow;
	readonly judgment: Judgment;
	readonly policy: PolicyState;
	readonly signal: string;
	readonly accepted: boolean;
};

/** Makes a Job thing in the plane for one draft/accept judgment and writes its state; answers its id. */
async function makeJob(
	things: Reference<typeof Things>,
	store: Reference<typeof KernelStore>,
	{ card, event, judgment, policy, signal, accepted }: JobArgs,
	ctx: Context,
): Promise<string> {
	const objective = (judgment.objective ?? "").trim() || fallbackObjective(card.brief, event.payload);
	const name = firstLine(objective, 60) || "Job";
	const { thing } = await makeThing(
		things,
		JobKind,
		{ workspace: policy.plane as unknown as WorkspaceId, name, input: {}, by: BY },
		ctx,
	);
	const state: JobState = {
		...DEFAULT_JOB,
		plane: policy.plane,
		objective,
		checks: (judgment.checks ?? "").trim(),
		verify: (judgment.verify ?? "").trim(),
		status: accepted ? "accepted" : "draft",
		optIn: accepted,
		risk: judgment.risk ?? "read",
		tokenBudget: policy.tokensPerJob,
		approvalMinutes: policy.approvalMinutes,
		trigger: event.trigger,
		signal,
	};
	await store.saveJob({ job: thing, state }, ctx);
	return thing;
}

/** A job's objective when the decider proposed none: the trigger brief's first line, else the payload's. */
function fallbackObjective(brief: string, payload: string): string {
	const fromBrief = firstLine(brief, 120);
	if (fromBrief !== "") return fromBrief;
	const fromPayload = firstLine(payload, 120);
	return fromPayload !== "" ? fromPayload : "(event)";
}

function firstLine(text: string, max: number): string {
	const line = text.trim().split("\n")[0]?.trim() ?? "";
	return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}
