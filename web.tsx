// The plugin on the page: the plane workspace kind ("Proactive agent") with its overview (policy, jobs, triggers and
// drafts); and the Policy, Job, Trigger and Draft pages, each with its fields and its actions for those who may edit.
// Layout uses the platform's rows (RowList, RowHeading, RowNote, ValueRow, InputRow, PickRow, SwitchRow) so the pages
// look like the rest of Pi.
import { Button, Card, Chip, Field, Heading, Stack, TextArea } from "@earendil-works/elanor-react";
import type { ThingListRow } from "@earendil-works/pi-roam/v1";
import { defineFacet, type IdOf, type ThingId, Translations, type WorkspaceId } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	BoltIcon,
	CheckIcon,
	DeleteIcon,
	DescriptionIcon,
	ErrorLine,
	InputRow,
	MemoryIcon,
	PickRow,
	PolicyIcon,
	RefreshIcon,
	RestartAltIcon,
	RowHeading,
	RowList,
	RowNote,
	requestForm,
	SmartToyIcon,
	StopCircleIcon,
	SwitchRow,
	TaskAltIcon,
	type ThingViewProps,
	thingPage,
	useAction,
	useLinks,
	useMessages,
	useThing,
	useThings,
	ValueRow,
	type WorkspaceViewProps,
	workspacePage,
} from "@earendil-works/pi-roam/v1/web";
import { type ReactNode, useEffect, useState } from "react";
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
	type Risk,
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
					"playbook",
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

/** A choice a PickRow offers. */
type PickOption<V extends string> = { readonly value: V; readonly label: string };

/** Test and probe hooks a row carries (`data-*`). */
type Hooks = Readonly<Record<`data-${string}`, string | undefined>>;

/** A status word as a chip: good, bad, waiting or neutral. */
function StatusChip({ status }: { readonly status: string }) {
	return (
		<Chip.Root density="compact" semantic={semanticOf(status)} variant="soft">
			<Chip.Label>{status}</Chip.Label>
		</Chip.Root>
	);
}

function semanticOf(status: string): "neutral" | "positive" | "warning" | "negative" {
	switch (status) {
		case "done":
		case "approved":
		case "released":
			return "positive";
		case "failed":
		case "rejected":
		case "declined":
		case "discarded":
			return "negative";
		case "waiting":
		case "pending":
		case "expired":
			return "warning";
		default:
			return "neutral";
	}
}

/** One line of text: typed in place where editable, shown as a value otherwise. */
function LineField({
	label,
	description,
	value,
	onChange,
	data,
}: {
	readonly label: ReactNode;
	readonly description?: ReactNode;
	readonly value: string;
	readonly onChange?: (value: string) => void;
	readonly data?: Hooks;
}) {
	return onChange === undefined ? (
		<ValueRow data={data} description={description} label={label} value={value === "" ? "—" : value} />
	) : (
		<InputRow data={data} description={description} label={label} onChange={onChange} value={value} />
	);
}

/** A confirmation of the last action, cleared by itself after a few seconds. */
function useFlash(): readonly [string, (text: string) => void] {
	const [flash, setFlash] = useState("");
	useEffect(() => {
		if (flash === "") return;
		const timer = setTimeout(() => setFlash(""), 4000);
		return () => clearTimeout(timer);
	}, [flash]);
	return [flash, setFlash];
}

/** The action row's feedback: the last action's confirmation, or that the card has unsaved changes. */
function ActionStatus({ flash, dirty }: { readonly flash: string; readonly dirty: boolean }) {
	const { t } = useMessages(messages);
	if (flash !== "") {
		return (
			<output data-action-flash={flash}>
				<Chip.Root density="compact" semantic="positive" variant="soft">
					<Chip.Label>{flash}</Chip.Label>
				</Chip.Root>
			</output>
		);
	}
	if (!dirty) return null;
	return (
		<output data-action-dirty="">
			<Chip.Root density="compact" semantic="warning" variant="soft">
				<Chip.Label>{t("unsaved")}</Chip.Label>
			</Chip.Root>
		</output>
	);
}

