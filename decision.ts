// The judgment layer's profile, cards and rules: what triage is asked to decide, and the deterministic decider used
// until a decision model is configured. No generation happens here: the expensive model never sees an event; only a
// `Decider` scores compact cards. Profiles are versioned criteria; a judgment is a structured decision record
// (ignore, draft or accept, with relevance, materiality and economy scores and a reason).
import { RISK_CLASSES, type Risk } from "./contract.ts";

/** The triage profile: the criteria and the version recorded in every signal row. */
export const TRIAGE_PROFILE = {
	name: "triage",
	version: "1",
} as const;

/** Most events one decider call judges (the architecture's 25–50 compact cards per call). */
export const BATCH_MAX = 25;

/** Most characters of a payload a card carries (title and a short snippet, not the whole event). */
export const CARD_PAYLOAD_MAX = 300;

/** What one event looks like to the decider: a compact card, not the raw event. */
export type EventCard = {
	readonly event: string;
	readonly source: string;
	readonly brief: string;
	readonly payload: string;
};

/** What the decider said about one card. */
export type Decision = "ignore" | "draft" | "accept";

/** One structured judgment of one card. */
export type Judgment = {
	readonly event: string;
	readonly decision: Decision;
	readonly relevance: number;
	readonly materiality: number;
	readonly economy: number;
	readonly reason: string;
	/** A one-line job objective the decider proposes (draft/accept). */
	readonly objective?: string;
	/** How the job is proven done, in words (draft/accept). */
	readonly checks?: string;
	/** A shell command that exits 0 when the job is proven done (draft/accept). */
	readonly verify?: string;
	/** Whether the job is research (counts against the plane's dailyResearch). */
	readonly research?: boolean;
	/** The highest action class the job may take unattended. */
	readonly risk?: Risk;
};

/** What one decider call is given: the plane, its goals, the batch of cards, and the plane's recent outcomes. */
export type DecisionContext = {
	readonly plane: string;
	readonly goals: string;
	readonly cards: readonly EventCard[];
	/** Recent finished jobs of the plane (`<objective> — <outcome>`), so the judgment doesn't repeat done work. */
	readonly recent?: readonly string[];
};

/** What one decider call answers: one judgment per card and what the call cost in cents. */
export type DecisionResult = {
	readonly judgments: readonly Judgment[];
	readonly cents: number;
};

/** The judgment layer's pluggable model: rules, a small model, or a dedicated decision model. */
export type Decider = {
	/** What the signal row records as the decider (e.g. `rules:v1`, `http:<model>`). */
	readonly name: string;
	decide(input: DecisionContext): Promise<DecisionResult>;
};

/** Makes a compact card of an event: its id, source, the trigger's brief and a short payload snippet. */
export function cardOf(
	event: { readonly event: string; readonly source: string; readonly payload: string },
	brief: string,
): EventCard {
	const flat = event.payload.replace(/\s+/g, " ").trim();
	const payload = flat.length > CARD_PAYLOAD_MAX ? `${flat.slice(0, CARD_PAYLOAD_MAX - 1)}…` : flat;
	return { event: event.event, source: event.source, brief, payload };
}

/** Common words left out of goal matching. */
const STOP_WORDS = new Set(
	"the and for with this that from into your have are was were will not but all any can has had its our you they them then than when what who how why where which about over under after before between should would could does did done just like more most some such only also very via per one two new".split(
		" ",
	),
);

/** The lower-cased words of four or more letters in `text`, each once, common words left out. */
export function termsOf(text: string): string[] {
	const words = text.toLowerCase().match(/[a-z0-9]{4,}/g) ?? [];
	return [...new Set(words)].filter((word) => !STOP_WORDS.has(word));
}

function clampScore(value: unknown): number {
	const n = typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : 0;
	return Math.max(0, Math.min(5, n));
}

/** One deterministic judgment of one card against the plane's goals. */
export function ruleJudgment(card: EventCard, goals: string): Judgment {
	const goalTerms = termsOf(goals);
	const cardTerms = new Set(termsOf(`${card.brief} ${card.payload}`));
	const hits = goalTerms.filter((term) => cardTerms.has(term));
	const relevance = Math.min(5, hits.length);
	const materiality = card.payload.length > 20 ? 2 : 1;
	const economy = card.payload.length <= CARD_PAYLOAD_MAX ? 4 : 2;
	if (hits.length === 0) {
		return {
			event: card.event,
			decision: "ignore",
			relevance: 0,
			materiality,
			economy,
			reason: goalTerms.length === 0 ? "no goals set" : "no goal term matched",
		};
	}
	return {
		event: card.event,
		decision: hits.length >= 3 ? "accept" : "draft",
		relevance,
		materiality,
		economy,
		reason: `matches ${hits.length} goal term${hits.length === 1 ? "" : "s"}: ${hits.join(", ")}`,
	};
}

