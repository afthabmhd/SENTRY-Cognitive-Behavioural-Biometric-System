# Bio-Auth MK2 — Complete AI Context Document

> ⚠️ **STALE — last accurate as of 2026-04-13. This document describes the pre-MK3 codebase.**
> Key differences from current code:
> - **Model bundle** was a 4-tuple `(clf_combined, clf_kb, clf_mouse, clf_bs)` — now a `dict` with keys `ensemble`, `per_metric`, `scaler` (5 ensemble + 12 per-metric IsolationForests + StandardScaler).
> - **`MIN_SESSIONS_REQUIRED`** was described as 30 — now **50** (with a `BASELINE_SESSIONS = 25` low-confidence tier added in MK3).
> - **Adaptation metrics** (ARM, MRC, HRR, SOR) and the `adapt` sub-model were added after this doc was written.
> - **`idle_timeout`** field in `state` dict has been removed (was always unused).
> - **`CalibrationPage.jsx`** and both `bioauth.db` files have been deleted.
> See `BIOAUTH_MK3_ENGINEERING_PROMPT.md` and the conversation briefing artifact for the live schema.

> **Purpose:** This document provides a complete, self-contained technical reference for an AI assistant (or developer) to fully understand, debug, and extend the Bio-Auth MK2 project without access to any other files. Every section is exhaustive and precise.

---


## 1. Project Overview & Purpose

### What It Does

Bio-Auth MK2 is a **desktop-native, continuous cognitive biometric authentication system** that passively and silently verifies the identity of the currently logged-in user in real time. It runs invisibly in the background while the user works normally. It does not ask the user to do anything special — it simply watches their mouse movement and keyboard typing patterns, maps those raw inputs to higher-order cognitive signals, and continuously compares the live cognitive fingerprint against a trained baseline model to detect anomalies (i.e., "this doesn't feel like the real user").

### What Problem It Solves

Traditional authentication (`you know a password`) happens once at login and then trusts the user for the entire session. If an attacker manages to sit down at an already-logged-in machine — physically or remotely — there is no secondary check. Bio-Auth solves this by continuously re-verifying identity throughout the session using involuntary, unconscious behavioral-cognitive signals that are extremely hard to replicate.

Unlike simple behavioral biometrics (e.g., raw typing speed), Bio-Auth maps inputs to **cognitive constructs** (visual search strategy, working memory load, motor automaticity, decision-making tempo), which are more stable, more person-specific, and much harder to observe and mimic.

### Who Consumes This System

- The **Electron desktop application** (`frontend/main.js`) spawns and communicates with the Python backend.
- The **React frontend** (`SentinelDashboard.jsx`, `AuthPage.jsx`) consumes real-time data over Electron IPC.
- There is **no external API consumers** — the system is entirely local. No network requests are made to any external service.
- The **Node.js auth middleware** (`auth_server.js`) acts as a local HTTP auth server consumed exclusively by the React frontend.

### Domain-Specific Concepts

- **Micro-session:** A fixed-duration window (3 seconds in production) of raw input capture. At the end of each micro-session, the captured events are batch-processed through the cognitive mapper.
- **Cognitive vector:** An 8-dimensional numerical feature vector extracted per micro-session, representing the user's cognitive state.
- **Isolation Forest:** The unsupervised ML anomaly detection algorithm used. It is trained on the user's own cognitive vectors during enrollment. At inference time, it scores new vectors as normal or anomalous relative to the learned distribution.
- **Z-score (pseudo):** A custom anomaly severity score computed from the Isolation Forest's raw `decision_function` output. It is not a true statistical Z-score, but a scaled proxy for anomaly magnitude.
- **FSM States:** `IDLE` (no user), `AUTH_OK` (authenticated), `RISK` (suspicious, one warning), `LOCK` (locked — strong anomaly detected).
- **Sentinel:** The internal product name for the monitoring dashboard/system.
- **SENTRY:** The display branding name used in the UI.

---

## 2. Tech Stack & Dependencies

### Python Backend

- **Python 3.x** (no specific version enforced, but uses f-strings and type hints present in 3.6+)
- No web framework — the Python backend is not an HTTP API. It is a **subprocess-based daemon** that communicates over `stdin`/`stdout` using newline-delimited JSON.

#### `requirements.txt` Dependencies

| Package | Purpose |
|---|---|
| `pynput` | Global OS-level keyboard and mouse event listener/hook. Used in `daemon.py` to capture raw input events without any UI framework. |
| `numpy` | Numerical arrays and statistical functions. Used extensively in `cognitive_mapper.py` (bincount, std, mean) and `ml_backend.py` (array construction for sklearn). |
| `scipy` | Scientific computing. Specifically `scipy.stats.entropy` (Shannon entropy in SE computation) and `scipy.stats.linregress` (linear regression for HHE slope). |
| `scikit-learn` | Machine learning. The `IsolationForest` ensemble model is the core anomaly detector. |
| `psutil` | System/process utilities. Used in `daemon.py` to read CPU percentage for session context metadata. |

