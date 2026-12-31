# Proactive

Proactive tasks in Pi Roam: a task names a prompt and a session, and Run places the prompt in that session's main
conversation as the server (`SessionControl.send`). The run's transcript is the run log.

## What it adds

- The kind `ekajaya.proactive.task`: `prompt`, `session`, `intervalMinutes`; Configure writes them, Run places the
  prompt now.
- A Settings view for the fields, Save, and Run now for a Participant (Write).

## Board feed

`GET /x/ekajaya.proactive/board` answers this plugin's tasks as a board feed (version 1), for `ekajaya.kanban` or any
other reader: **Scheduled** (an interval), **Manual** (interval 0: only Run now) and **Incomplete** (no prompt or no
session) columns, one card per task with its thing name, prompt's first line, interval badge, runs today, next due and
last run. Signed-in readers only; the contract is the JSON alone (see `board.ts`).

## Webhook

`POST /x/ekajaya.proactive/hook` with `{"task": "<id>", "requestId": "<caller's id>"}` and
`Authorization: Bearer <token>`. A retried `requestId` places the input once. The token is HMAC-SHA256 of the task id
under the Pi's secret (`<dataDir>/ekajaya.proactive.secret`, created on first serve), so it is never stored:

```sh
node -e 'const {createHmac}=require("node:crypto"),fs=require("node:fs");const[d,t]=process.argv.slice(1);console.log(createHmac("sha256",Buffer.from(fs.readFileSync(d+"/ekajaya.proactive.secret","utf8").trim(),"hex")).update(t).digest("hex"))' "$DATA_DIR" "$TASK_ID"
```

Answers: 400 bad body or task without prompt/session, 403 wrong token, 404 unknown task, 429 past the daily cap.

## Scheduling

A server timer checks every 30 seconds and places each due task's prompt in its session. The interval is the cooldown;
at most 48 runs a day per task. A slot's request id is its due time, so a retried tick places one slot once. Edits land
through Configure, which also updates the scheduler's row; creating and deleting a task adds and removes it.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
```

`npm run check` needs Node 26.15.1 (Pi Roam refuses older). With Pi running, `pi-roam apply` rolls the plugin out.

## Scheduler design

The things layer has no server-side "all things of a kind" query, so the scheduler does not scan it. Each task is
mirrored into this plugin's own store (`making`, `Configure`, `deleted`), and one server timer scans that store and
submits the due rows. Per-thing `implement` timers are wrong here: they run only while that task's object is held.
