// What a finished run leaves behind: its cost read from the session's spend (`SessionSpend`), its `costs` entry, its
// receipt row (outcome, verify, error, cents) and a memory note in the plane — a Markdown document with the decision
// that made the job and what came of it. Every part is best-effort: a missing worker or documents plugin loses that
// piece only, never the run's closing.
import {
	type Ctx,
	type PiRoamPrincipal,
	type Reference,
	type SessionId,
	uuidv7,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { DocumentKind } from "@earendil-works/pi-roam/v1/markdown-documents";
import { makeThing, type Things } from "@earendil-works/pi-roam/v1/server";
import { SessionSpend } from "@earendil-works/pi-roam/v1/sessions";
import type { JobState } from "./contract.ts";
import { proactivePlugin } from "./plugin.ts";
import type { KernelStore, RunRow } from "./store.ts";

/** Who the plugin's makes are by: an automated source, cleaned up with it. */
const BY = { kind: "plugin", plugin: proactivePlugin.name } as const;

/** What a finished run records. */
export type OutcomeArgs = {
	readonly job: string;
	readonly state: JobState;
	readonly run: RunRow;
	/** `done`, or the engine's reason the run ended (`verify-failed`, `round-limit`, `time-limit`, ...). */
	readonly outcome: string;
	readonly error: string;
	readonly now: number;
};

/** The decision that made the job, as the signal logged it. */
export type OutcomeDecision = {
	readonly decision: string;
	readonly reason: string;
	readonly relevance: number;
	readonly materiality: number;
	readonly economy: number;
};

/** The memory note's Markdown: the job, the decision, the outcome, the proof and the cost. */
export function memoryMarkdown(args: {
	readonly job: string;
	readonly state: JobState;
	readonly run: RunRow;
	readonly outcome: string;
	readonly error: string;
	readonly cents: number;
	readonly now: number;
	readonly decision?: OutcomeDecision;
}): string {
	const { job, state, run, outcome, error, cents, now, decision } = args;
	const line = state.objective.trim().split("\n")[0]?.trim() ?? "";
	const verified = state.verify !== "" && outcome === "done";
	const verifyLine =
		state.verify === "" ? "none" : verified ? "passed" : outcome === "verify-failed" ? "failed" : "not checked";
	const lines = [
		`# Memory — ${line === "" ? "job" : line}`,
		"",
		`- Job: ${job}`,
		`- Plane: ${state.plane}`,
		`- Outcome: ${outcome}`,
		`- Verify: ${verifyLine}${state.verify === "" ? "" : ` (\`${state.verify}\`)`}`,
		`- Cost: ${cents} cents`,
		`- Run: ${run.run} (attempt ${run.attempt})`,
		`- Session: ${run.session}`,
		`- At: ${new Date(now).toISOString()}`,
		"",
		"## Decision",
		decision === undefined
			? "Made by hand (no signal)."
			: `${decision.decision} — ${decision.reason} (relevance ${decision.relevance}, materiality ${decision.materiality}, economy ${decision.economy})`,
		"",
		"## Outcome",
		state.objective.trim() === "" ? "(no objective written)" : state.objective.trim(),
	];
	if (error !== "") lines.push("", "```", error.slice(-2000), "```");
	return `${lines.join("\n")}\n`;
}

/** The session's total spend in cents, or `undefined` when its spend can't be read (no worker, none known). */
export async function spentCents(session: string, root: Ctx<PiRoamPrincipal>): Promise<number | undefined> {
	if (session === "") return undefined;
	try {
		const ref = await root.get(SessionSpend, { session: session as unknown as SessionId });
		if (ref.spend === undefined) return undefined;
		const watch = await ref.spend.watch(root);
		const value = watch.value;
		await watch.stop();
		if (value === null || value === undefined) return undefined;
		const dollars = value.conversations.reduce((sum, conversation) => sum + conversation.costs.total, 0);
		return Math.round(dollars * 100);
	} catch (error) {
		console.error("ekajaya.proactive: could not read the session's spend", error);
		return undefined;
	}
}

/** Writes the cost, the closed run, the receipt and the memory note for one finished run. */
export async function recordOutcome(
	things: Reference<typeof Things>,
	store: Reference<typeof KernelStore>,
	{ job, state, run, outcome, error, now }: OutcomeArgs,
	root: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const cents = (await spentCents(state.session, root)) ?? 0;
	if (cents > 0) {
		await store.putCost(
			{ cost: uuidv7(), job, run: run.run, plane: state.plane, tokensIn: 0, tokensOut: 0, cents, at: now },
			root,
		);
	}
	const closed: RunRow = {
		...run,
		status: outcome === "done" ? "done" : "failed",
		endedAt: now,
		error,
		cents,
	};
	await store.putRun(closed, root);
	await store.putReceipt(
		{
			receipt: uuidv7(),
			job,
			run: run.run,
			plane: state.plane,
			outcome,
			verified: state.verify !== "" && outcome === "done",
			verify: state.verify,
			error,
			cents,
			at: now,
		},
		root,
	);
	if (outcome === "restarted") return;
	try {
		const signals = await store.signals({}, root);
		const signal = signals.find((row) => row.signal === state.signal);
		const markdown = memoryMarkdown({
			job,
			state,
			run: closed,
			outcome,
			error,
			cents,
			now,
			...(signal === undefined
				? {}
				: {
						decision: {
							decision: signal.decision,
							reason: signal.reason,
							relevance: signal.relevance,
							materiality: signal.materiality,
							economy: signal.economy,
						},
					}),
		});
		const line = state.objective.trim().split("\n")[0]?.trim() ?? "";
		const name = `Memory — ${line === "" ? "job" : line.slice(0, 60)} · run #${run.attempt}`;
		const memory = await makeThing(
			things,
			DocumentKind,
			{
				workspace: state.plane as unknown as WorkspaceId,
				name,
				input: { markdown },
				by: BY,
			},
			root,
		);
		await store.putMemory({ memory: memory.thing, job, plane: state.plane, name, at: now }, root);
	} catch (err) {
		console.error("ekajaya.proactive: could not write the memory note", err);
	}
}
