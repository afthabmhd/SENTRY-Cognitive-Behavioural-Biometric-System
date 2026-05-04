# Bio-Auth MK3 — Engineering Improvement Prompt

> **Purpose:** Give this document to an AI assistant (or use it as a structured task list) to improve
> the Bio-Auth MK2 codebase. All instructions are written as **rules and patterns**, not hardcoded
> file names, so they remain valid even if the briefing omitted files or the repo has drifted.
>
> **Read the full SAFETY PROTOCOL section before touching any file.**

---

## SAFETY PROTOCOL — Read first, follow always

These rules apply to every task in this document without exception.

### Before changing anything

1. **Audit before acting.** For every task, run a search/grep across the entire repo before making
   any change. Confirm what actually exists matches what you expect. If it does not match, stop and
   report the discrepancy before proceeding.

2. **One task at a time.** Complete each numbered task fully, verify it, then move to the next.
   Never batch-apply changes across multiple tasks in a single step.

3. **No change without a rollback plan.** Before modifying any file, note the original state (copy
   the file, record the diff, or stash the change). If a verification step fails, revert to that
   saved state immediately.

4. **Test the critical path after every task.** The critical path is: app starts → Python daemon
   connects → login succeeds → dashboard loads → telemetry flows → lock triggers → unlock succeeds.
   Run this path (or the parts relevant to the task) after every task. If any step breaks, revert
   and report.

5. **Never delete a file if any other file imports it, requires it, or references it by path —
   regardless of what this document says.** Run a full-repo reference search before any deletion.
   If references are found, remove the references first, verify the app still works, then delete.

6. **Never change IPC message schemas** (command names, payload field names, or direction) without
   updating both ends of the channel simultaneously in the same commit. A schema change on the
   Python side with no matching change on the Electron/React side will silently break telemetry.

7. **Never touch the ML training pipeline** (training loop, feature extraction, scaler, or model
   serialisation) while a training session is in progress. These tasks should only be applied to a
   cold, idle system.

8. **Flag and skip, do not guess.** If a task's instructions do not clearly map to what you find in
   the code, skip that task, flag it with a note explaining the mismatch, and move on. Do not
   invent an interpretation.

---

## Task 1 — Remove dead code

**Goal:** Eliminate files and symbols that are never referenced, reducing bundle size, confusion,
and maintenance burden.

### 1A — Dead component files

**Pattern to find:** Any `.jsx` or `.js` component file that is never `import`ed anywhere in the
codebase, never listed in any router's route table, and never referenced in `index.html` or any
build config.

**Process:**
1. List all `.jsx` files under `frontend/src/`.
2. For each file, search the entire repo for any `import` statement that references it (by filename
   or by the component name it exports).
3. Search all router definitions (e.g. `<Route path=...>`, hash router tables) for any reference to
   the component.
4. If zero references are found across both searches, the file is dead.
5. Before deleting: open the file and confirm it contains no logic that is copy-pasted and used
   elsewhere under a different name. If it does, extract that logic first.
6. Delete the file. Re-run the build. If the build fails, restore the file and report.

### 1B — Dead database files

**Pattern to find:** Any `.db` or `.sqlite` file that is not opened, required, or referenced by
path in any `.js`, `.py`, or `.json` file in the repo.

**Process:**
1. List all `.db` and `.sqlite` files in the repo.
2. For each file, search the entire repo (all `.js`, `.py`, `.json`, `.md` files) for any string
   matching its filename.
