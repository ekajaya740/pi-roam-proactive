// The dispatch loop against the store with a fake runner and session opener: an accepted job gets a session and an
// objective and records its Run row; a running job follows the engine (done closes it, a pause fails it with the
// reason); an open failure fails the job and records the failed run; a missing engine leaves the job accepted.
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { type KindServer, kindServer } from "@earendil-works/pi-roam/v1/testing";
import { DEFAULT_JOB, JobKind } from "../contract.ts";
import { disabledCodingTools, dispatchOnce, folderOf, type SessionOpener } from "../dispatch.ts";
import { proactivePlugin } from "../plugin.ts";
import { persistentRunner, type Runner, RunnerUnavailable } from "../runner.ts";
import pluginServer from "../server.ts";
import { KernelStore } from "../store.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const T = Date.now();

async function withServer(fn: (k: KindServer<typeof JobKind>) => Promise<void>): Promise<void> {
	const k = await kindServer({ name: proactivePlugin.name, root: ROOT, server: pluginServer }, JobKind, context);
	try {
		await fn(k);
	} finally {
		await k.close();
	}
}

async function acceptJob(k: KindServer<typeof JobKind>, id: string, state: Partial<typeof DEFAULT_JOB>): Promise<void> {
	await k.host.root(async (ctx) => {
		const store = await ctx.get(KernelStore, {});
		await store.saveJob({ job: id, state: { ...DEFAULT_JOB, plane: k.pi, status: "accepted", ...state } }, ctx);
	}, context);
}

it("dispatches an accepted job: opens a session, opens the objective, records the run", async () => {
	await withServer(async (k) => {
		const job = await k.thingIn(k.pi, "Weekly report");
		await acceptJob(k, job, {
			objective: "Send the weekly report",
			roundBudget: 4,
			minuteBudget: 12,
			risk: "draft",
			optIn: true,
			verify: "test -f done",
			verifyCwd: "/tmp/work",
		});
		const opened: Parameters<Runner["open"]>[0][] = [];
		const runner: Runner = {
			async open(args) {
				opened.push(args);
				return { objective: "obj-1" };
			},
			async status() {
				return { status: "running", round: 1, pauseReason: "", lastError: "", startedAt: 1, deadlineAt: 2 };
			},
			async stop() {},
		};
		const sessions: string[] = [];
		const openSession: SessionOpener = async (_things, args) => {
			sessions.push(`${args.plane}:${args.name}`);
			return { workspace: "ws-1", session: "session-1" };
		};
		await dispatchOnce(k.host, context, runner, T + 1000, openSession);
		assert.deepEqual(sessions, [`${k.pi}:Run #1 — Send the weekly report`]);
		assert.deepEqual(opened, [
			{
				workspace: "ws-1",
				name: "Run #1",
				objective: "Send the weekly report",
				session: "session-1",
				maxRounds: 4,
				maxMinutes: 12,
				verify: "test -f done",
				cwd: "/tmp/work",
			},
		]);
		await k.host.root(async (ctx) => {
			const store = await ctx.get(KernelStore, {});
			const row = (await store.listJobs({}, ctx)).find((entry) => entry.job === job)!;
			assert.equal(row.state.status, "running");
			assert.equal(row.state.session, "session-1");
			const runs = await store.runs({}, ctx);
			assert.equal(runs.length, 1);
			assert.equal(runs[0]?.status, "running");
			assert.equal(runs[0]?.runner, "persistent");
			assert.equal(runs[0]?.objective, "obj-1");
			assert.equal(runs[0]?.session, "session-1");
			assert.equal(runs[0]?.attempt, 1);
			assert.equal(runs[0]?.startedAt, T + 1000);
			assert.equal(runs[0]?.job, job);
		}, context);
	});
});

