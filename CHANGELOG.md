# Changelog

## [0.18.0] - 2026-12-31

### Added — Policy playbook

- Policy gained `playbook` (Policy page: Playbook field; PolicyDoc v5 with migration): house rules for the plane that
  triage appends to every job's objective ("House rules for this plane: …") — so do's, don'ts and output rules
  (e.g. "skip unreadable posts, never create placeholder Resources") travel with every job without repeating them in
  the trigger brief.
- Tests: migration from v4 and a triage test that the playbook lands in the job objective.

## [0.17.0] - 2026-12-31

### Changed — action feedback and a clearer job/run separation

- Pages now confirm actions: Save shows a "Saved" chip (and "Unsaved changes" while the card differs from what is
  stored; Save stays disabled until something changed); Accept, Reject, Stop, Retry, Release and Discard each flash
  their confirmation.
- A run's session is named `Run #<attempt> — <objective first line>` and its persistent Objective thing is made
  inside the job's session (not in the plane), so the plane lists jobs rather than engine rows.
- Memory notes are named `Memory — <objective first line> · run #<attempt>` and are skipped for engine restarts
  (not a run outcome).
- Policy, Job, Trigger and Draft pages restyled with the platform rows, chips, fields and action rows.

## [0.16.0] - 2026-12-31

### Changed — scope as a folder, verify folder fallback

- When a job's `scope` is a folder path (`/...` or `~...`), dispatch opens the job's session at that folder on This
  device (`SessionWorkspace` input `location`) and, when `verifyCwd` is empty, runs the verify command there.
- `folderOf` helper (pure) and tests.

## [0.15.0] - 2026-12-31

### Added — remaining gap fixes

- Decider settings per plane: Policy gained `deciderUrl` and `deciderModel` (Policy page fields; PolicyDoc v4): when both
  are set, triage uses that chat-completions endpoint and model for the plane instead of the server env's decider
  (the API key still comes from `PI_ROAM_PROACTIVE_DECIDER_KEY`). The worker's approval-wait judge reads the same
  Policy fields (a Policy harness part keeps the endpoint live).
- Research budget: Job gained `research` and `createdAt` (JobDoc v6); judgments carry `research`; triage ignores
  research judgments past the plane's `dailyResearch` (reason notes the spent budget). The Job page has a Research
  checkbox.
- Approvals ledger and waiting: `GateSink` (remote `ekajaya.proactive.gate-sink`, worker/server only) — the worker
  gate reports `raised` and `settled`; the server writes the `approvals` row (approval = request id, action = tool,
  risk = action class, target, status pending → approved / denied / declined / expired / closed, times) and moves the
  job to `waiting` while an approval is pending (back to `running` when none is). The Job page History lists approvals.
- Risk classification looks at bash's command: words naming a delete command (rm, rmdir, shred, mkfs, dd, truncate,
  unlink) or `--hard` are `delete`; `push` / `publish` / `release` or network commands (curl, wget, ssh, scp, rsync)
  are `spend`; other commands are `write` (`classOfCall`).

## [0.14.0] - 2026-12-31

### Added — gap fixes

- Job controls: `stop` (an accepted job goes back to draft; a running job's run is stopped through
  `PersistentControl.stop`, or ended here with a failed run when the engine is away) and `retryJob` (a failed,
  stopped or rejected job is queued as `accepted` again with its session cleared). New status `stopped` (`JOB_STATUSES`,
  board column "Stopped"); a job whose engine reports `stopped` is closed as `stopped` with outcome `stopped`; JobDoc v5.
  Stop and Retry buttons on the Job page.
- Mandate tools enforced: when a job's `tools` is non-empty, dispatch makes a `pi.tools.coding` settings thing in the
  job's session ("Job tools") disabling the coding tools it doesn't allow (read, write, edit, bash — other tool kinds
  are not restricted by it).
- Budget guard: while a job runs, its session's spend (`SessionSpend`) is read on each poll; past the plane's
  `dailyCents` the engine is stopped, the job becomes `stopped` and its receipt outcome is `budget`.
- Ledger retention: every dispatch pass prunes ledger rows older than 90 days (`KernelStore.prune`).

## [0.13.0] - 2026-12-31

### Added — outbox drafts and release

- `draft` kind (`ekajaya.proactive.draft`): a draft in the outbox living in the plane — `job`, `plane`, `run`, `kind`,
  `title`, `content`, `status` (pending, released, discarded), `createdAt`, `decidedAt`, `decidedBy`. Release and
  Discard for an Editor; Read gives the fields. State in the keyed document `draft-state` (`KernelStore.drafts`,
  `saveDraft`, `retireDraft`, `listDrafts`).
- `OutboxSink` (remote `ekajaya.proactive.outbox-sink`, worker/server only): `put({ session, kind, title, content })`
  resolves the session's running job and run, makes the Draft thing in the job's plane and answers its id.
- Worker `draft` tool: in a job session (agents holding the Job of that session) the agents get
  `ekajaya__proactive__job__draft({ kind, title, content })` to place a draft in the outbox instead of doing it.