### Frontend / Electron App

- **Electron v40** — wraps the React app as a native desktop window and acts as the process orchestrator
- **React v19** — UI framework for the frontend components
- **Vite v7** — frontend bundler and development server
- **Express v5** — powers `auth_server.js`, a local Node.js HTTP auth middleware
- **SQLite3 (node: `sqlite3` v5)** — embedded database for `auth_server.js` (stores usernames + bcrypt password hashes)
- **bcrypt v6** — password hashing for the auth server
- **cors** — enables cross-origin requests between Vite dev server (port 5173) and auth server (port 3001)
- **recharts v3** — charting library used in `SentinelDashboard.jsx` for the Area chart, Scatter chart, and Radar chart
- **lucide-react v0.575** — icon library used throughout the UI
- **concurrently** — runs Vite + Electron simultaneously in development
- **wait-on** — used in the `electron` npm script to wait for Vite's dev server to be ready before launching Electron

---

## 3. File & Folder Structure

```
Bio-Auth/MK 2/
├── main.py                   ★ MOST IMPORTANT: Python entry point — runs the full daemon loop,
│                               handles all IPC commands from Electron, orchestrates all modules
├── daemon.py                 ★ Input capture module — global mouse/keyboard listener using pynput,
│                               segmented into timed micro-sessions, fires callback with raw events
├── cognitive_mapper.py       ★ Cognitive feature extraction — converts raw input events into the
│                               8-dimensional cognitive vector (SE, KDV, DFT, HHE, PAR, MJA, SWV, ECR)
├── ml_backend.py             ★ ML engine — trains and runs 4-way Isolation Forest models per user,
│                               manages model persistence via pickle, handles raw data file I/O
├── auth_orchestrator.py      ★ Security FSM — implements the IDLE→AUTH_OK→RISK→LOCK state machine
│                               using consecutive risk counts and z-score thresholds
├── requirements.txt            Python dependencies (5 packages)
├── bioauth.db                  Legacy/unused SQLite database file (present but not referenced in code)
├── <username>_model.pkl        Per-user trained model files (e.g. Aftab_model.pkl, sharafa_model.pkl)
│                               — stored in the project root, not a fixed directory
├── PROJECT_OVERVIEW.md         High-level project description document
├── Project Description.md      Original design spec document
├── Cognitive Metrics.md        Documentation of each cognitive feature metric
├── SENTRY_Analysis_Report.md   Analysis/evaluation report
├── Technical_Glossary.md       Terminology glossary
├── System_Documentation.md     Additional system docs
├── System_Diagrams.md          Architecture diagrams
├── Open Source components .md  OSS component listing
├── documentation.txt           General documentation file
├── __pycache__/                Python bytecode cache
└── venv/                       Python virtual environment (not committed)

frontend/                       ★ Electron + React application
├── main.js                   ★ Electron main process — creates BrowserWindow, spawns Python
│                               daemon and Node auth server as child processes, bridges IPC between
│                               React and Python via stdin/stdout piping
├── auth_server.js            ★ Node.js Express HTTP server (port 3001) — handles user
│                               registration/login with bcrypt + SQLite, consumed by React
├── preload.js                  Electron preload script — exposes 3 safe IPC APIs to the renderer
│                               via contextBridge: onTelemetryData, onSentinelAlert, sendCommand
├── index.html                  Vite HTML entry point
├── vite.config.js              Vite configuration (React plugin, minimal config)
├── package.json                Node.js manifest — all frontend/Electron dependencies and scripts
├── eslint.config.js            ESLint config for the React codebase
├── users.db                    SQLite database for auth_server.js (username + bcrypt hashes)
├── Aftab_model.pkl             Trained Isolation Forest model for user "Aftab"
├── sharafa_model.pkl           Trained Isolation Forest model for user "sharafa"
├── dist/                       Vite production build output
├── public/                     Static assets served by Vite
├── node_modules/               Node.js dependencies
└── src/
    ├── main.jsx                React entry point — mounts <App /> into DOM
    ├── App.jsx               ★ Root React component — manages top-level phase state
    │                           (AUTH → SENTINEL), renders correct page per phase
    ├── App.css                 Minimal app-level CSS
    ├── index.css               Global CSS with design tokens (CSS variables, animations)
    ├── assets/                 Static image/icon assets
    └── components/
        ├── AuthPage.jsx        ★ Login page — username/password form, Register Profile modal,
        │                         Manage Profiles modal, calls auth_server.js REST API
        ├── CalibrationPage.jsx   (Imported but not currently active in App.jsx routing)
        │                         Calibration guide/onboarding flow component
        ├── EnrollmentTasks.jsx ★ Guided enrollment task overlay — presents structured tasks for
        │                         the user to complete during training mode to generate varied data
        └── SentinelDashboard.jsx ★ Main monitoring dashboard — real-time charts, cognitive radar,
                                    ML control hub, live forensic log, sensitivity tuning overlay
```

---

## 4. API Endpoints

