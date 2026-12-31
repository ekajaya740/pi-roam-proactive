// The inbox intake: the deterministic prefilter (empty, too large), event ids from plane + trigger + dedupe key, the
// timer's due slots, emitEvent's dedupe in the store, and the webhook's HMAC token.
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { kindServer } from "@earendil-works/pi-roam/v1/testing";
import { DEFAULT_TRIGGER, TriggerKind } from "../contract.ts";
import { emitEvent, eventIdFor, MAX_EVENT_BYTES, prefilter } from "../events.ts";
import { proactivePlugin } from "../plugin.ts";
import pluginServer from "../server.ts";
import { KernelStore } from "../store.ts";
import { dueTimerEvents, TICK_MS, webhookToken } from "../triggers.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

it("prefilter drops an empty payload and one past the size limit, and lets the rest through", () => {
	assert.deepEqual(prefilter(""), { ok: false, reason: "empty" });
	assert.deepEqual(prefilter("  \n"), { ok: false, reason: "empty" });
	assert.deepEqual(prefilter("x".repeat(MAX_EVENT_BYTES + 1)), { ok: false, reason: "too-large" });
	assert.deepEqual(prefilter("{}"), { ok: true });
	assert.deepEqual(prefilter("x".repeat(MAX_EVENT_BYTES)), { ok: true });
});

it("makes the event id from plane, trigger and dedupe key, so one dedupe key is one id", () => {
	assert.equal(eventIdFor("p", "t", "k"), eventIdFor("p", "t", "k"));
	assert.notEqual(eventIdFor("p", "t", "k"), eventIdFor("p", "t", "k2"));
	assert.notEqual(eventIdFor("p", "t1", "k"), eventIdFor("p", "t2", "k"));
	assert.notEqual(eventIdFor("p1", "t", "k"), eventIdFor("p2", "t", "k"));
});

it("lists the timer triggers due now: enabled timers with an interval, never fired at once, then every interval", () => {
	const state = (over: Partial<typeof DEFAULT_TRIGGER>) => ({ ...DEFAULT_TRIGGER, ...over });
	const rows = [
		{ trigger: "never", state: state({ enabled: true, plane: "p", everyMinutes: 10 }) },
		{ trigger: "due", state: state({ enabled: true, plane: "p", everyMinutes: 10, lastFiredAt: 1_000 }) },
		{
			trigger: "early",
			state: state({ enabled: true, plane: "p", everyMinutes: 10, lastFiredAt: 1_000 + 5 * 60_000 }),
		},
		{ trigger: "off", state: state({ enabled: false, plane: "p", everyMinutes: 10 }) },
		{ trigger: "hook", state: state({ enabled: true, source: "webhook", plane: "p", everyMinutes: 10 }) },
		{ trigger: "manual", state: state({ enabled: true, plane: "p", everyMinutes: 0 }) },
	];
	const now = 1_000 + 10 * 60_000;
	const due = dueTimerEvents(rows, now);
	assert.deepEqual(
		due.map((entry) => entry.trigger),
		["never", "due"],
	);
	assert.deepEqual(due[0], { trigger: "never", plane: "p", dedupe: `timer:${now}`, payload: "{}" });
	assert.deepEqual(due[1], { trigger: "due", plane: "p", dedupe: `timer:${1_000 + 10 * 60_000}`, payload: "{}" });
	assert.equal(TICK_MS, 30_000);
});

it("queues an event once per dedupe key, and drops a duplicate, an empty payload and one too large", async () => {
	const k = await kindServer({ name: proactivePlugin.name, root: ROOT, server: pluginServer }, TriggerKind, context);
	try {
		const trigger = await k.thingIn(k.pi, "Hook");
		await k.host.root(async (ctx) => {
			const store = await ctx.get(KernelStore, {});
			const args = {
				plane: k.pi,
				trigger,
				source: "webhook" as const,
				dedupe: "hook:r1",
				payload: '{"url":"https://example.com"}',
				now: 50,
			};
			const first = await emitEvent(store, args, ctx);
			assert.equal(first.kind, "queued");
			const second = await emitEvent(store, args, ctx);
			assert.deepEqual(second, { kind: "dropped", reason: "duplicate" });
			const empty = await emitEvent(store, { ...args, dedupe: "hook:r2", payload: " " }, ctx);
			assert.deepEqual(empty, { kind: "dropped", reason: "empty" });
			const big = await emitEvent(
				store,
				{ ...args, dedupe: "hook:r3", payload: "x".repeat(MAX_EVENT_BYTES + 1) },
				ctx,
			);
			assert.deepEqual(big, { kind: "dropped", reason: "too-large" });

			const events = await store.events({}, ctx);
			assert.equal(events.length, 1);
			assert.equal(events[0]?.event, eventIdFor(k.pi, trigger, "hook:r1"));
			assert.equal(events[0]?.trigger, trigger);
			assert.equal(events[0]?.plane, k.pi);
			assert.equal(events[0]?.source, "webhook");
			assert.equal(events[0]?.dedupe, "hook:r1");
			assert.equal(events[0]?.payload, '{"url":"https://example.com"}');
			assert.equal(events[0]?.receivedAt, 50);
		}, context);
	} finally {
		await k.close();
	}
});

it("names a trigger's webhook token by HMAC-SHA256 of its id", () => {
	const secret = Buffer.from("00112233445566778899aabbccddeeff", "hex");
	const token = webhookToken(secret, "t1");
	assert.match(token, /^[0-9a-f]{64}$/);
	assert.equal(token, webhookToken(secret, "t1"));
	assert.notEqual(token, webhookToken(secret, "t2"));
});