- `releaseDraft` sends a follow-up input to the job's session ("A person released your draft …: carry it out now");
  `discardDraft` ends the draft. Only a pending draft can be released or discarded.
- Draft page with content, job link, and Release / Discard; the plane overview lists drafts (kind · status); the
  job's history lists its drafts.

## [0.12.0] - 2026-12-31

### Added — the surfaces (Phase 6)

- Job `history` method (granted by Read): the job's runs, receipts, costs and memory notes, oldest first. The Job
  page loads it and shows them under History (runs with status/cents/error, receipts with outcome/verified/cents, cost
  count and total, and links to the memory documents).
- Plane overview view (`ekajaya.proactive.plane` view): the plane's jobs (name link, status, risk, opt-in) and its
  triggers, each opening its page.
- New ledger table `memories` (document thing id, job, plane, name, at): the link from a finished run's memory note
  to its job.
- Approvals keep using Pi's Inbox and the request card under the parked tool call — no separate approvals page.

## [0.11.0] - 2026-12-31

### Changed — memory is Pi-native

- The memory notes stay in Pi Roam as Markdown documents in the plane (`Memory — <objective>`); nothing is synced
  outside the Pi. A Second Brain / journal export is an implementation output gate, not part of this plugin.
- Triage reads the plane's recent finished runs (up to 8 receipts: `<objective> — <outcome>`) into the decider's
  context, so the judgment sees what was already done (and the model prompt says not to propose it again).

## [0.10.0] - 2026-12-31

### Added — verification, receipts and memory (Phase 5)

- Job fields `verify` (a shell command, `sh -c`; exit 0 = done) and `verifyCwd` (its folder), both editable on the
  Job page; dispatch passes them to the persistent objective, so a run closes `done` only when the verify command
  exits 0 (otherwise the engine pauses `verify-failed` with the output tail and the job fails with it). The decider
  may propose `verify` in a judgment; rules do not.
- `recordOutcome` on every run end (done or failed): reads the session's `SessionSpend` into cents, writes a `costs`
  row, closes the Run row (status, endedAt, error, cents), writes a `receipts` row (outcome, verified, verify, error,
  cents, at) and a memory note — a Markdown document in the plane, `Memory — <objective>`, holding the job, the
  decision that made it (from the signal), the outcome, the verify result, the cost and the run/session.
- New ledger table `receipts`; the triage daily cents budget now counts `costs` too.
- `job` state document moves to version 4 (migrating older docs with the defaults).

## [0.9.0] - 2026-12-31

### Changed — the approval wait is configurable and judged

- `ToolApproval.lasts` is now the 24 h ceiling only; the wait is the gate's own deadline.
- `policy.approvalMinutes` (default 15, on the Policy page) seeds `job.approvalMinutes` (default 15, editable on the
  Job page): how long an unanswered approval waits before it expires as a no.
- When the decider endpoint is set, a **wait judge** (`approval-wait` profile, `approval-wait.ts`) asks the decision
  model how many minutes this call deserves (1–240, by urgency and perishability); a missing, failed or nonsense
  reply falls back to the job's `approvalMinutes`.
- The worker gate sleeps on `RequestSettled` with an `until` deadline; when the deadline comes first the gate
  withdraws the request (it leaves the Inbox) and blocks the call as unapproved in time.
- `policy` and `job` state documents move to version 3 (`approvalMinutes` added, older versions migrate with the
  defaults); tests for the wait judge and the migrations.

## [0.8.0] - 2026-12-31

### Added — approvals and the risk gate (Phase 4)

- `ToolApproval` (request `ekajaya.proactive.approval`): raised by the gate from the tool call it parks; shown under
  the call and in the Inbox; a person (Participant or above) answers yes or no; 15 minutes unanswered expires as a
  no; `notice: false`, so the answer wakes the parked call. Default request form registered (`requestForm`).
- Worker facet (`worker.ts`): while a session's agents hold the Job thing of that session (the job whose `session`
  is this worker's session), a tool call whose action class is above the job's mandate `risk` parks and asks; a yes
  runs the call, a no, decline, expiry or close blocks it. Calls within the mandate run; a question the mandate no
  longer needs is withdrawn.
- Action classes (`gate.ts`): `read` for read/list/grep/glob/search/... tools; `write` for write, edit, bash and any
  unknown tool; `spend` for pay, send, publish, book, ...; `delete` for delete, remove, purge, ...; a call is within
  the mandate when its class rank is at or below the job's risk (`read < draft < write < spend < delete`).
- Tests: tool classification, mandate comparison and target text (`test/gate.test.ts`).

## [0.7.0] - 2026-12-31

### Added — dispatch to the Pi Roam runner (Phase 3)

- Dispatch loop (`dispatch.ts`, every 10 s): an accepted job gets a session workspace in its plane (made by the plugin
  source) and an objective opened through `ekajaya.persistent`'s server-only `PersistentControl` (contract imported
  from npm, `ekajaya-persistent/contract`) on that session, with the job's rounds, minutes and objective. The job
  becomes `running`, its `session` is filled, and a Run row records the attempt (`runner: "persistent"`, objective,
  session, startedAt).
