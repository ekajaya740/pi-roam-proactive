// A task's fields live as thing values, so the server reads and writes them without a store: the page reads the same
// values through the kind's state members (server.ts), and a call changes one in its own transaction.
import { int, str } from "@earendil-works/pi-roam/v1";
import { TaskKind } from "./contract.ts";
import { proactivePlugin } from "./plugin.ts";

/** The prompt a run places in the session. */
export const Prompt = proactivePlugin.thingValue(TaskKind, "prompt", { version: 1, schema: str(), empty: "" });

/** The session a run goes to (its id). */
export const Session = proactivePlugin.thingValue(TaskKind, "session", { version: 1, schema: str(), empty: "" });

/** How often a task should run, in minutes (0: only by Run). */
export const Interval = proactivePlugin.thingValue(TaskKind, "interval", { version: 1, schema: int(), empty: 0 });
