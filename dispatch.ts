// The dispatch loop: an accepted job is started on Pi Roam — a session for it in its plane, then an objective of
// `ekajaya.persistent` on that session (bounded rounds, wall clock, verification gate). Each attempt is a Run row in
// the ledger; the job's status follows the engine's run state: running → done, or failed when the engine pauses or
// stops unfinished. While the runner is away (`RunnerUnavailable`), an accepted job stays accepted.
import {
	type Context,
	type Ctx,
	type FacetHost,
	type PiRoamPrincipal,
	type Reference,
	sessionOf,
	until,
	uuidv7,
	type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeThing, makeWorkspace, OneThing, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { CODING_TOOLS, type CodingTool, CodingToolsKind } from "@earendil-works/pi-roam/v1/tools";
import type { JobState } from "./contract.ts";
import { proactivePlugin } from "./plugin.ts";
import { recordOutcome, spentCents } from "./receipts.ts";
import { persistentRunner, type Runner, RunnerUnavailable } from "./runner.ts";
import { KernelStore, type RunRow } from "./store.ts";

/** How often the dispatch loop looks for accepted and running jobs, in milliseconds. */
export const DISPATCH_TICK_MS = 10_000;

/** How long ledger rows (events, signals, runs, receipts, costs, ...) are kept before pruning, in milliseconds (90 days). */
export const RETENTION_MS = 90 * 24 * 60 * 60 * 1000;

/** The dispatch loop: no state of its own; it starts the timer when served. */
export const DispatchLoop = proactivePlugin.local("dispatch", { version: 1, params: {}, members: {} });

/** The plugin's make of things: an automated source, cleaned up with it. */
const BY = { kind: "plugin", plugin: proactivePlugin.name } as const;

/** The folder a job's `scope` names when it is a path ("/..." or "~..."), else undefined. */
export function folderOf(scope: string): string | undefined {
	const trimmed = scope.trim();
	if (trimmed.startsWith("/") || trimmed === "~" || trimmed.startsWith("~/")) return trimmed;
	return undefined;
}

/** The coding tools a job's mandate `tools` leaves out: empty when `tools` is empty (all allowed). */
export function disabledCodingTools(tools: readonly string[]): CodingTool[] {
	if (tools.length === 0) return [];
	const allowed = new Set(tools);
	return CODING_TOOLS.filter((tool) => !allowed.has(tool));
}

/** A job session opened in the plane: its workspace (which holds the run's internal things) and its session id. */
export type OpenedSession = { readonly workspace: string; readonly session: string };

/** Opens a session named `name` in `plane` for a job; `folder` (a path on This device) is where it works. */
export type SessionOpener = (
	things: Reference<typeof Things>,
	args: { readonly plane: string; readonly name: string; readonly folder?: string },
	ctx: Ctx<PiRoamPrincipal>,
) => Promise<OpenedSession>;

/** The default opener: a session workspace in the plane, made for the plugin's source; at `folder` when given. */
export const openJobSession: SessionOpener = async (things, { plane, name, folder }, ctx) => {
	const input: Record<string, unknown> = {};
	if (folder !== undefined) {
		const device = await ctx.get(OneThing, { kind: ThisDevice.name });
		const machine = await until(device.thing, (value) => value !== "", ctx);
		input.location = { kind: "folder", location: { machine, folder } };
	}
	const { workspace } = await makeWorkspace(
		things,
		SessionWorkspace,
		{ workspace: plane as unknown as WorkspaceId, name, input, by: BY },
		ctx,
	);
	return { workspace: workspace as string, session: sessionOf(workspace) as string };
};

/** Starts the dispatch loop; stops with the facet. */
export function serveDispatch(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(DispatchLoop, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		let running = false;
		self.open(
			async (context) => {
				const tick = () => {
					if (running) return;
					running = true;
					void dispatchOnce(runtime.value.host, context, persistentRunner(runtime.value.host, context), Date.now())
						.catch((error: unknown) => console.error("ekajaya.proactive: dispatch tick failed", error))
						.finally(() => {
							running = false;
						});
				};
				const timer = setInterval(tick, DISPATCH_TICK_MS);
				return { stop: () => clearInterval(timer) };
			},
			(handle) => handle.stop(),
		);
		return {};
	});
}

/**
 * One pass of dispatch: every accepted job gets a session in its plane and an objective opened on it (a Run row
 * records the attempt), and every running job's run state is read: `done` closes the job, anything else ended
 * (paused, stopped, idle) fails it with the reason.
 */
export async function dispatchOnce(
	host: ServerRuntime["host"],
	ctx: Context,
	runner: Runner,
	now: number,
	openSession: SessionOpener = openJobSession,
): Promise<void> {
	await host.root(async (root) => {
		const store = await root.get(KernelStore, {});
		const things = await root.get(Things, {});
		await store.prune({ before: now - RETENTION_MS }, root);
		const jobs = await store.listJobs({}, root);
		const runs = await store.runs({}, root);
		for (const { job, state } of jobs) {
			if (state.status === "accepted") {
				const attempt = runs.filter((row) => row.job === job).length + 1;
				await dispatchJob(things, store, runner, openSession, { job, state }, attempt, now, root);
			} else if (state.status === "running") {
				const run = runs.find((row) => row.job === job && row.status === "running");
				if (run !== undefined) await pollRun(things, store, runner, { job, state, run }, now, root);
			}
		}
	}, ctx);
}

/** One job's thing id and its state, as the loop carries them. */
type JobRef = { readonly job: string; readonly state: JobState };