3. If zero code references are found (markdown/doc references don't count), the file is orphaned.
4. Confirm the file's contents are not needed (open it with a SQLite viewer; if the schema or data
   appears to be a live system's primary store, stop and report before deleting).
5. Delete the file.

### 1C — Dead backup or draft folders

**Pattern to find:** Any directory in the project root that contains only copies of files already
present elsewhere in the repo, or that is not referenced by any build script, package manifest,
or import path.

**Process:**
1. List all directories in the project root.
2. For each directory that is not a recognised build output (e.g. `dist/`, `__pycache__/`,
   `node_modules/`, `venv/`) and not a source directory named in `package.json` or any import
   path, diff its contents against the rest of the repo.
3. If its contents are duplicates or clearly labelled as old versions, delete the directory.
4. If uncertain, leave it and flag for human review.

### 1D — Unused state fields

**Pattern to find:** Any key in the Python `state` dict (or equivalent central state object) that
is assigned a value at initialisation but is never read or written anywhere else in the codebase.

**Process:**
1. List all keys in the state initialisation dict.
2. For each key, search the entire Python codebase for reads or writes of that key (e.g.
   `state["key"]`, `state.get("key")`).
3. If the only occurrence is the initialisation assignment, the field is unused.
4. Remove the field from the initialisation dict. Run the test suite (or the critical path). If
   anything breaks, restore and report — an unused-looking field sometimes has a side-effect
   dependency via reflection or JSON serialisation.

### 1E — Stale documentation files

**Pattern to find:** Any `.md` or `.txt` documentation file in the repo that describes an older
version of a data schema, model structure, or API that no longer matches the current code.

**Process:**
1. Identify all documentation files.
2. For each, cross-reference the data schemas, model structures, and API signatures it describes
   against the actual code. Note any fields, constants, or counts that differ.
3. Do **not** delete these files. Instead, add a clearly visible `> ⚠️ STALE — last accurate as of
   [date]. See [current file] for the live schema.` callout at the top of each stale file.
4. This preserves historical context while preventing future confusion.

---

## Task 2 — Fix the lock system

**Goal:** Make the workstation lock reliable, default-on, and resistant to bypassing.

### 2A — Enable lock by default

**Pattern to find:** Any boolean flag, variable, or config field that controls whether the
workstation lock fires when an anomaly is detected, whose default value is `false`, `disabled`,
or `0`.

**Process:**
1. Search the entire codebase for the variable that gates lock behaviour. Check both the Python
   side (auth orchestrator) and the Electron side (main process module-level variables).
2. For each such flag, change its default value to `true`/enabled.
3. Ensure the UI provides a toggle to disable it (the setting should be opt-out, not opt-in).
4. Verify the critical path: trigger a lock state manually, confirm the lock window appears.

### 2B — Fix the challenge wrong-answer fast-path

**Pattern to find:** Any code path in the lock screen challenge where a scoring event (e.g.
`SCORE_CHALLENGE`) can be triggered before a multi-step task sequence is complete. Specifically,
look for branches where an incorrect answer causes an immediate scoring call that bypasses
remaining task steps.

**Process:**
1. Map the lock screen challenge state machine (all states and transitions).
2. Identify any transition that fires the final scoring event before all task steps have collected
   data.
3. Refactor so the scoring event can only fire after all steps have completed. If a step fails
   (wrong answer, timeout), set a failure flag in local state but continue the remaining steps so
   the full input dataset is collected before scoring.
4. Verify: give a wrong answer early in the challenge. Confirm the remaining tasks still execute
   and scoring fires at the end.

### 2C — Harden the lock window against dismissal

**Pattern to find:** Any application-level quit, close, or exit handler that does not check whether
a lock is currently active before allowing the action to proceed.

**Process:**
1. Find the Electron event handler(s) for `before-quit`, `close`, and `window-all-closed`.
2. In each handler, add a guard: if a lock window is currently active and not yet unlocked, cancel
   the quit/close event and re-focus the lock window instead.
3. Ensure this guard does not block legitimate quit after successful unlock.
4. Test: trigger a lock, then attempt to close the app. Confirm it is blocked. Unlock, then close.
   Confirm it closes normally.

### 2D — Fix model file path for packaged builds

**Pattern to find:** Any path where model files (`.pkl` or equivalent serialised model files) are
read from or written to using a hardcoded or CWD-relative path that would break when the
application is packaged (i.e. when the working directory changes or becomes read-only).

**Process:**
1. Find all file-open, file-write, and file-path construction calls for model files in the Python
   backend.
2. Find the corresponding path passed in (or derivable) from the Electron main process — the
   Electron process has access to the system's user data directory, which is always writable.
3. Pass the user data directory to the Python process via an environment variable set at spawn
   time. Name it clearly (e.g. `BIOAUTH_DATA_DIR`).
4. Update the Python backend to read `BIOAUTH_DATA_DIR` from the environment, falling back to a
   sensible writable default (e.g. `~/Documents/bio-auth/`) if the variable is not set.
5. Verify: with the new path, train a model, restart the app, confirm the model loads.

---

## Task 3 — Fix the ML pipeline

**Goal:** Make training and inference reliable and free of threading hazards.

### 3A — Thread-safe shared state

**Pattern to find:** Any mutable shared dict or object in the Python backend that is read or written
by more than one thread without a threading lock protecting the access.

**Process:**
1. Identify all threads spawned in the Python entry point and all callback functions they invoke.
2. Map which shared state objects (dicts, lists, counters) are accessed by more than one thread.
3. For each shared object with multi-thread access, introduce a `threading.Lock` (or `RLock` if the
   same thread may re-enter the lock).
4. Wrap every read-modify-write operation on those objects in a `with lock:` block.
5. Be careful: do not hold the lock while calling any blocking I/O (file writes, stdout flush). Do
   the computation under the lock, then release before writing.
6. Verify: run a 5-minute verify session. Confirm no exceptions related to dict mutation.

### 3B — Robust Python process launch

**Pattern to find:** Any hardcoded absolute or relative path to a Python executable or virtual
environment that would fail if the venv is not present at exactly that path, or if the OS is not
Windows.

**Process:**
1. Find the Python process spawn call in the Electron main process.
2. Replace the hardcoded path with a resolution function that tries, in order:
   - The venv-relative path (existing behaviour, Windows).
   - The venv-relative path with a Unix path separator (`venv/bin/python3`).
   - `python3` on the system PATH.
   - `python` on the system PATH.
3. If none of the above resolves to an executable, show a user-visible error dialog before
   attempting to spawn — do not fail silently.
4. Log the resolved path at startup so it appears in Electron's console for debugging.

### 3C — Python process respawn on crash

**Pattern to find:** The exit event handler for the spawned Python child process. Check whether it
attempts to respawn the process or simply allows the app to continue silently without a backend.

**Process:**
1. Find the child process exit event handler.
2. Add respawn logic: on unexpected exit (exit code ≠ 0 or signal kill), wait 1–2 seconds, then
   re-spawn using the same resolved executable and arguments from Task 3B.
3. After respawn, re-send the last `SET_USER` command so the new process picks up the correct
   user context.
4. Cap respawn attempts at 3 within any 60-second window. After 3 failures, stop retrying and
   show a persistent error in the UI.
5. Send an IPC message to the renderer after each respawn attempt so the dashboard can show a
   "Reconnecting…" state.

### 3D — Disable or gate the adaptation sub-model when probes are off

**Pattern to find:** Any ML sub-model in the inference ensemble that is trained on and evaluated
against inputs that are constant or near-constant when a dependency feature (the probe system) is
disabled.

**Process:**
1. Find the sub-model(s) in the inference ensemble that receive adaptation probe metrics as their
   primary inputs.
2. Find the flag that controls whether the probe system is active.
3. When the probe flag is disabled, exclude that sub-model's score from the ensemble's worst-score
   aggregation — do not pass it a constant neutral value and score it anyway.
4. Ensure the exclusion is reflected in the metric vote output sent to the UI (the sub-model's vote
   should show as `null` / inactive, not as a clean vote).
5. Verify: disable probes, run a verify session, confirm the adaptation sub-model vote is inactive.

### 3E — Tiered training threshold

**Pattern to find:** A single hardcoded constant for the minimum number of sessions required before
training can complete, used as a hard gate with no intermediate states.

**Process:**
1. Find the constant and the code that checks it.
2. Introduce two thresholds: a `BASELINE_SESSIONS` (lower, e.g. 25 — enough for initial model
   fit) and a `CONFIDENT_SESSIONS` (higher, current value, e.g. 50 — full confidence).
3. Allow training to complete at `BASELINE_SESSIONS` but mark the model as `low_confidence`.
4. Include the `low_confidence` flag in the model bundle and in the `metrics` IPC payload.
5. In the UI, show a confidence indicator that fills from 0% to 100% between the two thresholds.
   Do not block the user from starting verification at `BASELINE_SESSIONS`, but show a clear
   notice that the model is still improving.

---

## Task 4 — Real cognitive probe stimulus

**Goal:** Make the probe system collect real motor-response data by showing the user an actual
visible stimulus.

### 4A — Deliver the probe stimulus to the renderer

**Pattern to find:** The probe scheduler in the Electron main process — the component that fires
`PROBE_START` and `PROBE_END` commands to the Python process. Check whether it also sends any
corresponding message to the React renderer to display a visible indicator.

**Process:**
1. Find the probe scheduler.
2. After sending `PROBE_START` to Python, also send an IPC event to the renderer containing the
   probe target position, displacement, and duration.
3. After the probe window closes, send a corresponding IPC event to the renderer to dismiss the
   indicator.
4. Ensure the positions sent are in renderer coordinate space (account for window position and
   device pixel ratio).

### 4B — Build the probe indicator component

**Pattern to find:** The dashboard or root component where a floating, non-interactive overlay
could be mounted. Look for where other overlays (modals, unlock challenge) are rendered.

**Process:**
1. Create a new component (e.g. `ProbeIndicator`) that:
   - Listens for the IPC probe-start event from Task 4A.
   - Renders a small (10–14px), subtly styled floating element at the displaced screen position.
   - Is visually unobtrusive but noticeable — the user should see it without a jarring interrupt.
   - Auto-dismisses after the probe window duration.
   - Does not capture focus or interfere with the user's current action.
2. Mount this component inside the main dashboard, not as a separate window.
3. Verify: watch the console for `probe_result` messages after the indicator appears. Confirm
   ARM/MRC/HRR/SOR values are non-constant (i.e. the user's cursor movement toward the indicator
   is being captured).

### 4C — Replace generic lock challenge questions with cognitive micro-tasks

**Pattern to find:** The lock screen challenge's question/answer stage — any section that uses
static pre-written questions (arithmetic, trivia, or similar) as the unlock gate.

**Replacement pattern:** Replace static Q&A with two or three short timed tasks that collect
behavioural biometric data as the user completes them. Suitable task types:

- **Reaction tap:** A target appears at a random position on screen. The user must click it within
  a time window. Measures reaction time and click accuracy — both captured as mouse events.
- **Pattern recall:** Show a brief pattern (e.g. a small highlighted grid) for 1.5 seconds, then
  ask the user to reproduce it by clicking cells. Measures visual memory and motor precision.
- **Drag sequence:** Present 3–4 labelled items out of order. The user drags them into the correct
  sequence. Measures motor planning and drag velocity.

**Process:**
1. Each task must start collecting mouse and keyboard events the moment it begins, not after
   completion.
2. All tasks must complete before `SCORE_CHALLENGE` is fired — there is no early exit path.
3. Task failure (timeout, wrong answer) sets a failure flag in state but does not skip remaining
   tasks.
4. The final `SCORE_CHALLENGE` payload includes the full mouse event stream from all tasks plus
   any failure flags so Python can weight the score accordingly.
5. Verify: complete the challenge normally. Confirm `challenge_result` shows a passing score.
   Deliberately fail one task. Confirm the remaining tasks still run. Confirm `challenge_result`
   reflects the failure.

---

## Task 5 — System-level refinements

**Goal:** Smooth out friction points across the whole system without introducing new complexity.

### 5A — Remove the external image dependency in the login screen

**Pattern to find:** Any `url(...)` in a CSS rule, `<img src="...">`, or `backgroundImage` style
that loads from an external CDN or remote server at runtime in the login or auth screen.

**Process:**
1. Find the external image reference.
2. Replace it with either: a local asset (copy the image into the project's assets folder), or a
   pure CSS background (gradient, geometric pattern, or colour field) that matches the app's
   visual tone.
3. Verify: disconnect from the internet and open the login screen. It should render correctly.

### 5B — Remove the hardcoded default admin account

**Pattern to find:** Any code in the auth server that inserts a default user account with a
hardcoded username and password when the user database is empty on first run.

**Replacement pattern:**
1. Remove the auto-insert.
2. Instead, when `GET /api/users` returns an empty list, have the React app route directly to a
   registration screen with a message like "Create your first account to get started."
3. The first account created on an empty system is automatically the administrator.
4. Verify: delete the users database, restart the app, confirm it shows the first-run registration
   flow instead of the normal login form.

### 5C — Authenticate the user-list endpoint

**Pattern to find:** Any REST endpoint on the auth server that returns a list of registered
usernames without requiring any authentication token, session, or credential.

**Process:**
1. Find the endpoint.
2. Add a shared-secret header check: Electron generates a random token at startup (`crypto.randomUUID()`
   or equivalent), stores it in a module-level variable, passes it to the React renderer via a
   context bridge API, and passes it to the auth server as an environment variable.
3. The auth server rejects any request to the user-list endpoint that does not include the token
   in a request header (e.g. `X-Internal-Token`).
4. Update all React `fetch()` calls to this endpoint to include the header.
5. Verify: use `curl` to call the endpoint without the header. Confirm `401` is returned.

### 5D — Persist login session across restarts

**Pattern to find:** The point in the app startup flow where the user is always prompted to log in,
even when a previous session was valid and recently active.

**Process:**
1. On successful login, write a session record to a local file in the user data directory
   containing: the username and an expiry timestamp (e.g. 24 hours from now).
2. On Electron startup, before showing the login screen, check for a valid (non-expired) session
   file.
3. If a valid session exists, skip the login screen and proceed directly to the dashboard, issuing
   `SET_USER` to the Python process automatically.
4. On explicit logout, delete the session file.
5. Do not store the password — only the username and a validity timestamp.
6. Verify: log in, close and reopen the app within the session window. Confirm it goes directly to
   the dashboard. Wait for the session to expire (or set a short TTL for testing), reopen, confirm
   it shows the login form.

### 5E — Surface Python backend status in the UI

**Pattern to find:** The telemetry data listener in the Electron main process. Check whether there
is any watchdog that detects when the Python process has stopped emitting data.

**Process:**
1. Add a last-received timestamp that updates every time a telemetry message arrives from Python.
2. Start a timer that checks this timestamp every 10 seconds.
3. If no telemetry has arrived for more than 15 seconds, send an IPC event to the renderer with a
   `status: "offline"` payload.
4. When telemetry resumes, send `status: "online"`.
5. In the dashboard, show a clearly visible but non-alarming banner when status is `offline`
   (e.g. "Sensor offline — reconnecting"). Dismiss it automatically when status returns to online.
6. Do not conflate this with an anomaly alert — it is a system health indicator only.

### 5F — Persist the forensic event log

**Pattern to find:** The in-memory log array in the dashboard that is reset every time the app
restarts or the component unmounts.

**Process:**
1. After each new log entry is appended, write the full log array to a local file in the user data
   directory (e.g. `sentry_events.json`).
2. On dashboard mount, read this file and pre-populate the log array with historical entries.
3. Cap the stored log at a maximum of 500 entries (oldest entries dropped first).
4. Do not write to the file on every single telemetry tick — debounce writes so they happen at
   most once every 10 seconds or when a significant event (state change, anomaly, lock) occurs.
5. Verify: generate some log entries, close and reopen the app, confirm historical entries appear.

---

## Completion checklist

Run this checklist after all tasks are done, in order:

- [ ] Full-repo import/reference audit confirms no dangling imports to deleted files.
- [ ] Build completes without errors or warnings related to changed files.
- [ ] App starts, Python daemon connects, no errors in console.
- [ ] Login with a non-seed account succeeds.
- [ ] Dashboard loads, telemetry flows within 10 seconds.
- [ ] Probe indicator appears on screen at the correct position during a probe event.
- [ ] Sensitivity sliders adjust scoring in real time.
- [ ] Trigger a lock state — lock window appears. OS lock fires.
- [ ] Complete the challenge — dashboard returns to AUTH_OK.
- [ ] Close and reopen the app — session is restored automatically.
- [ ] Disconnect internet — login screen background renders correctly.
- [ ] Forensic log survives an app restart.
- [ ] `GET /api/users` without auth header returns 401.

---

*Bio-Auth MK3 engineering prompt — generated 2026-04-26.*