it("closes a running job when the engine reports done, and fails it on a pause with the reason", async () => {
	await withServer(async (k) => {
		const doneJob = await k.thingIn(k.pi, "Done job");
		const failedJob = await k.thingIn(k.pi, "Failed job");
		await acceptJob(k, doneJob, { objective: "Done" });
		await acceptJob(k, failedJob, { objective: "Failed" });
		const objectiveByText = new Map<string, string>();
		const runner: Runner = {
			async open(args) {
				const id = `obj-${objectiveByText.size + 1}`;
				objectiveByText.set(args.objective, id);
				return { objective: id };
			},
			async status({ objective }) {
				const text = [...objectiveByText].find(([, id]) => id === objective)?.[0];
				if (text === "Done") {
					return { status: "done", round: 3, pauseReason: "", lastError: "", startedAt: 1, deadlineAt: 2 };
				}
				return {
					status: "paused",
					round: 2,
					pauseReason: "round-limit",
					lastError: "",
					startedAt: 1,
					deadlineAt: 2,
				};
			},
			async stop() {},
		};
		await dispatchOnce(k.host, context, runner, T + 1000, async () => ({ workspace: "ws-1", session: "session-1" }));
		await dispatchOnce(k.host, context, runner, T + 2000, async () => ({ workspace: "ws-1", session: "session-1" }));
		await k.host.root(async (ctx) => {
			const store = await ctx.get(KernelStore, {});
			const jobs = await store.listJobs({}, ctx);
			const states = new Map(jobs.map((row) => [row.job, row.state.status]));
			assert.equal(states.get(doneJob), "done");
			assert.equal(states.get(failedJob), "failed");
			const runs = await store.runs({}, ctx);
			assert.equal(runs.length, 2);
			const doneRun = runs.find((row) => row.job === doneJob)!;
			assert.equal(doneRun.status, "done");
			assert.equal(doneRun.endedAt, T + 2000);
			const failedRun = runs.find((row) => row.job === failedJob)!;
			assert.equal(failedRun.status, "failed");
			assert.equal(failedRun.error, "round-limit");
			const receipts = await store.receipts({}, ctx);
			assert.equal(receipts.length, 2);
			const doneReceipt = receipts.find((row) => row.job === doneJob)!;
			assert.equal(doneReceipt.outcome, "done");
			assert.equal(doneReceipt.verified, false);
			assert.equal(doneReceipt.at, T + 2000);
			const failedReceipt = receipts.find((row) => row.job === failedJob)!;
			assert.equal(failedReceipt.outcome, "round-limit");
			assert.equal(failedReceipt.error, "round-limit");
		}, context);
	});
});

it("fails a job and records the failed run when opening fails; leaves it accepted when the engine is away", async () => {
	await withServer(async (k) => {
		const job = await k.thingIn(k.pi, "Bad job");
		await acceptJob(k, job, { objective: "Bad" });
		const failing: Runner = {
			async open() {
				throw new Error("boom");
			},
			async status() {
				return { status: "running", round: 1, pauseReason: "", lastError: "", startedAt: 0, deadlineAt: 0 };
			},
			async stop() {},
		};
		await dispatchOnce(k.host, context, failing, T + 500, async () => ({ workspace: "ws-1", session: "session-1" }));
		await k.host.root(async (ctx) => {
			const store = await ctx.get(KernelStore, {});
			const row = (await store.listJobs({}, ctx)).find((entry) => entry.job === job)!;
			assert.equal(row.state.status, "failed");
			const runs = await store.runs({}, ctx);
			assert.equal(runs.length, 1);
			assert.equal(runs[0]?.status, "failed");
			assert.equal(runs[0]?.error, "boom");
		}, context);

		const job2 = await k.thingIn(k.pi, "Waiting job");
		await acceptJob(k, job2, { objective: "Waiting" });
		const away: Runner = {
			async open() {
				throw new RunnerUnavailable("not here");
			},
			async status() {
				throw new RunnerUnavailable("not here");
			},
			async stop() {},
		};
		await dispatchOnce(k.host, context, away, T + 600, async () => ({ workspace: "ws-2", session: "session-2" }));
		await k.host.root(async (ctx) => {
			const store = await ctx.get(KernelStore, {});
			const row = (await store.listJobs({}, ctx)).find((entry) => entry.job === job2)!;
			assert.equal(row.state.status, "accepted");
			assert.equal((await store.runs({}, ctx)).length, 1);
		}, context);
	});
});

