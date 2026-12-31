// The plugin on the page: the plane workspace kind ("Proactive agent") with its overview (jobs and triggers); and the
// Policy, Job and Trigger pages, each with its fields and its actions for those who may edit.
import { Button, ButtonLink, Stack, Text } from "@earendil-works/elanor-react";
import type { ThingListRow } from "@earendil-works/pi-roam/v1";
import { defineFacet, type IdOf, type ThingId, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	BoltIcon,
	DescriptionIcon,
	ErrorLine,
	PolicyIcon,
	requestForm,
	SmartToyIcon,
	TaskAltIcon,
	type ThingViewProps,
	thingPage,
	useAction,
	useLinks,
	useMessages,
	useThing,
	useThings,
	type WorkspaceViewProps,
	workspacePage,
} from "@earendil-works/pi-roam/v1/web";
import { useEffect, useState } from "react";
import {
	DraftKind,
	DraftView,
	type JobHistory,
	JobKind,
	JobView,
	Plane,
	PlaneView,
	PolicyKind,
	PolicyView,
	ToolApproval,
	TriggerKind,
	TriggerView,
} from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	workspacePage(self, Plane, {
		title: messages.message("planeTitle"),
		icon: SmartToyIcon,
		views: [{ id: PlaneView, title: messages.message("planeView"), area: "main", component: PlaneScreen, read: [] }],
	});
	thingPage(self, PolicyKind, {
		title: messages.message("policyTitle"),
		icon: PolicyIcon,
		views: [
			{
				id: PolicyView,
				title: messages.message("policyView"),
				area: "main",
				component: PolicyScreen,
				read: [
					"goals",
					"mode",
					"dailyJobs",
					"dailyResearch",
					"tokensPerJob",
					"dailyCents",
					"throttlePercent",
					"approvalMinutes",
					"deciderUrl",
					"deciderModel",
				],
			},
		],
	});
	thingPage(self, JobKind, {
		title: messages.message("jobTitle"),
		icon: TaskAltIcon,
		views: [
			{
				id: JobView,
				title: messages.message("jobView"),
				area: "main",
				component: JobScreen,
				read: [
					"plane",
					"objective",
					"checks",
					"verify",
					"verifyCwd",
					"status",
					"optIn",
					"scope",
					"tools",
					"risk",
					"tokenBudget",
					"minuteBudget",
					"roundBudget",
					"approvalMinutes",
					"research",
				],
			},
		],
	});
	thingPage(self, TriggerKind, {
		title: messages.message("triggerTitle"),
		icon: BoltIcon,
		views: [
			{
				id: TriggerView,
				title: messages.message("triggerView"),
				area: "main",
				component: TriggerScreen,
				read: ["source", "brief", "everyMinutes", "enabled"],
			},
		],
	});
	thingPage(self, DraftKind, {
		title: messages.message("draftTitle"),
		icon: DescriptionIcon,
		views: [
			{
				id: DraftView,
				title: messages.message("draftView"),
				area: "main",
				component: DraftScreen,
				read: ["job", "plane", "run", "kind", "title", "content", "status", "createdAt", "decidedAt", "decidedBy"],
			},
		],
	});
	requestForm(self, ToolApproval);
	self.contribute(Translations, messages.translations);
});