This project does **not** expose a traditional REST API from Python. The Python side is an IPC-over-stdio daemon. The only HTTP API is the Node.js `auth_server.js` running on `localhost:3001`.

### auth_server.js REST API (Node.js / Express, port 3001)

---

#### `POST /api/register`

**Purpose:** Create a new user account with a validated, hashed password.

**Request Body (JSON):**
| Field | Type | Required | Description |
|---|---|---|---|
| `username` | `string` | Yes | Must be unique. |
| `password` | `string` | Yes | Must pass strength validation. |

**Password Strength Rules (enforced both client and server):**
- Minimum 8 characters
- At least one uppercase letter `[A-Z]`
- At least one lowercase letter `[a-z]`
- At least one digit `[0-9]`
- At least one special character `[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?^~]`

**Response:**
| Status | Body | Condition |
|---|---|---|
| `201 Created` | `{ message, userId, username }` | Registration successful |
| `400 Bad Request` | `{ error: "Password must contain: ..." }` | Password fails validation |
| `400 Bad Request` | `{ error: "Username and password required" }` | Missing fields |
| `409 Conflict` | `{ error: "Username already exists" }` | Duplicate username (SQLite UNIQUE constraint) |
| `500 Internal Server Error` | `{ error: "Hashing error" \| "Database error" }` | bcrypt or DB failure |

**Side Effects:** Inserts a row into the `users` table in `users.db` with bcrypt-hashed password (salt rounds = 10).

---

#### `POST /api/login`

**Purpose:** Authenticate a user by comparing the provided password against the stored bcrypt hash.

**Request Body (JSON):**
| Field | Type | Required | Description |
|---|---|---|---|
| `username` | `string` | Yes | Must match an existing user. |
| `password` | `string` | Yes | Plaintext — compared via bcrypt.compare. |

**Response:**
| Status | Body | Condition |
|---|---|---|
| `200 OK` | `{ message: "Login successful", username }` | Credentials valid |
| `400 Bad Request` | `{ error: "Username and password required" }` | Missing fields |
| `401 Unauthorized` | `{ error: "Invalid credentials" }` | User not found or wrong password |
| `500 Internal Server Error` | `{ error: "Database error" \| "Comparison error" }` | DB or bcrypt error |

**Side Effects:** None. No session token or JWT is issued — login success is communicated purely in the HTTP response. The React app then passes the `username` to the Python daemon via Electron IPC.

---

#### `GET /api/users`

**Purpose:** List all registered usernames and their registration timestamps. Used by the "Manage Profiles" modal in the React frontend.

**Request:** No body, no query parameters.

**Response:**
| Status | Body |
|---|---|
| `200 OK` | `Array<{ username: string, created_at: string }>` |
| `500 Internal Server Error` | `{ error: "Database error" }` |

**Authentication:** None. This endpoint is unprotected — it returns usernames only, not passwords.

---

#### `DELETE /api/users/:username`

**Purpose:** Delete a user account. Contains a lockout safeguard that prevents deleting the last remaining user.

**Path Parameter:** `username` — URL-encoded username of the account to delete.

**Response:**
| Status | Body | Condition |
|---|---|---|
| `200 OK` | `{ message: "User '<username>' deleted" }` | Deletion successful |
| `400 Bad Request` | `{ error: "Cannot delete the last remaining user" }` | Only one user exists |
| `404 Not Found` | `{ error: "User not found" }` | Username not in DB |
| `500 Internal Server Error` | `{ error: "Database error" }` | DB error |

**Side Effects:** Deletes the row from `users.db`. Does **not** delete the user's ML model `.pkl` file or raw training data.

---

### IPC Command Protocol (Python stdin — not HTTP)

The Electron main process communicates with the Python daemon by writing newline-delimited JSON to Python's `stdin`. The Python daemon reads these in a background `command_listener` thread.

#### Commands (Electron → Python stdin):

| Command | Payload Fields | Description |
|---|---|---|
| `SET_USER` | `user: string` | Switch the active user context. If `"__INACTIVE__"`, puts daemon in idle/dormant mode. |
| `START_TRAINING` | _(none)_ | Begin buffering raw input events into `raw_session_buffer`. Switches mode to `"train"`. |
| `STOP_TRAINING` | _(none)_ | Flush `raw_session_buffer` to a JSON file in `~/Documents/input data/`, then train Isolation Forest. |
| `CANCEL_TRAINING` | _(none)_ | Discard `raw_session_buffer` without saving. Return to `"unenrolled"` mode. |
| `CLEAR_TELEMETRY` | _(none)_ | Delete the user's `.pkl` model file and clear in-memory models. Return to `"unenrolled"`. Raw data files are preserved. |
| `REPLAY_DESKTOP` | _(none)_ | Re-train the model from all existing raw JSON files for the current user in `~/Documents/input data/`. |
| `IMPORT_TRAINING_DATA` | `path: string` | Copy an external JSON file into `~/Documents/input data/`, then retrain. |
| `SET_SENSITIVITY` | `config: { mouse, typing, scroll, backspace }` | Update the real-time sensitivity multipliers. Floats, range 0.1–5.0. |
| `WINDOW_FOCUS` | `active: boolean` | Tell the input capture daemon whether to record events (only records when focused). |

