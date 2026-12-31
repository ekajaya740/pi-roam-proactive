// The risk gate's rules: an action class per tool call's name and whether a job's mandate risk allows it. Classes:
// read (inspection), write (a change: write, edit, bash and unknown tools), spend (pay, send, publish, book) and
// delete; draft is for outbox items, not tool calls. Conservative: an unknown tool counts as write.
import type { Risk } from "./contract.ts";

/** Each risk class's rank, lowest first: an action is within the mandate when its rank is at or below the risk's. */
export const RISK_RANK: Readonly<Record<Risk, number>> = {
	read: 0,
	draft: 1,
	write: 2,
	spend: 3,
	delete: 4,
};

const DELETE_WORDS = ["delete", "remove", "purge", "drop", "destroy", "unlink"];
const SPEND_WORDS = ["pay", "spend", "purchase", "buy", "book", "publish", "send"];
const READ_WORDS = ["read", "list", "grep", "glob", "search", "stat", "show", "view", "inspect", "fetch"];

/** The action class of a tool call named `name`: delete, spend, read, else write (write, edit, bash, unknown). */
export function classOfTool(name: string): Risk {
	const words = name
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter((word) => word !== "");
	const has = (set: readonly string[]) => words.some((word) => set.includes(word));
	if (has(DELETE_WORDS)) return "delete";
	if (has(SPEND_WORDS)) return "spend";
	if (has(READ_WORDS)) return "read";
	return "write";
}

const DELETE_COMMANDS = new Set(["rm", "rmdir", "shred", "mkfs", "dd", "truncate", "unlink"]);
const SPEND_COMMANDS = new Set(["curl", "wget", "ssh", "scp", "rsync"]);

/**
 * The action class of a tool call, looking at its arguments for `bash`: a command line whose words name a delete
 * command (rm, rmdir, shred, mkfs, dd, truncate, unlink) is `delete`; `git push`, `npm publish`, `gh release` or a
 * network command (curl, wget, ssh, scp, rsync) is `spend`; anything else is `write`. Other tools go by name.
 */
export function classOfCall(name: string, args: Readonly<Record<string, unknown>>): Risk {
	const tool = classOfTool(name);
	if (name !== "bash") return tool;
	const command = typeof args.command === "string" ? args.command.toLowerCase() : "";
	const words = command.split(/[^a-z0-9.]+/).filter((word) => word !== "");
	for (const word of words) {
		if (DELETE_COMMANDS.has(word)) return "delete";
	}
	if (words.includes("push") || words.includes("publish") || words.includes("release")) return "spend";
	if (command.includes("--hard")) return "delete";
	if (words.some((word) => SPEND_COMMANDS.has(word))) return "spend";
	return "write";
}

/** Whether an action of class `action` is within mandate `risk`: its rank is at or below the risk's. */
export function withinMandate(action: Risk, risk: Risk): boolean {
	return RISK_RANK[action] <= RISK_RANK[risk];
}

/** What a tool call touches, as a person reading the approval sees it: a command, a path, a URL, else its arguments. */
export function targetOf(args: Readonly<Record<string, unknown>>): string {
	for (const key of ["command", "path", "file", "url", "query"]) {
		const value = args[key];
		if (typeof value === "string" && value.trim() !== "") return value;
	}
	try {
		return JSON.stringify(args) ?? "";
	} catch {
		return "";
	}
}
