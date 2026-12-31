// The triggers: a server timer that fires due timer triggers, and the webhook route that wakes a webhook trigger.
// Both only put an Event in the inbox (through `events.ts`); nothing is sent to a session and no model is called here.
// The webhook's bearer token is HMAC-SHA256 of the trigger's id under a per-Pi secret file (created 0600 on first
// serve), and the caller's request id is the event's dedupe key, so a retried delivery is placed once.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Context, type Ctx, contribute, type FacetHost, type PiRoamPrincipal } from "@earendil-works/pi-roam/v1";
import { Http, type HttpRequest, type HttpResponse, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import type { TriggerState } from "./contract.ts";
import { emitEvent } from "./events.ts";
import { proactivePlugin } from "./plugin.ts";
import { KernelStore } from "./store.ts";

/** How often the timer looks for due triggers, in milliseconds. */
export const TICK_MS = 30_000;

/** The minute, in milliseconds. */
const MINUTE_MS = 60_000;

/** The route's path (`/x/ekajaya.proactive/hook`). */
export const HOOK_PATH = proactivePlugin.route("hook");

/** The trigger timer: no state of its own; it starts the timer when served. */
export const TriggerTimer = proactivePlugin.local("trigger-timer", { version: 1, params: {}, members: {} });

/** One timer that is due: the trigger, the plane its event belongs to, and the slot's dedupe key and payload. */
export type TimerDue = {
	readonly trigger: string;
	readonly plane: string;
	readonly dedupe: string;
	readonly payload: string;
};

/**
 * Which timer triggers are due at `now`: enabled, on a timer, with an interval, and either never fired (due at once)
 * or `everyMinutes` past `lastFiredAt`. The dedupe key is the slot's due time, so a retried tick places one slot once.
 */
export function dueTimerEvents(
	rows: readonly { readonly trigger: string; readonly state: TriggerState }[],
	now: number,
): TimerDue[] {
	const due: TimerDue[] = [];
	for (const { trigger, state } of rows) {
		if (!state.enabled || state.source !== "timer" || state.everyMinutes <= 0) continue;
		const at = state.lastFiredAt === 0 ? now : state.lastFiredAt + state.everyMinutes * MINUTE_MS;
		if (now < at) continue;
		due.push({ trigger, plane: state.plane, dedupe: `timer:${at}`, payload: "{}" });
	}
	return due;
}

/** Starts the timer; stops with the facet. */
export function serveTriggerTimer(host: FacetHost<PiRoamPrincipal>): void {
	host.serve(TriggerTimer, (_params, self) => {
		const runtime = self.registry(ServerRuntime);
		let running = false;
		self.open(
			async (context) => {
				const tick = () => {
					if (running) return;
					running = true;
					void fireDue(runtime.value.host, context)
						.catch((error: unknown) => console.error("ekajaya.proactive: trigger tick failed", error))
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

/** Fires every timer trigger due now; one failure is reported and the rest still fire. */
async function fireDue(host: ServerRuntime["host"], ctx: Context): Promise<void> {
	const now = Date.now();
	await host.root(async (root) => {
		const store = await root.get(KernelStore, {});
		const rows = await store.listTriggers({}, root);
		for (const due of dueTimerEvents(rows, now)) {
			try {
				await emitEvent(
					store,
					{
						plane: due.plane,
						trigger: due.trigger,
						source: "timer",
						dedupe: due.dedupe,
						payload: due.payload,
						now,
					},
					root,
				);
				await store.noteTriggerFired({ trigger: due.trigger, at: now }, root);
			} catch (error) {
				console.error(`ekajaya.proactive: trigger ${due.trigger} did not fire`, error);
			}
		}
	}, ctx);
}

/** The Pi's webhook secret, created on first use (0600, in the data directory). */
export function webhookSecret(dataDir: string): Buffer {
	const file = join(dataDir, "ekajaya.proactive.secret");
	if (existsSync(file)) return Buffer.from(readFileSync(file, "utf8").trim(), "hex");
	const secret = randomBytes(32);
	writeFileSync(file, secret.toString("hex"), { mode: 0o600 });
	return secret;
}

/** A trigger's webhook token: HMAC-SHA256 of the trigger's id under the Pi's secret. */
export function webhookToken(secret: Buffer, trigger: string): string {
	return createHmac("sha256", secret).update(trigger).digest("hex");
}

/** Serves `POST /x/ekajaya.proactive/hook`; the secret and runtime are read once per server. */
export function serveHook(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, proactivePlugin.id("hook"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const secret = webhookSecret(runtime.value.dataDir);
		self.contribute(Http, {
			routes: {
				[`POST ${HOOK_PATH}`]: {
					crossSite: true,
					handler: (request, ctx) => hook(request, ctx, runtime.value, secret),
				},
			},
		});
	});
}

/**
 * Answers `POST /x/ekajaya.proactive/hook` with `{ trigger, requestId, payload? }` and `Authorization: Bearer <token>`.
 * 400 for a bad body or a trigger that isn't a webhook; 403 for a bad token; 404 for no such trigger; 409 for a
 * disabled trigger; 200 with `{ queued, requestId, event?, reason? }` otherwise.
 */
async function hook(request: HttpRequest, ctx: Ctx, runtime: ServerRuntime, secret: Buffer): Promise<HttpResponse> {
	const body = await request.json();
	if (typeof body !== "object" || body === null || Array.isArray(body)) return { kind: "error", status: 400 };
	const { trigger, requestId, payload } = body as { trigger?: unknown; requestId?: unknown; payload?: unknown };
	if (typeof trigger !== "string" || trigger === "" || typeof requestId !== "string" || requestId === "") {
		return { kind: "error", status: 400 };
	}
	const given = request.headers.get("authorization")?.replace(/^Bearer /i, "") ?? "";
	const want = webhookToken(secret, trigger);
	if (given.length !== want.length || !timingSafeEqual(Buffer.from(given), Buffer.from(want))) {
		return { kind: "error", status: 403 };
	}
	const now = Date.now();
	// A payload is kept as text: a string as it is, anything else as its JSON, and nothing as "{}" (a doorbell).
	const text = typeof payload === "string" ? payload : JSON.stringify(payload ?? {});
	return runtime.host.root(async (root): Promise<HttpResponse> => {
		const store = await root.get(KernelStore, {});
		const row = (await store.listTriggers({}, root)).find((candidate) => candidate.trigger === trigger);
		if (row === undefined) return { kind: "error", status: 404 };
		if (row.state.source !== "webhook") return { kind: "error", status: 400 };
		if (!row.state.enabled) return { kind: "error", status: 409 };
		const result = await emitEvent(
			store,
			{
				plane: row.state.plane,
				trigger,
				source: "webhook",
				dedupe: `hook:${requestId}`,
				payload: text,
				now,
			},
			root,
		);
		if (result.kind === "queued") {
			return { kind: "json", value: { queued: true, requestId, event: result.event } };
		}
		return { kind: "json", value: { queued: false, requestId, reason: result.reason } };
	}, ctx);
}