#### Responses (Python stdout → Electron):

Python writes JSON lines to stdout. Each line is a JSON object with a `type` field:

| Type | Payload | When Emitted |
|---|---|---|
| `"metrics"` | `{ features: {SE,KDV,DFT,HHE,PAR,MJA,SWV,ECR}, z_score: float, state: string }` | Every 3-second micro-session tick |
| `"alert"` | `{ message: string }` | On IPC command completion, mode changes, errors, state transitions |

- `"metrics"` payloads are forwarded by Electron as `telemetry-data` IPC events to the React renderer.
- `"alert"` payloads are forwarded as `sentinel-alert` IPC events.

---

## 5. Database Schema & Models

### `users.db` (SQLite — managed by `auth_server.js`)

#### Table: `users`

| Column | Type | Constraints | Description |
|---|---|---|---|
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | Auto-incrementing user ID |
| `username` | `TEXT` | `UNIQUE NOT NULL` | The login username. Must be unique. |
| `password` | `TEXT` | `NOT NULL` | bcrypt hash of the user's password (10 salt rounds). Never stored as plaintext. |
| `created_at` | `DATETIME` | `DEFAULT CURRENT_TIMESTAMP` | Timestamp of account creation. |

**Relationships:** None (single table, no foreign keys).

**Seed behavior:** On startup, if the table is empty, one default user `adm_alpha` with password `admin123` is inserted.

**ORM:** Raw `sqlite3` Node.js driver — no ORM. All queries are raw SQL strings with parameterized values to prevent injection.

---

### `bioauth.db` (SQLite — legacy file)

This file exists in both `MK 2/` root and `frontend/` directory but is **not referenced anywhere in the active codebase**. It is a leftover from an earlier version that used SQLite for telemetry storage. It has no schema that is used by any running code.

---

### ML Model Files (`<username>_model.pkl`)

These are Python pickle files, not databases, but they represent the core trained ML state.

**Structure:** A 4-tuple of `sklearn.ensemble.IsolationForest` objects:
```python
(clf_combined, clf_kb, clf_mouse, clf_bs)
```

| Model | Index | Input Features | Contamination | Description |
|---|---|---|---|---|
| `clf_combined` | 0 | All 8 features: SE, KDV, DFT, HHE, PAR, MJA, SWV, ECR | 10% | Holistic full-vector anomaly detector |
| `clf_kb` (keyboard) | 1 | KDV, DFT (2 features) | 7% | Typing rhythm sub-detector |
| `clf_mouse` | 2 | SE, HHE, MJA (3 features) | 5% | Mouse movement sub-detector |
| `clf_bs` (backspace) | 3 | ECR (1 feature) | 5% | Error correction rate sub-detector |

**Storage location:** Files are created in the **current working directory** when `ml_backend.py` calls `train_from_raw()`. In practice this is the `MK 2/` project root (wherever `main.py` is run from).

**Naming convention:** `{user_id}_model.pkl` — e.g., `Aftab_model.pkl`, `user_1_model.pkl`.

**Validation:** On load, if the pickle file does not contain a 4-tuple, the file is deleted and `None` is returned, forcing re-enrollment. This handles forward-incompatibility from older (2-model) versions.

---

### Raw Training Data Files (`~/Documents/input data/<user_id>_<timestamp>.json`)

Not a database — flat JSON files. Each file is an array of sessions:

```json
[
  {
    "mouse_events": [ [timestamp, "move", x, y], [timestamp, "click", x, y, "Button.left", true], ... ],
    "key_events": [ [timestamp, "down", "a"], [timestamp, "up", "a"], ... ],
    "context": { "timestamp": float, "cpu_idle": float }
  },
  ...
]
```

**Purpose:** Decoupled raw storage. Processed cognitive features are never stored; they are always recomputed from raw events on demand (during training). This allows tuning the `CognitiveMapper` formulas and retraining without recapturing data.

---

## 6. Environment Variables & Configuration

Bio-Auth MK2 does **not** use a `.env` file, Pydantic Settings, or `os.environ` for configuration. All configuration is **hardcoded** or inferred from the runtime environment.

