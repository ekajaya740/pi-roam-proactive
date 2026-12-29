// The task kind on the server: Configure writes the fields a Reader sees, and Run refuses a task with no prompt or no
// session before anything is placed.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer, within } from "@earendil-works/pi-roam/v1/testing";
import { TaskKind } from "../contract.ts";
import { proactivePlugin } from "../plugin.ts";
import taskServer from "../server.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

let k: KindServer<typeof TaskKind>;
beforeEach(async () => {
	k = await kindServer({ name: proactivePlugin.name, root: ROOT, server: taskServer }, TaskKind, context);
});
afterEach(() => k.close());

it("configures the fields for a Participant (Write)", async () => {
	const ann = await k.person("Ann");
	const task = await k.thingIn(k.pi);
	await k.role(k.pi, task, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, task, async (ref, ctx) => {
		await ref.configure!({ prompt: "check the deploy", session: "s1", intervalMinutes: 15 }, ctx);
		await until(ref.prompt!, (value) => value === "check the deploy", within("the prompt", ctx));
		await until(ref.intervalMinutes!, (value) => value === 15, within("the interval", ctx));
	});
});

it("refuses Run with no prompt or no session", async () => {
	const ann = await k.person("Ann");
	const task = await k.thingIn(k.pi);
	await k.role(k.pi, task, { kind: "person", person: ann.person }, "participant");
	await k.holding(ann, k.pi, task, async (ref, ctx) => {
		await assert.rejects(ref.run!(ctx), /set a prompt first/);
		await ref.configure!({ prompt: "check the deploy" }, ctx);
		await until(ref.prompt!, (value) => value === "check the deploy", within("the prompt", ctx));
		await assert.rejects(ref.run!(ctx), /set a session first/);
	});
});

it("gives a Viewer the fields, not the actions", async () => {
	const ann = await k.person("Ann");
	const task = await k.thingIn(k.pi);
	await k.role(k.pi, task, { kind: "person", person: ann.person }, "viewer");
	await k.holding(ann, k.pi, task, async (ref) => {
		assert.equal(ref.configure, undefined);
		assert.equal(ref.run, undefined);
	});
});