/** A plane's policy: its goals, mode and budget; Save for an editor. */
function PolicyScreen({
	held,
}: ThingViewProps<
	typeof PolicyKind,
	[
		"goals",
		"mode",
		"dailyJobs",
		"dailyResearch",
		"tokensPerJob",
		"dailyCents",
		"throttlePercent",
		"approvalMinutes",
		"deciderUrl",
		"deciderModel",
	]
>) {
	const {
		goals,
		mode,
		dailyJobs,
		dailyResearch,
		tokensPerJob,
		dailyCents,
		throttlePercent,
		approvalMinutes,
		deciderUrl,
		deciderModel,
	} = held.data;
	const write = held.can.write;
	const action = useAction(held);
	const { t } = useMessages(messages);
	const [nextGoals, setNextGoals] = useState(goals);
	const [nextMode, setNextMode] = useState(mode);
	const [nextDailyJobs, setNextDailyJobs] = useState(String(dailyJobs));
	const [nextDailyResearch, setNextDailyResearch] = useState(String(dailyResearch));
	const [nextTokensPerJob, setNextTokensPerJob] = useState(String(tokensPerJob));
	const [nextDailyCents, setNextDailyCents] = useState(String(dailyCents));
	const [nextThrottlePercent, setNextThrottlePercent] = useState(String(throttlePercent));
	const [nextApprovalMinutes, setNextApprovalMinutes] = useState(String(approvalMinutes));
	const [nextDeciderUrl, setNextDeciderUrl] = useState(deciderUrl);
	const [nextDeciderModel, setNextDeciderModel] = useState(deciderModel);
	return (
		<Stack gap="small">
			<label>
				<Text>{t("goals")}</Text>
				<input
					data-policy-goals
					value={nextGoals}
					disabled={write === undefined}
					onChange={(event) => setNextGoals(event.target.value)}
				/>
			</label>
			<label>
				<Text>{t("mode")}</Text>
				<select
					data-policy-mode
					value={nextMode}
					disabled={write === undefined}
					onChange={(event) => setNextMode(event.target.value as "observe" | "auto")}
				>
					<option value="observe">observe</option>
					<option value="auto">auto</option>
				</select>
			</label>
			<label>
				<Text>{t("dailyJobs")}</Text>
				<input
					data-policy-daily-jobs
					type="number"
					min={0}
					value={nextDailyJobs}
					disabled={write === undefined}
					onChange={(event) => setNextDailyJobs(event.target.value)}
				/>
			</label>
			<label>
				<Text>{t("dailyResearch")}</Text>
				<input
					data-policy-daily-research
					type="number"
					min={0}
					value={nextDailyResearch}
					disabled={write === undefined}
					onChange={(event) => setNextDailyResearch(event.target.value)}
				/>
			</label>
			<label>
				<Text>{t("tokensPerJob")}</Text>
				<input
					data-policy-tokens-per-job
					type="number"
					min={0}
					value={nextTokensPerJob}
					disabled={write === undefined}
					onChange={(event) => setNextTokensPerJob(event.target.value)}
				/>
			</label>
			<label>
				<Text>{t("dailyCents")}</Text>
				<input
					data-policy-daily-cents
					type="number"
					min={0}
					value={nextDailyCents}
					disabled={write === undefined}
					onChange={(event) => setNextDailyCents(event.target.value)}
				/>
			</label>
			<label>
				<Text>{t("throttlePercent")}</Text>
				<input
					data-policy-throttle-percent
					type="number"
					min={0}
					max={100}
					value={nextThrottlePercent}
					disabled={write === undefined}
					onChange={(event) => setNextThrottlePercent(event.target.value)}
				/>
			</label>
			<label>
				<Text>{t("approvalMinutes")}</Text>
				<input
					data-policy-approval-minutes
					type="number"
					min={1}
					value={nextApprovalMinutes}
					disabled={write === undefined}
					onChange={(event) => setNextApprovalMinutes(event.target.value)}
				/>
			</label>
			<label>
				<Text>{t("deciderUrl")}</Text>
				<input
					data-policy-decider-url
					value={nextDeciderUrl}
					disabled={write === undefined}
					onChange={(event) => setNextDeciderUrl(event.target.value)}
				/>
			</label>
			<label>
				<Text>{t("deciderModel")}</Text>
				<input
					data-policy-decider-model
					value={nextDeciderModel}
					disabled={write === undefined}
					onChange={(event) => setNextDeciderModel(event.target.value)}
				/>
			</label>
			{write !== undefined && (
				<Button
					data-policy-save
					pending={action.pending}
					onClick={() =>
						action.run((ctx) =>
							write.configure(
								{
									goals: nextGoals,
									mode: nextMode,
									dailyJobs: Number(nextDailyJobs) || 0,
									dailyResearch: Number(nextDailyResearch) || 0,
									tokensPerJob: Number(nextTokensPerJob) || 0,
									dailyCents: Number(nextDailyCents) || 0,
									throttlePercent: Number(nextThrottlePercent) || 0,
									approvalMinutes: Number(nextApprovalMinutes) || 15,
									deciderUrl: nextDeciderUrl,
									deciderModel: nextDeciderModel,
								},
								ctx,
							),
						)
					}
				>
					{t("save")}
				</Button>
			)}
			<ErrorLine text={action.error} />
		</Stack>
	);
}