| Parameter | Where Set | Value / Behavior |
|---|---|---|
| `NODE_ENV` | Electron process environment | If `"development"` or if `app.isPackaged` is `false`, Electron loads from `http://localhost:5173` (Vite dev server). Otherwise loads from `dist/index.html`. |
| `session_duration` | `main.py` → `InputCapture(session_duration=3.0)` | Hardcoded to `3.0` seconds. Controls the length of each micro-session. |
| `contamination` (combined model) | `ml_backend.py` line 98 | `0.10` — expects 10% of training sessions to be anomalous. |
| `contamination` (keyboard model) | `ml_backend.py` line 99 | `0.07` |
| `contamination` (mouse model) | `ml_backend.py` line 100 | `0.05` |
| `contamination` (backspace model) | `ml_backend.py` line 101 | `0.05` |
| `n_estimators` | All 4 Isolation Forests | `100` trees each. |
| `MIN_SESSIONS_REQUIRED` | `ml_backend.py` line 76 | `30` unique sessions minimum before training is allowed. |
| `AUTH_SERVER_PORT` | `auth_server.js` line 8 | `3001` — hardcoded. |
| `VITE_DEV_PORT` | `vite.config.js` default | `5173` (Vite default). |
| `RAW_DATA_DIR` | `ml_backend._get_raw_data_dir()` | `~/Documents/input data/` — expands `os.path.expanduser("~")`. Created automatically. |
| `DEFAULT_SENSITIVITY` | `main.py` state dict | `{ mouse: 1.0, typing: 1.0, scroll: 1.0, backspace: 1.0 }` |
| `PYTHON_EXECUTABLE` | `frontend/main.js` line 31 | Hardcoded to `../venv/Scripts/python.exe` relative to the Electron app directory. |
| `bcrypt_salt_rounds` | `auth_server.js` | `10` — hardcoded in all `bcrypt.hash()` calls. |

---

## 7. Key Logic & Algorithms

### 7.1 The 8 Cognitive Feature Metrics (CognitiveMapper)

All metrics are computed per micro-session in `cognitive_mapper.py`. The `map_session()` method calls all 8 and returns a dictionary.

---

**SE — Saccade Entropy** (`compute_se`)
- **Cognitive domain:** Visual search / attention allocation
- **Algorithm:** Filters mouse `move` events with displacement < 3px (jitter removal). Computes the angle of each movement vector using `atan2`. Bins into 8 directional buckets (N, NE, E, SE, S, SW, W, NW). Computes **Shannon entropy** of the bucket frequency distribution using `scipy.stats.entropy(probs, base=2)`.
- **Range:** 0.0 (always same direction) to 3.0 (perfectly uniform 8-directional scanning)
- **High value:** Chaotic, exploratory cursor patterns (unfamiliar user, stress, different task)
- **Low value:** Focused, directional movement (familiar user, muscle memory)

---

**KDV — Key Dwell Variability** (`compute_kdv`)
- **Cognitive domain:** Working memory load / fine motor control
- **Algorithm:** Pairs `down` and `up` events for each key using a `pending_downs` dictionary. Computes the standard deviation of all dwell times (time between key press and release).
- **Units:** Seconds (std dev)
- **High value:** Inconsistent hold times — under cognitive load, stressed, or unfamiliar user

---

**DFT — Digram Flight Time** (`compute_dft`)
- **Cognitive domain:** Motor automaticity / typing rhythm
- **Algorithm:** Computes the time between each consecutive key `up` → key `down` pair (inter-keystroke interval). Negative flight times are allowed (overlapping keystrokes for fast typists). Filters flights outside `[-0.5, 2.0]` seconds. Returns the **standard deviation × 10** of all flight times.
- **Note:** The ×10 scaling makes the value numerically comparable to other features for the ML model.
- **High value:** Erratic, inconsistent timing (mashing, unfamiliar, or stressed user)

---

**HHE — Hick-Hyman Entropy Slope** (`compute_hhe`)
- **Cognitive domain:** Executive function / decision-making speed
- **Algorithm:** Takes all mouse button-down click events. For each consecutive pair of clicks, computes reaction time (`rt = t_next - t_prev`) and pseudo-decision complexity (`options = max(2.0, distance_pixels / 150.0)`). Fits a **linear regression** (`scipy.stats.linregress`) between `log2(options)` (complexity) and `rt`. Returns the **slope** of the regression.
- **Interpretation:** A positive slope means the user takes longer to click distant targets (normal Hick-Hyman behavior). Slope deviation from baseline = anomaly.

---

**PAR — Pause-to-Action Ratio** (`compute_par`)
- **Cognitive domain:** Cognitive tempo / processing speed
- **Algorithm:** Collects timestamps of all key `down` events and mouse button `down` events. Sorts them chronologically. Sums all inter-action gaps > 500ms. Divides by session duration. Capped at 1.0.
- **Range:** 0.0 (constant action) to 1.0 (mostly pausing / idle)

---

**MJA — Mouse Jerk/Acceleration** (`compute_mja`)
- **Cognitive domain:** Micro-tremor / neuromuscular control
- **Algorithm:** Computes per-frame mouse velocity (`dist / dt`). Then computes acceleration as `|v[i] - v[i-1]| / dt`. Filters outliers > 50,000 (sensor jumps). Returns the **mean acceleration**.
- **High value:** Jerky, uncontrolled mouse movement (unfamiliar user, nervous, impersonator)

---

**SWV — Scroll Wheel Variance** (`compute_swv`)
- **Cognitive domain:** Reading rhythm / content scanning pace
- **Algorithm:** Collects all `scroll` events. Computes the inter-scroll gaps. Returns `std(gaps) × 100`.
- **High value:** Irregular, uneven scrolling rhythm