- Polling: a running job follows the engine's `status` — `done` closes the job and its run; a pause or stop fails the
  job with the engine's reason (`round-limit`, `time-limit`, `verify-failed`, `error`, `restarted`, `user`, ...).
- An open failure fails the job and records the failed Run row with the error; a missing engine
  (`RunnerUnavailable`) leaves the job accepted so the next tick retries.
- Dependency: `ekajaya-persistent` pinned to its git commit; `PersistentControl` exported from its contract
  (ekajaya.persistent 0.5.0: `open`, `status`, `stop`, server only).

## [0.6.0] - 2026-12-31

### Added — the judgment layer (Phase 2)

- Triage loop: every 15 s each plane's untriaged events go to the decider in one batch of up to 25 compact cards
  (trigger brief + up to 300 characters of payload), never the whole event.
- Profile `triage` v1: relevance, materiality and economy scores (0–5), decision `ignore` | `draft` | `accept`,
  reason, optional job objective, checks and risk.
- Deciders: `ruleDecider` (deterministic goal-term matching, default) and `httpDecider` (an OpenAI-compatible
  chat-completions endpoint from `PI_ROAM_PROACTIVE_DECIDER_URL` / `_MODEL` / `_KEY`, `usage.cost` as cents).
- Signals: one row per judged card (profile, profileVersion, model, decision, scores, reason, cents, at, job).
- Jobs from judgments: draft jobs in the plane with the mandate budgets from the policy; `observe` mode keeps every
  job a draft, `auto` queues an `accept` as `accepted` with `optIn` until the throttle point.
- Budgets per plane and local day: `dailyJobs` (accepts), `dailyCents` (signal cents), `throttlePercent`.
- `policy` state document moves to version 2 with `plane` (the workspace the policy belongs to), migrated with
  `plane: ""`.

## [0.5.0] - 2026-12-31

### Changed — triggers emit events (Phase 1)

- The `task` kind, its scheduler, webhook and board are retired: things of the old kind stay as unavailable rows.
- A `trigger` now only puts an **Event** in the inbox, deduped and prefilters first (no model call, nothing sent to a
  session):
  - Timer: a server timer every 30 s fires enabled `timer` triggers with `everyMinutes > 0` when due (`lastFiredAt`
    noted; the dedupe key is the slot's due time).
  - Webhook: `POST /x/ekajaya.proactive/hook` with `{ trigger, requestId, payload? }` and a bearer token of
    HMAC-SHA256 of the trigger's id under the Pi's secret; answers 400, 403, 404, 409 (disabled) or 200
    `{ queued, requestId, event?, reason? }`.
  - Events: `event` is a SHA-256 of plane, trigger and dedupe key; a payload empty or past 64 KiB is dropped, and a
    repeated dedupe key is dropped as `duplicate`.
- `job` and `trigger` state documents move to version 2: `plane` added to both, `lastFiredAt` to the trigger
  (migrated with `plane: ""`, `lastFiredAt: 0`).
- The board feed now shows the jobs: columns Draft, Accepted, Running, Waiting for approval, Done, Failed, Rejected.

## [0.4.0] - 2026-12-31

### Added — the kernel's records (Phase 0)

- The plane workspace kind `ekajaya.proactive.plane` (titled "Proactive agent"): one per plane; its make brings its
  fixed Policy thing.
- The `policy` kind (`ekajaya.proactive.policy`): a plane's goals, mode (observe or auto) and daily budget, with
  Configure for an Editor.
- The `job` kind (`ekajaya.proactive.job`): objective, checks, status, opt-in and its mandate (scope, tools, risk,
  token/minute/round budget), with Configure, Accept and Reject for an Editor. A job starts as a draft with a
  read-only mandate.
- The `trigger` kind (`ekajaya.proactive.trigger`): source (timer or webhook), brief, interval and enabled switch.
- The kernel store (`KernelStore`): policy, job and trigger state as keyed documents by thing id (lists for the
  server's scans), and the ledger tables: events, signals, runs, artifacts, approvals, costs.
- Pages for the Policy, Job and Trigger kinds; the plane workspace is titled "Proactive agent".

## [0.3.0] - 2026-12-31

### Added

- Cards name their unified kanban work state (`scheduled`, `idle`, `paused`).


## [0.2.0] - 2026-12-31

### Added

- `GET /x/ekajaya.proactive/board`: the tasks as a board feed (version 1), columns Scheduled, Manual and Incomplete,
  one card per task with its next and last run, for `ekajaya.kanban` or any reader. Signed-in readers only.

## [0.1.0] - 2026-12-29

### Added

- The `task` kind: prompt, session, interval, with Configure and Run.
- Run places the prompt in the task's session through the sessions plugin's `SessionControl`, authored by the plugin.

### Webhook

- `POST /x/ekajaya.proactive/hook` runs a task on demand, authorized by a per-task HMAC token under the Pi's secret
  file. The caller's `requestId` makes a retried delivery place once.

### Scheduling

- A server timer every 30 seconds places each due task in its session; the interval is the cooldown, capped at 48 runs
  a day. The request id is the slot's due time, so a retried tick places it once.
- Configure keeps the scheduler's row in step; make and delete add and remove it.