/** The deterministic decider: the rules of `ruleJudgment`, no model and no cost. */
export function ruleDecider(): Decider {
	return {
		name: "rules:v1",
		async decide({ goals, cards }) {
			return { judgments: cards.map((card) => ruleJudgment(card, goals)), cents: 0 };
		},
	};
}

/** The instruction a model decider is given: the triage profile's criteria, the plane's recent outcomes and the reply's shape. */
export function triageSystemPrompt(goals: string, recent: readonly string[] = []): string {
	const goalsText = goals.trim() === "" ? "(no goals set)" : goals.trim();
	const memory =
		recent.length === 0
			? []
			: [
					"",
					"Recent outcomes on this plane (memory: do not propose work already done):",
					...recent.map((line) => `- ${line}`),
				];
	return [
		'You are the judgment layer ("triage", profile v1) of a proactive agent plane. You score compact event cards and decide whether any deserves a job. You never do the work yourself.',
		"",
		`The plane's goals (what it is working on): ${goalsText}`,
		...memory,
		"",
		"Score each card 0-5 on:",
		"- relevance: does it connect to the plane's goals?",
		"- materiality: would acting on it change a decision, and how urgently?",
		"- economy: does acting cost less than the attention it saves?",
		"",
		'Decide for each card: "ignore" (noise or unrelated), "draft" (a plausible job that needs a human yes), or "accept" (a clearly goal-matched job to queue).',
		"",
		'Reply with one JSON object and nothing else: {"judgments":[{"event":"<card event id>","decision":"ignore|draft|accept","relevance":0,"materiality":0,"economy":0,"reason":"<one line>","objective":"<one-line job objective>","checks":"<how to prove it done>","verify":"<shell command that exits 0 when it is done>","risk":"read|draft|write|spend|delete","research":false}]}',
		"Answer every card exactly once, with its event id. objective, checks, verify and research only when the decision is not ignore; objective starts with a verb. verify is one deterministic shell command when one exists, else omitted. risk is the highest action class the job may take unattended. research is true for research or investigation work (it counts against the plane's research budget).",
	].join("\n");
}

function textOf(value: unknown, max: number): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	if (trimmed === "") return undefined;
	return trimmed.length > max ? trimmed.slice(0, max) : trimmed;
}

/**
 * Reads a decider's reply: a JSON object `{ judgments: [...] }` (or a bare array), each entry one card's judgment.
 * Scores are clamped to 0–5; an unknown decision becomes `ignore`; a card the reply left out gets an `ignore` with the
 * reason "no judgment returned", so every card gets one signal and is never judged twice.
 */
export function parseJudgments(raw: string, cards: readonly EventCard[]): Judgment[] {
	const parsed = parseJsonObject(raw);
	const list = Array.isArray(parsed) ? parsed : (parsed as { judgments?: unknown }).judgments;
	if (!Array.isArray(list)) throw new Error("decider: the reply has no judgments array");
	const byEvent = new Map<string, Record<string, unknown>>();
	for (const entry of list) {
		if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
		const record = entry as Record<string, unknown>;
		if (typeof record.event === "string") byEvent.set(record.event, record);
	}
	return cards.map((card) => {
		const record = byEvent.get(card.event);
		if (record === undefined) {
			return {
				event: card.event,
				decision: "ignore" as const,
				relevance: 0,
				materiality: 0,
				economy: 0,
				reason: "no judgment returned",
			};
		}
		const decision =
			record.decision === "accept" || record.decision === "draft" || record.decision === "ignore"
				? record.decision
				: "ignore";
		const risk =
			typeof record.risk === "string" && (RISK_CLASSES as readonly string[]).includes(record.risk)
				? (record.risk as Risk)
				: undefined;
		const objective = decision === "ignore" ? undefined : textOf(record.objective, 200);
		const checks = decision === "ignore" ? undefined : textOf(record.checks, 500);
		const verify = decision === "ignore" ? undefined : textOf(record.verify, 500);
		const research = decision === "ignore" ? undefined : record.research === true ? true : undefined;
		return {
			event: card.event,
			decision,
			relevance: clampScore(record.relevance),
			materiality: clampScore(record.materiality),
			economy: clampScore(record.economy),
			reason: (textOf(record.reason, 500) ?? "").replace(/\s+/g, " "),
			...(objective === undefined ? {} : { objective }),
			...(checks === undefined ? {} : { checks }),
			...(verify === undefined ? {} : { verify }),
			...(research === undefined ? {} : { research }),
			...(risk === undefined ? {} : { risk }),
		};
	});
}

/** Reads the JSON in a model's reply, tolerating a code fence or prose around one object. */
function parseJsonObject(raw: string): unknown {
	const text = raw.trim();
	try {
		return JSON.parse(text);
	} catch {
		const start = text.indexOf("{");
		const end = text.lastIndexOf("}");
		if (start !== -1 && end > start) {
			try {
				return JSON.parse(text.slice(start, end + 1));
			} catch {
				// Fall through to the error below.
			}
		}
		throw new Error("decider: the reply is not JSON");
	}
}