---

**ECR — Error Correction Rate** (`compute_ecr`)
- **Cognitive domain:** Typing accuracy / text familiarity
- **Algorithm:** Count of `backspace` or `delete` key downs divided by `max(total_key_downs, 40)`. The `max(..., 40)` denominator prevents 1 backspace in a tiny session from creating a massive false-positive error rate.
- **Range:** 0.0 (no corrections) to ~0.5+ (correcting nearly every other key)

---

### 7.2 Isolation Forest Training Pipeline (`ml_backend.py`)

1. `train_from_raw(user_id, cognitive_mapper)` is called.
2. All JSON files matching `~/Documents/input data/{user_id}_*.json` are loaded.
3. Each raw session (mouse + key events) is replayed through `cognitive_mapper.map_session()` to produce a feature dict.
4. All feature dicts are **deduplicated** using their JSON string representation (prevents identical idle sessions from polluting the training data).
5. If fewer than 30 unique sessions exist, training is aborted and `False` is returned.
6. The 8-feature vectors are split into 3 sub-vectors: `[KDV, DFT]`, `[SE, HHE, MJA]`, `[ECR]`, plus full 8-vector.
7. Four `IsolationForest` models are trained: combined (10% contamination), keyboard (7%), mouse (5%), backspace (5%).
8. All 4 models are pickled as a tuple to `{user_id}_model.pkl` in the CWD.
9. Models are also cached in `self.models` dict for in-memory use.

**Why 4 separate models?** Each peripheral (keyboard, mouse, scroll/backspace) may not always be active in a given session. Evaluating sub-vectors independently means that a user who is only typing still gets scored on typing behavior, without the absent mouse features dragging down the score. The worst-performing sub-model wins.

---

### 7.3 Real-time Verification (`ml_backend.verify`)

1. `verify(user_id, features, sensitivity)` is called each micro-session during `"verify"` mode.
2. Loads the 4 models from memory or disk (pickle).
3. Converts the 8-feature dict to a raw array via `features_to_array()`.
4. Determines which peripherals are **active** in this session:
   - `kb_active`: KDV > 0 or DFT > 0
   - `mouse_active`: SE > 0 or HHE > 0 or MJA > 0
   - `bs_active`: ECR > 0
5. For each active sub-model, calls `clf.decision_function(sub_x)` which returns a score where **positive = inlier/normal**, **negative = outlier/anomaly**.
6. Each raw score is passed through `apply_sensitivity(raw_score, sens_factor)`:
   - Shifts the score threshold by `-(sens_factor - 1.0) * 0.05`
   - If already negative (anomalous), multiplies by `sens_factor` (amplifies anomaly at high sensitivity)
7. If both keyboard and mouse are active, the combined 8-feature model is also evaluated with the average sensitivity.
8. The **worst (minimum) decision score** across all active models is selected via `min(decisions)`.
9. `_score_decision(worst_decision)` converts it to a `(variance_count, pseudo_z)` tuple:

| `decision` | `variance_count` | `pseudo_z` |
|---|---|---|
| ≥ 0.0 | 0 | 0.0 |
| < 0.0 | 1 | `1.0 + abs(d) * 5` |
| < -0.05 | 2 | `1.5 + abs(d) * 10` |
| < -0.10 | 3 | `2.5 + abs(d) * 15` |
| < -0.15 | 4 | `3.5 + abs(d) * 20` |

10. State suggestion: `variance_count > 2` → `"LOCK"`, `> 0` → `"RISK"`, else → `"AUTH_OK"`.

---

### 7.4 The Authentication FSM (`auth_orchestrator.py`)

**State machine with memory (consecutive risk counting):**

```
IDLE → AUTH_OK          (any valid session arrives)
AUTH_OK → RISK          (single anomalous session with variance_count > 0)
AUTH_OK → LOCK          (single session with variance_count > 2)
RISK → LOCK             (3 consecutive RISK states)
RISK → RISK             (risk_count increments, no lock yet)
RISK → AUTH_OK          (AUTH_OK session decays risk_count by 1)
LOCK → AUTH_OK          (auto-recovery: valid biometric input in LOCK state)
LOCK → LOCK             (continued anomaly keeps system locked)
```

**Key design decision:** LOCK state can **auto-recover** — when a sufficiently clean biometric session arrives during LOCK, the system unlocks without user action. This prevents permanent lockouts from transient anomalies (e.g., user sneezed while typing).

**risk_count decay:** Each successful AUTH_OK session decrements `risk_count` by 1 (to a minimum of 0), implementing natural forgiveness for occasional slight deviations.

---

### 7.5 Application Startup Sequence

1. Electron (`frontend/main.js`) launches a `BrowserWindow`.
2. Electron spawns two child processes:
   - **Python daemon**: `venv/Scripts/python.exe -u main.py --user __INACTIVE__`
   - **Node auth server**: `node frontend/auth_server.js`
