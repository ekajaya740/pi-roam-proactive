// The risk gate's rules: the action class of a tool name (read, write, spend, delete; unknown is write), the mandate
// comparison (an action is within the mandate when its rank is at or below the job risk's), and the target text a
// person is shown.
import assert from "node:assert/strict";
import { it } from "node:test";
import { classOfCall, classOfTool, RISK_RANK, targetOf, withinMandate } from "../gate.ts";

it("classes tools: reads are read, delete and spend words their class, and write, edit, bash and unknown tools write", () => {
	assert.equal(classOfTool("read"), "read");
	assert.equal(classOfTool("pi__files__grep"), "read");
	assert.equal(classOfTool("write"), "write");
	assert.equal(classOfTool("edit"), "write");
	assert.equal(classOfTool("bash"), "write");
	assert.equal(classOfTool("pi__subagents__tools__spawn"), "write");
	assert.equal(classOfTool("delete"), "delete");
	assert.equal(classOfTool("pi__things__remove"), "delete");
	assert.equal(classOfTool("send"), "spend");
	assert.equal(classOfTool("pi__gmail__publish"), "spend");
});

it("compares an action with the mandate: at or below the risk's rank is within it", () => {
	assert.deepEqual(RISK_RANK, { read: 0, draft: 1, write: 2, spend: 3, delete: 4 });
	assert.equal(withinMandate("read", "read"), true);
	assert.equal(withinMandate("write", "read"), false);
	assert.equal(withinMandate("draft", "draft"), true);
	assert.equal(withinMandate("write", "draft"), false);
	assert.equal(withinMandate("write", "write"), true);
	assert.equal(withinMandate("spend", "write"), false);
	assert.equal(withinMandate("spend", "spend"), true);
	assert.equal(withinMandate("delete", "spend"), false);
	assert.equal(withinMandate("delete", "delete"), true);
});

it("reads the target a person is shown: a command, a path, a url, a query, else the arguments as JSON", () => {
	assert.equal(targetOf({ command: "rm -rf build" }), "rm -rf build");
	assert.equal(targetOf({ path: "notes/todo.md", content: "..." }), "notes/todo.md");
	assert.equal(targetOf({ url: "https://example.com" }), "https://example.com");
	assert.equal(targetOf({ query: "kernel" }), "kernel");
	assert.equal(targetOf({ a: 1 }), '{"a":1}');
	assert.equal(targetOf({ command: "  ", path: "x" }), "x");
});

it("classes bash by its command words: delete commands, pushes and network commands, else write", () => {
	assert.equal(classOfCall("bash", { command: "ls -la" }), "write");
	assert.equal(classOfCall("bash", { command: "npm test" }), "write");
	assert.equal(classOfCall("bash", { command: "rm -rf build" }), "delete");
	assert.equal(classOfCall("bash", { command: "git reset --hard HEAD" }), "delete");
	assert.equal(classOfCall("bash", { command: "git push origin main" }), "spend");
	assert.equal(classOfCall("bash", { command: "npm publish" }), "spend");
	assert.equal(classOfCall("bash", { command: "curl https://example.com" }), "spend");
	assert.equal(classOfCall("read", { path: "x" }), "read");
	assert.equal(classOfCall("write", { path: "x" }), "write");
});