/** Opens a run for one accepted job: its session in the plane, then the objective on it; records the Run row. */
async function dispatchJob(
	things: Reference<typeof Things>,
	store: Reference<typeof KernelStore>,
	runner: Runner,
	openSession: SessionOpener,
	{ job, state }: JobRef,
	attempt: number,
	now: number,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	const name = firstLine(state.objective, 60) || "Job";
	const runLabel = `Run #${attempt} — ${firstLine(state.objective, 44) || "Job"}`;
	const run = uuidv7();
	let session = "";
	let objective = "";
	const folder = folderOf(state.scope);
	try {
		// The session is named for the attempt so it doesn't read like the job itself in the rail.
		const openedSession = await openSession(
			things,
			{ plane: state.plane, name: runLabel, ...(folder === undefined ? {} : { folder }) },
			ctx,
		);
		session = openedSession.session;
		// The mandate's tools: the job's session gets a coding tools settings thing disabling what it doesn't allow.
		const disabled = disabledCodingTools(state.tools);
		if (state.tools.length > 0 && disabled.length > 0) {
			await makeThing(
				things,
				CodingToolsKind,
				{
					workspace: session as unknown as WorkspaceId,
					name: "Job tools",
					input: { disabled },
					by: BY,
				},
				ctx,
			);
		}
		// The engine's objective lives inside the job's session, not in the plane: the plane lists jobs, not runs.
		const opened = await runner.open({
			workspace: openedSession.workspace,
			name: `Run #${attempt}`,
			objective: state.objective,
			session,
			maxRounds: state.roundBudget,
			maxMinutes: state.minuteBudget,
			verify: state.verify,
			cwd: state.verifyCwd !== "" ? state.verifyCwd : (folder ?? ""),
		});
		objective = opened.objective;
		await store.saveJob({ job, state: { ...state, status: "running", session } }, ctx);
		await store.putRun(
			{
				run,
				job,
				plane: state.plane,
				attempt,
				runner: "persistent",
				objective,
				session,
				status: "running",
				startedAt: now,
				endedAt: 0,
				exitCode: 0,
				error: "",
				tokensIn: 0,
				tokensOut: 0,
				cents: 0,
			},
			ctx,
		);
	} catch (error) {
		if (error instanceof RunnerUnavailable) {
			// The engine isn't here: leave the job accepted so the next tick tries again; no Run row yet.
			console.error(`ekajaya.proactive: job ${job} stays accepted: ${error.message}`);
			return;
		}
		console.error(`ekajaya.proactive: could not dispatch job ${job}`, error);
		await store.saveJob({ job, state: { ...state, status: "failed", session } }, ctx);
		await store.putRun(
			{
				run,
				job,
				plane: state.plane,
				attempt,
				runner: "persistent",
				objective,
				session,
				status: "failed",
				startedAt: now,
				endedAt: now,
				exitCode: 0,
				error: messageOf(error),
				tokensIn: 0,
				tokensOut: 0,
				cents: 0,
			},
			ctx,
		);
	}
}

/** Reads one running job's run state: done closes the job; a pause or stop fails it with the engine's reason. */
async function pollRun(
	things: Reference<typeof Things>,
	store: Reference<typeof KernelStore>,
	runner: Runner,
	{ job, state, run }: JobRef & { readonly run: RunRow },
	now: number,
	ctx: Ctx<PiRoamPrincipal>,
): Promise<void> {
	let status: Awaited<ReturnType<Runner["status"]>>;
	try {
		status = await runner.status({ objective: run.objective });
	} catch (error) {
		if (error instanceof RunnerUnavailable) {
			console.error(`ekajaya.proactive: job ${job} cannot be polled: ${error.message}`);
			return;
		}
		console.error(`ekajaya.proactive: could not read the run of job ${job}`, error);
		return;
	}
	if (status.status === "running") {
		// Budget guard: a running job's session whose spend is past the plane's daily cents is stopped.
		const cents = await spentCents(state.session, ctx);
		if (cents !== undefined) {
			const policies = await store.listPolicies({}, ctx);
			const policy = policies.find((row) => row.state.plane === state.plane)?.state;
			if (policy !== undefined && cents > policy.dailyCents) {
				await runner.stop({ objective: run.objective }).catch(() => undefined);
				await store.saveJob({ job, state: { ...state, status: "stopped" } }, ctx);
				await recordOutcome(
					things,
					store,
					{
						job,
						state,
						run,
						outcome: "budget",
						error: `daily budget spent: ${cents}¢ > ${policy.dailyCents}¢`,
						now,
					},
					ctx,
				);
			}
		}
		return;
	}
	if (status.status === "done") {
		await store.saveJob({ job, state: { ...state, status: "done" } }, ctx);
		await recordOutcome(things, store, { job, state, run, outcome: "done", error: "", now }, ctx);
		return;
	}
	if (status.status === "stopped") {
		await store.saveJob({ job, state: { ...state, status: "stopped" } }, ctx);
		await recordOutcome(things, store, { job, state, run, outcome: "stopped", error: "", now }, ctx);
		return;
	}
	const outcome = status.pauseReason !== "" ? status.pauseReason : status.status !== "" ? status.status : "ended";
	const error =
		status.lastError !== "" ? status.lastError : status.pauseReason !== "" ? status.pauseReason : status.status;
	await store.saveJob({ job, state: { ...state, status: "failed" } }, ctx);
	await recordOutcome(things, store, { job, state, run, outcome, error, now }, ctx);
}

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function firstLine(text: string, max: number): string {
	const line = text.trim().split("\n")[0]?.trim() ?? "";
	return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}