3. Python daemon starts in `"idle"` mode (user = `__INACTIVE__`).
4. Python immediately emits an initial `metrics` payload to stdout with `state: "IDLE"`.
5. Electron parses stdout line-by-line (JSON parsing), forwards payloads to React via `ipcMain`.
6. React shows `AuthPage`. User logs in via the auth server HTTP API.
7. On successful login, `AuthPage` calls `onLogin(username)`.
8. `App.jsx` transitions phase to `"SENTINEL"`.
9. `SentinelDashboard` mounts, immediately sends `SET_USER` command to Python via `window.electronAPI.sendCommand`.
10. Python receives `SET_USER`, checks if a model exists for this user, sets mode to `"verify"` or `"unenrolled"`.
11. Every 3 seconds, `InputCapture._session_loop` fires, calls `on_session_data`, which either buffers (training) or scores (verifying) the cognitive vector, then prints a `metrics` JSON payload.
12. Electron forwards `metrics` → React `onTelemetryData` callback → Dashboard updates charts live.

---

### 7.6 Input Capture Threading Model (`daemon.py`)

The `InputCapture` class runs **3 concurrent threads**:
- **pynput mouse listener thread** (managed by pynput internals) — calls `on_move`, `on_click`, `on_scroll` on OS events
- **pynput keyboard listener thread** (managed by pynput internals) — calls `on_press`, `on_release`
- **Session loop thread** (`_session_loop`) — sleeps for `session_duration`, then atomically snapshots and clears both event buffers using a `threading.Lock`, then spawns a callback thread

All event handler methods check `self.is_focused` first — if the Electron window loses focus, events are silently discarded. This prevents the daemon from tracking user behavior in other applications.

The session callback itself is dispatched in **yet another daemon thread** to prevent the snapshot/clear operation from blocking while `CognitiveMapper` runs computation.

---

### 7.7 Authentication/Authorization

There is no JWT, OAuth, or session token system. The auth flow is:

1. User submits credentials to `POST /api/login` on the local Express server.
2. Server returns `200 OK` with `{ username }` or `401` on failure.
3. The React app considers this authoritative and transitions to the dashboard.
4. The "authenticated" user identity is then passed to the Python daemon via IPC (`SET_USER` command).

**Critical note:** There is **no token** shared between the auth server and the Python daemon. The Python daemon trusts whatever username Electron sends it via IPC. The security model is: the operating system provides process isolation (the Python daemon is a child of Electron, which is a local desktop app), not network-level authentication.

---

## 8. Data Flow

### Full Request Lifecycle — "Verify Mode" (steady state)

```
[OS Mouse/Keyboard Events]
         │
         ▼  (pynput listener threads)
[daemon.py — InputCapture]
   on_move / on_click / on_scroll / on_press / on_release
         │  (appended to mouse_events / key_events lists under lock)
         │
         ▼  (every 3 seconds — session_loop thread)
   Atomically snapshot + clear buffers
         │
         ▼  (new daemon thread)
[main.py — on_session_data callback]
   Check state["mode"] — if "idle" or empty events → return
         │
         ▼
[cognitive_mapper.py — CognitiveMapper.map_session()]
   compute_se → SE
   compute_kdv → KDV
   compute_dft → DFT
   compute_hhe → HHE
   compute_par → PAR
   compute_mja → MJA
   compute_swv → SWV
   compute_ecr → ECR
   returns features dict
         │
         ▼
[ml_backend.py — MLBackend.verify()]
   Load 4 Isolation Forest models (memory cache or pkl file)
   Determine active peripherals
   Run decision_function on each active sub-model
   Apply sensitivity multipliers
   Take worst (minimum) score
   _score_decision → (variance_count, pseudo_z)
   Return (z_score, state_suggestion)
         │
         ▼
[auth_orchestrator.py — AuthOrchestrator.process_score()]
   FSM transition logic
   Return current_state string
         │
         ▼
[main.py — print() to stdout]
   JSON payload: { "type": "metrics", "data": { features, z_score, state } }
         │
         ▼  (Electron stdout data listener)
[frontend/main.js]
   Parse JSON line
   mainWindow.webContents.send('telemetry-data', data)
         │
         ▼  (Electron IPC → contextBridge)
[preload.js — electronAPI.onTelemetryData]
         │
         ▼
[SentinelDashboard.jsx — useEffect listener]
   Update keyboardDots, mouseDots, currentFeatures (EMA), pulseHistory, logs
   Update currentOverallState, anomaly flag
   Re-render charts
```

### Training Mode Data Flow

