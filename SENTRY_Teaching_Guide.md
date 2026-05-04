# SENTRY (Bio-Auth MK2): Technical Teaching Guide

Welcome to the SENTRY system architecture and implementation guide. This document is designed to take you, step-by-step, through the entire lifecycle of a biometric authentication event—from the moment a user moves their mouse, to the machine learning evaluation, all the way to a potential system lock.

---

## 1. System Architecture: The Three Pillars

SENTRY is not a single monolith; it is a distributed local system consisting of three distinct processes running simultaneously.

### The Three Processes
1. **The Python Daemon (`daemon.py`, `ml_backend.py`)**: The heavy lifter. It captures raw OS events, computes behavioural features, runs the machine learning models, and maintains the state machine.
2. **The Electron Main Process (`frontend/main.js`)**: The desktop orchestrator. It manages the application lifecycle, creates the UI windows (including the fullscreen lock screen), and acts as a bridge between the frontend and the Python backend.
3. **The Node Auth Server (`frontend/auth_server.js`)**: A lightweight Express server running locally on port 3001. It handles traditional credential management (passwords via bcrypt) and stores persistent training data paths in an SQLite database (`users.db`).

### How They Talk (Inter-Process Communication)
* **Electron ↔ Python**: They communicate via standard input/output (`stdin` and `stdout`). The Python script prints JSON strings (NDJSON - Newline Delimited JSON). Electron listens to `stdout.on('data')`, parses the JSON, and sends it to the UI. Electron sends commands back by writing JSON to Python's `stdin`.
* **Electron ↔ Node Auth Server**: Electron makes standard HTTP `fetch()` requests (e.g., `POST /api/auth/login`) to the local Express server to verify passwords before granting access to the biometric dashboard.

**The Overall Pipeline**: OS Input → Python captures it → Python extracts features → ML scores it → FSM updates state → Python prints JSON → Electron reads it → Electron forwards to React via IPC → React updates the UI.

---

## 2. The Python Pipeline

The core logic lives in Python. Every 3 seconds, a "micro-session" is processed.

### The 5-Step Flow
1. **Capture (`daemon.py`)**: The `pynput` library constantly listens for mouse movements, clicks, and keystrokes, storing them in memory.
2. **Snapshot**: Every 3.0 seconds, `daemon.py` slices the recorded events, clears the buffer, and passes the slice to the mapper.
3. **Feature Extraction (`cognitive_mapper.py`)**: The raw coordinates and timestamps are converted into 8 mathematical representations of *behaviour* (see below).
4. **ML Scoring (`ml_backend.py`)**: The features are fed into trained Isolation Forest models. The models return a score representing how "normal" this behaviour looks compared to the user's historical data.
5. **Finite State Machine (`auth_orchestrator.py`)**: The FSM takes the ML score and decides the system state: `IDLE` (no input), `AUTH_OK` (verified), `RISK` (one suspicious session), or `LOCK` (multiple anomalous sessions).

### The 8 Cognitive Feature Dimensions
Why do we measure these specific things? Because physical biometrics (fingerprints) prove *who* logged in, but behavioural biometrics prove *who is still sitting there*.

* **SE (Saccade Entropy)**: The randomness of cursor movements. Are you moving in straight lines (low entropy) or sweeping arcs (high entropy)?
* **KDV (Key Dwell Variability)**: How consistently long you hold down a key before releasing it.
* **DFT (Digram Flight Time)**: The speed at which you transition from one key to the next.
* **HHE (Hick-Hyman Entropy)**: Based on Hick's Law—how long it takes you to click a target based on how far away it is (decision complexity).
* **PAR (Pause Action Ratio)**: Do you type in bursts and pause to think, or do you stream inputs continuously?
* **MJA (Mouse Jerk Acceleration)**: The derivative of velocity. It measures micro-tremors in your hand and how abruptly you stop the mouse over a target.
* **SWV (Scroll Wheel Variance)**: The cadence and speed at which you scroll through documents.
* **ECR (Error Correction Rate)**: The ratio of backspaces/deletes to normal keystrokes.

### The Finite State Machine (FSM) Transitions
The FSM in `auth_orchestrator.py` provides *hysteresis* (buffer against noise).
* **IDLE**: No inputs detected.
* **AUTH_OK**: Normal behaviour.
* **RISK**: One session came back as an anomaly. The system is watching closely but won't lock yet (prevents false positives from random desk bumps).
* **LOCK**: Two consecutive anomalous sessions trigger a lock. Electron is told to throw up the fullscreen lock window.

