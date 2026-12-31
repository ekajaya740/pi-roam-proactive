// The run engine seam: proactive dispatches an accepted job by opening an objective of `ekajaya.persistent` (its
// server-only `PersistentControl`) on the job's session in its plane, reads its run state each tick, and maps it to
// the job's status and the run's ledger row. The `Runner` interface is the seam so tests use a fake runner; the real
// one calls the other plugin's contract, copied in through npm (`ekajaya-persistent/contract`), never its internals.
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { PersistentControl } from "ekajaya-persistent/contract";

/** What opening a run needs: the job's objective, its session, its plane and its budgets. */
export type RunnerOpen = {
	readonly workspace: string;
	readonly name: string;
	readonly objective: string;
	readonly session: string;
	readonly maxRounds: number;
	readonly maxMinutes: number;
	readonly verify: string;
	readonly cwd: string;
};

/** A run's state as the engine reports it. */
export type RunnerState = {
	/** `idle`, `running`, `paused`, `done`, `stopped`; `""` when the engine has no row for it. */
	readonly status: string;
	readonly round: number;
	readonly pauseReason: string;
	readonly lastError: string;
	readonly startedAt: number;
	readonly deadlineAt: number;
};

/** The runner interface: open an objective, read its state, stop it. */
export type Runner = {
	open(args: RunnerOpen): Promise<{ objective: string }>;
	status(args: { objective: string }): Promise<RunnerState>;
	stop(args: { objective: string }): Promise<void>;
};

/** Thrown when `ekajaya.persistent` is not here to take the work: a job stays accepted instead of failing. */
export class RunnerUnavailable extends Error {}

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function unavailable(error: unknown): RunnerUnavailable {
	return new RunnerUnavailable(`ekajaya.persistent is not here: ${messageOf(error)}`);
}

/** A runner on `ekajaya.persistent`'s `PersistentControl`, served on the server host. */
export function persistentRunner(host: ServerRuntime["host"], ctx: Context): Runner {
	return {
		open: (args) =>
			host.root(async (root) => {
				const control = await root.get(PersistentControl, {}).catch((error: unknown) => {
					throw unavailable(error);
				});
				return (await control.open(args, root)) as { objective: string };
			}, ctx),
		status: (args) =>
			host.root(async (root) => {
				const control = await root.get(PersistentControl, {}).catch((error: unknown) => {
					throw unavailable(error);
				});
				return (await control.status(args, root)) as RunnerState;
			}, ctx),
		stop: async (args) => {
			await host.root(async (root) => {
				const control = await root.get(PersistentControl, {}).catch((error: unknown) => {
					throw unavailable(error);
				});
				await control.stop(args, root);
			}, ctx);
		},
	};
}