```
USER clicks "START GUIDED CALIBRATION SEQUENCE"
         │
         ▼ (Electron IPC)
Python daemon: state["mode"] = "train"
         │
         ▼ (every 3 seconds)
on_session_data → compute features → append {mouse_events, key_events, context} to raw_session_buffer
                                   → print metrics payload with state="TRAINING"
         │
USER clicks "STOP DATA INGESTION & COMPILE MODEL"
         │
         ▼ (Electron IPC)
Python STOP_TRAINING handler:
   1. Serialize raw_session_buffer → ~/Documents/input data/{username}_{timestamp}.json
   2. ml.train_from_raw(user, mapper):
      a. Load all raw JSON files for user
      b. Replay each session through CognitiveMapper
      c. Deduplicate
      d. Check ≥30 sessions
      e. Build 4 feature sub-arrays
      f. Train 4 IsolationForest models
      g. Pickle → {username}_model.pkl
   3. state["mode"] = "verify" (if successful)
```

---

## 9. Known Patterns & Conventions

### Architectural Pattern

The system follows a **layered pipeline** architecture:

```
Input Layer → Feature Extraction Layer → ML Layer → Orchestration Layer → Output/IPC Layer
(daemon.py) → (cognitive_mapper.py) → (ml_backend.py) → (auth_orchestrator.py) → (main.py stdout)
```

Each layer is a dedicated Python class. `main.py` serves as the composition root that wires all layers together and handles the IPC protocol.

### IPC Protocol Convention

All communication between the Python backend and Electron is **newline-delimited JSON** (NDJSON). Every message is a single JSON object on one line terminated by `\n`. Both directions follow the same rule:
- **Electron → Python stdin:** `JSON.stringify(cmd) + '\n'`
- **Python → Electron stdout:** `print(json.dumps(payload), flush=True)`

The `flush=True` on every print is critical — Python's stdout is line-buffered when writing to a pipe; without explicit flush, Electron would receive stale/delayed data.

The `-u` flag on the Python process invocation in Electron's `spawn()` call (`python -u main.py`) forces **unbuffered mode** in Python, ensuring stdout is always immediately flushed even without `flush=True`.

### Model File Convention

Per-user model files are always named `{user_id}_model.pkl` and stored in the **working directory of the Python process** (the `MK 2/` project root). There is no models subdirectory.

### Raw Data File Convention

Raw training data files are always named `{user_id}_{YYYYMMDD-HHMMSS}.json` and stored in `~/Documents/input data/`. Multiple files per user are accumulated and all are consumed during training.

### State Variable Convention (main.py)

The `state` dict in `main.py` is the mutable global session state:
```python
state = {
    "mode": "idle" | "unenrolled" | "train" | "verify",
    "idle_timeout": 0,        # (unused in current code)
    "raw_session_buffer": [], # list of raw session dicts during training
    "sensitivity": { "mouse": 1.0, "typing": 1.0, "scroll": 1.0, "backspace": 1.0 }
}
```

The `command_listener` thread mutates this dict from a background thread. The `on_session_data` callback also reads and mutates it from another background thread. There is **no explicit lock** around state dict access — Python's GIL provides basic protection for dict operations, but this is a known potential race condition.

### UI State Management Convention

The React app uses simple `useState` hooks — no Redux, Zustand, or other state manager. The phase flow is linear: `AUTH → SENTINEL` (the `CALIBRATION` phase exists as a component but is bypassed in current routing). State is colocated with the component that needs it.

### Feature Smoothing Convention (Frontend)

The `SentinelDashboard` applies an **Exponential Moving Average (EMA)** with `alpha=0.2` to smooth the displayed cognitive radar values. Idle (zero) feature values decay at `alpha=0.1` (`decay`) instead of being reset instantly, preventing the radar chart from collapsing abruptly when a peripheral goes unused.

### Sensitivity Application Convention

Sensitivity multipliers are **not applied before the cognitive mapper** — they are applied inside `ml_backend.verify()` **after** the Isolation Forest decision function returns a raw score. This means sensitivity does not change the feature values themselves; it stretches or compresses the anomaly scoring post-hoc.

### Adding a New Cognitive Feature

1. Add a `compute_<name>(self, ...)` method to `CognitiveMapper` following the existing pattern.
2. Call it in `map_session()` and include the result in the returned dict.
3. Update `MLBackend.features_to_array()` to include the new feature in the correct position.
4. Decide which sub-model(s) the feature belongs to and update the `X_kb`, `X_mouse`, `X_bs` slice logic in `train_from_raw()`.
5. Update `verify()` to include the new feature index in the correct sub-model input.
6. **Invalidate all existing `.pkl` files** — the feature dimensions have changed. Existing models will be rejected by the 4-tuple validation check.
7. Update the radar chart data mapping in `SentinelDashboard.jsx` if the feature should be visualized.

### Adding a New IPC Command

1. Add a handler in the `command_listener()` function in `main.py` using the `elif cmd.get("command") == "NEW_COMMAND":` pattern.
2. Emit a response via `print(json.dumps({...}), flush=True)`.
3. On the Electron side, call `pythonProcess.stdin.write(JSON.stringify({command: "NEW_COMMAND", ...}) + '\n')` via the `backend-command` IPC channel.
4. In the React component, call `window.electronAPI.sendCommand(JSON.stringify({ command: "NEW_COMMAND" }))`.

---

*End of AI Context Document — generated from full source code analysis of Bio-Auth MK2*
