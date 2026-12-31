// The board feed (`GET /x/ekajaya.proactive/board`): this plugin's jobs as a kanban board — one column per job
// status (Draft, Accepted, Running, Waiting, Done, Failed, Rejected), one card per job — in the board feed format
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
import { BOARD_PATH, type JobState, type JobStatus } from "./contract.ts";
import { proactivePlugin } from "./plugin.ts";
import { KernelStore } from "./store.ts";

/** How a column or a card reads at a glance (the kanban rendering's tones). */
export type Tone = "neutral" | "info" | "ok" | "warn" | "err" | "muted";

/** The unified work state a card reads as on the kanban board. */
export type CardState = "working" | "scheduled" | "paused" | "idle" | "done" | "stopped";

/** One job as the kernel knows it: its thing's id and its state. */
export type JobSummary = {
	readonly job: string;
	readonly state: JobState;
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

/** The columns, left to right: one per job status, with the board tone and unified work state it reads as. */
const COLUMNS: readonly {
	readonly id: JobStatus;
	readonly title: string;
	readonly tone: Tone;
	readonly state: CardState;
}[] = [
	{ id: "draft", title: "Draft", tone: "warn", state: "idle" },
	{ id: "accepted", title: "Accepted", tone: "info", state: "scheduled" },
	{ id: "running", title: "Running", tone: "info", state: "working" },
	{ id: "waiting", title: "Waiting for approval", tone: "warn", state: "paused" },
	{ id: "done", title: "Done", tone: "ok", state: "done" },
	{ id: "failed", title: "Failed", tone: "err", state: "paused" },
	{ id: "stopped", title: "Stopped", tone: "muted", state: "stopped" },
	{ id: "rejected", title: "Rejected", tone: "muted", state: "stopped" },
];

function firstLine(text: string, max: number): string {
	const line = text.trim().split("\n")[0]?.trim() ?? "";
	return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** One job's card: its name (the objective's first line without one), its risk and mandate, opening on its thing. */
export function cardOf(row: JobSummary, name: string | undefined): BoardCard {
	const { job, state } = row;
	const line = firstLine(state.objective, 80);
	const named = name === undefined ? "" : name.trim();
	const title = named !== "" ? named : line || "(untitled)";
	const subtitle = named !== "" && line !== "" && line !== named ? line : undefined;
	const column = COLUMNS.find((candidate) => candidate.id === state.status) ?? COLUMNS[0]!;
	const badges = [`risk: ${state.risk}`, ...(state.optIn ? ["opt-in"] : [])];
	const details: { label: string; value: string }[] = [];
	if (state.scope !== "") details.push({ label: "Scope", value: state.scope });
	if (state.plane !== "") details.push({ label: "Plane", value: state.plane.slice(0, 8) });
	details.push(
		{ label: "Tokens", value: String(state.tokenBudget) },
		{ label: "Minutes", value: String(state.minuteBudget) },
		{ label: "Rounds", value: String(state.roundBudget) },
	);
	const body = state.objective.trim() === "" ? "Set an objective for this job." : undefined;
	const tone: Tone | undefined = state.objective.trim() === "" ? "warn" : undefined;
	const open = state.plane === "" ? undefined : { workspace: state.plane, thing: job };
	return {
		id: job,
		title,
		...(subtitle === undefined ? {} : { subtitle }),
		...(body === undefined ? {} : { body }),
		badges,
		details,
		...(tone === undefined ? {} : { tone }),
		state: column.state,
		...(open === undefined ? {} : { open }),
	};
}

/** The whole board: the jobs by status, the thing names by job id, and the time the feed was made. */
export function buildBoard(rows: readonly JobSummary[], names: ReadonlyMap<string, string>, now: number): BoardFeed {
	return {
		version: 1,
		title: "Proactive jobs",
		subtitle: proactivePlugin.name,
		updatedAt: now,
		columns: COLUMNS.map((column) => ({
			id: column.id,
			title: column.title,
			tone: column.tone,
			cards: rows.filter((row) => row.state.status === column.id).map((row) => cardOf(row, names.get(row.job))),
		})),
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
		const rows = await (await root.get(KernelStore, {})).listJobs({}, root);
		const things = await root.get(Things, {});
		const names = new Map<string, string>();
		await Promise.all(
			rows.map(async (row) => {
				try {
					const name = await things.nameOf({ thing: row.job as unknown as ThingId }, root);
					if (name !== null && name !== "") names.set(row.job, name);
				} catch {
					// A name is a nicety: the card falls back to the objective's first line.
				}
			}),
		);
		const feed = buildBoard(rows, names, Date.now());
		return { kind: "json", value: feed as unknown as JsonValue };
	}, ctx);
}