/** A job: its objective, checks, mandate and status; Save, and Accept and Reject while it is a draft. */
function JobScreen({
	held,
}: ThingViewProps<
	typeof JobKind,
	[
		"plane",
		"objective",
		"checks",
		"verify",
		"verifyCwd",
		"status",
		"optIn",
		"scope",
		"tools",
		"risk",
		"tokenBudget",
		"minuteBudget",
		"roundBudget",
		"approvalMinutes",
		"research",
	]
>) {
	const {
		plane,
		objective,
		checks,
		verify,
		verifyCwd,
		status,
		optIn,
		scope,
		tools,
		risk,
		tokenBudget,
		minuteBudget,
		roundBudget,
		approvalMinutes,
		research,
	} = held.data;
	const write = held.can.write;
	const action = useAction(held);
	const links = useLinks();
	const read = held.can.read;
	const { t } = useMessages(messages);
	const [history, setHistory] = useState<JobHistory | undefined>(undefined);
	const loadHistory = () => {
		if (read === undefined) return;
		void action
			.overlap((ctx) => read.history({}, ctx))
			.then((result) => {
				if (result.kind === "done") setHistory(result.value);
			});
	};
	// Loaded when the page opens (and by Refresh); the job's state changing reloads it too.
	// biome-ignore lint/correctness/useExhaustiveDependencies: load on open and when the job's status changes
	useEffect(() => {
		loadHistory();
	}, [status]);
	const [nextObjective, setNextObjective] = useState(objective);
	const [nextChecks, setNextChecks] = useState(checks);
	const [nextVerify, setNextVerify] = useState(verify);
	const [nextVerifyCwd, setNextVerifyCwd] = useState(verifyCwd);
	const [nextScope, setNextScope] = useState(scope);
	const [nextTools, setNextTools] = useState(tools.join(", "));
	const [nextRisk, setNextRisk] = useState(risk);
	const [nextTokenBudget, setNextTokenBudget] = useState(String(tokenBudget));
	const [nextMinuteBudget, setNextMinuteBudget] = useState(String(minuteBudget));
	const [nextRoundBudget, setNextRoundBudget] = useState(String(roundBudget));
	const [nextApprovalMinutes, setNextApprovalMinutes] = useState(String(approvalMinutes));
	const [nextOptIn, setNextOptIn] = useState(optIn);
	const [nextResearch, setNextResearch] = useState(research);
	return (
		<Stack gap="small">
			<Text>
				{t("status")}: {status}
			</Text>
			<label>
				<Text>{t("objective")}</Text>
				<input
					data-job-objective
					value={nextObjective}
					disabled={write === undefined}
					onChange={(event) => setNextObjective(event.target.value)}
				/>
			</label>
			<label>
				<Text>{t("checks")}</Text>
				<input
					data-job-checks
					value={nextChecks}
					disabled={write === undefined}
					onChange={(event) => setNextChecks(event.target.value)}
				/>
			</label>
			<label>
				<Text>{t("verify")}</Text>
				<input
					data-job-verify
					value={nextVerify}
					disabled={write === undefined}
					onChange={(event) => setNextVerify(event.target.value)}
				/>
			</label>
			<label>
				<Text>{t("verifyCwd")}</Text>
				<input
					data-job-verify-cwd
					value={nextVerifyCwd}
					disabled={write === undefined}
					onChange={(event) => setNextVerifyCwd(event.target.value)}
				/>
			</label>
			<label>
				<Text>{t("scope")}</Text>
				<input
					data-job-scope
					value={nextScope}
					disabled={write === undefined}
					onChange={(event) => setNextScope(event.target.value)}
				/>
			</label>
			<label>
				<Text>{t("tools")}</Text>
				<input
					data-job-tools
					value={nextTools}
					disabled={write === undefined}
					onChange={(event) => setNextTools(event.target.value)}
				/>
			</label>
			<label>
				<Text>{t("risk")}</Text>
				<select
					data-job-risk
					value={nextRisk}
					disabled={write === undefined}
					onChange={(event) => setNextRisk(event.target.value as "read" | "draft" | "write" | "spend" | "delete")}
				>
					<option value="read">read</option>
					<option value="draft">draft</option>
					<option value="write">write</option>
					<option value="spend">spend</option>
					<option value="delete">delete</option>
				</select>
			</label>
			<label>
				<Text>{t("tokenBudget")}</Text>
				<input
					data-job-token-budget
					type="number"
					min={0}
					value={nextTokenBudget}
					disabled={write === undefined}
					onChange={(event) => setNextTokenBudget(event.target.value)}
				/>
			</label>
			<label>
				<Text>{t("minuteBudget")}</Text>
				<input
					data-job-minute-budget
					type="number"
					min={0}
					value={nextMinuteBudget}
					disabled={write === undefined}
					onChange={(event) => setNextMinuteBudget(event.target.value)}
				/>
			</label>
			<label>
				<Text>{t("roundBudget")}</Text>
				<input
					data-job-round-budget
					type="number"
					min={0}
					value={nextRoundBudget}
					disabled={write === undefined}
					onChange={(event) => setNextRoundBudget(event.target.value)}
				/>
			</label>
			<label>
				<Text>{t("approvalMinutes")}</Text>
				<input
					data-job-approval-minutes
					type="number"
					min={1}
					value={nextApprovalMinutes}
					disabled={write === undefined}
					onChange={(event) => setNextApprovalMinutes(event.target.value)}
				/>
			</label>
			<label>
				<input
					data-job-research
					type="checkbox"
					checked={nextResearch}
					disabled={write === undefined}
					onChange={(event) => setNextResearch(event.target.checked)}
				/>
				<Text>{t("research")}</Text>
			</label>
			<label>
				<input
					data-job-opt-in
					type="checkbox"
					checked={nextOptIn}
					disabled={write === undefined}
					onChange={(event) => setNextOptIn(event.target.checked)}
				/>
				<Text>{t("optIn")}</Text>
			</label>
			{write !== undefined && (
				<>
					<Button
						data-job-save
						pending={action.pending}
						onClick={() =>
							action.run((ctx) =>
								write.configure(
									{
										objective: nextObjective,
										checks: nextChecks,
										verify: nextVerify,
										verifyCwd: nextVerifyCwd,
										scope: nextScope,
										tools: nextTools
											.split(",")
											.map((name) => name.trim())
											.filter((name) => name !== ""),
										risk: nextRisk,
										tokenBudget: Number(nextTokenBudget) || 0,
										minuteBudget: Number(nextMinuteBudget) || 0,
										roundBudget: Number(nextRoundBudget) || 0,
										approvalMinutes: Number(nextApprovalMinutes) || 15,
										research: nextResearch,
										optIn: nextOptIn,
									},
									ctx,
								),
							)
						}
					>
						{t("save")}
					</Button>
					{status === "draft" && (
						<>
							<Button
								data-job-accept
								pending={action.pending}
								onClick={() => action.run((ctx) => write.accept(ctx))}
							>
								{t("accept")}
							</Button>
							<Button
								data-job-reject
								pending={action.pending}
								onClick={() => action.run((ctx) => write.reject(ctx))}
							>
								{t("reject")}
							</Button>
						</>
					)}
					{(status === "accepted" || status === "running") && (
						<Button data-job-stop pending={action.pending} onClick={() => action.run((ctx) => write.stop(ctx))}>
							{t("stop")}
						</Button>
					)}
					{(status === "failed" || status === "stopped" || status === "rejected") && (
						<Button
							data-job-retry
							pending={action.pending}
							onClick={() => action.run((ctx) => write.retryJob(ctx))}
						>
							{t("retry")}
						</Button>
					)}
				</>
			)}
			<Stack gap="small">
				<Stack direction="row" gap="small">
					<Text>{t("history")}</Text>
					<Button hierarchy="tertiary" data-job-history-refresh onClick={loadHistory}>
						{t("refresh")}
					</Button>
				</Stack>
				{history === undefined ? (
					<Text>{t("loading")}</Text>
				) : (
					<>
						<Text>
							{t("runs")}: {history.runs.length}
						</Text>
						{history.runs.map((run) => (
							<Text key={run.run} data-job-run>
								#{run.attempt} {run.status}
								{run.cents > 0 ? ` · ${run.cents}¢` : ""}
								{run.error !== "" ? ` — ${run.error.slice(0, 200)}` : ""}
							</Text>
						))}
						<Text>
							{t("receipts")}: {history.receipts.length}
						</Text>
						{history.receipts.map((receipt) => (
							<Text key={receipt.receipt} data-job-receipt>
								{receipt.outcome}
								{receipt.verified ? " · verified" : ""} · {receipt.cents}¢ ·{" "}
								{new Date(receipt.at).toISOString()}
							</Text>
						))}
						<Text>
							{t("costs")}: {history.costs.length}
							{history.costs.length > 0 ? ` · ${history.costs.reduce((sum, cost) => sum + cost.cents, 0)}¢` : ""}
						</Text>
						{history.memories.length > 0 && (
							<>
								<Text>{t("memoryNotes")}</Text>
								{history.memories.map((memory) => (
									<ButtonLink
										key={memory.memory}
										hierarchy="tertiary"
										data-job-memory
										href={links.href({
											kind: "thing",
											workspace: plane as unknown as WorkspaceId,
											thing: memory.memory as unknown as ThingId,
										})}
									>
										{memory.name}
									</ButtonLink>
								))}
							</>
						)}
						{history.drafts.length > 0 && (
							<>
								<Text>{t("drafts")}</Text>
								{history.drafts.map((draft) => (
									<ButtonLink
										key={draft.draft}
										hierarchy="tertiary"
										data-job-draft
										href={links.href({
											kind: "thing",
											workspace: plane as unknown as WorkspaceId,
											thing: draft.draft as unknown as ThingId,
										})}
									>
										{draft.title} — {draft.status}
									</ButtonLink>
								))}
							</>
						)}
						{history.approvals.length > 0 && (
							<>
								<Text>{t("approvals")}</Text>
								{history.approvals.map((approval) => (
									<Text key={approval.approval} data-job-approval>
										{approval.action} · {approval.risk} · {approval.status} — {approval.target.slice(0, 200)}
									</Text>
								))}
							</>
						)}
					</>
				)}
			</Stack>
			<ErrorLine text={action.error} />
		</Stack>
	);
}

