// The plugin on the page: the old Task kind's page; the plane workspace kind ("Proactive agent"); and the Policy, Job
// and Trigger pages, each with its fields and its actions for those who may edit.
import { Button, Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	BoltIcon,
	ErrorLine,
	PolicyIcon,
	SmartToyIcon,
	TaskAltIcon,
	type ThingViewProps,
	thingPage,
	useAction,
	useMessages,
	workspacePage,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import {
	JobKind,
	JobView,
	Plane,
	PolicyKind,
	PolicyView,
	TaskKind,
	TaskView,
	TriggerKind,
	TriggerView,
} from "./contract.ts";
import { messages } from "./messages.ts";

export default defineFacet((_host, self) => {
	thingPage(self, TaskKind, {
		title: messages.message("kindTitle"),
		icon: AddIcon,
		views: [
			{
				id: TaskView,
				title: messages.message("view"),
				area: "main",
				component: TaskScreen,
				read: ["prompt", "session", "intervalMinutes"],
			},
		],
	});
	workspacePage(self, Plane, {
		title: messages.message("planeTitle"),
		icon: SmartToyIcon,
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
				read: ["goals", "mode", "dailyJobs", "dailyResearch", "tokensPerJob", "dailyCents", "throttlePercent"],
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
					"objective",
					"checks",
					"status",
					"optIn",
					"scope",
					"tools",
					"risk",
					"tokenBudget",
					"minuteBudget",
					"roundBudget",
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
	self.contribute(Translations, messages.translations);
});

/** A task: its fields for a reader; Save and Run for an editor. */
function TaskScreen({ held }: ThingViewProps<typeof TaskKind, ["prompt", "session", "intervalMinutes"]>) {
	const { prompt, session, intervalMinutes } = held.data;
	const write = held.can.write;
	const action = useAction(held);
	const { t } = useMessages(messages);
	const [nextPrompt, setNextPrompt] = useState(prompt);
	const [nextSession, setNextSession] = useState(session);
	const [nextInterval, setNextInterval] = useState(String(intervalMinutes));
	return (
		<Stack gap="small">
			<label>
				<Text>{t("prompt")}</Text>
				<input
					data-task-prompt
					value={nextPrompt}
					disabled={write === undefined}
					onChange={(event) => setNextPrompt(event.target.value)}
				/>
			</label>
			<label>
				<Text>{t("session")}</Text>
				<input
					data-task-session
					value={nextSession}
					disabled={write === undefined}
					onChange={(event) => setNextSession(event.target.value)}
				/>
			</label>
			<label>
				<Text>{t("interval")}</Text>
				<input
					data-task-interval
					type="number"
					min={0}
					value={nextInterval}
					disabled={write === undefined}
					onChange={(event) => setNextInterval(event.target.value)}
				/>
			</label>
			{write !== undefined && (
				<>
					<Button
						data-task-save
						pending={action.pending}
						onClick={() =>
							action.run((ctx) =>
								write.configure(
									{
										prompt: nextPrompt,
										session: nextSession,
										intervalMinutes: Number(nextInterval) || 0,
									},
									ctx,
								),
							)
						}
					>
						{t("save")}
					</Button>
					<Button data-task-run pending={action.pending} onClick={() => action.run((ctx) => write.run(ctx))}>
						{t("run")}
					</Button>
				</>
			)}
			<ErrorLine text={action.error} />
		</Stack>
	);
}

/** A plane's policy: its goals, mode and budget; Save for an editor. */
function PolicyScreen({
	held,
}: ThingViewProps<
	typeof PolicyKind,
	["goals", "mode", "dailyJobs", "dailyResearch", "tokensPerJob", "dailyCents", "throttlePercent"]
>) {
	const { goals, mode, dailyJobs, dailyResearch, tokensPerJob, dailyCents, throttlePercent } = held.data;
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
	["objective", "checks", "status", "optIn", "scope", "tools", "risk", "tokenBudget", "minuteBudget", "roundBudget"]
>) {
	const { objective, checks, status, optIn, scope, tools, risk, tokenBudget, minuteBudget, roundBudget } = held.data;
	const write = held.can.write;
	const action = useAction(held);
	const { t } = useMessages(messages);
	const [nextObjective, setNextObjective] = useState(objective);
	const [nextChecks, setNextChecks] = useState(checks);
	const [nextScope, setNextScope] = useState(scope);
	const [nextTools, setNextTools] = useState(tools.join(", "));
	const [nextRisk, setNextRisk] = useState(risk);
	const [nextTokenBudget, setNextTokenBudget] = useState(String(tokenBudget));
	const [nextMinuteBudget, setNextMinuteBudget] = useState(String(minuteBudget));
	const [nextRoundBudget, setNextRoundBudget] = useState(String(roundBudget));
	const [nextOptIn, setNextOptIn] = useState(optIn);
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
										scope: nextScope,
										tools: nextTools
											.split(",")
											.map((name) => name.trim())
											.filter((name) => name !== ""),
										risk: nextRisk,
										tokenBudget: Number(nextTokenBudget) || 0,
										minuteBudget: Number(nextMinuteBudget) || 0,
										roundBudget: Number(nextRoundBudget) || 0,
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
				</>
			)}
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
