// The proactive task kind (`ekajaya.proactive.task`): the prompt a run places, the session it runs in, and how often.
// Read shows the fields; Configure writes them; Run places one input in that session's main conversation.
import { editor, int, method, obj, opt, participant, str, viewer } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { proactivePlugin } from "./plugin.ts";

/** A task's one view (`ekajaya.proactive.task`). */
export const TaskView = proactivePlugin.view("task");

/** Where the plugin serves its board feed (`/x/ekajaya.proactive/board`), for `ekajaya.kanban` or any reader. */
export const BOARD_PATH = proactivePlugin.route("board");

/** What Configure changes: each field left out stays as it is. */
export const TaskConfig = obj({
	prompt: opt(str()),
	session: opt(str()),
	intervalMinutes: opt(int()),
});

/** A task: its fields, Configure, and Run. */
export const TaskKind = proactivePlugin.thing("task", {
	version: 1,
	make: { atLeast: editor },
	state: {
		prompt: str(),
		session: str(),
		intervalMinutes: int(),
	},
	methods: {
		/** Sets the fields given, leaving the others as they are. */
		configure: method(TaskConfig),
		/** Places the prompt in the session's main conversation now. */
		run: method(),
	},
	ticks: {
		read: {
			label: messages.message("tickRead"),
			gives: ["prompt", "session", "intervalMinutes"],
			atLeast: viewer,
		},
		write: {
			label: messages.message("tickWrite"),
			gives: ["read", "configure", "run"],
			atLeast: participant,
		},
	},
});