/** A trigger: its source, brief, interval and switch; Save for an editor. */
function TriggerScreen({ held }: ThingViewProps<typeof TriggerKind, ["source", "brief", "everyMinutes", "enabled"]>) {
	const { source, brief, everyMinutes, enabled } = held.data;
	const write = held.can.write;
	const action = useAction(held);
	const { t } = useMessages(messages);
	const [nextSource, setNextSource] = useState(source);
	const [nextBrief, setNextBrief] = useState(brief);
	const [nextEveryMinutes, setNextEveryMinutes] = useState(String(everyMinutes));
	const [nextEnabled, setNextEnabled] = useState(enabled);
	return (
		<Stack gap="small">
			<label>
				<Text>{t("source")}</Text>
				<select
					data-trigger-source
					value={nextSource}
					disabled={write === undefined}
					onChange={(event) => setNextSource(event.target.value as "timer" | "webhook")}
				>
					<option value="timer">timer</option>
					<option value="webhook">webhook</option>
				</select>
			</label>
			<label>
				<Text>{t("brief")}</Text>
				<input
					data-trigger-brief
					value={nextBrief}
					disabled={write === undefined}
					onChange={(event) => setNextBrief(event.target.value)}
				/>
			</label>
			<label>
				<Text>{t("everyMinutes")}</Text>
				<input
					data-trigger-every-minutes
					type="number"
					min={0}
					value={nextEveryMinutes}
					disabled={write === undefined}
					onChange={(event) => setNextEveryMinutes(event.target.value)}
				/>
			</label>
			<label>
				<input
					data-trigger-enabled
					type="checkbox"
					checked={nextEnabled}
					disabled={write === undefined}
					onChange={(event) => setNextEnabled(event.target.checked)}
				/>
				<Text>{t("enabled")}</Text>
			</label>
			{write !== undefined && (
				<Button
					data-trigger-save
					pending={action.pending}
					onClick={() =>
						action.run((ctx) =>
							write.configure(
								{
									source: nextSource,
									brief: nextBrief,
									everyMinutes: Number(nextEveryMinutes) || 0,
									enabled: nextEnabled,
								},
								ctx,
							),
						)
					}
				>
					{t("save")}
				</Button>
			)}
			<ErrorLine text={action.error} />
		</Stack>
	);
}