it("the persistent runner reports RunnerUnavailable when the engine plugin is not loaded", async () => {
	await withServer(async (k) => {
		const runner = persistentRunner(k.host, context);
		await assert.rejects(
			runner.open({
				workspace: k.pi,
				name: "n",
				objective: "o",
				session: "s",
				maxRounds: 1,
				maxMinutes: 1,
				verify: "",
				cwd: "",
			}),
			RunnerUnavailable,
		);
	});
});

it("stops a job whose engine reports stopped, with a stopped receipt", async () => {
	await withServer(async (k) => {
		const job = await k.thingIn(k.pi, "Stopped job");
		await acceptJob(k, job, { objective: "Stop me" });
		const runner: Runner = {
			async open() {
				return { objective: "obj-s" };
			},
			async status() {
				return { status: "stopped", round: 1, pauseReason: "user", lastError: "", startedAt: 1, deadlineAt: 2 };
			},
			async stop() {},
		};
		await dispatchOnce(k.host, context, runner, T + 1000, async () => ({ workspace: "ws-1", session: "session-1" }));
		await dispatchOnce(k.host, context, runner, T + 2000, async () => ({ workspace: "ws-1", session: "session-1" }));
		await k.host.root(async (ctx) => {
			const store = await ctx.get(KernelStore, {});
			const row = (await store.listJobs({}, ctx)).find((entry) => entry.job === job)!;
			assert.equal(row.state.status, "stopped");
			const receipt = (await store.receipts({}, ctx)).find((entry) => entry.job === job)!;
			assert.equal(receipt.outcome, "stopped");
		}, context);
	});
});

it("computes the coding tools a job's mandate tools leave enabled", () => {
	assert.deepEqual(disabledCodingTools([]), []);
	assert.deepEqual(disabledCodingTools(["read", "write", "edit", "bash"]), []);
	assert.deepEqual(disabledCodingTools(["read"]), ["write", "edit", "bash"]);
	assert.deepEqual(disabledCodingTools(["read", "bash"]), ["write", "edit"]);
	assert.deepEqual(disabledCodingTools(["other"]), ["read", "write", "edit", "bash"]);
});

it("uses a folder path in the job's scope as the session folder and the default verify folder", async () => {
	assert.equal(folderOf("/tmp/work"), "/tmp/work");
	assert.equal(folderOf("~/notes"), "~/notes");
	assert.equal(folderOf("~"), "~");
	assert.equal(folderOf("the mail account"), undefined);
	assert.equal(folderOf(" main "), undefined);
	await withServer(async (k) => {
		const job = await k.thingIn(k.pi, "Scoped job");
		await acceptJob(k, job, { objective: "Work in a folder", scope: "/tmp/work", verify: "true", verifyCwd: "" });
		const sessions: { readonly plane: string; readonly name: string; readonly folder?: string }[] = [];
		const opened: Parameters<Runner["open"]>[0][] = [];
		const runner: Runner = {
			async open(args) {
				opened.push(args);
				return { objective: "obj-1" };
			},
			async status() {
				return { status: "running", round: 1, pauseReason: "", lastError: "", startedAt: 1, deadlineAt: 2 };
			},
			async stop() {},
		};
		await dispatchOnce(k.host, context, runner, T + 1000, async (_things, args) => {
			sessions.push(args);
			return { workspace: "ws-1", session: "session-1" };
		});
		assert.equal(sessions[0]?.folder, "/tmp/work");
		assert.equal(opened[0]?.cwd, "/tmp/work");
		assert.equal(opened[0]?.verify, "true");
	});
});
