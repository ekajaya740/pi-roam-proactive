// The board feed (`GET /x/ekajaya.proactive/board`): this plugin's tasks as a kanban board — one column for the
// scheduled tasks, one for manual-only ones, one for tasks missing their prompt or session — in the board feed format
// (version 1) any reader may draw. Plain JSON: no plugin imports another.
import {
	type Ctx,
	contribute,
	type FacetHost,
	type JsonValue,
	type PiRoamPrincipal,
	type ThingId,
} from "@earendil-works/pi-roam/v1";
import { Http, type HttpResponse, ServerRuntime, Things } from "@earendil-works/pi-roam/v1/server";
import { BOARD_PATH } from "./contract.ts";
import { proactivePlugin } from "./plugin.ts";
import { TasksStore } from "./store.ts";

/** How a column or a card reads at a glance (the kanban rendering's tones). */
export type Tone = "neutral" | "info" | "ok" | "warn" | "err" | "muted";

/** The unified work state a card reads as on the kanban board. */
export type CardState = "working" | "scheduled" | "paused" | "idle" | "done" | "stopped";

/** One task as the scheduler knows it. */
export type TaskSummary = {
	readonly task: string;
	readonly prompt: string;
	readonly session: string;
	readonly intervalMinutes: number;
	readonly lastRunAt: number;
	readonly day: string;
	readonly runsToday: number;
};

/** One card of the board feed. */
export type BoardCard = {
	readonly id: string;
	readonly title: string;
	readonly subtitle?: string;
	readonly body?: string;
	readonly badges?: readonly string[];
	readonly details?: readonly { readonly label: string; readonly value: string }[];
	readonly tone?: Tone;
	readonly state: CardState;
	readonly open?: { readonly workspace: string; readonly thing?: string };
};

/** One column of the board feed. */
export type BoardColumn = {
	readonly id: string;
	readonly title: string;
	readonly tone: Tone;
	readonly cards: readonly BoardCard[];
};

/** The board feed, version 1. */
export type BoardFeed = {
	readonly version: 1;
	readonly title: string;
	readonly subtitle: string;
	readonly updatedAt: number;
	readonly columns: readonly BoardColumn[];
};

/** Runs a task may have in a day (the scheduler's and the webhook's cap). */
const RUNS_A_DAY = 48;

/** Where a task sits: scheduled (an interval), manual-only (no interval) or incomplete (no prompt or no session). */
type Place = "scheduled" | "manual" | "incomplete";

function placeOf(row: TaskSummary): Place {
	if (row.prompt === "" || row.session === "") return "incomplete";
	return row.intervalMinutes > 0 ? "scheduled" : "manual";
}

/** The kanban work state each place reads as: a scheduled task waits for its next run, a manual one is idle, an incomplete one needs its settings. */
const STATE_OF: Readonly<Record<Place, CardState>> = {
	scheduled: "scheduled",
	manual: "idle",
	incomplete: "paused",
};