/** The plane's overview: its jobs (with status and risk) and its triggers, each opening its page. */
function PlaneScreen({ workspace }: WorkspaceViewProps) {
	const policy = useThings(workspace, { kind: PolicyKind });
	const jobs = useThings(workspace, { kind: JobKind });
	const triggers = useThings(workspace, { kind: TriggerKind });
	const drafts = useThings(workspace, { kind: DraftKind });
	const links = useLinks();
	const { t } = useMessages(messages);
	return (
		<Stack gap="medium">
			<Text>{t("policyTitle")}</Text>
			{policy.kind === "ready" && policy.rows.length > 0 ? (
				<Stack gap="xSmall">
					{policy.rows.map((row) => (
						<ButtonLink
							key={row.thing}
							hierarchy="tertiary"
							href={links.href({ kind: "thing", workspace, thing: row.thing })}
						>
							{row.name}
						</ButtonLink>
					))}
				</Stack>
			) : (
				<Text>{t("loading")}</Text>
			)}
			<Text>{t("jobs")}</Text>
			{jobs.kind === "loading" ? (
				<Text>{t("loading")}</Text>
			) : jobs.kind === "failed" ? (
				<ErrorLine text={jobs.error} />
			) : jobs.kind === "ready" ? (
				jobs.rows.length === 0 ? (
					<Text>{t("noJobs")}</Text>
				) : (
					<Stack gap="xSmall">
						{jobs.rows.map((row) => (
							<JobSummaryRow key={row.thing} workspace={workspace} row={row} />
						))}
					</Stack>
				)
			) : (
				<Text>{t("noJobs")}</Text>
			)}
			<Text>{t("triggers")}</Text>
			{triggers.kind === "loading" ? (
				<Text>{t("loading")}</Text>
			) : triggers.kind === "failed" ? (
				<ErrorLine text={triggers.error} />
			) : triggers.kind === "ready" ? (
				triggers.rows.length === 0 ? (
					<Text>{t("noTriggers")}</Text>
				) : (
					<Stack gap="xSmall">
						{triggers.rows.map((row) => (
							<ButtonLink
								key={row.thing}
								hierarchy="tertiary"
								href={links.href({ kind: "thing", workspace, thing: row.thing })}
							>
								{row.name}
							</ButtonLink>
						))}
					</Stack>
				)
			) : (
				<Text>{t("noTriggers")}</Text>
			)}
			<Text>{t("drafts")}</Text>
			{drafts.kind === "loading" ? (
				<Text>{t("loading")}</Text>
			) : drafts.kind === "failed" ? (
				<ErrorLine text={drafts.error} />
			) : drafts.kind === "ready" ? (
				drafts.rows.length === 0 ? (
					<Text>{t("noDrafts")}</Text>
				) : (
					<Stack gap="xSmall">
						{drafts.rows.map((row) => (
							<DraftSummaryRow key={row.thing} workspace={workspace} row={row} />
						))}
					</Stack>
				)
			) : (
				<Text>{t("noDrafts")}</Text>
			)}
		</Stack>
	);
}