---

## 3. Machine Learning Concepts (Plain English)

### Anomaly Detection vs. Classification
Why not use standard classification (like a neural network that predicts "User A" vs "Hacker")? Because we only have training data for the *legitimate user*. We have no idea what a hacker's typing looks like. Anomaly detection models only learn "normal." Anything that doesn't look like "normal" is flagged as anomalous.

### Isolation Forest Concept
Imagine a forest of decision trees. Instead of using rules to classify data, Isolation Forest randomly picks a feature and randomly splits the data over and over.
* **Normal data** is clustered densely together. It takes many random splits to isolate a single normal session.
* **Anomalous data** sits far away from the cluster. It gets isolated very quickly (in just a few splits).
The model measures the *path length* (how many splits it took). Short path = Anomaly.

### The `decision_function()` Score
The model doesn't output "yes" or "no." It outputs a continuous number (e.g., `0.15`, `-0.05`).
* **Positive numbers**: Normal behaviour.
* **Negative numbers**: Anomalous behaviour.

### Thresholds
A threshold is the line in the sand. By default, anything `< 0.0` is an anomaly. In SENTRY, we adjust this threshold using the **Sensitivity sliders** in the UI to make the system more forgiving or more strict.

### The Sub-Model Architecture
If you are only typing, your mouse features are empty. If you feed empty mouse features to a single massive model, it will think you are an anomaly!
SENTRY uses a *mixture of experts*:
1. **kb_model**: Trained only on keyboard features.
2. **mouse_model**: Trained only on mouse features.
3. **bs_model**: Trained only on backspace/scroll features.
4. **combined_model**: Trained on everything.
5. **adapt_model**: Trained on cognitive probe responses.
A sub-model is *only* asked to vote if its specific features were present in the 3-second window.

### Worst-Score Ensemble & Voting
SENTRY is a conservative security system. We take the score from all active sub-models and pick the **worst (lowest) score**. If *any* sub-model thinks you are an imposter, the whole ensemble flags it. Each sub-model casts a boolean (True/False) vote if its score dips below the threshold.

### StandardScaler Normalisation
Mouse Jerk might have values around `5000`, while Error Rate is between `0.0` and `0.15`. If you feed these raw numbers into a model, the huge numbers will dominate. `StandardScaler` squashes all features so they have a mean of 0 and a variance of 1.
*Crucial detail*: You must save the scaler during training and use the *exact same scaler* during live verification.

### Quality Session Gate & Deduplication
If you walk away from your desk, the system logs hundreds of "0 input" sessions. If we trained on this, the model would think "doing nothing" is your primary behaviour.
* **Quality Gate**: Discards sessions with fewer than 3 active features.
* **Deduplication (JSON Hashing)**: Prevents identical repeated sessions (like holding down the 'W' key in a game) from skewing the training data.

### The Enrollment Minimum
We require a specific number of sessions (`TARGET_TRAINING_SESSIONS`) before the model compiles. If we trained on just 10 seconds of data, the model's idea of "normal" would be too narrow, causing massive false positives.

### EMA Smoothing (Exponential Moving Average)
Humans are noisy. You might drop your mouse or mash the keyboard once.
Instead of relying on a single 3-second score, we use EMA.
`Smoothed Score = (0.15 * New Score) + (0.85 * Previous Score)`
This means a single bad session only shifts the score slightly. It takes a sustained pattern of bad behaviour to drag the smoothed score below zero.

### The Adapt Sub-Model & Cognitive Probes
A "Probe" is a covert UI challenge. SENTRY randomly shifts the mouse cursor by 20-60 pixels. We measure:
* **ARM (Action Reaction Mismatch)**: How long it takes you to correct the cursor.
* **MRC (Motor Reflex Cost)**: The physical efficiency of the correction.
Because probes only happen every 30-90 seconds (using a Poisson-like random interval to prevent predictability), these metrics *decay* back to a neutral state between probes.

### Contamination Parameter
When training an Isolation Forest, you have to tell it: "Assume X% of this training data is garbage/anomalies." We set this to a low number (e.g., `0.05` or 5%), meaning the model expects your training data to be mostly pure.

