// The task on the page: the kind's title and icon, its one view (the fields, Save, and Run for those who may edit).
import { Button, Stack, Text } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import {
	AddIcon,
	ErrorLine,
	type ThingViewProps,
	thingPage,
	useAction,
	useMessages,
} from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { TaskKind, TaskView } from "./contract.ts";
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