/** A plane's policy: its goals, mode, limits and decider; Save for an editor. */
function PolicyScreen({
	held,
}: ThingViewProps<
	typeof PolicyKind,
	[
		"goals",
		"playbook",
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
		playbook,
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
	const [nextPlaybook, setNextPlaybook] = useState(playbook);
	const [nextMode, setNextMode] = useState(mode);
	const [nextDailyJobs, setNextDailyJobs] = useState(String(dailyJobs));
	const [nextDailyResearch, setNextDailyResearch] = useState(String(dailyResearch));
	const [nextTokensPerJob, setNextTokensPerJob] = useState(String(tokensPerJob));
	const [nextDailyCents, setNextDailyCents] = useState(String(dailyCents));
	const [nextThrottlePercent, setNextThrottlePercent] = useState(String(throttlePercent));
	const [nextApprovalMinutes, setNextApprovalMinutes] = useState(String(approvalMinutes));
	const [nextDeciderUrl, setNextDeciderUrl] = useState(deciderUrl);
	const [nextDeciderModel, setNextDeciderModel] = useState(deciderModel);
	const [flash, showFlash] = useFlash();
	const modes: readonly PickOption<typeof mode>[] = [
		{ value: "observe", label: t("observe") },
		{ value: "auto", label: t("auto") },
	];
	const dirty =
		nextGoals !== goals ||
		nextPlaybook !== playbook ||
		nextMode !== mode ||
		nextDailyJobs !== String(dailyJobs) ||
		nextDailyResearch !== String(dailyResearch) ||
		nextTokensPerJob !== String(tokensPerJob) ||
		nextDailyCents !== String(dailyCents) ||
		nextThrottlePercent !== String(throttlePercent) ||
		nextApprovalMinutes !== String(approvalMinutes) ||
		nextDeciderUrl !== deciderUrl ||
		nextDeciderModel !== deciderModel;
	const save = async () => {
		if (write === undefined) return;
		const result = await action.run((ctx) =>
			write.configure(
				{
					goals: nextGoals,
					playbook: nextPlaybook,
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
		);
		if (result.kind === "done") showFlash(t("saved"));
	};
	return (
		<Stack gap="medium">
			<Field.Root>
				<Field.Label>{t("goals")}</Field.Label>
				<TextArea
					data-policy-goals
					disabled={write === undefined}
					onChange={(event) => setNextGoals(event.target.value)}
					placeholder={t("goalsPlaceholder")}
					rows={3}
					value={nextGoals}
				/>
				<Field.Description>{t("goalsHint")}</Field.Description>
			</Field.Root>
			<Field.Root>
				<Field.Label>{t("playbook")}</Field.Label>
				<TextArea
					data-policy-playbook
					disabled={write === undefined}
					onChange={(event) => setNextPlaybook(event.target.value)}
					placeholder={t("playbookPlaceholder")}
					rows={6}
					value={nextPlaybook}
				/>
				<Field.Description>{t("playbookHint")}</Field.Description>
			</Field.Root>
			<RowList>
				<PickRow
					data={{ "data-policy-mode": "" }}
					description={nextMode === "observe" ? t("modeObserveHint") : t("modeAutoHint")}
					label={t("mode")}
					onPick={write === undefined ? undefined : (value) => setNextMode(value)}
					options={modes}
					value={nextMode}
				/>
			</RowList>
			<RowHeading>{t("limits")}</RowHeading>
			<RowList>
				<LineField
					data={{ "data-policy-daily-jobs": "" }}
					description={t("dailyJobsHint")}
					label={t("dailyJobs")}
					onChange={write === undefined ? undefined : setNextDailyJobs}
					value={nextDailyJobs}
				/>
				<LineField
					data={{ "data-policy-daily-research": "" }}
					description={t("dailyResearchHint")}
					label={t("dailyResearch")}
					onChange={write === undefined ? undefined : setNextDailyResearch}
					value={nextDailyResearch}
				/>
				<LineField
					data={{ "data-policy-tokens-per-job": "" }}
					label={t("tokensPerJob")}
					onChange={write === undefined ? undefined : setNextTokensPerJob}
					value={nextTokensPerJob}
				/>
				<LineField
					data={{ "data-policy-daily-cents": "" }}
					label={t("dailyCents")}
					onChange={write === undefined ? undefined : setNextDailyCents}
					value={nextDailyCents}
				/>
				<LineField
					data={{ "data-policy-throttle-percent": "" }}
					description={t("throttleHint")}
					label={t("throttlePercent")}
					onChange={write === undefined ? undefined : setNextThrottlePercent}
					value={nextThrottlePercent}
				/>
				<LineField
					data={{ "data-policy-approval-minutes": "" }}
					description={t("approvalMinutesHint")}
					label={t("approvalMinutes")}
					onChange={write === undefined ? undefined : setNextApprovalMinutes}
					value={nextApprovalMinutes}
				/>
			</RowList>
			<RowHeading>{t("decider")}</RowHeading>
			<RowNote>{t("deciderHint")}</RowNote>
			<RowList>
				<LineField
					data={{ "data-policy-decider-url": "" }}
					label={t("deciderUrl")}
					onChange={write === undefined ? undefined : setNextDeciderUrl}
					value={nextDeciderUrl}
				/>
				<LineField
					data={{ "data-policy-decider-model": "" }}
					label={t("deciderModel")}
					onChange={write === undefined ? undefined : setNextDeciderModel}
					value={nextDeciderModel}
				/>
			</RowList>
			{write !== undefined && (
				<Stack align="center" direction="row" gap="small" wrap="wrap">
					<Button data-policy-save disabled={!dirty} hierarchy="primary" pending={action.pending} onClick={save}>
						{t("save")}
					</Button>
					<ActionStatus dirty={dirty} flash={flash} />
				</Stack>
			)}
			<ErrorLine text={action.error} />
		</Stack>
	);
}

/** A job: its actions, objective, verification, mandate, budgets and history. */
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
	const [flash, showFlash] = useFlash();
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
	const config = () => ({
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
	});
	const parsedTools = nextTools
		.split(",")
		.map((name) => name.trim())
		.filter((name) => name !== "");
	const dirty =
		nextObjective !== objective ||
		nextChecks !== checks ||
		nextVerify !== verify ||
		nextVerifyCwd !== verifyCwd ||
		nextScope !== scope ||
		parsedTools.join(",") !== tools.join(",") ||
		nextRisk !== risk ||
		nextTokenBudget !== String(tokenBudget) ||
		nextMinuteBudget !== String(minuteBudget) ||
		nextRoundBudget !== String(roundBudget) ||
		nextApprovalMinutes !== String(approvalMinutes) ||
		nextOptIn !== optIn ||
		nextResearch !== research;
	const save = async () => {
		if (write === undefined) return;
		const result = await action.run((ctx) => write.configure(config(), ctx));
		if (result.kind === "done") showFlash(t("saved"));
	};
	const accept = async () => {
		if (write === undefined) return;
		const result = await action.run(async (ctx) => {
			await write.configure(config(), ctx);
			return write.accept(ctx);
		});
		if (result.kind === "done") showFlash(t("acceptedFlash"));
	};
	const reject = async () => {
		if (write === undefined) return;
		const result = await action.run((ctx) => write.reject(ctx));
		if (result.kind === "done") showFlash(t("rejectedFlash"));
	};
	const stop = async () => {
		if (write === undefined) return;
		const result = await action.run((ctx) => write.stop(ctx));
		if (result.kind === "done") showFlash(t("stoppedFlash"));
	};
	const retry = async () => {
		if (write === undefined) return;
		const result = await action.run((ctx) => write.retryJob(ctx));
		if (result.kind === "done") showFlash(t("queuedFlash"));
	};
	const canAct = status === "draft";
	const canStop = status === "accepted" || status === "running";
	const canRetry = status === "failed" || status === "stopped" || status === "rejected";
	const risks: readonly PickOption<Risk>[] = [
		{ value: "read", label: t("riskRead") },
		{ value: "draft", label: t("riskDraft") },
		{ value: "write", label: t("riskWrite") },
		{ value: "spend", label: t("riskSpend") },
		{ value: "delete", label: t("riskDelete") },
	];
	const totalCents = history === undefined ? 0 : history.costs.reduce((sum, cost) => sum + cost.cents, 0);
	return (
		<Stack gap="medium">
			<RowList>
				<ValueRow data={{ "data-job-status": "" }} label={t("status")} value={<StatusChip status={status} />} />
			</RowList>
			{write !== undefined && (
				<Stack align="center" direction="row" gap="small" wrap="wrap">
					{canAct && (
						<>
							<Button
								data-job-accept
								hierarchy="primary"
								iconStart={<CheckIcon />}
								pending={action.pending}
								semantic="positive"
								onClick={accept}
							>
								{t("accept")}
							</Button>
							<Button
								data-job-save
								disabled={!dirty}
								hierarchy="secondary"
								pending={action.pending}
								onClick={save}
							>
								{t("save")}
							</Button>
							<Button
								data-job-reject
								hierarchy="tertiary"
								pending={action.pending}
								semantic="negative"
								onClick={reject}
							>
								{t("reject")}
							</Button>
						</>
					)}
					{!canAct && (
						<Button
							data-job-save
							disabled={!dirty}
							hierarchy={canRetry ? "secondary" : "primary"}
							pending={action.pending}
							onClick={save}
						>
							{t("save")}
						</Button>
					)}
					{canStop && (
						<Button
							data-job-stop
							hierarchy="secondary"
							iconStart={<StopCircleIcon />}
							pending={action.pending}
							semantic="negative"
							onClick={stop}
						>
							{t("stop")}
						</Button>
					)}
					{canRetry && (
						<Button
							data-job-retry
							hierarchy="primary"
							iconStart={<RestartAltIcon />}
							pending={action.pending}
							onClick={retry}
						>
							{t("retry")}
						</Button>
					)}
					<ActionStatus dirty={dirty} flash={flash} />
				</Stack>
			)}
			<Field.Root>
				<Field.Label>{t("objective")}</Field.Label>
				<TextArea
					data-job-objective
					disabled={write === undefined}
					onChange={(event) => setNextObjective(event.target.value)}
					placeholder={t("objectivePlaceholder")}
					rows={4}
					value={nextObjective}
				/>
				<Field.Description>{t("objectiveHint")}</Field.Description>
			</Field.Root>
			<RowHeading>{t("verification")}</RowHeading>
			<RowList>
				<LineField
					data={{ "data-job-checks": "" }}
					description={t("checksHint")}
					label={t("checks")}
					onChange={write === undefined ? undefined : setNextChecks}
					value={nextChecks}
				/>
				<LineField
					data={{ "data-job-verify": "" }}
					description={t("verifyHint")}
					label={t("verify")}
					onChange={write === undefined ? undefined : setNextVerify}
					value={nextVerify}
				/>
				<LineField
					data={{ "data-job-verify-cwd": "" }}
					description={t("verifyCwdHint")}
					label={t("verifyCwd")}
					onChange={write === undefined ? undefined : setNextVerifyCwd}
					value={nextVerifyCwd}
				/>
			</RowList>
			<RowHeading>{t("mandate")}</RowHeading>
			<RowList>
				<LineField
					data={{ "data-job-scope": "" }}
					description={t("scopeHint")}
					label={t("scope")}
					onChange={write === undefined ? undefined : setNextScope}
					value={nextScope}
				/>
				<LineField
					data={{ "data-job-tools": "" }}
					description={t("toolsHint")}
					label={t("tools")}
					onChange={write === undefined ? undefined : setNextTools}
					value={nextTools}
				/>
				<PickRow
					data={{ "data-job-risk": "" }}
					description={t("riskHint")}
					label={t("risk")}
					onPick={write === undefined ? undefined : (value) => setNextRisk(value)}
					options={risks}
					value={nextRisk}
				/>
			</RowList>
			<RowHeading>{t("budgets")}</RowHeading>
			<RowList>
				<LineField
					data={{ "data-job-token-budget": "" }}
					description={t("tokenBudgetHint")}
					label={t("tokenBudget")}
					onChange={write === undefined ? undefined : setNextTokenBudget}
					value={nextTokenBudget}
				/>
				<LineField
					data={{ "data-job-minute-budget": "" }}
					description={t("minuteBudgetHint")}
					label={t("minuteBudget")}
					onChange={write === undefined ? undefined : setNextMinuteBudget}
					value={nextMinuteBudget}
				/>
				<LineField
					data={{ "data-job-round-budget": "" }}
					description={t("roundBudgetHint")}
					label={t("roundBudget")}
					onChange={write === undefined ? undefined : setNextRoundBudget}
					value={nextRoundBudget}
				/>
				<LineField
					data={{ "data-job-approval-minutes": "" }}
					description={t("approvalMinutesHint")}
					label={t("approvalMinutes")}
					onChange={write === undefined ? undefined : setNextApprovalMinutes}
					value={nextApprovalMinutes}
				/>
			</RowList>
			<RowList>
				<SwitchRow
					checked={nextOptIn}
					data={{ "data-job-opt-in": "" }}
					description={t("optInHint")}
					label={t("optIn")}
					onChange={write === undefined ? undefined : setNextOptIn}
				/>
				<SwitchRow
					checked={nextResearch}
					data={{ "data-job-research": "" }}
					description={t("researchHint")}
					label={t("research")}
					onChange={write === undefined ? undefined : setNextResearch}
				/>
			</RowList>
			<RowHeading>{t("history")}</RowHeading>
			<RowList>
				<ActionRow
					data={{ "data-job-history-refresh": "" }}
					Icon={RefreshIcon}
					label={t("refresh")}
					onChoose={loadHistory}
				/>
			</RowList>
			{history === undefined ? (
				<RowNote>{t("loading")}</RowNote>
			) : (
				<Stack gap="medium">
					<RowNote>
						{`${history.runs.length} ${t("runs").toLowerCase()} · ${history.receipts.length} ${t("receipts").toLowerCase()} · ${totalCents}¢`}
					</RowNote>
					{history.runs.length > 0 && (
						<RowList>
							{history.runs.map((run) => (
								<ValueRow
									key={run.run}
									data={{ "data-job-run": "" }}
									description={
										[run.cents > 0 ? `${run.cents}¢` : "", run.error === "" ? "" : run.error.slice(0, 200)]
											.filter((part) => part !== "")
											.join(" · ") || undefined
									}
									label={`#${run.attempt}`}
									value={<StatusChip status={run.status} />}
								/>
							))}
						</RowList>
					)}
					{history.receipts.length > 0 && (
						<RowList>
							{history.receipts.map((receipt) => (
								<ValueRow
									key={receipt.receipt}
									data={{ "data-job-receipt": "" }}
									description={`${new Date(receipt.at).toLocaleString()} · ${receipt.cents}¢`}
									label={receipt.outcome}
									value={
										receipt.verified ? (
											<Chip.Root density="compact" semantic="positive" variant="soft">
												<Chip.Label>{t("verified")}</Chip.Label>
											</Chip.Root>
										) : undefined
									}
								/>
							))}
						</RowList>
					)}
					{history.memories.length > 0 && (
						<RowList>
							{history.memories.map((memory) => (
								<ValueRow
									key={memory.memory}
									Icon={MemoryIcon}
									data={{ "data-job-memory": "" }}
									href={links.href({
										kind: "thing",
										workspace: plane as unknown as WorkspaceId,
										thing: memory.memory as unknown as ThingId,
									})}
									label={memory.name}
								/>
							))}
						</RowList>
					)}
					{history.drafts.length > 0 && (
						<RowList>
							{history.drafts.map((draft) => (
								<ValueRow
									key={draft.draft}
									data={{ "data-job-draft": "" }}
									href={links.href({
										kind: "thing",
										workspace: plane as unknown as WorkspaceId,
										thing: draft.draft as unknown as ThingId,
									})}
									label={draft.title}
									value={<StatusChip status={draft.status} />}
								/>
							))}
						</RowList>
					)}
					{history.approvals.length > 0 && (
						<RowList>
							{history.approvals.map((approval) => (
								<ValueRow
									key={approval.approval}
									data={{ "data-job-approval": "" }}
									description={approval.target.slice(0, 200)}
									label={approval.action}
									value={<StatusChip status={approval.status} />}
								/>
							))}
						</RowList>
					)}
				</Stack>
			)}
			<ErrorLine text={action.error} />
		</Stack>
	);
}

/** A trigger: its brief, source, interval and switch; Save for an editor. */
function TriggerScreen({ held }: ThingViewProps<typeof TriggerKind, ["source", "brief", "everyMinutes", "enabled"]>) {
	const { source, brief, everyMinutes, enabled } = held.data;
	const write = held.can.write;
	const action = useAction(held);
	const { t } = useMessages(messages);
	const [nextSource, setNextSource] = useState(source);
	const [nextBrief, setNextBrief] = useState(brief);
	const [nextEveryMinutes, setNextEveryMinutes] = useState(String(everyMinutes));
	const [nextEnabled, setNextEnabled] = useState(enabled);
	const [flash, showFlash] = useFlash();
	const sources: readonly PickOption<typeof source>[] = [
		{ value: "timer", label: t("sourceTimer") },
		{ value: "webhook", label: t("sourceWebhook") },
	];
	const dirty =
		nextSource !== source ||
		nextBrief !== brief ||
		nextEveryMinutes !== String(everyMinutes) ||
		nextEnabled !== enabled;
	const save = async () => {
		if (write === undefined) return;
		const result = await action.run((ctx) =>
			write.configure(
				{
					source: nextSource,
					brief: nextBrief,
					everyMinutes: Number(nextEveryMinutes) || 0,
					enabled: nextEnabled,
				},
				ctx,
			),
		);
		if (result.kind === "done") showFlash(t("saved"));
	};
	return (
		<Stack gap="medium">
			<Field.Root>
				<Field.Label>{t("brief")}</Field.Label>
				<TextArea
					data-trigger-brief
					disabled={write === undefined}
					onChange={(event) => setNextBrief(event.target.value)}
					placeholder={t("briefPlaceholder")}
					rows={3}
					value={nextBrief}
				/>
				<Field.Description>{t("briefHint")}</Field.Description>
			</Field.Root>
			<RowList>
				<PickRow
					data={{ "data-trigger-source": "" }}
					description={nextSource === "timer" ? t("sourceTimerHint") : t("sourceWebhookHint")}
					label={t("source")}
					onPick={write === undefined ? undefined : (value) => setNextSource(value)}
					options={sources}
					value={nextSource}
				/>
				<LineField
					data={{ "data-trigger-every-minutes": "" }}
					description={t("everyMinutesHint")}
					label={t("everyMinutes")}
					onChange={write === undefined ? undefined : setNextEveryMinutes}
					value={nextEveryMinutes}
				/>
				<SwitchRow
					checked={nextEnabled}
					data={{ "data-trigger-enabled": "" }}
					description={t("enabledHint")}
					label={t("enabled")}
					onChange={write === undefined ? undefined : setNextEnabled}
				/>
			</RowList>
			{write !== undefined && (
				<Stack align="center" direction="row" gap="small" wrap="wrap">
					<Button data-trigger-save disabled={!dirty} hierarchy="primary" pending={action.pending} onClick={save}>
						{t("save")}
					</Button>
					<ActionStatus dirty={dirty} flash={flash} />
				</Stack>
			)}
			<ErrorLine text={action.error} />
		</Stack>
	);
}

/** The plane's overview: its policy, jobs, triggers and drafts, each opening its page. */
function PlaneScreen({ workspace }: WorkspaceViewProps) {
	const policy = useThings(workspace, { kind: PolicyKind });
	const jobs = useThings(workspace, { kind: JobKind });
	const triggers = useThings(workspace, { kind: TriggerKind });
	const drafts = useThings(workspace, { kind: DraftKind });
	const { t } = useMessages(messages);
	return (
		<Stack data-plane-overview gap="medium">
			<RowHeading>{t("policyTitle")}</RowHeading>
			<OverviewHold hold={policy}>
				{(rows) => (
					<RowList>
						{rows.map((row) => (
							<PolicySummaryRow key={row.thing} workspace={workspace} row={row} />
						))}
					</RowList>
				)}
			</OverviewHold>
			<RowHeading>{t("jobs")}</RowHeading>
			<OverviewHold empty={t("noJobs")} hold={jobs}>
				{(rows) => (
					<RowList>
						{rows.map((row) => (
							<JobSummaryRow key={row.thing} workspace={workspace} row={row} />
						))}
					</RowList>
				)}
			</OverviewHold>
			<RowHeading>{t("triggers")}</RowHeading>
			<OverviewHold empty={t("noTriggers")} hold={triggers}>
				{(rows) => (
					<RowList>
						{rows.map((row) => (
							<TriggerSummaryRow key={row.thing} workspace={workspace} row={row} />
						))}
					</RowList>
				)}
			</OverviewHold>
			<RowHeading>{t("drafts")}</RowHeading>
			<OverviewHold empty={t("noDrafts")} hold={drafts}>
				{(rows) => (
					<RowList>
						{rows.map((row) => (
							<DraftSummaryRow key={row.thing} workspace={workspace} row={row} />
						))}
					</RowList>
				)}
			</OverviewHold>
		</Stack>
	);
}

/** One overview section's list: loading, failed, empty, or its rows. */
function OverviewHold({
	hold,
	empty,
	children,
}: {
	readonly hold: ReturnType<typeof useThings>;
	readonly empty?: string;
	readonly children: (rows: readonly ThingListRow[]) => ReactNode;
}) {
	const { t } = useMessages(messages);
	if (hold.kind === "loading") return <RowNote>{t("loading")}</RowNote>;
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	if (hold.kind !== "ready" || hold.rows.length === 0) return <RowNote>{empty ?? t("loading")}</RowNote>;
	return <>{children(hold.rows)}</>;
}

type PolicyId = IdOf<typeof PolicyKind>;

/** The plane's policy at the top of its overview: the goal line and mode as a chip. */
function PolicySummaryRow({ workspace, row }: { readonly workspace: WorkspaceId; readonly row: ThingListRow }) {
	const hold = useThing(PolicyKind, workspace, row.thing as PolicyId, ["goals", "mode"]);
	const links = useLinks();
	const data = hold.kind === "ready" ? hold.held.data : undefined;
	return (
		<ValueRow
			Icon={PolicyIcon}
			data={{ "data-plane-policy": row.thing }}
			description={data === undefined || data.goals === "" ? undefined : data.goals}
			href={links.href({ kind: "thing", workspace, thing: row.thing })}
			label={row.name}
			value={data === undefined ? undefined : <StatusChip status={data.mode} />}
		/>
	);
}

/** One job of the plane's overview: its name as a link, its mandate, and its status. */
function JobSummaryRow({ workspace, row }: { readonly workspace: WorkspaceId; readonly row: ThingListRow }) {
	const hold = useThing(JobKind, workspace, row.thing as IdOf<typeof JobKind>, ["status", "risk", "optIn"]);
	const links = useLinks();
	const { t } = useMessages(messages);
	const data = hold.kind === "ready" ? hold.held.data : undefined;
	return (
		<ValueRow
			Icon={TaskAltIcon}
			data={{ "data-plane-job": row.thing }}
			description={
				data === undefined ? undefined : `${t("risk")} ${data.risk}${data.optIn ? ` · ${t("optInShort")}` : ""}`
			}
			href={links.href({ kind: "thing", workspace, thing: row.thing })}
			label={row.name}
			value={data === undefined ? undefined : <StatusChip status={data.status} />}
		/>
	);
}

/** One trigger of the plane's overview: its name as a link, its source, and whether it is enabled. */
function TriggerSummaryRow({ workspace, row }: { readonly workspace: WorkspaceId; readonly row: ThingListRow }) {
	const hold = useThing(TriggerKind, workspace, row.thing as IdOf<typeof TriggerKind>, [
		"source",
		"everyMinutes",
		"enabled",
	]);
	const links = useLinks();
	const { t } = useMessages(messages);
	const data = hold.kind === "ready" ? hold.held.data : undefined;
	let description: string | undefined;
	if (data !== undefined) {
		description =
			data.source === "timer"
				? `${t("sourceTimer")} · ${t("everyMinutesShort")} ${data.everyMinutes}`
				: t("sourceWebhook");
	}
	return (
		<ValueRow
			Icon={BoltIcon}
			data={{ "data-plane-trigger": row.thing }}
			description={description}
			href={links.href({ kind: "thing", workspace, thing: row.thing })}
			label={row.name}
			value={data === undefined ? undefined : <StatusChip status={data.enabled ? "enabled" : "disabled"} />}
		/>
	);
}

/** One draft of the plane's overview: its name as a link, its kind, and its status. */
function DraftSummaryRow({ workspace, row }: { readonly workspace: WorkspaceId; readonly row: ThingListRow }) {
	const hold = useThing(DraftKind, workspace, row.thing as IdOf<typeof DraftKind>, ["kind", "status"]);
	const links = useLinks();
	const data = hold.kind === "ready" ? hold.held.data : undefined;
	return (
		<ValueRow
			Icon={DescriptionIcon}
			data={{ "data-plane-draft": row.thing }}
			description={data?.kind}
			href={links.href({ kind: "thing", workspace, thing: row.thing })}
			label={row.name}
			value={data === undefined ? undefined : <StatusChip status={data.status} />}
		/>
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
	const [flash, showFlash] = useFlash();
	const release = async () => {
		if (write === undefined) return;
		const result = await action.run((ctx) => write.releaseDraft(ctx));
		if (result.kind === "done") showFlash(t("releasedFlash"));
	};
	const discard = async () => {
		if (write === undefined) return;
		const result = await action.run((ctx) => write.discardDraft(ctx));
		if (result.kind === "done") showFlash(t("discardedFlash"));
	};
	return (
		<Stack gap="medium">
			<RowList>
				<ValueRow label={t("status")} value={<StatusChip status={status} />} />
				<ValueRow label={t("draftKind")} value={kind} />
				{job !== "" && (
					<ValueRow
						label={t("draftJob")}
						href={links.href({
							kind: "thing",
							workspace: plane as unknown as WorkspaceId,
							thing: job as unknown as ThingId,
						})}
					/>
				)}
			</RowList>
			{title !== "" && (
				<Heading level={2} size={4}>
					{title}
				</Heading>
			)}
			<Card>
				<pre
					data-draft-content
					style={{ margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word", font: "inherit" }}
				>
					{content}
				</pre>
			</Card>
			{flash !== "" && <ActionStatus dirty={false} flash={flash} />}
			{write !== undefined && status === "pending" && (
				<Stack align="center" direction="row" gap="small" wrap="wrap">
					<Button
						data-draft-release
						hierarchy="primary"
						iconStart={<CheckIcon />}
						pending={action.pending}
						semantic="positive"
						onClick={release}
					>
						{t("release")}
					</Button>
					<Button
						data-draft-discard
						hierarchy="tertiary"
						iconStart={<DeleteIcon />}
						pending={action.pending}
						semantic="negative"
						onClick={discard}
					>
						{t("discard")}
					</Button>
				</Stack>
			)}
			<ErrorLine text={action.error} />
		</Stack>
	);
}
