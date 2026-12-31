// The task kind on the server: its fields as thing values, Configure writing them (and the scheduler's row), Run
// placing one input now, and the scheduler's timer (`scheduler.ts`). Interval scheduling reads the store, never the
// things layer: one row per task, mirrored here on make, Configure and delete.
import { defineFacet, invalid, type SessionId, until } from "@earendil-works/pi-roam/v1";
import { ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { serveBoard } from "./board.ts";
import { TaskKind } from "./contract.ts";
import { proactivePlugin } from "./plugin.ts";
import { serveScheduler } from "./scheduler.ts";
import { Interval, Prompt, Session } from "./state.ts";
import { serveStore, TasksStore } from "./store.ts";
import { serveWebhook } from "./webhook.ts";

export default defineFacet((host) => {
	serveStore(host);
	serveBoard(host);
	serveWebhook(host);
	serveScheduler(host);
	thingServer(host, TaskKind, {
		values: [Prompt, Session, Interval],
		making: async ({ thing }, ctx) => {
			await (await ctx.get(TasksStore, {})).upsert(
				{ task: thing, prompt: "", session: "", intervalMinutes: 0 },
				ctx,
			);
		},
		made: async () => {},
		deleted: async (thing, ctx) => {
			await (await ctx.get(TasksStore, {})).remove({ task: thing }, ctx);
		},
		implement: ({ thing, self }) => {
			const runtime = self.registry(ServerRuntime);
			const store = self.get(TasksStore, {});
			const prompt = Prompt.at(self, thing);
			const session = Session.at(self, thing);
			const interval = Interval.at(self, thing);
			return {
				prompt: () => prompt.value,
				session: () => session.value,
				intervalMinutes: () => interval.value,
				configure: async ({ prompt: nextPrompt, session: nextSession, intervalMinutes }, ctx) => {
					const now = {
						prompt: await until(prompt.value, () => true, ctx),
						session: await until(session.value, () => true, ctx),
						intervalMinutes: await until(interval.value, () => true, ctx),
					};
					if (nextPrompt !== undefined) await prompt.update(() => nextPrompt, ctx);
					if (nextSession !== undefined) await session.update(() => nextSession, ctx);
					if (intervalMinutes !== undefined) await interval.update(() => intervalMinutes, ctx);
					const fields = {
						prompt: nextPrompt ?? now.prompt,
						session: nextSession ?? now.session,
						intervalMinutes: intervalMinutes ?? now.intervalMinutes,
					};
					await store.upsert({ task: thing, ...fields }, ctx);
					return null;
				},
				run: (ctx) =>
					runtime.value.host.root(async (root) => {
						const text = await until(prompt.value, () => true, root);
						const target = await until(session.value, () => true, root);
						if (text === "") throw invalid("args", "set a prompt first");
						if (target === "") throw invalid("args", "set a session first");
						await (await root.get(SessionControl, { session: target as unknown as SessionId })).send(
							{
								text,
								author: { kind: "plugin", plugin: proactivePlugin.name, name: "Proactive" },
								requestId: `${thing}:${Date.now()}`,
								whenBusy: "followUp",
							},
							root,
						);
						return null;
					}, ctx),
			};
		},
	});
});
