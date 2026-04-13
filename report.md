# SENTRY System Report (Implementation-Accurate)

## 1. Project Summary
SENTRY is a desktop continuous-authentication prototype that combines:
- Background input capture (`daemon.py`)
- Cognitive feature extraction (`cognitive_mapper.py`)
- Isolation Forest based anomaly scoring (`ml_backend.py`)
- State-driven auth decisions (`auth_orchestrator.py`)
- Electron + React monitoring dashboard (`frontend/`)
- Local credential service using Express + SQLite + bcrypt (`frontend/auth_server.js`)

The system verifies user behavior continuously after login and can trigger lock behavior when anomalies cross configured thresholds.

## 2. Implemented Scope
The current implementation supports:
- Continuous mouse and keyboard telemetry capture using `pynput`
- 3-second micro-session processing in runtime (`main.py` -> `InputCapture(session_duration=3.0)`)
- Feature extraction from each micro-session
- Enrollment/training from raw session JSON files stored in `~/Documents/input data/`
- Real-time verification using trained Isolation Forest models
- Live monitoring UI with status transitions (`UNENROLLED`, `AUTH_OK`, `RISK`, `LOCK`)
- Optional workstation lock trigger on Windows (`LockWorkStation`)
- Local username/password registration and login
- Guided unlock challenge flow (typing + mouse targets + scroll task)

## 3. Backend Architecture
### 3.1 Input Capture (`daemon.py`)
- Captures global mouse and keyboard events.
- Supports focused/unfocused tracking (`track_unfocused=True` in `main.py`).
- Emits event batches to callback per session window.

### 3.2 Cognitive Mapping (`cognitive_mapper.py`)
Implemented features per session:
- `SE` (cursor direction entropy)
- `KDV` (key dwell variability)
- `DFT` (digram/keystroke flight-time variability)
- `HHE` (click reaction slope approximation)
- `PAR` (pause-to-action ratio)
- `MJA` (mouse jerk/acceleration)
- `SWV` (scroll wheel timing variance)
- `ECR` (error-correction ratio from backspace/delete)

Session quality checks are applied before training (`compute_session_quality`).

### 3.3 ML Engine (`ml_backend.py`)
- Model type: `IsolationForest` (scikit-learn), not neural networks.
- Uses `StandardScaler` normalization.
- Trains ensemble models:
  - `combined`
  - `kb` (keyboard subset)
  - `mouse` (mouse subset)
  - `bs` (backspace/error subset)
- Also trains per-metric Isolation Forest models for vote-level insight.
- Minimum required quality sessions for training: `50`.

### 3.4 Auth State Logic (`auth_orchestrator.py`)
Finite states:
- `IDLE`
- `AUTH_OK`
- `RISK`
- `LOCK`

Behavior:
- `SUSPICIOUS` sessions can escalate to `RISK`.
- Repeated risk can escalate to `LOCK`.
- `LOCK` can recover after clean sessions according to FSM rules.
- Lock threshold is configurable (bounded 1 to 8).

### 3.5 Runtime Controller (`main.py`)
- Handles IPC commands from Electron frontend.
- Supports training lifecycle:
  - `START_TRAINING`
  - `STOP_TRAINING`
  - `CANCEL_TRAINING`
  - `REPLAY_DESKTOP`
  - `IMPORT_TRAINING_DATA`
- Supports runtime controls:
  - sensitivity updates
  - lock enable/disable
  - lock threshold
  - challenge start/score/cancel
  - user switching and inactive mode

## 4. Frontend and User Flow
### 4.1 Stack
- Electron 40
- React 19 + Vite 7
- Recharts for telemetry visualization
- Lucide icons

### 4.2 Pages/Components
- `AuthPage.jsx`: login, register, manage users
- `SentinelDashboard.jsx`: live state, metrics, logs, controls
- `EnrollmentTasks.jsx`: guided calibration tasks
- `UnlockChallenge.jsx`: post-lock verification challenge flow

### 4.3 Session Flow
1. User authenticates through local auth server.
2. Dashboard sets active user in Python daemon.
3. If no model exists: user is `UNENROLLED` and performs calibration.
4. Training compiles model from raw quality sessions.
5. System enters `AUTH_OK` and continuously verifies.
6. On anomaly escalation, state can move to `RISK` or `LOCK`.

## 5. Local Authentication Service
Implemented in `frontend/auth_server.js`:
- `POST /api/register`
- `POST /api/login`
- `GET /api/users`
- `DELETE /api/users/:username`

Storage:
- SQLite database (`frontend/users.db`)
- Password hashing with `bcrypt`

Notes:
- A default seeded account is created when DB is empty:
  - username: `adm_alpha`
  - password: `admin123`

## 6. Data and Model Persistence
- Raw session data: `~/Documents/input data/<user>_<timestamp>.json`
- Trained model file: `<user>_model.pkl` (workspace runtime path)
- User credential DB: `frontend/users.db`

## 7. Security and Privacy Characteristics (As Implemented)
- The mapper operates on event timing, movement, and action patterns.
- Key content is not semantically analyzed for language meaning in feature extraction.
- Processing is local to the machine in current architecture.

## 8. Current Constraints
- Platform-specific lock action is implemented only for Windows.
- No cloud synchronization or centralized admin backend is implemented.
- No published FAR/TAR benchmark suite exists in this repository.
- No TensorFlow/PyTorch model pipeline is implemented in current code.

## 9. Dependencies in Repository
### Python (`requirements.txt`)
- `pynput`
- `numpy`
- `scipy`
- `scikit-learn`
- `psutil`

### Frontend (`frontend/package.json`)
Includes React/Electron/Vite stack and auth server dependencies (`express`, `sqlite3`, `bcrypt`, `cors`).

## 10. Conclusion
SENTRY is currently an end-to-end local continuous-authentication system prototype with working capture, feature mapping, anomaly detection, state orchestration, user auth middleware, and desktop monitoring UI. This report reflects only implemented behavior and code-present components in the current repository.