function firstLine(text: string, max: number): string {
	const line = text.trim().split("\n")[0]?.trim() ?? "";
	return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

function minutes(ms: number): string {
	const n = Math.ceil(ms / 60_000);
	if (n <= 0) return "due now";
	if (n < 60) return `in ${n} min`;
	const hours = Math.floor(n / 60);
	return `in ${hours} h ${n % 60} min`;
}

function ago(ms: number): string {
	const n = Math.floor(ms / 60_000);
	if (n < 1) return "just now";
	if (n < 60) return `${n} min ago`;
	const hours = Math.floor(n / 60);
	if (hours < 24) return `${hours} h ago`;
	return `${Math.floor(hours / 24)} d ago`;
}

/** One task's card: its name (the prompt's first line without one), when it is next due, when it last ran. */
export function cardOf(row: TaskSummary, name: string | undefined, now: number): BoardCard {
	const line = firstLine(row.prompt, 80);
	const named = name === undefined ? "" : name.trim();
	const title = named !== "" ? named : line || "(untitled)";
	const subtitle = named !== "" && line !== "" && line !== named ? line : undefined;
	const place = placeOf(row);
	const badges: string[] = [];
	if (row.intervalMinutes > 0) badges.push(`every ${row.intervalMinutes} min`);
	else badges.push("manual only");
	if (row.runsToday > 0) badges.push(`${row.runsToday} of ${RUNS_A_DAY} today`);
	const details: { label: string; value: string }[] = [];
	if (place === "scheduled") {
		const due = row.lastRunAt === 0 ? now : row.lastRunAt + row.intervalMinutes * 60_000;
		details.push({ label: "Next run", value: row.lastRunAt === 0 ? "on the next tick" : minutes(due - now) });
	} else if (place === "manual") {
		details.push({ label: "Next run", value: "only with Run" });
	}
	if (row.lastRunAt > 0) details.push({ label: "Last run", value: ago(now - row.lastRunAt) });
	if (row.session !== "") details.push({ label: "Session", value: row.session.slice(0, 8) });
	const missing = [row.prompt === "" ? "a prompt" : "", row.session === "" ? "a session" : ""].filter(
		(part) => part !== "",
	);
	const body = missing.length === 0 ? undefined : `Set ${missing.join(" and ")} for this task.`;
	const tone: Tone = place === "incomplete" ? "warn" : place === "scheduled" ? "info" : "neutral";
	// The thing is opened as seen from the session it targets: it shows there when made in that workspace or above.
	const open = row.session === "" ? undefined : { workspace: row.session, thing: row.task };
	return {
		id: row.task,
		title,
		...(subtitle === undefined ? {} : { subtitle }),
		...(body === undefined ? {} : { body }),
		badges,
		...(details.length === 0 ? {} : { details }),
		...(place === "manual" ? {} : { tone }),
		state: STATE_OF[place],
		...(open === undefined ? {} : { open }),
	};
}

/** The whole board: the rows by place, the thing names by task id, and the time the feed was made. */
export function buildBoard(rows: readonly TaskSummary[], names: ReadonlyMap<string, string>, now: number): BoardFeed {
	const column = (id: Place, title: string, tone: Tone): BoardColumn => ({
		id,
		title,
		tone,
		cards: rows.filter((row) => placeOf(row) === id).map((row) => cardOf(row, names.get(row.task), now)),
	});
	return {
		version: 1,
		title: "Tasks",
		subtitle: proactivePlugin.name,
		updatedAt: now,
		columns: [
			column("scheduled", "Scheduled", "info"),
			column("manual", "Manual", "neutral"),
			column("incomplete", "Incomplete", "warn"),
		],
	};
}

/** Serves `GET /x/ekajaya.proactive/board`: any signed-in reader gets the feed. */
export function serveBoard(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, proactivePlugin.id("board"), (self) => {
		const runtime = self.registry(ServerRuntime);
		self.contribute(Http, {
			routes: {
				[`GET ${BOARD_PATH}`]: { handler: (_request, ctx) => board(runtime.value.host, ctx) },
			},
		});
	});
}

async function board(host: ServerRuntime["host"], ctx: Ctx): Promise<HttpResponse> {
	return host.root(async (root): Promise<HttpResponse> => {
		const rows = await (await root.get(TasksStore, {})).rows({}, root);
		const things = await root.get(Things, {});
		const names = new Map<string, string>();
		await Promise.all(
			rows.map(async (row) => {
				try {
					const name = await things.nameOf({ thing: row.task as unknown as ThingId }, root);
					if (name !== null && name !== "") names.set(row.task, name);
				} catch {
					// A name is a nicety: the card falls back to the prompt's first line.
				}
			}),
		);
		const feed = buildBoard(rows, names, Date.now());
		return { kind: "json", value: feed as unknown as JsonValue };
	}, ctx);
}
