// The webhook: `POST /x/ekajaya.proactive/hook` with `{ task, requestId }` and `Authorization: Bearer <token>`.
// The token is HMAC-SHA256 of the task's id under a per-Pi secret file (created 0600 on first serve), so a task's
// token is stable and never stored in the Pi's data model. `requestId` is the caller's own: a retried delivery places
// the input once.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Ctx, contribute, type FacetHost, type PiRoamPrincipal, type SessionId } from "@earendil-works/pi-roam/v1";
import { Http, type HttpRequest, type HttpResponse, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { proactivePlugin } from "./plugin.ts";
import { TasksStore } from "./store.ts";

/** The route's path (`/x/ekajaya.proactive/hook`). */
export const HOOK_PATH = proactivePlugin.route("hook");

const RUNS_A_DAY = 48;

/** The Pi's webhook secret, created on first use (0600, in the data directory). */
export function webhookSecret(dataDir: string): Buffer {
	const file = join(dataDir, "ekajaya.proactive.secret");
	if (existsSync(file)) return Buffer.from(readFileSync(file, "utf8").trim(), "hex");
	const secret = randomBytes(32);
	writeFileSync(file, secret.toString("hex"), { mode: 0o600 });
	return secret;
}

/** A task's webhook token. */
export function webhookToken(secret: Buffer, task: string): string {
	return createHmac("sha256", secret).update(task).digest("hex");
}

/** Serves the route; the secret and runtime are read once per server. */
export function serveWebhook(host: FacetHost<PiRoamPrincipal>): void {
	contribute(host, proactivePlugin.id("webhook"), (self) => {
		const runtime = self.registry(ServerRuntime);
		const secret = webhookSecret(runtime.value.dataDir);
		self.contribute(Http, {
			routes: {
				[`POST ${HOOK_PATH}`]: {
					crossSite: true,
					handler: (request, ctx) => triggered(request, ctx, runtime.value, secret),
				},
			},
		});
	});
}

/** Answers `request`: 400 for a bad body, 403 for a bad token, 404 for no such task, 429 past the cap. */
async function triggered(
	request: HttpRequest,
	ctx: Ctx,
	runtime: ServerRuntime,
	secret: Buffer,
): Promise<HttpResponse> {
	const body = await request.json();
	if (typeof body !== "object" || body === null || Array.isArray(body)) return { kind: "error", status: 400 };
	const { task, requestId } = body as { task?: unknown; requestId?: unknown };
	if (typeof task !== "string" || typeof requestId !== "string" || requestId === "") {
		return { kind: "error", status: 400 };
	}
	const given = request.headers.get("authorization")?.replace(/^Bearer /i, "") ?? "";
	const want = webhookToken(secret, task);
	if (given.length !== want.length || !timingSafeEqual(Buffer.from(given), Buffer.from(want))) {
		return { kind: "error", status: 403 };
	}
	const now = Date.now();
	const day = new Date(now).toISOString().slice(0, 10);
	return runtime.host.root(async (root): Promise<HttpResponse> => {
		const store = await root.get(TasksStore, {});
		const row = (await store.rows({}, root)).find((candidate) => candidate.task === task);
		if (row === undefined) return { kind: "error", status: 404 };
		if (row.day === day && row.runsToday >= RUNS_A_DAY) return { kind: "error", status: 429 };
		if (row.session === "" || row.prompt === "") return { kind: "error", status: 400 };
		await (await root.get(SessionControl, { session: row.session as unknown as SessionId })).send(
			{
				text: row.prompt,
				author: { kind: "plugin", plugin: proactivePlugin.name, name: "Proactive" },
				requestId: `hook:${task}:${requestId}`,
				whenBusy: "followUp",
			},
			root,
		);
		if (await store.claim({ request: `hook:${task}:${requestId}`, task, at: now }, root)) {
			await store.ran({ task, at: now, day }, root);
		}
		return { kind: "json", value: { sent: true, requestId } };
	}, ctx);
}
