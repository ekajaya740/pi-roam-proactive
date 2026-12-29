// The scheduler: one server timer that reads the store's rows and places a due task's prompt in its session. A task's
// interval is the cooldown; at most 48 runs a day per task. The request id is the slot's due time, so a retried tick
// places the same slot once instead of twice.
import type { Context, FacetHost, PiRoamPrincipal, SessionId } from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { proactivePlugin } from "./plugin.ts";
import { Scheduler, TasksStore } from "./store.ts";

const TICK_MS = 30_000;
const RUNS_A_DAY = 48;
const MINUTE_MS = 60_000;

/** Starts the timer; stops with the facet. */
export function serveScheduler(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(Scheduler, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		let running = false;
		self.open(
			async (context) => {
				const tick = () => {
					if (running) return;
					running = true;
					void placeDue(runtime.value.host, context)
						.catch((error: unknown) => console.error("ekajaya.proactive: scheduler tick failed", error))
						.finally(() => {
							running = false;
						});
				};
				const timer = setInterval(tick, TICK_MS);
				return { stop: () => clearInterval(timer) };
			},
			(handle) => handle.stop(),
		);
		return {};
	});
}

/** Places every task that is due now; one failure is reported and the rest still run. */
async function placeDue(host: ServerRuntime["host"], ctx: Context): Promise<void> {
	const now = Date.now();
	const day = new Date(now).toISOString().slice(0, 10);
	await host.root(async (root) => {
		const store = await root.get(TasksStore, {});
		for (const row of await store.rows({}, root)) {
			if (row.intervalMinutes <= 0 || row.prompt === "" || row.session === "") continue;
			if (row.day === day && row.runsToday >= RUNS_A_DAY) continue;
			const due = row.lastRunAt + row.intervalMinutes * MINUTE_MS;
			if (now < due) continue;
			try {
				await (await root.get(SessionControl, { session: row.session as unknown as SessionId })).send(
					{
						text: row.prompt,
						author: { kind: "plugin", plugin: proactivePlugin.name, name: "Proactive" },
						requestId: `${row.task}:${due}`,
						whenBusy: "followUp",
					},
					root,
				);
				await store.ran({ task: row.task, at: now, day }, root);
			} catch (error) {
				console.error(`ekajaya.proactive: task ${row.task} did not run`, error);
			}
		}
	}, ctx);
}