/** One job of the plane's overview: its name as a link, then its status, risk and opt-in. */
type JobId = IdOf<typeof JobKind>;

function JobSummaryRow({ workspace, row }: { readonly workspace: WorkspaceId; readonly row: ThingListRow }) {
	const hold = useThing(JobKind, workspace, row.thing as JobId, ["status", "risk", "optIn"]);
	const links = useLinks();
	const data = hold.kind === "ready" ? hold.held.data : undefined;
	return (
		<Stack direction="row" gap="small">
			<ButtonLink hierarchy="tertiary" href={links.href({ kind: "thing", workspace, thing: row.thing })}>
				{row.name}
			</ButtonLink>
			{data !== undefined && (
				<Text>
					{data.status} · risk {data.risk}
					{data.optIn ? " · opt-in" : ""}
				</Text>
			)}
		</Stack>
	);
}

type DraftId = IdOf<typeof DraftKind>;

/** One draft of the plane's overview: its name as a link, then its kind and status. */
function DraftSummaryRow({ workspace, row }: { readonly workspace: WorkspaceId; readonly row: ThingListRow }) {
	const hold = useThing(DraftKind, workspace, row.thing as DraftId, ["kind", "status"]);
	const links = useLinks();
	const data = hold.kind === "ready" ? hold.held.data : undefined;
	return (
		<Stack direction="row" gap="small">
			<ButtonLink hierarchy="tertiary" href={links.href({ kind: "thing", workspace, thing: row.thing })}>
				{row.name}
			</ButtonLink>
			{data !== undefined && (
				<Text>
					{data.kind} · {data.status}
				</Text>
			)}
		</Stack>
	);
}

