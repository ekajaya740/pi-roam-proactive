# Proactive

A proactive agent kernel for Pi Roam, built on the two-plane, one-job-kernel architecture (the Second Brain note
"Personal superagent: two planes, one job kernel"): a **plane** is a workspace; inside it a **policy** holds the
plane's goals, mode and budget, **triggers** wake and put deduped **events** in an inbox, **jobs** are authorized
units of work with a mandate, and a ledger records every decision, run, artifact, approval and cost.

## What the kernel adds

- `ekajaya.proactive.plane` — the plane workspace kind, titled **Proactive agent**, one per plane (Personal, a repo).
  Its make brings its fixed Policy thing.
- `ekajaya.proactive.policy` — a plane's `plane` (its workspace), `goals`, `mode` (`observe`: judge and draft only;
  `auto`: per-job opt-in may run unattended) and budget (`dailyJobs` 50, `dailyResearch` 10, `tokensPerJob` 30000, `dailyCents` 200,
  `throttlePercent` 80, `approvalMinutes` 15) and `deciderUrl` / `deciderModel` (the plane's decision-model endpoint;
empty = the server env's decider). Configure for an Editor.
- `ekajaya.proactive.job` — one authorized unit of work: `plane`, `objective`, `checks`, `status` (draft, accepted,
  running, waiting, done, failed, rejected), `optIn`, and its mandate `scope`, `tools`, `risk` (read, draft, write,
  spend, delete), `tokenBudget`/`minuteBudget`/`roundBudget`, `approvalMinutes` (seeded from the policy's), `research`
and `createdAt`.
  Configure, Accept and Reject for an Editor; a new job is a draft with a read-only mandate.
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

## The judgment layer (0.6.0)

A server timer (`TRIAGE_TICK_MS` 15 s) runs triage over each plane's untriaged events; no generation model ever sees
an event — only compact cards do:

- **Cards** (`decision.ts`): event id, source, the trigger's brief and a payload snippet of at most 300 characters.
  One batch is up to `BATCH_MAX` (25) cards.
- **Profile** `triage` v1 (versioned): score each card 0–5 on **relevance** (does it connect to the plane's `goals`?),
  **materiality** (would acting change a decision?), **economy** (does acting cost less than the attention it
  saves?); decide `ignore`, `draft` (a plausible job that needs a human yes) or `accept` (a clearly goal-matched job
  to queue); propose the job's `objective`, `checks` and `risk`.
- **Deciders** (the pluggable judgment model): `ruleDecider` — deterministic goal-term matching, no model and no cost
  — is the default; `httpDecider` calls a small model over an OpenAI-compatible chat-completions endpoint when
  `PI_ROAM_PROACTIVE_DECIDER_URL` and `PI_ROAM_PROACTIVE_DECIDER_MODEL` are set for the server (and
  `PI_ROAM_PROACTIVE_DECIDER_KEY` when it needs a bearer key). `usage.cost` from the endpoint, when present, is the
  call's cents. A dedicated classifier/decision model goes behind the same `Decider` interface.
- **Signals** (decision log, `KernelStore.signals`): one row per judged card — `profile`, `profileVersion`, `model`,
  `decision`, the three scores, `reason`, `cents` (the call's cost booked on the batch's first signal), `at`, and the
  `job` it made.
- **Jobs**: a `draft` decision makes a Job in the plane with status `draft`; an `accept` decision makes it `draft` in
  `observe` mode or `accepted` (queued, `optIn: true`) in `auto` mode, until the throttle point. The job's `plane`,
  `trigger`, `signal`, `objective`, `checks`, `risk` and `tokenBudget` (from the policy's `tokensPerJob`) are filled.
- **Budgets** (per plane, local day): `dailyJobs` counts the day's `accept` signals and stops triage when reached;
  `dailyCents` counts the day's signal cents; `throttlePercent` is where `auto` stops queueing directly and returns
  to drafts. `dailyResearch` is not yet enforced (jobs have no research flag).

## Dispatch to the runner (0.7.0)

A server timer (`DISPATCH_TICK_MS` 10 s) starts accepted jobs on Pi Roam and follows them:

- **Accepted job** → a session workspace in the job's plane (named from the objective, by the plugin source) → an
  objective opened through `ekajaya.persistent`'s server-only `PersistentControl` (`open`) on that session with the
  job's `roundBudget` / `minuteBudget` and objective → the job becomes `running` with its `session`, and a **Run** row
  records the attempt (`runner: "persistent"`, objective, session, startedAt). `verify` and `cwd` are empty for now
  (deterministic checks come in Phase 5).
- **Running job** → the loop reads `PersistentControl.status`: engine `running` keeps the job running; `done` closes
  the job and its run; a paused or stopped run (round limit, wall clock, verify-failed, error, restarted, user stop)
  fails the job with the engine's reason in the run's `error`.
- Opening failing (e.g. no session) fails the job and records the failed Run row with the error message. If
  `ekajaya.persistent` is not installed, the job stays accepted and the next tick retries.
- The engine's own board (`/x/ekajaya.persistent/board`) shows the objectives it opened; each lives in the job's
  plane, so the plane lists the sessions and objectives the work came from.

## Approvals and the risk gate (0.8.0)

Every job's mandate carries a **risk** class — `read < draft < write < spend < delete` — the highest action class it
may take unattended. In a job's session, the plugin's worker facet watches the session's agents' tool calls:

- The gate (`worker.ts`) is given again whenever the job's `risk`, `status` or `session` changes; the job is found by
  the Job thing the session's agents hold whose `session` is this worker's session (the job lives in the plane above).
- **Action class** (`gate.ts`): `read` for read / list / grep / glob / search / ... tools; `write` for `write`,
  `edit`, `bash` and any unknown tool; `spend` for pay / send / publish / book / ... names; `delete` for delete /
  remove / purge / ... names. A call within the mandate runs with no question.
- **Above the mandate**, the call parks and a `ToolApproval` request (`ekajaya.proactive.approval`) is raised from it:
  a card under the call and in the Inbox, `{ job, tool, action, target }`, answered yes or no by a person
  (Participant or above in the session). A yes runs the call; no, a decline or a close blocks it. The settlement wakes
  the parked call (`notice: false`). If the mandate changes so the call is allowed while it waits, the question is
  withdrawn (`SessionRequestWrites.withdraw`).
- **The wait is not a constant.** The gate sleeps with an `until` deadline: the job's `approvalMinutes` (seeded from
  the plane policy's `approvalMinutes`, 15 by default, both editable on their pages), or — when the decider endpoint
  is configured — the minutes a **decision model judges** for this call (`approval-wait` profile, 1–240, by urgency
  and perishability, falling back to the job's minutes if the call fails). Unanswered when the deadline comes, the
  gate withdraws the request (it leaves the Inbox) and blocks the call as not approved in time. The request type's
  `lasts` (24 h) is only the ceiling a dead worker's request would expire at.
- **Per-job opt-in**: `optIn` is set only when triage auto-accepted a job in `auto` mode; `observe`-mode jobs wait
  for a human's Accept, and its risk can be changed on the job page before accepting. A new job starts at `risk:
  read` unless the decider proposed another class, so the rules decider's jobs ask before any write.
- **Outbox** (drafts for a human to release) is not built yet: it waits on the first jobs that produce drafts
  (email/calendar drafts). The `approvals` ledger table stays reserved for server-side approval records.

## Verification, receipts and memory (0.10.0)

- **Verify command**: a job has `verify` (a shell command that exits 0 when the job is proven done) and `verifyCwd`
  (its folder), both editable on the Job page and proposed by the decider as `verify` in its judgment. Dispatch passes
  them into the persistent objective, whose gate runs the command with `sh -c` (30 s timeout): exit 0 closes the run
  `done`; non-zero pauses it `verify-failed` with the output tail, and the job fails with that error. A job with no
  `verify` closes when the agent says done; its receipt records `verified: false`.
- **Cost**: when a run ends, the kernel reads `SessionSpend` for the job's session, sums the conversations' costs into
  cents, writes a `costs` row and puts the cents on the Run row (tokens stay 0: `SessionSpend` exposes dollars only).
- **Receipt**: every finished run writes a `receipts` row — `outcome` (`done`, `verify-failed`, `round-limit`, …),
  `verified`, `verify`, `error`, `cents`, `at`.
- **Memory is Pi-native**: every finished run writes a Markdown document in the plane, `Memory — <objective first
  line>`: the job, the decision that made it (from the signal: decision, reason, relevance, materiality, economy),
  the outcome, the verify result, the cost, the run and the session. A missing documents plugin or worker loses that
  note only. Nothing leaves the Pi: a Second Brain / journal export, if wanted, is an implementation output gate
  outside this plugin.
- **Memory is read back**: triage carries the plane's recent finished runs (up to 8 receipts: `<objective> —
  <outcome>`) into the decider's context, so the judgment sees what was already done and doesn't repeat it.
- The triage daily cents budget counts the `costs` ledger as well as signal cents.

## The surfaces (0.12.0)

- **Job page**: besides its fields, Save, Accept/Reject, it shows the job's **History** — runs (attempt, status, cents,
  error), receipts (outcome, verified, cents, time), costs (count and total) and links to its memory notes. The page
  reads it through the Job kind's `history` method (granted by the Read tick).
- **Plane overview** (`ekajaya.proactive.plane`'s view): the plane's jobs — each a link to the job, with its status,
  risk and opt-in — and its triggers, each a link to its page.
- **Approvals** stay in Pi's own surfaces: the request card under the parked tool call and the Inbox. There is no
  second approvals page; the Inbox is the queue.
- **Outbox**: still parked until a draft-producing job exists (nothing drafts yet). The `memories` ledger table links
  each finished run's memory document to its job.

## The outbox: drafts and release (0.13.0)

A run can put something in the **outbox** instead of doing it: a Draft thing (`ekajaya.proactive.draft`) in its plane.

- **Producer**: in a job session (the session whose agents hold the job's Job thing), the harness part gives the
  agents the tool `ekajaya__proactive__job__draft({ kind, title, content })`. It calls the server-only `OutboxSink`
  (`ekajaya.proactive.outbox-sink`, worker or server), which finds the session's running job and run and makes the
  Draft thing in the job's plane with `status: pending`.
- **Draft page**: shows the content, a link to its job, and **Release** / **Discard** for an Editor. Only a pending
  draft can be decided.
  - **Release** marks it released and sends a follow-up input to the job's session ("A person released your draft
    "…" (…): … Carry it out now.") — the agent carries it out (its tools still go through the risk gate).
  - **Discard** marks it discarded; nothing is carried out.
- **Where they show**: the plane overview lists drafts (kind · status); the Job page's History lists the job's
  drafts; the Kanban board is unchanged.
- Outbox rows live as keyed documents (`draft-state`) and are listed by `KernelStore.listDrafts`.

## Controls, enforcement and housekeeping (0.14.0)

- **Stop / Retry**: on the Job page. `stop` sends an accepted job back to `draft`; a running job's run is stopped via
  `PersistentControl.stop` (or ended here with a failed Run when the engine isn't installed) and closes as `stopped`
  with outcome `stopped`. `retryJob` queues a failed, stopped or rejected job again as `accepted` with `session`
  cleared, for a new session and run. `stopped` is a status of its own (board column "Stopped"); JobDoc v5.
- **Mandate tools**: when `job.tools` is non-empty, dispatch places a `pi.tools.coding` settings thing in the job's
  session ("Job tools") that disables the coding tools the mandate leaves out (`read`, `write`, `edit`, `bash`; an
  empty `tools` means all on). Other tool kinds (terminals, subagents, …) are not restricted by it yet.
- **Budget guard**: while a job runs, its session's spend is read from `SessionSpend` on each poll; when it passes the
  plane's `dailyCents`, the engine is stopped, the job becomes `stopped` and the receipt outcome is `budget` with the
  figures in `error`.
- **Retention**: each dispatch pass prunes ledger rows (events, signals, runs, artifacts, approvals, costs, receipts)
  older than 90 days.

## Decisions, research and approvals wiring (0.15.0)

- **Per-plane decider**: `policy.deciderUrl` and `policy.deciderModel` override the server env's decider for that
  plane's triage (both set → that OpenAI-compatible endpoint with `PI_ROAM_PROACTIVE_DECIDER_KEY` when the endpoint
  needs a key). The worker's approval-wait judge reads the same Policy fields (falling back to the env).
- **Research budget**: a judgment's `research` flag (and the Job page's Research checkbox) marks a job; triage ignores
  research judgments past the plane's `dailyResearch`, appending "(daily research budget spent)" to the reason. Jobs
  carry `createdAt` so counts are per local day.
- **Approvals ledger + waiting**: the worker gate tells the server through `GateSink` (`raised` / `settled`). A
  pending approval writes an `approvals` row (request id, tool, action class, target, status, times) and moves the job
  to `waiting`; when the last pending approval settles (approved / denied / declined / expired / closed) the job goes
  back to `running`. The Job page History lists approvals.
- **bash risk by command**: `classOfCall` (worker gate) reads the command's words: delete commands (rm, rmdir, shred,
  mkfs, dd, truncate, unlink) or `--hard` → `delete`; `push`/`publish`/`release` or curl/wget/ssh/scp/rsync →
  `spend`; else `write`.

## Scope and verify folder (0.16.0)

- A job's `scope`, when it is a folder path (`/...` or `~...`), is the job session's folder: dispatch passes it as the
  session's `location` (a folder on This device), and the verify command runs there when `verifyCwd` is empty.
- Any other scope text (e.g. "the mail account") leaves the session on the plane's Session defaults / scratch folder;
  `verifyCwd` empty then means the server's working folder.

## Board feed

`GET /x/ekajaya.proactive/board` answers this plugin's jobs as a board feed (version 1), for `ekajaya.kanban` or any
other reader: one column per job status — **Draft**, **Accepted**, **Running**, **Waiting for approval**, **Done**,
**Failed**, **Rejected** — one card per job with its thing name (or the objective's first line), risk and opt-in
badges, scope, plane and mandate budget, opening on the job's thing in its plane. Signed-in readers only; the
contract is the JSON alone (see `board.ts`).

## Still to come

- The implementation jobs from the Notion plan (first jobs — e.g. email/calendar drafts, which use the outbox — and
  the observe pilot).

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
