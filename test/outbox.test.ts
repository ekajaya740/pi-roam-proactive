// The outbox: a job session's sink places a Draft thing in the plane (job, run, kind, title, content, pending); a
// person discards a pending draft and then it can't be released; a session with no running job is refused.
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type IdOf, until } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { DEFAULT_JOB, DraftKind, OutboxSink } from "../contract.ts";
import { proactivePlugin } from "../plugin.ts";
import pluginServer from "../server.ts";
import { KernelStore } from "../store.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
type DraftId = IdOf<typeof DraftKind>;

async function withServer(fn: (k: KindServer<typeof DraftKind>) => Promise<void>): Promise<void> {
	const k = await kindServer({ name: proactivePlugin.name, root: ROOT, server: pluginServer }, DraftKind, context);
	try {
		await fn(k);
	} finally {
		await k.close();
	}
}

it("places a draft from a running job's session and a person discards it", async () => {
	await withServer(async (k) => {
		const ann = await k.person("Ann");
		await k.host.root(async (ctx) => {
			const store = await ctx.get(KernelStore, {});
			await store.saveJob(
				{
					job: "job-1",
					state: {
						...DEFAULT_JOB,
						plane: k.pi,
						objective: "Write a note",
						status: "running",
						session: "session-1",
					},
				},
				ctx,
			);
		}, context);
		const draft = await k.host.root(async (ctx) => {
			const sink = await ctx.get(OutboxSink, {});
			const placed = await sink.put(
				{ session: "session-1", kind: "note", title: "A note for Ann", content: "Hello world" },
				ctx,
			);
			return placed.outbox as DraftId;
		}, context);
		await k.host.root(async (ctx) => {
			const store = await ctx.get(KernelStore, {});
			const drafts = await store.listDrafts({}, ctx);
			assert.equal(drafts.length, 1);
			const state = drafts[0]!.state;
			assert.equal(drafts[0]!.draft, draft);
			assert.equal(state.job, "job-1");
			assert.equal(state.plane, k.pi);
			assert.equal(state.kind, "note");
			assert.equal(state.title, "A note for Ann");
			assert.equal(state.content, "Hello world");
			assert.equal(state.status, "pending");
			assert.ok(state.createdAt > 0);
		}, context);
		await k.role(k.pi, draft, { kind: "person", person: ann.person }, "editor");
		await k.holding(ann, k.pi, draft, async (ref, ctx) => {
			await until(ref.status!, (value) => value === "pending", within("pending", ctx));
			await until(ref.kind!, (value) => value === "note", within("kind", ctx));
			await until(ref.content!, (value) => value === "Hello world", within("content", ctx));
			await ref.discardDraft!(ctx);
			await until(ref.status!, (value) => value === "discarded", within("discarded", ctx));
			await until(ref.decidedAt!, (value) => value > 0, within("decided at", ctx));
			await assert.rejects(ref.releaseDraft!(ctx), /only a pending draft can be released/);
		});
	});
});

it("refuses a draft from a session with no running job", async () => {
	await withServer(async (k) => {
		await k.host.root(async (ctx) => {
			const sink = await ctx.get(OutboxSink, {});
			await assert.rejects(
				sink.put({ session: "nope", kind: "note", title: "x", content: "y" }, ctx),
				/no running job/,
			);
		}, context);
	});
});
