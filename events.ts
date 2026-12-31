// The inbox's intake: a trigger's event becomes one row of `events`, deduped by its id (a hash of plane, trigger and
// dedupe key) and passed through the deterministic prefilter first — no model call, no cost. An empty payload or one
// past `MAX_EVENT_BYTES` is dropped; a repeated dedupe key (a retried tick or webhook) is dropped as a duplicate.
import { createHash } from "node:crypto";
import type { Context, Reference } from "@earendil-works/pi-roam/v1";
import type { EventRow, KernelStore } from "./store.ts";

/** The largest event payload kept, in UTF-8 bytes (64 KiB): past it the event is dropped. */
export const MAX_EVENT_BYTES = 64 * 1024;

/** The deterministic verdict of the prefilter on one payload. */
export type PrefilterResult = { readonly ok: true } | { readonly ok: false; readonly reason: "empty" | "too-large" };

/** The prefilter: no model, no cost — drop an empty payload and one past `MAX_EVENT_BYTES`. */
export function prefilter(payload: string): PrefilterResult {
	if (payload.trim() === "") return { ok: false, reason: "empty" };
	if (Buffer.byteLength(payload, "utf8") > MAX_EVENT_BYTES) return { ok: false, reason: "too-large" };
	return { ok: true };
}

/** The event's id: a hash of its plane, trigger and dedupe key, so the same dedupe key makes the same id. */
export function eventIdFor(plane: string, trigger: string, dedupe: string): string {
	return createHash("sha256").update(`${plane}\n${trigger}\n${dedupe}`).digest("hex");
}

/** What a trigger hands the inbox. */
export type EmitArgs = {
	readonly plane: string;
	readonly trigger: string;
	readonly source: "timer" | "webhook";
	/** The idempotency key: a timer's slot time, or a webhook caller's request id. */
	readonly dedupe: string;
	readonly payload: string;
	readonly now: number;
};

/** What became of an event: queued with its id, or dropped with why. */
export type EmitResult =
	| { readonly kind: "queued"; readonly event: string }
	| { readonly kind: "dropped"; readonly reason: "duplicate" | "empty" | "too-large" };

/** Runs the prefilter, then adds the event to the inbox unless its id is there already. */
export async function emitEvent(
	store: Reference<typeof KernelStore>,
	args: EmitArgs,
	ctx: Context,
): Promise<EmitResult> {
	const checked = prefilter(args.payload);
	if (!checked.ok) return { kind: "dropped", reason: checked.reason };
	const event: EventRow = {
		event: eventIdFor(args.plane, args.trigger, args.dedupe),
		plane: args.plane,
		trigger: args.trigger,
		source: args.source,
		dedupe: args.dedupe,
		payload: args.payload,
		receivedAt: args.now,
	};
	const added = await store.addEvent(event, ctx);
	return added ? { kind: "queued", event: event.event } : { kind: "dropped", reason: "duplicate" };
}
