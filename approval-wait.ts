// How long an approval request waits before it expires as a no: the job's `approvalMinutes` (seeded from the plane's
// policy), or minutes a decision model judges for this call (urgency and perishability) when the decider endpoint is
// configured. The gate on the worker sleeps on the request's settlement with an `until` deadline, so the deadline is
// the worker's own; the request type's `lasts` (24 h) is only its ceiling. Rules: no endpoint, or a failed reply,
// falls back to `approvalMinutes`.
import { DEFAULT_APPROVAL_MINUTES, MAX_APPROVAL_MINUTES, type Risk } from "./contract.ts";

/** The approval-wait profile: its name and version, for the record. */
export const APPROVAL_WAIT_PROFILE = { name: "approval-wait", version: "1" } as const;

/** Clamps a wait to 1..`MAX_APPROVAL_MINUTES` minutes; a non-number (or none) becomes the default 15. */
export function clampApprovalMinutes(minutes: unknown): number {
	const n = typeof minutes === "number" && Number.isFinite(minutes) ? Math.trunc(minutes) : DEFAULT_APPROVAL_MINUTES;
	return Math.max(1, Math.min(MAX_APPROVAL_MINUTES, n));
}

/** The decision model's instruction for judging how long a person should have to answer an approval request. */
export function approvalWaitPrompt(): string {
	return [
		"You are the wait judge of a proactive agent's approval gate. A tool call is beyond the job's mandate risk and a person must say yes or no before it runs.",
		"Judge how many minutes the person should be given to answer, from 1 to 240 (the default is 15).",
		"Think about urgency and perishability: a time-sensitive action loses its point if it waits long; a heavier or wider-reaching action deserves a longer wait. Never more than needed.",
		'Reply with one JSON object and nothing else: {"minutes": <integer 1-240>, "reason": "<one line>"}',
	].join("\n");
}

/** Reads `{ minutes }` from a wait judge's reply, tolerating a code fence or prose around one object; none if not JSON. */
export function parseApprovalWait(raw: string): number | undefined {
	const text = raw.trim();
	let value: unknown;
	try {
		value = JSON.parse(text);
	} catch {
		const start = text.indexOf("{");
		const end = text.lastIndexOf("}");
		if (start === -1 || end <= start) return undefined;
		try {
			value = JSON.parse(text.slice(start, end + 1));
		} catch {
			return undefined;
		}
	}
	if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
	const minutes = (value as { minutes?: unknown }).minutes;
	if (typeof minutes !== "number" || !Number.isFinite(minutes)) return undefined;
	return Math.max(1, Math.min(240, Math.trunc(minutes)));
}

/** What the wait judge is told about the parked call. */
export type WaitJudgeInput = {
	readonly job: string;
	readonly tool: string;
	readonly action: Risk;
	readonly target: string;
	/** The job's own `approvalMinutes`: the answer when no decision model judges. */
	readonly fallbackMinutes: number;
};

/** The wait chosen, and whether a decision model judged it (false: `fallbackMinutes`). */
export type WaitJudgeResult = { readonly minutes: number; readonly judged: boolean };

/** The wait for one approval: judged by the decision model when its endpoint is set, else the job's minutes. */
export async function judgeApprovalWait(
	input: WaitJudgeInput,
	options: {
		readonly env?: NodeJS.ProcessEnv;
		readonly fetch?: typeof fetch;
		/** The plane's decider endpoint and model (the Policy's); none: the env's. */
		readonly endpoint?: { readonly url: string; readonly model: string };
	} = {},
): Promise<WaitJudgeResult> {
	const fallback: WaitJudgeResult = { minutes: clampApprovalMinutes(input.fallbackMinutes), judged: false };
	const env = options.env ?? process.env;
	const url = options.endpoint?.url.trim() ?? env.PI_ROAM_PROACTIVE_DECIDER_URL?.trim() ?? "";
	const model = options.endpoint?.model.trim() ?? env.PI_ROAM_PROACTIVE_DECIDER_MODEL?.trim() ?? "";
	if (url === "" || model === "") return fallback;
	const doFetch = options.fetch ?? fetch;
	try {
		const headers: Record<string, string> = { "content-type": "application/json" };
		const key = env.PI_ROAM_PROACTIVE_DECIDER_KEY?.trim() ?? "";
		if (key !== "") headers.authorization = `Bearer ${key}`;
		const response = await doFetch(url, {
			method: "POST",
			headers,
			body: JSON.stringify({
				model,
				temperature: 0,
				messages: [
					{ role: "system", content: approvalWaitPrompt() },
					{
						role: "user",
						content: JSON.stringify({
							job: input.job,
							tool: input.tool,
							action: input.action,
							target: input.target,
							defaultMinutes: fallback.minutes,
						}),
					},
				],
			}),
		});
		if (!response.ok) return fallback;
		const payload = (await response.json()) as { choices?: { message?: { content?: unknown } }[] };
		const content = payload.choices?.[0]?.message?.content;
		if (typeof content !== "string") return fallback;
		const minutes = parseApprovalWait(content);
		if (minutes === undefined) return fallback;
		return { minutes: clampApprovalMinutes(minutes), judged: true };
	} catch {
		return fallback;
	}
}