/** A draft in the outbox: its content, and Release or Discard while it is pending. */
function DraftScreen({
	held,
}: ThingViewProps<
	typeof DraftKind,
	["job", "plane", "run", "kind", "title", "content", "status", "createdAt", "decidedAt", "decidedBy"]
>) {
	const { job, plane, kind, title, content, status } = held.data;
	const write = held.can.write;
	const action = useAction(held);
	const links = useLinks();
	const { t } = useMessages(messages);
	return (
		<Stack gap="small">
			<Text>
				{t("status")}: {status}
			</Text>
			<Text>
				{t("draftKind")}: {kind}
			</Text>
			<Text>{title}</Text>
			<pre data-draft-content>{content}</pre>
			{job !== "" && (
				<ButtonLink
					hierarchy="tertiary"
					href={links.href({
						kind: "thing",
						workspace: plane as unknown as WorkspaceId,
						thing: job as unknown as ThingId,
					})}
				>
					{t("draftJob")}
				</ButtonLink>
			)}
			{write !== undefined && status === "pending" && (
				<>
					<Button
						data-draft-release
						pending={action.pending}
						onClick={() => action.run((ctx) => write.releaseDraft(ctx))}
					>
						{t("release")}
					</Button>
					<Button
						data-draft-discard
						pending={action.pending}
						onClick={() => action.run((ctx) => write.discardDraft(ctx))}
					>
						{t("discard")}
					</Button>
				</>
			)}
			<ErrorLine text={action.error} />
		</Stack>
	);
}
