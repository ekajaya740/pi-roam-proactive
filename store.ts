// The scheduler's own table: one row per task, mirrored from the kind (making, Configure, deleted), so one timer can
// find due tasks without scanning the things layer (which has no server-side "all things of a kind" query).
import {
	arr,
	bool,
	type FacetHost,
	int,
	method,
	obj,
	type PiRoamPrincipal,
	query,
	str,
} from "@earendil-works/pi-roam/v1";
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
