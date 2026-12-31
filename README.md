# Proactive

A proactive agent kernel for Pi Roam, built on the two-plane, one-job-kernel architecture (the Second Brain note
"Personal superagent: two planes, one job kernel"): a **plane** is a workspace; inside it a **policy** holds the
plane's goals, mode and budget, **triggers** wake and put deduped **events** in an inbox, **jobs** are authorized
units of work with a mandate, and a ledger records every decision, run, artifact, approval and cost.

## What the kernel adds

- `ekajaya.proactive.plane` — the plane workspace kind, titled **Proactive agent**, one per plane (Personal, a repo).
  Its make brings its fixed Policy thing.
- `ekajaya.proactive.policy` — a plane's `goals`, `mode` (`observe`: judge and draft only; `auto`: per-job opt-in
  may run unattended) and budget (`dailyJobs` 50, `dailyResearch` 10, `tokensPerJob` 30000, `dailyCents` 200,
  `throttlePercent` 80). Configure for an Editor.
- `ekajaya.proactive.job` — one authorized unit of work: `plane`, `objective`, `checks`, `status` (draft, accepted,
  running, waiting, done, failed, rejected), `optIn`, and its mandate `scope`, `tools`, `risk` (read, draft, write,
  spend, delete) and `tokenBudget`/`minuteBudget`/`roundBudget`. Configure, Accept and Reject for an Editor; a new
  job is a draft with a read-only mandate.
- `ekajaya.proactive.trigger` — a `timer` or a `webhook` to wake from, with `brief`, `everyMinutes`, `enabled`,
  `plane` and `lastFiredAt`.
- `KernelStore` (`store.ts`) — policy, job and trigger state as keyed documents by thing id (with lists for the
  server's scans), and the ledger tables `events`, `signals`, `runs`, `artifacts`, `approvals`, `costs`.

The 0.1–0.4 task kind (`prompt`, `session`, `intervalMinutes`) is retired. Its things stay as unavailable rows and
its old table stays dormant in the store.

## Triggers and the inbox (0.5.0)

A trigger never sends a prompt to a session and calls no model. It only puts an **Event** in the inbox:

- **Timer**: a server timer checks every 30 seconds. An enabled `timer` trigger with `everyMinutes > 0` fires when
  it never fired (at once) or when `everyMinutes` passed `lastFiredAt`; `lastFiredAt` is noted and the event's
  dedupe key is the slot's due time, so a retried tick places one slot once.
- **Webhook**: `POST /x/ekajaya.proactive/hook` with `{"trigger": "<id>", "requestId": "<caller's id>", "payload": …}`
  and `Authorization: Bearer <token>`. The token is HMAC-SHA256 of the trigger's id under the Pi's secret
  (`<dataDir>/ekajaya.proactive.secret`, created on first serve), so it is never stored:

  ```sh
  node -e 'const {createHmac}=require("node:crypto"),fs=require("node:fs");const[d,t]=process.argv.slice(1);console.log(createHmac("sha256",Buffer.from(fs.readFileSync(d+"/ekajaya.proactive.secret","utf8").trim(),"hex")).update(t).digest("hex"))' "$DATA_DIR" "$TRIGGER_ID"
  ```

  A payload is kept as text: a string as it is, anything else as its JSON, and nothing as `{}` (a doorbell). Answers:
  400 bad body or a trigger that isn't a webhook, 403 wrong token, 404 unknown trigger, 409 a disabled trigger, 200
  with `{ queued, requestId, event?, reason? }` otherwise.

- **Prefilter and dedupe** (`events.ts`): an empty payload or one past 64 KiB is dropped before anything is written;
  the event's id is a SHA-256 of `(plane, trigger, dedupe key)`, so the same dedupe key (a timer slot, a webhook
  request id) is the same id and a repeated one is dropped as `duplicate`.

## Board feed

`GET /x/ekajaya.proactive/board` answers this plugin's jobs as a board feed (version 1), for `ekajaya.kanban` or any
other reader: one column per job status — **Draft**, **Accepted**, **Running**, **Waiting for approval**, **Done**,
**Failed**, **Rejected** — one card per job with its thing name (or the objective's first line), risk and opt-in
badges, scope, plane and mandate budget, opening on the job's thing in its plane. Signed-in readers only; the
contract is the JSON alone (see `board.ts`).

## Still to come

- Phase 2 — the decision layer: decision profiles (relevance, materiality, economy), batched small-model triage over
  event cards, the decision log (`signals`) and the plane's budget caps.
- Phase 3 — dispatch to `ekajaya.persistent` as the run engine (one job session, bounded rounds, verification gate).
- Phase 4–6 — approvals, risk gates and outbox; deterministic verification, receipts and memory; the pages.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
```

`npm run check` needs Node 26.15.1 (Pi Roam refuses older). With Pi running, `pi-roam apply` rolls the plugin out.

## Store design

The things layer has no server-side "all things of a kind" query, so the kernel's loops never scan it. Policy, job
and trigger state live in the plugin's own store as keyed documents by thing id (`KernelStore`), which the page and
the server both read live; the ledger rows live in the plugin's own tables. Per-thing `implement` timers would be
wrong here: they run only while that thing's object is held.
