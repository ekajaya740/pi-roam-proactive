// The gate on a job's session: while the session's agents hold the Job thing of this session (the job whose `session`
// is this worker's session, living in its plane), a tool call whose action class is above the job's mandate `risk`
// parks for a person's yes. The gate raises a `ToolApproval` request from the call (its card shows under the call and
// in the Inbox) and sleeps; the settlement wakes it (a yes: the call runs; no, declined, expired or closed: blocked).
// Calls within the mandate pass with no question. The gate is given again when the job's risk, status or session
// changes, and a question the mandate no longer needs is withdrawn.
import {
	type Context,
	contribute,
	defineFacet,
	type JsonValue,
	obj,
	type RequestId,
	type SessionId,
	SessionRequestWrites,
	str,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import {
	chord,
	hook,
	RequestSettled,
	type RequestSettledValue,
	raiseAsAgents,
	ToolTask,
	WorkerRuntime,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import { againAll, againWhen, answered, defineTool, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { clampApprovalMinutes, judgeApprovalWait } from "./approval-wait.ts";
import { GateSink, JobKind, OutboxSink, PolicyKind, type Risk, ToolApproval } from "./contract.ts";
import { classOfCall, targetOf, withinMandate } from "./gate.ts";
import { proactivePlugin } from "./plugin.ts";

/** What the gate asked about in a call's task: the request, and the call's signature (tool and what it touches). */
type Asked = { readonly request: RequestId; readonly signature: string };

/** The memo of a call's task holding its `Asked`. */
const ASKED = proactivePlugin.id("asked");

/** Why the request is raised, as its card and the Inbox show it. */
const WHY = "The job wants an action beyond its mandate risk; it waits for a person's yes.";

/** The job as the gate sees it: its objective, its mandate's risk class and its approval wait. */
type GateJob = { readonly objective: string; readonly risk: Risk; readonly approvalMinutes: number };

export default defineFacet((host) => {
	contribute(host, proactivePlugin.id("gate"), (self) => {
		const session = self.registry(WorkerRuntime).value.session;
		// The plane's decider endpoint (its Policy's deciderUrl and deciderModel): read live by the wait judge.
		let endpoint: { url: string; model: string } | undefined;
		thingHarness(self, PolicyKind, (things) => {
			const last = things.at(-1);
			const read = last === undefined ? undefined : withTicks(last.ref, "read");
			if (read === undefined) {
				endpoint = undefined;
				return {};
			}
			const url = read.deciderUrl.value;
			const model = read.deciderModel.value;
			endpoint = url.trim() !== "" && model.trim() !== "" ? { url, model } : undefined;
			return {
				again: againAll(
					againWhen([read.deciderUrl], (value) => value),
					againWhen([read.deciderModel], (value) => value),
				),
			};
		});
		thingHarness(self, JobKind, (things) => {
			const readable = things.flatMap((held) => {
				const read = withTicks(held.ref, "read");
				return read === undefined ? [] : [read];
			});
			const job = readable.find((read) => read.session.value === session);
			if (job === undefined) return {};
			return {
				hooks: [
					gate(
						session,
						{
							objective: job.objective.value,
							risk: job.risk.value,
							approvalMinutes: job.approvalMinutes.value,
						},
						() => endpoint,
					),
				],
				tools: [draftTool(session)],
				again: againAll(
					againWhen([job.risk], (risk) => risk),
					againWhen([job.status], (status) => status),
					againWhen([job.session], (sessionValue) => sessionValue),
					againWhen([job.approvalMinutes], (minutes) => minutes),
				),
			};
		});
	});
});

/** The gate on session `session`'s tool calls under `job`'s mandate. */
function gate(session: SessionId, job: GateJob, judgeEndpoint: () => { url: string; model: string } | undefined) {
	return hook(ToolTask, {
		beforeTool: async (call, api, context) => {
			const args = (call.arguments ?? {}) as Record<string, unknown>;
			const action = classOfCall(call.name, args);
			if (withinMandate(action, job.risk)) {
				// Decided without an answer (the mandate changed while it waited): the question goes.
				const asked = await api.memo<Asked>(ASKED, context);
				if (asked !== undefined) {
					await withdraw(session, asked.request, context);
					await notifySettled(session, asked.request, "closed", context);
				}
				return undefined;
			}
			const target = targetOf(args);
			const signature = `${call.name}:${target}`;
			const asked = await api.memo<Asked>(ASKED, context);
			if (asked !== undefined && asked.signature !== signature) {
				return { block: "The tool call changed after a person was asked about it." };
			}
			const settled = asked === undefined ? undefined : await api.readSignal(RequestSettled, asked.request, context);
			if (settled?.kind === "value") {
				const outcome = approved(settled.value)
					? "approved"
					: settled.value.status === "resolved"
						? "denied"
						: settled.value.status;
				if (asked !== undefined) await notifySettled(session, asked.request, outcome, context);
				return approved(settled.value) ? undefined : { block: refusal(settled.value) };
			}
			if (settled?.kind === "expired" && asked !== undefined) {
				// The deadline this gate gave the request came first: the question goes, and the call is refused.
				await withdraw(session, asked.request, context);
				await notifySettled(session, asked.request, "expired", context);
				return { block: "Nobody approved this action in time." };
			}
			// The wait: the job's approvalMinutes, or the minutes a decision model judges when first asked.
			const waitMinutes =
				asked === undefined
					? (
							await judgeApprovalWait(
								{
									job: job.objective.slice(0, 200),
									tool: call.name.slice(0, 200),
									action,
									target: target.slice(0, 2000),
									fallbackMinutes: job.approvalMinutes,
								},
								judgeEndpoint() === undefined ? {} : { endpoint: judgeEndpoint() },
							)
						).minutes
					: clampApprovalMinutes(job.approvalMinutes);
			const gated = { conversationId: api.conversationId, callId: call.id, taskId: api.taskId };
			const input = {
				job: firstLine(job.objective, 120),
				tool: call.name.slice(0, 200),
				action,
				target: target.slice(0, 2000),
			};
			let receipt: Awaited<ReturnType<typeof raiseAsAgents>>;
			try {
				receipt = await raiseAsAgents(ToolApproval, { input, why: WHY }, withRequestInvocation(gated, context));
			} catch (error) {
				if (asked === undefined) throw error;
				return {
					sleep: { signals: [RequestSettled.key(asked.request)], until: Date.now() + waitMinutes * 60_000 },
				};
			}
			if (asked === undefined) await api.memo<Asked>(ASKED, { request: receipt.request, signature }, context);
			if (receipt.status !== "open" && receipt.status !== "resolved") {
				return { block: refusal({ status: receipt.status }) };
			}
			const deadline = Date.now() + waitMinutes * 60_000;
			await notifyRaised(
				session,
				receipt.request,
				call.name.slice(0, 200),
				action,
				target.slice(0, 2000),
				deadline,
				context,
			);
			return { sleep: { signals: [RequestSettled.key(receipt.request)], until: deadline } };
		},
	});
}

/** Whether a settlement says run it: resolved with a yes. */
function approved({ status, result }: RequestSettledValue): boolean {
	return status === "resolved" && isAllow(result);
}

/** Whether a resolved request's result is a yes (`{ allow: true }`). */
function isAllow(result: JsonValue | undefined): boolean {
	return typeof result === "object" && result !== null && "allow" in result && result.allow === true;
}

/** What the agent is told when its action won't run. */
function refusal({ status }: Pick<RequestSettledValue, "status">): string {
	if (status === "expired") return "Nobody approved this action in time.";
	if (status === "closed") return "The approval request was closed.";
	return "A person declined this action.";
}

/** Withdraws request `request` of `session`: no one is asked any more. One that can't be leaves it open. */
async function withdraw(session: SessionId, request: RequestId, context: Context): Promise<void> {
	try {
		await chord(async (ctx) => {
			await (await ctx.get(SessionRequestWrites, { session })).withdraw({ request }, ctx);
		}, context);
	} catch {
		// Only the question stays: the call is allowed by the mandate either way.
	}
}

function firstLine(text: string, max: number): string {
	const line = text.trim().split("\n")[0]?.trim() ?? "";
	return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** What a job session's agents get to put something in the outbox instead of doing it themselves. */
function draftTool(session: SessionId) {
	return defineTool({
		name: "draft",
		description:
			"Places a draft in the outbox for a person to release instead of doing it yourself — a message, a hold, a note, a change. " +
			"kind: one word (message, hold, note, ...); title: one line; content: the exact text to carry out. Answers `{ outbox }`, the draft's id.",
		parameters: obj({ kind: str({ max: 40 }), title: str({ max: 200 }), content: str({ max: 8000 }) }),
		structuredOutputSchema: obj({ outbox: str() }),
		execute: async ({ kind, title, content }, _api, context) =>
			answered(
				await chord(async (ctx) => {
					const sink = await ctx.get(OutboxSink, {});
					return await sink.put({ session, kind, title, content }, ctx);
				}, context),
			),
	});
}

/** Tells the server an approval request was raised (best effort: the gate works without it). */
async function notifyRaised(
	session: SessionId,
	request: RequestId,
	tool: string,
	action: Risk,
	target: string,
	expiresAt: number,
	context: Context,
): Promise<void> {
	try {
		await chord(async (ctx) => {
			const sink = await ctx.get(GateSink, {});
			await sink.raised({ session, request, tool, action, target, expiresAt }, ctx);
		}, context);
	} catch {
		// The approvals ledger link is a nicety; the parked call doesn't depend on it.
	}
}

/** Tells the server how an approval request settled (best effort). */
async function notifySettled(session: SessionId, request: RequestId, outcome: string, context: Context): Promise<void> {
	try {
		await chord(async (ctx) => {
			const sink = await ctx.get(GateSink, {});
			await sink.settled({ session, request, outcome }, ctx);
		}, context);
	} catch {
		// As above.
	}
}
