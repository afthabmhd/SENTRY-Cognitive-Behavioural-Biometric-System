# Bio-Auth MK2 — Project Diary

---

✅ Week 1

🗓 Day 1

Today we started building the core Bio-Auth daemon. We implemented keyboard and mouse data capture at 100Hz and began storing the captured data in SQLite for further analysis.

🗓 Day 2

We implemented basic cognitive metrics such as Pause-to-Action Ratio and tested the stability of the data capture module. The initial project folder structure and modular layout were finalized.

---

✅ Week 2

🗓 Day 1

Today we worked on designing the enrollment workflow for collecting user interaction samples. We structured how cognitive scores would be computed during enrollment.

🗓 Day 2

We enabled real-time communication using WebSockets and displayed live cognitive scores on the dashboard. We debugged and fixed asynchronous communication delays.

---

✅ Week 3

🗓 Day 1

We identified reliability issues with the previous input capture method and replaced pynput with pywin32 and win32api for more stable Windows-level input capture.

🗓 Day 2

Administrator mode was enabled to ensure full system-level event access. We also implemented advanced cognitive feature calculations to improve behavioral profiling.

---

✅ Week 4

🗓 Day 1

We fixed a UI communication mismatch that was preventing real-time updates from appearing on the dashboard. After debugging, live data visualization started working correctly.

🗓 Day 2

We optimized system performance by improving buffer handling and stabilizing cognitive metric calculations. The dashboard was migrated to a native PyQt6 interface to enhance responsiveness and reliability.

---

✅ Week 5

🗓 Day 1

We made a significant architectural decision: migrate the frontend from PyQt6 to an Electron + React (Vite) stack. The goal was a more maintainable UI layer with richer component support. We scaffolded the new frontend project, configured Vite, and established the IPC bridge between Electron's main process and the Python daemon using stdin/stdout JSON messaging.

🗓 Day 2

The Python daemon was updated to emit structured JSON payloads over stdout instead of writing to SQLite. We implemented the first version of the `onTelemetryData` IPC channel in `preload.js`, allowing React components to subscribe to live cognitive data. Basic live graphs started rendering in the new Electron window.

---

✅ Week 6

🗓 Day 1

We replaced the ad-hoc scoring logic with a dedicated `MLBackend` class using scikit-learn's Isolation Forest for anomaly detection. The backend was designed to train on raw captured sessions and expose a `verify()` method returning a z-score and state suggestion. Initial training runs on captured data showed promising separation between normal and anomalous patterns.

🗓 Day 2

We introduced the `AuthOrchestrator` — a finite state machine managing transitions between `IDLE`, `AUTH_OK`, `RISK`, and `LOCK` states based on the ML backend's output. The orchestrator used a z-score threshold with a consecutive-session escalation model. We tested state transitions manually by replaying recorded sessions and confirmed the FSM behaved correctly.

---

✅ Week 7

🗓 Day 1

Today we built the `SentinelDashboard` component — a full real-time monitoring view featuring a Risk Assessment area chart, a Kinetic Grid scatter plot for keyboard and mouse dynamics, and a Cognitive Radar chart for the eight core biometric metrics. All charts subscribe to the IPC telemetry channel and update without user interaction.

🗓 Day 2

We implemented user enrollment within the dashboard. A guided calibration flow was added that streams live sessions into a training buffer. When enough quality sessions accumulate, the Isolation Forest is trained and the system transitions from `UNENROLLED` to `AUTH_OK` automatically. The enrollment panel was built as a modal overlay with a session progress counter.

---

✅ Week 8

🗓 Day 1

We designed and implemented the full lock screen system. A dedicated Electron `BrowserWindow` was built to render a fullscreen kiosk lock screen when the system detects potential identity compromise. The lock window is always-on-top, frame-less, and includes a watchdog timer that refocuses it every two seconds to prevent circumvention. The main dashboard window is hidden while the lock is active.

🗓 Day 2

The `LockScreen` component was built with three sequential verification stages: a mouse target acquisition task (six targets scattered across the screen), a mental arithmetic puzzle (three timed multiple-choice questions), and a biometric scoring stage. Passing the challenge calls `triggerUnlockSuccess()` over IPC, restoring the main window. Failure resets the challenge for a retry.

---

✅ Week 9

🗓 Day 1

We refactored the entire ML pipeline around a per-metric voting model. Instead of a single composite z-score, the system now operates eight independent single-metric Isolation Forests — one per cognitive signal (SE, KDV, DFT, HHE, PAR, MJA, SWV, ECR). Each metric votes independently, and the FSM now triggers based on how many metrics vote anomalous rather than a single threshold. This makes the system significantly more robust to noise in individual channels.

🗓 Day 2

The `AuthOrchestrator` was fully rewritten to accept `vote_count` and `active_metric_count` as its primary inputs. A configurable `lock_threshold` was introduced — the number of metrics that must simultaneously flag anomalies before a lock is triggered. We added `SET_LOCK_THRESHOLD` as a new IPC command so the user can tune sensitivity at runtime from the dashboard without restarting the system.

---

✅ Week 10

🗓 Day 1

We implemented the `UnlockChallenge` overlay component within the dashboard — a lighter alternative to the full lock window for cognitively prompted re-verification. It presents three stages: a typing passage task (for keystroke rhythm capture), a mouse target sequence (six targets for movement profiling), and a scroll-and-read passage (for scroll pacing). The biometric data gathered during the challenge is scored by the Python backend and a pass/fail result is returned over the `challenge_result` IPC channel.

🗓 Day 2

Remaining wiring issues were resolved. The LOCK SCREEN button was corrected to send a `TRIGGER_LOCK` command through Electron IPC rather than navigating React routes, ensuring the real fullscreen kiosk flow is used consistently. Puzzle answer validation was added to the lock screen so that selecting an incorrect option immediately terminates the challenge rather than silently advancing. The `triggerUnlockFailed()` IPC call was added on challenge failure, completing the full round-trip signalling between the lock window and Electron's main process.
