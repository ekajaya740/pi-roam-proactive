# Changelog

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