### False Positives vs True Shape
A false positive is when the system locks *you* out. SENTRY reduces this via the Quality Gate, EMA Smoothing, and the FSM 2-session buffer.
**Fundamental Limitation**: The model learns the *shape* of your behaviour. If you break your arm, or buy a vastly different mouse, your behaviour changes shape. The system will lock you out because you no longer look like your historical self. It must be retrained.

---

## 4. The Electron + React Layer

Electron is a framework that lets you build a **desktop application using web technologies** (HTML, CSS, JavaScript/React). Think of it as a miniature Chrome browser window, but without the address bar — and with the ability to do things a normal browser can't, like reading files, spawning other programs, and sitting in your system tray.

SENTRY's frontend is built with Electron because it needs to:
1. Launch the Python backend as a background process.
2. Receive a continuous stream of data from Python.
3. Draw a fullscreen lock window that sits above all other applications.
4. Access local files (session data, event logs).

None of these are possible in a normal browser tab.

---

### `main.js` — The Electron Brain

`main.js` is the **heart** of the Electron application. It is the first file that runs when the app starts. It does not display anything itself — its job is to orchestrate everything else.

**Launching the App Window:**
When `app.whenReady()` fires (the desktop environment is ready), `main.js` creates a `BrowserWindow` — the actual visible window. It tells this window to load `http://localhost:5173` (the Vite dev server running the React app). In a production build, it loads a local HTML file instead.

**Spawning Python:**
Immediately after the window opens, `main.js` calls `spawn(pythonPath, ['-u', 'main.py', '--user', userArg])`. This is like double-clicking `main.py` in a terminal — it starts Python as a completely separate OS process running silently in the background. Electron holds a reference called `pythonProcess` which gives it a direct pipe into Python's input and output streams.

The `-u` flag is important: it tells Python to run in **unbuffered mode**, which means every `print()` or `sys.stdout.write()` is sent to Electron immediately instead of being held in a buffer.

**Why does `main.js` need to resolve the Python path?**
On different machines, Python might be at `venv/Scripts/python.exe` (Windows), `venv/bin/python3` (Linux/Mac), or just `python3` on the system PATH. `main.js` contains a `resolvePythonPath()` function that checks for each of these in order and uses the first one it finds. If none exist, it shows an error dialog box.

**Security Token (`internalToken`):**
When `main.js` boots, it generates a random UUID (a unique string like `a3f7-...`). This token is secretly passed to Python via an environment variable (`BIOAUTH_INTERNAL_TOKEN`). Python includes this token in every JSON message it sends. Electron checks the token before trusting any message. This prevents malicious scripts from injecting fake telemetry data into the app.

**Handling Window Focus:**
`main.js` listens for the window gaining and losing focus (`mainWindow.on('focus', ...)` and `'blur'`). It sends a `WINDOW_FOCUS` command to Python so Python can stop collecting input events when the user switches to another application — avoiding false anomaly detections from input in other programs.

---

### `preload.js` — The Security Bridge

**The fundamental problem:** The Electron window runs a Chromium (browser) engine. For security, browser JavaScript is sandboxed — it cannot read your files, spawn processes, or use Node.js APIs. But our React app *needs* to communicate with `main.js`.

**The solution:** `preload.js` is a script that runs in a special privileged environment — it has access to Node.js APIs (`ipcRenderer`) but also has access to the browser window (`window`). It is the **only** file that bridges both worlds.

`contextBridge.exposeInMainWorld('electronAPI', { ... })` creates a safe, whitelist-only API on `window.electronAPI`. React can *only* use the specific functions listed here — nothing more. For example:

- `window.electronAPI.sendCommand(str)` — lets React send a command JSON string to Python via `main.js`.
- `window.electronAPI.onTelemetryData(callback)` — lets React register a function to be called every time new telemetry arrives from Python.
- `window.electronAPI.sessionRead()` / `sessionWrite()` / `sessionClear()` — lets React read and write session persistence data (so you don't have to log in again every time you open the app).
- `window.electronAPI.triggerUnlockSuccess()` — lets the Lock Screen tell `main.js` that the user has successfully authenticated, so the main window can be restored.

**Why does every `onX` function return a cleanup function?**
When React registers an IPC listener (`ipcRenderer.on(...)`), that listener stays active in memory forever unless you explicitly remove it. If a React component mounts, registers a listener, then unmounts (user navigates to a different screen), and you don't clean up, the old listener keeps running as a ghost — receiving data and trying to update a component that no longer exists. This causes memory leaks and bugs. The returned cleanup function calls `ipcRenderer.removeListener(...)` and is invoked by React's `useEffect` cleanup mechanism automatically.

---

### The Phase State Machine (`App.jsx`)

The React app's `App.jsx` uses a single state variable (`phase`) to decide which screen to show the user. This is a simple **Finite State Machine** at the UI level.

| Phase | What's shown | How you enter it |
|---|---|---|
| `LOGIN` | Login form | App startup, or session expiry |
| `DASHBOARD` | Live monitoring UI | Successful password authentication |
| `LOCK` | Fullscreen lock screen | Python sends a `LOCK` state |

**How does the transition from DASHBOARD to LOCK work?**

The lock is not triggered by changing the React `phase` variable. Instead, `main.js` does something more aggressive — it **hides the main window** entirely and **creates a brand new `BrowserWindow`** configured as:
- `fullscreen: true` — takes up the entire screen.
- `alwaysOnTop: true` — sits above all other applications.
- `kiosk: true` — prevents the user from minimising or closing it.
- `frame: false` — removes the title bar and window controls.

This new window loads the React app at the `/lock` route, which renders the `LockScreen.jsx` component. This approach is much more secure than just showing a component inside the existing window — because the existing window is completely hidden and cannot be brought back by clicking the taskbar.

**The Lock Watchdog:**
A `setInterval` runs every 2 seconds while the lock window is active. It calls `lockWindow.show()` and `lockWindow.focus()` — ensuring that even if the user tries to Alt-Tab away or use keyboard shortcuts to hide the window, it springs back immediately.

**Blocking App Quit While Locked:**
`main.js` intercepts the `before-quit` event. If `lockWindow` is open, it calls `event.preventDefault()` — cancelling the quit. The user cannot close the app at all while locked. The only exit is successful biometric re-authentication.

---

### The Full Telemetry Flow (Step by Step)

This describes the complete journey of a single anomaly detection event from Python to the screen:

1. **Python computes a session** — every 3 seconds, `main.py` finishes a micro-session and calls `ml_backend.py` to get a score.

2. **Python prints JSON** — Python calls `sys.stdout.write(json.dumps(payload) + '\n')` and `sys.stdout.flush()`. The payload looks like:
   ```json
   {"type": "metrics", "data": {"state": "RISK", "z_score": -0.08, "features": {...}}}
   ```

3. **Electron's `stdout` listener fires** — `pythonProcess.stdout.on('data', ...)` receives the bytes. It converts them to a string, splits by `\n`, and `JSON.parse()`s each line.

4. **Electron routes the message** — based on `parsed.type`, `main.js` decides what to do:
   - `"metrics"` → forward to the React dashboard via `mainWindow.webContents.send('telemetry-data', parsed.data)`.
   - If `parsed.data.state === 'LOCK'` → call `triggerLock()` to spawn the lock window.
   - `"alert"` → forward as a notification banner.
   - `"challenge_result"` → forward to the lock screen (after the user types their password to re-authenticate).

5. **React's `useEffect` listener fires** — in `SentinelDashboard.jsx`, a `useEffect` registered `window.electronAPI.onTelemetryData(callback)` on mount. When the IPC message arrives, this callback runs with the fresh data.

6. **React updates state** — `setTelemetry(data)` updates the component's state. React schedules a re-render.

7. **The UI redraws** — the Cognitive Radar (Recharts `RadarChart`) re-renders with new feature values. Risk level bars update. The status badge changes colour. The user sees live feedback.

---

### The Python Auto-Respawn System

Python can crash for unexpected reasons (an OS exception, a corrupted model file, etc.). If Python dies and is never restarted, SENTRY silently stops monitoring — a serious security hole.

`main.js` uses `pythonProcess.on('exit', ...)` to detect unexpected termination. If the exit was not intentional (not a normal exit code 0 or `SIGTERM` from the app closing), it:
1. Waits 1.5 seconds.
2. Calls `spawnPython(lastActiveUser)` to restart Python with the last known user.
3. Re-sends the `SET_USER` and `SET_LOCK_ENABLED` commands to restore Python's state.
4. Sends an alert banner to the React UI so the user knows reconnection happened.

This is capped at **3 respawn attempts within any 60-second window**. If Python crashes 4 times in a minute, it is likely a persistent bug, and continuing to respawn would spin the CPU without achieving anything. After the cap is hit, the user sees a permanent alert: *"Backend crashed repeatedly. Restart the application."*

---

## 5. Viva Question Bank

Test your understanding. You should be able to answer these confidently.

### Architecture & System
1. **Explain the role of NDJSON in SENTRY. Why use standard input/output instead of a REST API between Python and Electron?**
   *(A: NDJSON allows continuous, low-latency streaming of data. Stdout/stdin is much faster and uses less overhead than spinning up an HTTP server just for local inter-process communication.)*
2. **What is the purpose of `preload.js`? What security vulnerability would exist if we didn't use it?**
   *(A: It bridges the secure Node backend with the insecure Chromium frontend. Without `contextIsolation` and `preload.js`, malicious Javascript in the UI could access the user's file system via Node's `fs` module.)*
3. **How does the system ensure the Python process is authentic and hasn't been replaced by malware?**
   *(A: Electron generates a random UUID internal token on boot and passes it to Python. Python must include this token in its JSON payloads to prove its identity to the Auth Middleware.)*

### Machine Learning
4. **Why does SENTRY use Anomaly Detection (Isolation Forest) instead of a Classification algorithm (like Random Forest or a Neural Network)?**
   *(A: Classification requires labeled data for all possible classes [User vs Hacker]. We only have data for the legitimate user, so we model "normal" and flag anything that falls outside that boundary.)*
5. **What does the `contamination` parameter do in an Isolation Forest? What happens if it is set too high?**
   *(A: It tells the model what percentage of the training data should be considered outliers. If set too high (e.g., 20%), the model will aggressively flag normal variations in the user's behaviour as anomalies, leading to massive false positives.)*
6. **Explain why `StandardScaler` must be saved to disk during training and re-loaded during verification.**
   *(A: The scaler learns the mean and variance of the training data. If we don't apply the exact same mathematical transformation to the live data, the model will evaluate the live features on an entirely different scale, causing it to fail instantly.)*
7. **What is the "Worst-Score Ensemble" strategy, and why is it appropriate for a security system?**
   *(A: The system checks multiple sub-models. If *any* sub-model (e.g., the mouse model) flags an anomaly, the entire system flags an anomaly. It prioritizes security over convenience.)*
8. **Why do we separate features into sub-models (kb_model, mouse_model) instead of using one big model?**
   *(A: Because a user might only use the mouse for 10 minutes. If we fed empty keyboard features into a single model, it would interpret the lack of typing as an anomaly. Sub-models are only scored if their specific features are active.)*

### Data Processing & FSM
9. **What is the "Quality Session Gate" in `cognitive_mapper.py`? What problem does it solve?**
   *(A: It drops sessions with fewer than 3 active features. It prevents the model from training on idle data or statistical noise.)*
10. **Explain how EMA (Exponential Moving Average) prevents false positives from single-event noise (like dropping the mouse).**
    *(A: EMA blends the current score with the historical score [e.g., 85% old, 15% new]. A single bad session only slightly depresses the average; it requires sustained anomalous behaviour to trigger a lock.)*
11. **Describe the transition from `AUTH_OK` to `LOCK` in the Finite State Machine. Why doesn't it jump directly to `LOCK`?**
    *(A: `AUTH_OK` -> `RISK` (1 anomaly) -> `LOCK` (2 anomalies). This provides hysteresis, buffering the system against momentary glitches or noise.)*
12. **Why do metrics like `MJA` (Mouse Jerk) use the `median` instead of the `mean` when calculating acceleration over a 3-second window?**
    *(A: The mean is easily skewed by a single massive outlier (e.g., bumping the mouse against the keyboard). The median ignores these extreme single events and represents the true typical movement.)*

### Edge Cases & Security
13. **If a user breaks their right arm and starts using the mouse with their left hand, what will SENTRY do?**
    *(A: It will consistently lock them out. SENTRY learns the physical shape of behaviour, not logical rules. The user must purge their telemetry and recalibrate the model for their left hand.)*
14. **What is a "Cognitive Probe" and why do the probe metrics (like ARM) decay over time?**
    *(A: A covert challenge, like shifting the cursor slightly, to measure reaction time. Because probes happen rarely, the score decays back to neutral between probes so a stale reaction time doesn't permanently ruin the user's score.)*
15. **Where are passwords stored, and how are they secured?**
    *(A: In the SQLite `users.db`, managed by the Node server. They are hashed using `bcrypt`, so the plaintext password is never stored on disk.)*
