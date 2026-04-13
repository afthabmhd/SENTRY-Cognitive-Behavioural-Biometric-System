# Bio-Auth MK2 — Implementation Specification
## Cognitive Lock System, Unlock Challenge & ML Refactor

**Prepared for:** Antigravity Development Team  
**Project:** Bio-Auth MK2  
**Scope:** Full system refactor + new features  
**Target Platform:** Windows (desktop, Electron)

---

## Table of Contents

1. Executive Summary
2. Overview of Changes
3. Part A — ML Backend Refactor (`ml_backend.py`)
4. Part B — Auth Orchestrator Refactor (`auth_orchestrator.py`)
5. Part C — Main Daemon Refactor (`main.py`)
6. Part D — New Component: Unlock Challenge (`UnlockChallenge.jsx`)
7. Part E — Dashboard Changes (`SentinelDashboard.jsx`)
8. Part F — Accuracy & ML Quality Improvements
9. IPC Protocol Additions
10. File Checklist
11. Testing Guidance

---

## 1. Executive Summary

This document specifies all changes required to upgrade Bio-Auth MK2 from its current implementation to a fully cognitive-mapping-driven authentication system with the following new capabilities:

- **Metric-vote FSM:** State transitions (AUTH_OK → RISK → LOCK) are now driven by counting how many of the 8 individual cognitive metrics flag as anomalous, rather than a single composite z-score. This ensures the system truly relies on cognitive mapping.
- **Configurable lock threshold:** The user can set how many metrics must vote anomalous before a lock is triggered (default: 3 of 8). This is a runtime-configurable setting.
- **Toggleable system lock:** When enabled, a confirmed LOCK state triggers a real Windows OS lock (`LockWorkStation()`). When disabled, LOCK is dashboard-only (warning only, no OS action).
- **Multi-stage cognitive unlock challenge:** When the system locks, the user must complete three sequential cognitive tasks before the OS lock fires. Their live biometric performance during the challenge is scored against their trained model. If they pass, access is restored; if not, the OS locks.
- **ML accuracy improvements:** Per-metric individual scoring, contamination auto-tuning, minimum session quality filters, and EMA-smoothed inference.

---

## 2. Overview of Changes

| File | Change Type | Summary |
|------|-------------|---------|
| `ml_backend.py` | Refactor + Enhancement | Expose per-metric scores; add per-metric individual Isolation Forests; add session quality filter; add EMA smoothing at inference |
| `auth_orchestrator.py` | Full Rewrite | Replace z-score FSM with metric-vote FSM; accept configurable lock threshold |
| `main.py` | Major Extension | Add OS lock call; add unlock challenge IPC commands; pass per-metric vote data through stdout; wire toggle state |
| `UnlockChallenge.jsx` | New File | Three-stage cognitive challenge overlay component |
| `SentinelDashboard.jsx` | UI Extension | Add lock toggle, threshold slider, per-metric anomaly indicators, challenge trigger |
| `cognitive_mapper.py` | Minor Enhancement | Add session quality score output |

---

## 3. Part A — ML Backend Refactor (`ml_backend.py`)

### 3.1 Goal

The current `verify()` method returns a single `(z_score, state_suggestion)` tuple derived from the worst-performing sub-model. The refactor makes it return **per-metric anomaly votes** so the FSM can count how many metrics flagged independently.

### 3.2 New Model Architecture

In addition to the existing 4 ensemble models, train **8 individual single-metric Isolation Forests** — one per cognitive metric. This gives the system independent anomaly scores for SE, KDV, DFT, HHE, PAR, MJA, SWV, and ECR.

The pickle tuple expands from a 4-tuple to a **2-tuple of dicts**:

```python
# OLD format (invalidate all .pkl files — format is breaking change):
(clf_combined, clf_kb, clf_mouse, clf_bs)

# NEW format:
{
    "ensemble": {
        "combined": clf_combined,   # all 8 features, 10% contamination
        "kb":       clf_kb,         # KDV + DFT, 7% contamination
        "mouse":    clf_mouse,      # SE + HHE + MJA, 5% contamination
        "bs":       clf_bs          # ECR, 5% contamination
    },
    "per_metric": {
        "SE":  clf_se,   # single feature, 10% contamination
        "KDV": clf_kdv,
        "DFT": clf_dft,
        "HHE": clf_hhe,
        "PAR": clf_par,
        "MJA": clf_mja,
        "SWV": clf_swv,
        "ECR": clf_ecr
    }
}
```

Update the pickle validation check: if the loaded object is not a dict with keys `"ensemble"` and `"per_metric"`, delete the file and return `None` (forces re-enrollment). This handles forward-incompatibility from old 4-tuple files.

### 3.3 Training Changes (`train_from_raw`)

After training the existing 4 ensemble models (no changes to those), add:

```python
METRIC_NAMES = ["SE", "KDV", "DFT", "HHE", "PAR", "MJA", "SWV", "ECR"]

per_metric_models = {}
for i, name in enumerate(METRIC_NAMES):
    X_single = feature_array[:, i].reshape(-1, 1)
    clf = IsolationForest(n_estimators=100, contamination=0.10, random_state=42)
    clf.fit(X_single)
    per_metric_models[name] = clf
```

Save the combined dict (not the old tuple) to the `.pkl` file.

### 3.4 Session Quality Filter

Before adding a session to the training corpus, compute a **quality score** and skip low-quality sessions. A session is considered low-quality if:

- Fewer than 5 key events AND fewer than 10 mouse move events (the user was essentially idle)
- All 8 cognitive features are zero (empty session artifact)

Add this check in `train_from_raw` after computing features for each session:

```python
def _is_quality_session(features: dict) -> bool:
    nonzero = sum(1 for v in features.values() if v > 0)
    return nonzero >= 3  # at least 3 metrics must have non-zero signal
```

Only sessions passing this check are added to the training array.

### 3.5 New `verify()` Return Format

The `verify()` method must now return a structured dict instead of a tuple:

```python
# OLD return:
return (z_score, state_suggestion)

# NEW return:
{
    "metric_votes": {
        "SE": True,   # True = anomalous, False = normal
        "KDV": False,
        "DFT": True,
        "HHE": False,
        "PAR": False,
        "MJA": True,
        "SWV": False,
        "ECR": False
    },
    "vote_count": 3,            # number of True votes
    "ensemble_score": -0.08,    # raw worst ensemble decision score (kept for logging)
    "z_score": 2.1,             # kept for UI display continuity
    "state_suggestion": "RISK"  # kept for fallback compatibility
}
```

Per-metric vote logic:

```python
for name in METRIC_NAMES:
    clf = per_metric_models[name]
    feature_idx = METRIC_NAMES.index(name)
    val = feature_array[0, feature_idx]
    if val == 0.0:
        # metric not active this session — abstain (do not count as vote)
        metric_votes[name] = None
    else:
        x = np.array([[val]])
        score = clf.decision_function(x)[0]
        # Apply sensitivity for this metric's peripheral group
        score = apply_sensitivity(score, relevant_sensitivity)
        metric_votes[name] = score < 0.0  # negative = anomalous
```

`vote_count` counts only `True` values (not `None` abstentions).

### 3.6 EMA Smoothing at Inference

To reduce single-session noise, maintain a per-user rolling EMA of decision scores in memory (not persisted). Apply EMA with `alpha=0.3` to each per-metric score before thresholding:

```python
# In MLBackend.__init__:
self.score_ema = {}  # { user_id: { metric_name: float } }

# In verify(), after computing raw score for each metric:
ema = self.score_ema.setdefault(user_id, {})
prev = ema.get(name, 0.0)
smoothed = 0.3 * raw_score + 0.7 * prev
ema[name] = smoothed
# Use smoothed score for vote threshold
```

This means a single anomalous micro-session will not immediately flip a metric vote — it takes 2–3 consecutive anomalous readings to solidly cross the threshold, reducing false positives.

---

## 4. Part B — Auth Orchestrator Refactor (`auth_orchestrator.py`)

### 4.1 Full Rewrite

Replace the entire FSM implementation. The new orchestrator accepts `vote_count` (integer) and a `lock_threshold` (integer, configurable) as its primary inputs.

### 4.2 New Constructor

```python
class AuthOrchestrator:
    def __init__(self, lock_threshold: int = 3):
        self.state = "IDLE"
        self.lock_threshold = lock_threshold  # configurable, default 3 of 8
        self.risk_count = 0
        self.clean_count = 0
        self.RISK_ESCALATION_THRESHOLD = 3   # consecutive RISK sessions before LOCK
        self.RECOVERY_CLEAN_THRESHOLD = 2    # consecutive clean sessions to recover from RISK
```

### 4.3 New `process_score()` Signature

```python
def process_score(self, vote_count: int, active_metric_count: int) -> str:
```

- `vote_count`: number of metrics that voted anomalous this session
- `active_metric_count`: number of metrics that had non-zero signal (abstentions excluded)
- Returns: current FSM state string

### 4.4 New FSM Transition Logic

```python
def process_score(self, vote_count: int, active_metric_count: int) -> str:
    # Compute vote ratio — proportion of active metrics that flagged
    if active_metric_count == 0:
        return self.state  # no data, hold current state

    vote_ratio = vote_count / active_metric_count

    # Classify this session
    if vote_count == 0:
        session_class = "CLEAN"
    elif vote_count < self.lock_threshold:
        session_class = "SUSPICIOUS"
    else:
        session_class = "ANOMALOUS"

    # FSM transitions
    if self.state == "IDLE":
        self.state = "AUTH_OK"

    elif self.state == "AUTH_OK":
        if session_class == "ANOMALOUS":
            self.state = "LOCK"
            self.risk_count = 0
        elif session_class == "SUSPICIOUS":
            self.state = "RISK"
            self.risk_count = 1
        # CLEAN: stay AUTH_OK

    elif self.state == "RISK":
        if session_class == "ANOMALOUS":
            self.state = "LOCK"
            self.risk_count = 0
        elif session_class == "SUSPICIOUS":
            self.risk_count += 1
            if self.risk_count >= self.RISK_ESCALATION_THRESHOLD:
                self.state = "LOCK"
                self.risk_count = 0
        elif session_class == "CLEAN":
            self.risk_count = max(0, self.risk_count - 1)
            if self.risk_count == 0:
                self.state = "AUTH_OK"

    elif self.state == "LOCK":
        # Auto-recovery: 2 consecutive clean sessions unlock
        if session_class == "CLEAN":
            self.clean_count += 1
            if self.clean_count >= self.RECOVERY_CLEAN_THRESHOLD:
                self.state = "AUTH_OK"
                self.clean_count = 0
        else:
            self.clean_count = 0

    return self.state
```

### 4.5 New `update_lock_threshold()` Method

```python
def update_lock_threshold(self, new_threshold: int):
    self.lock_threshold = max(1, min(8, new_threshold))
```

---

## 5. Part C — Main Daemon Refactor (`main.py`)

### 5.1 State Dict Additions

Add these fields to the `state` dict:

```python
state = {
    # ... existing fields ...
    "lock_enabled": False,          # toggleable OS lock feature
    "lock_threshold": 3,            # configurable vote threshold
    "challenge_pending": False,     # True when unlock challenge is in progress
    "challenge_events": {           # raw events captured during challenge
        "mouse_events": [],
        "key_events": []
    }
}
```

### 5.2 Update `on_session_data()` Callback

Replace the existing z-score-based logic with the new vote-based flow:

```python
def on_session_data(mouse_events, key_events, context):
    if state["mode"] not in ("verify", "train"):
        return

    features = mapper.map_session(mouse_events, key_events, context)

    if state["mode"] == "train":
        state["raw_session_buffer"].append({
            "mouse_events": mouse_events,
            "key_events": key_events,
            "context": context
        })
        # Emit training tick
        print(json.dumps({
            "type": "metrics",
            "data": {
                "features": features,
                "z_score": 0.0,
                "state": "TRAINING",
                "metric_votes": {},
                "vote_count": 0
            }
        }), flush=True)
        return

    # Verify mode
    if state["challenge_pending"]:
        # Accumulate events for challenge scoring — do not run normal FSM
        state["challenge_events"]["mouse_events"].extend(mouse_events)
        state["challenge_events"]["key_events"].extend(key_events)
        return

    result = ml.verify(state["user"], features, state["sensitivity"])
    vote_count = result["vote_count"]
    active_count = sum(1 for v in result["metric_votes"].values() if v is not None)

    fsm_state = orchestrator.process_score(vote_count, active_count)

    # OS lock trigger
    if fsm_state == "LOCK" and state["lock_enabled"]:
        _trigger_os_lock()

    print(json.dumps({
        "type": "metrics",
        "data": {
            "features": features,
            "z_score": result["z_score"],
            "state": fsm_state,
            "metric_votes": {
                k: v for k, v in result["metric_votes"].items() if v is not None
            },
            "vote_count": vote_count,
            "vote_active": active_count
        }
    }), flush=True)
```

### 5.3 Windows OS Lock Function

Add this function to `main.py`:

```python
import ctypes

def _trigger_os_lock():
    """Lock the Windows workstation. No-op on non-Windows platforms."""
    try:
        import platform
        if platform.system() == "Windows":
            ctypes.windll.user32.LockWorkStation()
    except Exception as e:
        print(json.dumps({
            "type": "alert",
            "data": {"message": f"OS lock failed: {e}"}
        }), flush=True)
```

### 5.4 New IPC Commands

Add the following handlers inside `command_listener()`:

---

**`SET_LOCK_ENABLED`** — Toggle the OS lock feature on/off.

```python
elif cmd.get("command") == "SET_LOCK_ENABLED":
    state["lock_enabled"] = bool(cmd.get("enabled", False))
    print(json.dumps({
        "type": "alert",
        "data": {"message": f"OS lock {'enabled' if state['lock_enabled'] else 'disabled'}"}
    }), flush=True)
```

---

**`SET_LOCK_THRESHOLD`** — Update the vote count needed to trigger a lock.

```python
elif cmd.get("command") == "SET_LOCK_THRESHOLD":
    threshold = int(cmd.get("threshold", 3))
    state["lock_threshold"] = threshold
    orchestrator.update_lock_threshold(threshold)
    print(json.dumps({
        "type": "alert",
        "data": {"message": f"Lock threshold set to {threshold}"}
    }), flush=True)
```

---

**`START_CHALLENGE`** — Begin the unlock challenge. Clears the challenge event buffer and sets the pending flag so incoming sessions accumulate into it instead of running through the FSM.

```python
elif cmd.get("command") == "START_CHALLENGE":
    state["challenge_pending"] = True
    state["challenge_events"] = {"mouse_events": [], "key_events": []}
    print(json.dumps({
        "type": "alert",
        "data": {"message": "challenge_started"}
    }), flush=True)
```

---

**`SCORE_CHALLENGE`** — Score the accumulated challenge events against the user's model and return a pass/fail result.

```python
elif cmd.get("command") == "SCORE_CHALLENGE":
    state["challenge_pending"] = False
    me = state["challenge_events"]["mouse_events"]
    ke = state["challenge_events"]["key_events"]
    ctx = {"timestamp": time.time(), "cpu_idle": 0}

    features = mapper.map_session(me, ke, ctx)
    result = ml.verify(state["user"], features, state["sensitivity"])

    passed = result["vote_count"] < state["lock_threshold"]

    if passed:
        orchestrator.state = "AUTH_OK"
        orchestrator.risk_count = 0
        orchestrator.clean_count = 0

    print(json.dumps({
        "type": "challenge_result",
        "data": {
            "passed": passed,
            "vote_count": result["vote_count"],
            "metric_votes": {k: v for k, v in result["metric_votes"].items() if v is not None},
            "threshold": state["lock_threshold"]
        }
    }), flush=True)
```

---

**`CANCEL_CHALLENGE`** — Abort the challenge without scoring. Triggers OS lock immediately.

```python
elif cmd.get("command") == "CANCEL_CHALLENGE":
    state["challenge_pending"] = False
    state["challenge_events"] = {"mouse_events": [], "key_events": []}
    if state["lock_enabled"]:
        _trigger_os_lock()
    print(json.dumps({
        "type": "alert",
        "data": {"message": "challenge_cancelled"}
    }), flush=True)
```

### 5.5 Update Orchestrator Instantiation

```python
# In main.py startup, replace:
orchestrator = AuthOrchestrator()

# With:
orchestrator = AuthOrchestrator(lock_threshold=state["lock_threshold"])
```

### 5.6 Forward New IPC Type in Electron (`main.js`)

Add handling for the new `challenge_result` type alongside the existing `metrics` and `alert` handlers:

```javascript
// In the Python stdout data parser in main.js:
if (payload.type === 'challenge_result') {
    mainWindow.webContents.send('challenge-result', payload.data);
}
```

Add the corresponding channel in `preload.js`:

```javascript
onChallengeResult: (callback) =>
    ipcRenderer.on('challenge-result', (_event, data) => callback(data)),
```

---

## 6. Part D — New Component: `UnlockChallenge.jsx`

### 6.1 Purpose

A full-screen overlay modal that appears when `currentOverallState === "LOCK"` and `lockEnabled === true`. It presents three sequential cognitive tasks, collects the user's performance, and sends it to Python for scoring.

### 6.2 File Location

`frontend/src/components/UnlockChallenge.jsx`

### 6.3 Props

```jsx
<UnlockChallenge
    onPass={() => void}         // called when challenge scores below lock threshold
    onFail={() => void}         // called when challenge fails (triggers OS lock from Python side)
    onCancel={() => void}       // called if user closes/cancels (triggers OS lock from Python side)
    username={string}           // display only
/>
```

### 6.4 Internal State

```javascript
const [stage, setStage] = useState(0);
// 0 = intro, 1 = typing task, 2 = mouse task, 3 = scroll task, 4 = scoring, 5 = result

const [typingInput, setTypingInput] = useState("");
const [targetsClicked, setTargetsClicked] = useState(0);
const [scrollProgress, setScrollProgress] = useState(0);
const [result, setResult] = useState(null); // { passed, vote_count, threshold }
```

### 6.5 Stage Descriptions & Implementation Notes

**Stage 0 — Intro**  
Display: *"Identity verification required. Complete the following tasks to restore access."*  
Button: "Begin Challenge"  
On click: call `window.electronAPI.sendCommand(JSON.stringify({ command: "START_CHALLENGE" }))`, then advance to stage 1.

---

**Stage 1 — Typing Passage (tests KDV, DFT, ECR)**

Pick one passage at random from a hardcoded array of 5–6 short passages (30–40 words each). Example passages:

```javascript
const TYPING_PASSAGES = [
    "The quick brown fox jumps over the lazy dog near the riverbank on a cold winter morning.",
    "Continuous authentication systems rely on behavioral signals that are difficult to consciously replicate.",
    "Security without inconvenience is the ultimate goal of passive biometric verification systems.",
    "Neural patterns in human movement contain unique signatures that persist across years of daily activity.",
    "Cognitive load affects fine motor control in measurable and person-specific ways during typing tasks."
];
```

Display the passage in a styled box above a `<textarea>`. The user types the passage. No need to match exactly — the task just needs to generate sufficient keystroke data. Advance condition: user has typed at least 20 characters. Button: "Next →"

---

**Stage 2 — Mouse Target Sequence (tests SE, MJA, HHE)**

Render a dark panel with 6 circular targets (40px diameter, green). Targets appear **one at a time** — when one is clicked, it disappears and the next appears in a new random position. Positions must be spread across the full panel area (avoid clustering). Track click timestamps and positions internally. Advance condition: all 6 targets clicked. No manual "Next" button needed — auto-advances when the 6th is clicked.

Implementation note: Use `useRef` to get the panel dimensions for random position generation. Ensure targets never spawn within 60px of the panel edge.

---

**Stage 3 — Scroll & Read (tests SWV, PAR)**

Display a scrollable div (height: 200px, overflow-y: scroll) containing a short paragraph (~150 words). Track scroll events on the div. Advance condition: user has scrolled to within 20px of the bottom. Button: "I've read this" — enabled only when scroll condition is met. On click: advance to stage 4.

---

**Stage 4 — Scoring**

Display: *"Analyzing biometric response..."* with a spinner. Call:

```javascript
window.electronAPI.sendCommand(JSON.stringify({ command: "SCORE_CHALLENGE" }));
```

Register a one-time listener for `window.electronAPI.onChallengeResult`. On result: advance to stage 5 with result data.

---

**Stage 5 — Result**

If `result.passed`:  
Display: *"Identity confirmed. Access restored."* with a green checkmark icon.  
Button: "Continue" → calls `onPass()`.

If `!result.passed`:  
Display: *"Verification failed. System will lock."* with a red X icon.  
Show: `{result.vote_count} of {result.threshold} metric threshold exceeded`.  
After 3 second countdown, calls `onFail()`.

### 6.6 Styling Notes

- Full-screen overlay: `position: fixed; inset: 0; background: rgba(0,0,0,0.92); z-index: 9999`
- Use the existing `index.css` CSS variables for color (`--accent`, `--surface`, `--text-primary`, etc.)
- Keep styling consistent with the existing `SentinelDashboard` dark theme
- The challenge must feel serious and deliberate — avoid any playful language

---

## 7. Part E — Dashboard Changes (`SentinelDashboard.jsx`)

### 7.1 New State Variables

```javascript
const [lockEnabled, setLockEnabled] = useState(false);
const [lockThreshold, setLockThreshold] = useState(3);
const [metricVotes, setMetricVotes] = useState({});  // { SE: true/false, KDV: true/false, ... }
const [showChallenge, setShowChallenge] = useState(false);
```

### 7.2 Update Telemetry Listener

In the `useEffect` that handles `window.electronAPI.onTelemetryData`, additionally extract:

```javascript
if (data.metric_votes) {
    setMetricVotes(data.metric_votes);
}
```

### 7.3 Challenge Trigger Logic

When `currentOverallState` transitions to `"LOCK"` and `lockEnabled` is true, show the challenge overlay instead of immediately locking:

```javascript
useEffect(() => {
    if (currentOverallState === "LOCK" && lockEnabled) {
        setShowChallenge(true);
    }
}, [currentOverallState, lockEnabled]);
```

Render the overlay:

```jsx
{showChallenge && (
    <UnlockChallenge
        username={username}
        onPass={() => setShowChallenge(false)}
        onFail={() => {
            setShowChallenge(false);
            // OS lock already triggered by Python on CANCEL_CHALLENGE or failed SCORE_CHALLENGE
        }}
        onCancel={() => {
            setShowChallenge(false);
            window.electronAPI.sendCommand(JSON.stringify({ command: "CANCEL_CHALLENGE" }));
        }}
    />
)}
```

### 7.4 Lock Settings Panel

Add a new collapsible "Security Settings" panel to the dashboard (recommend placing it near the existing Sensitivity Tuning overlay). Contents:

**Lock Feature Toggle:**

```jsx
<label>
    <span>System Lock on Anomaly</span>
    <input
        type="checkbox"
        checked={lockEnabled}
        onChange={(e) => {
            setLockEnabled(e.target.checked);
            window.electronAPI.sendCommand(JSON.stringify({
                command: "SET_LOCK_ENABLED",
                enabled: e.target.checked
            }));
        }}
    />
</label>
```

**Lock Threshold Slider:**

```jsx
<label>
    Lock Threshold: {lockThreshold} / 8 metrics
    <input
        type="range"
        min={1}
        max={8}
        value={lockThreshold}
        onChange={(e) => {
            const val = parseInt(e.target.value);
            setLockThreshold(val);
            window.electronAPI.sendCommand(JSON.stringify({
                command: "SET_LOCK_THRESHOLD",
                threshold: val
            }));
        }}
    />
</label>
<p>Lock triggers when {lockThreshold} or more cognitive metrics flag anomalies simultaneously.</p>
```

### 7.5 Per-Metric Anomaly Indicators

The existing Cognitive Radar chart already shows metric values. Augment each metric's radar label (or add a secondary indicator below the radar) with a colored dot:

- **Green dot** — metric is active and normal
- **Red dot** — metric voted anomalous this session
- **Grey dot** — metric was inactive (abstained) this session

```jsx
const METRIC_NAMES = ["SE", "KDV", "DFT", "HHE", "PAR", "MJA", "SWV", "ECR"];

// In the radar chart section or alongside it:
{METRIC_NAMES.map(name => (
    <div key={name} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <span
            style={{
                width: 8, height: 8, borderRadius: '50%',
                background: metricVotes[name] === undefined
                    ? '#555'                    // grey: inactive
                    : metricVotes[name]
                        ? '#ef4444'             // red: anomalous
                        : '#22c55e'             // green: normal
            }}
        />
        <span style={{ fontSize: 11, color: '#aaa' }}>{name}</span>
    </div>
))}
```

---

## 8. Part F — Accuracy & ML Quality Improvements

These changes improve the baseline accuracy of the cognitive model independent of the new features.

### 8.1 Contamination Auto-Tuning

Currently, contamination is hardcoded at 10% for all models. In practice, early-enrollment data may be noisier or cleaner depending on how much data was captured. Add an auto-tuning step in `train_from_raw`:

```python
def _estimate_contamination(n_sessions: int) -> float:
    """
    Fewer sessions = higher contamination estimate (less confident about clean baseline).
    More sessions = tighter model (trust the distribution more).
    """
    if n_sessions < 50:
        return 0.15
    elif n_sessions < 100:
        return 0.10
    elif n_sessions < 200:
        return 0.07
    else:
        return 0.05
```

Use this estimate for the combined model and per-metric models. Keep the keyboard sub-model at a fixed 7% and mouse at 5% (they are more stable).

### 8.2 Minimum Session Requirement Increase

Raise `MIN_SESSIONS_REQUIRED` from 30 to **50** quality sessions. This significantly reduces the chance of a poorly-fitted model. The enrollment UI should communicate this — the existing `EnrollmentTasks.jsx` component should display a progress counter toward 50 sessions (update the displayed target number there if hardcoded).

### 8.3 Feature Normalization

Isolation Forest is theoretically scale-invariant, but in practice, features with very different magnitudes can bias tree splits. Add `StandardScaler` normalization before training:

```python
from sklearn.preprocessing import StandardScaler

# In train_from_raw, after building feature_array:
scaler = StandardScaler()
feature_array_scaled = scaler.fit_transform(feature_array)

# Save the scaler alongside the models:
models["scaler"] = scaler

# In verify(), before calling decision_function:
x_scaled = models["scaler"].transform(feature_array_raw)
```

The scaler must be saved in the pickle so inference uses the same normalization as training.

### 8.4 Deduplication Improvement

The current deduplication uses JSON string equality of the full feature dict, which is extremely strict (two numerically identical sessions rounded differently will not deduplicate). Replace with:

```python
# Round features to 4 decimal places before hashing for deduplication
def _feature_hash(features: dict) -> str:
    rounded = {k: round(v, 4) for k, v in sorted(features.items())}
    return json.dumps(rounded)
```

### 8.5 Random State Consistency

Add `random_state=42` to all `IsolationForest` instantiations. This makes model output deterministic across training runs on the same data, which is essential for debugging and testing:

```python
IsolationForest(n_estimators=100, contamination=contamination, random_state=42)
```

### 8.6 DFT Scaling Fix

The current `compute_dft` multiplies by 10 to make the feature numerically comparable to others. With `StandardScaler` now normalizing all features at train time, this manual scaling is no longer needed and can introduce instability. Remove the `× 10` multiplier from `compute_dft`. Note: this is a breaking change to existing `.pkl` files (forces re-enrollment, which is already required due to the new model format).

---

## 9. IPC Protocol Additions

### New Commands (Electron → Python stdin)

| Command | New Fields | Description |
|---------|-----------|-------------|
| `SET_LOCK_ENABLED` | `enabled: boolean` | Toggle OS lock on/off |
| `SET_LOCK_THRESHOLD` | `threshold: integer (1–8)` | Set vote count needed to trigger lock |
| `START_CHALLENGE` | _(none)_ | Begin unlock challenge data capture |
| `SCORE_CHALLENGE` | _(none)_ | Score accumulated challenge events |
| `CANCEL_CHALLENGE` | _(none)_ | Abort challenge, trigger OS lock if enabled |

### New Response Types (Python stdout → Electron)

| Type | Payload Fields | When |
|------|---------------|------|
| `challenge_result` | `passed: bool, vote_count: int, metric_votes: dict, threshold: int` | After `SCORE_CHALLENGE` |

### Updated `metrics` Payload

The existing `metrics` payload gains two new fields:

| New Field | Type | Description |
|-----------|------|-------------|
| `metric_votes` | `dict[str, bool]` | Per-metric anomaly vote (only active metrics included) |
| `vote_count` | `int` | Total anomalous votes this session |
| `vote_active` | `int` | Total active (non-abstaining) metrics this session |

---

## 10. File Checklist

The following files require changes. Work in this order to minimize forward-dependency issues:

1. `cognitive_mapper.py` — Add `_is_quality_session` helper (optional quality signal); remove DFT ×10 scaling
2. `ml_backend.py` — Full refactor: new model dict format, per-metric IFs, scaler, EMA, new verify() return
3. `auth_orchestrator.py` — Full rewrite: vote-based FSM, configurable threshold
4. `main.py` — Add OS lock function, new IPC commands, update on_session_data
5. `frontend/main.js` — Forward `challenge_result` IPC type
6. `frontend/preload.js` — Expose `onChallengeResult` API
7. `frontend/src/components/UnlockChallenge.jsx` — New file
8. `frontend/src/components/SentinelDashboard.jsx` — Lock settings panel, metric indicators, challenge trigger
9. **Delete all existing `.pkl` files** — The model format is a breaking change; all users must re-enroll

---

## 11. Testing Guidance

### Backend Unit Tests

Test the following scenarios in isolation before integrating:

- `AuthOrchestrator` with `lock_threshold=3`: confirm that 2 votes → RISK, 3 votes → LOCK, 0 votes → AUTH_OK decay
- `AuthOrchestrator` recovery: confirm that 2 consecutive CLEAN sessions in LOCK state → AUTH_OK
- `ml_backend.verify()` with a user who has no `.pkl` file → returns `None` gracefully
- `_is_quality_session()` with all-zero features → returns `False`
- `_trigger_os_lock()` on Windows → verify no exception; on non-Windows → verify it is a no-op

### Integration Tests

- Full enroll → verify loop: enroll a user with 50+ sessions, run verify, confirm `metric_votes` dict is populated
- Lock trigger: manually drive `vote_count >= lock_threshold` for 1 session and confirm FSM reaches LOCK
- Challenge pass: send `START_CHALLENGE`, generate typical input, send `SCORE_CHALLENGE`, confirm `passed: true` with genuine user data
- Challenge fail: send `START_CHALLENGE` with minimal/no input, send `SCORE_CHALLENGE`, confirm `passed: false`

### Frontend Manual Tests

- Toggle lock ON → confirm Python receives `SET_LOCK_ENABLED: true` alert
- Set threshold slider to 5 → confirm Python receives `SET_LOCK_THRESHOLD: 5`
- Trigger LOCK state manually (via test IPC or low enrollment data) → confirm `UnlockChallenge` overlay appears
- Complete all 3 stages of the challenge → confirm `SCORE_CHALLENGE` is sent
- Click cancel on the challenge → confirm `CANCEL_CHALLENGE` is sent

---

*End of Specification — Bio-Auth MK2 Cognitive Lock System & ML Refactor*  
*Document Version 1.0*

---

## Part G — Cognitive Perturbation System (Adaptive Micro-Probes)

### G.1 Concept & Scientific Basis

The perturbation system extends passive behavioral biometrics with a second modality: **active cognitive probing**. Rather than only observing how the user operates their environment, the system occasionally and imperceptibly perturbs that environment and measures how the user *adapts*. These adaptation responses are driven by involuntary neuromotor processes — motor reprogramming, spatial anchoring, proprioceptive calibration — that are highly person-specific and extremely difficult to consciously control or mimic.

This approach is distinct from an unlock challenge (which is deliberate and user-visible). Perturbation probes are transparent to the user as a concept — they look like minor, momentary UI behavior — and the user adapts to them without conscious awareness. An impostor who does not know a probe is happening cannot fake the adaptation signature of the real user.

### G.2 The 4 Adaptation Metrics

These add to the 8 passive cognitive metrics, creating a 12-feature vector. They are only computed during probe windows (not every micro-session). Between probes, they retain their last known value (EMA-decayed) in the feature vector.

---

**ARM — Adaptation Reaction Margin**

- **What it measures:** The latency between the cursor arriving in the expected (pre-probe) target zone and the first corrective movement toward the actual displaced location.
- **Algorithm:** At probe start, record the expected click zone centroid. Monitor mouse position. When cursor enters a 60px radius of the expected centroid, start a timer. Stop the timer when the cursor begins moving toward the actual target (velocity vector dot product with displacement vector > 0). ARM = this elapsed time in milliseconds, normalized to 0–1 range (capped at 800ms = 1.0).
- **High value:** Slow initial recognition — user paused or hunted. May indicate unfamiliar user.
- **Low value:** Near-instant redirection — may indicate user anticipated the probe (only possible if they know the system).
- **Cognitive domain:** Motor prediction / spatial attention

---

**MRC — Motor Recovery Curve**

- **What it measures:** The shape of cursor velocity normalization in the 600ms window after first contact with the displaced element.
- **Algorithm:** Sample cursor velocity at 20ms intervals for 600ms after the user first interacts with the perturbed element. Fit a linear regression to the velocity series. MRC = the slope of this regression (negative = decelerating toward target, characteristic of ballistic motor correction). Normalize to 0–1 range.
- **Person-specificity:** Some users overshoot and correct (steep negative then positive slope), others hunt slowly (flat low slope), others make a confident single arc (clean negative slope). This shape is consistent across sessions for the same user.
- **Cognitive domain:** Motor automaticity / trajectory control

---

**HRR — Habituation Response Rate**

- **What it measures:** How quickly ARM shrinks across repeated probes of the same type within a session. Computed across a sliding window of the last 5 same-type probes.
- **Algorithm:** Compute the linear regression slope of `[ARM_1, ARM_2, ..., ARM_5]` over time. A negative slope = habituation (user is adapting). HRR = abs(slope), capped at 1.0.
- **High value:** Fast habituation — real user adapts quickly because their motor system updates efficiently.
- **Low value:** Slow or no habituation — either the user is an impostor who stays confused, or a real user who is distracted/stressed.
- **Note:** HRR requires at least 5 probe windows of the same type. Before that, it defaults to 0.5 (neutral) and does not contribute a vote.
- **Cognitive domain:** Cognitive plasticity / learning rate

---

**SOR — Spatial Overshoot Ratio**

- **What it measures:** The ratio of maximum overshoot distance to target displacement distance when the user clicks a displaced target. Driven by involuntary ballistic motor programs.
- **Algorithm:** Record the mouse path from onset of corrective movement to final click position. Find the point of maximum deviation past the target center. `SOR = max_overshoot_distance / displacement_distance`. Capped at 2.0, normalized to 0–1.
- **Low value (near 0):** User corrected very precisely — either unusually controlled or didn't fully commit to ballistic movement.
- **Mid value (~0.3–0.6):** Characteristic ballistic overshoot and correction — typical real user signature.
- **High value (>0.7):** Large overshoot — user was surprised or attempted a fast ballistic click without sufficient correction.
- **Cognitive domain:** Neuromuscular ballistic control

---

### G.3 Probe Types

All probes are implemented in Electron's main process (`main.js`) and delivered via `webContents.executeJavaScript()` into the BrowserWindow's DOM. No OS-level hooks are required.

#### Type 1 — UI Displacement Probes

A UI element is temporarily moved from its normal position. The probe lasts until the user successfully interacts with it (clicks it or mouses over it) or until a 3-second timeout, after which it smoothly reverts. The displacement distance is always between 40px and 120px from the original position, in a randomly chosen cardinal direction (up/down/left/right — never diagonal, to keep the displacement vector clean for SOR computation).

**Sub-types:**

| Probe ID | Target Element | Displacement | CSS Selector |
|----------|---------------|-------------|--------------|
| `PROBE_CLOSE_BTN` | Window close button | 40–80px | `[data-probe="close"]` |
| `PROBE_ACTION_BTN` | Primary action button (Save/Send) | 40–120px | `[data-probe="action"]` |
| `PROBE_SIDEBAR` | Sidebar resize handle | 20–50px width change | `[data-probe="sidebar"]` |
| `PROBE_SCROLL` | Scroll speed modifier | ×0.7 or ×1.4 | Applied to scroll event listener |

To make elements probe-addressable, add `data-probe="..."` attributes to the relevant elements in `SentinelDashboard.jsx` and `AuthPage.jsx`.

Implementation in `main.js`:

```javascript
function deliverDisplacementProbe(probeId, displacementPx, direction) {
    const directions = { up: [0,-1], down: [0,1], left: [-1,0], right: [1,0] };
    const [dx, dy] = directions[direction];
    const tx = dx * displacementPx;
    const ty = dy * displacementPx;

    mainWindow.webContents.executeJavaScript(`
        (function() {
            const el = document.querySelector('[data-probe="${probeId}"]');
            if (!el) return null;
            const rect = el.getBoundingClientRect();
            el.style.transition = 'transform 0.15s ease-out';
            el.style.transform = 'translate(${tx}px, ${ty}px)';
            el.dataset.probeActive = 'true';
            el.dataset.probeOriginX = rect.left + rect.width/2;
            el.dataset.probeOriginY = rect.top + rect.height/2;
            return { originX: rect.left + rect.width/2, originY: rect.top + rect.height/2,
                     targetX: rect.left + rect.width/2 + ${tx},
                     targetY: rect.top + rect.height/2 + ${ty} };
        })()
    `).then(result => {
        if (!result) return;
        // Begin adaptation capture with probe metadata
        pythonProcess.stdin.write(JSON.stringify({
            command: 'PROBE_START',
            probe_id: probeId,
            origin: { x: result.originX, y: result.originY },
            target: { x: result.targetX, y: result.targetY },
            displacement: displacementPx,
            direction: direction
        }) + '\n');
    });

    // Auto-revert after 3 seconds
    setTimeout(() => revertProbe(probeId), 3000);
}

function revertProbe(probeId) {
    mainWindow.webContents.executeJavaScript(`
        (function() {
            const el = document.querySelector('[data-probe="${probeId}"]');
            if (!el) return;
            el.style.transition = 'transform 0.3s ease-in-out';
            el.style.transform = '';
            el.dataset.probeActive = 'false';
        })()
    `);
    pythonProcess.stdin.write(JSON.stringify({
        command: 'PROBE_END',
        probe_id: probeId
    }) + '\n');
}
```

#### Type 2 — Timing Perturbation Probes

These require no visual displacement. They subtly alter the *feel* of the interface.

**Scroll Speed Probe:** For 4 seconds, intercept scroll events and multiply the `deltaY` by 0.7 or 1.4. This is delivered via `executeJavaScript` adding a temporary event listener with `{ capture: true }`. The user's scrolling rhythm adapts (or doesn't) in a person-specific way, captured by the existing SWV metric — no new metric needed for this type.

**Keystroke Delay Probe:** For one 3-second window, introduce an artificial 60–80ms delay before characters appear in an active text input. This is implemented by intercepting `keydown` events via a capture-phase listener, calling `e.preventDefault()`, then re-dispatching the event after a `setTimeout`. The PAR and KDV metrics naturally capture the user's response to this.

Note: Timing probes do NOT directly trigger ARM/MRC/SOR computation — they serve as an additional stress signal that amplifies existing passive metric readings.

---

### G.4 Probe Scheduler

The scheduler lives in `main.js` and runs as a repeating timer. Key design constraints:

- **Minimum inter-probe gap:** 4 minutes (240,000ms). Never fire two probes closer together than this.
- **Probe timing distribution:** Poisson-distributed. The gap between probes is sampled as `Math.round(-Math.log(Math.random()) * meanInterval)` where `meanInterval` = 8 minutes. This makes probe timing non-predictable and prevents the user from anticipating them.
- **Firing conditions:** A probe is skipped (rescheduled) if: the user has been idle for more than 30 seconds, the Electron window does not have focus, the FSM state is currently LOCK or the challenge overlay is visible, or a previous probe is still in progress.
- **Probe type selection:** Randomly select from the available probe types. Track a per-session probe type history to avoid repeating the same type more than twice consecutively.

```javascript
class ProbeScheduler {
    constructor(pythonProcess, mainWindow) {
        this.python = pythonProcess;
        this.win = mainWindow;
        this.lastProbeTime = 0;
        this.probeInProgress = false;
        this.enabled = true;
        this.MIN_GAP_MS = 240000;         // 4 minutes minimum
        this.MEAN_INTERVAL_MS = 480000;   // 8 minutes average
        this.probeTypes = [
            'PROBE_CLOSE_BTN',
            'PROBE_ACTION_BTN',
            'PROBE_SIDEBAR',
            'PROBE_SCROLL_SPEED',
            'PROBE_KEYSTROKE_DELAY'
        ];
        this.schedule();
    }

    schedule() {
        const gap = Math.max(
            this.MIN_GAP_MS,
            Math.round(-Math.log(Math.random()) * this.MEAN_INTERVAL_MS)
        );
        setTimeout(() => this.fire(), gap);
    }

    async fire() {
        const canFire = this.enabled
            && !this.probeInProgress
            && (Date.now() - this.lastProbeTime) >= this.MIN_GAP_MS
            && this.win.isFocused();

        if (canFire) {
            const type = this.probeTypes[Math.floor(Math.random() * this.probeTypes.length)];
            const displacement = 40 + Math.floor(Math.random() * 80);
            const directions = ['up','down','left','right'];
            const dir = directions[Math.floor(Math.random() * 4)];
            this.probeInProgress = true;
            this.lastProbeTime = Date.now();
            deliverDisplacementProbe(type, displacement, dir);
            setTimeout(() => { this.probeInProgress = false; }, 5000);
        }

        this.schedule();
    }
}
```

---

### G.5 Python Backend Changes for Perturbation

#### New IPC Commands

**`PROBE_START`** — Signals that a probe is active. The Python backend enters a heightened capture mode where mouse events are tagged with probe context metadata.

```python
elif cmd.get("command") == "PROBE_START":
    state["probe_active"] = True
    state["probe_meta"] = {
        "id": cmd.get("probe_id"),
        "origin": cmd.get("origin"),
        "target": cmd.get("target"),
        "displacement": cmd.get("displacement"),
        "direction": cmd.get("direction"),
        "start_time": time.time()
    }
```

**`PROBE_END`** — Signals probe completion. Triggers ARM/MRC/SOR computation from the buffered probe-window events.

```python
elif cmd.get("command") == "PROBE_END":
    if state["probe_active"]:
        probe_events = state["probe_event_buffer"]
        meta = state["probe_meta"]
        adaptation_metrics = mapper.compute_adaptation_metrics(probe_events, meta)
        state["last_adaptation_metrics"] = adaptation_metrics
        state["probe_active"] = False
        state["probe_event_buffer"] = []
        print(json.dumps({
            "type": "probe_result",
            "data": adaptation_metrics
        }), flush=True)
```

During an active probe, mouse events are also written to `state["probe_event_buffer"]` in the `on_session_data` path for computation.

#### New `compute_adaptation_metrics()` in `cognitive_mapper.py`

```python
def compute_adaptation_metrics(self, probe_events, probe_meta):
    """
    Compute ARM, MRC, HRR, SOR from events captured during a probe window.

    probe_events: list of (timestamp, type, x, y) mouse events
    probe_meta: dict with origin, target, displacement, direction, start_time
    """
    origin = probe_meta["origin"]
    target = probe_meta["target"]
    disp = probe_meta["displacement"]
    start_t = probe_meta["start_time"]

    ORIGIN_RADIUS = 60  # px

    arm = self._compute_arm(probe_events, origin, target, start_t, ORIGIN_RADIUS)
    mrc = self._compute_mrc(probe_events, target)
    sor = self._compute_sor(probe_events, target, disp)

    # HRR requires history — pass in from state
    self.probe_arm_history.append(arm)
    hrr = self._compute_hrr(self.probe_arm_history[-5:])

    return {
        "ARM": arm,
        "MRC": mrc,
        "HRR": hrr,
        "SOR": sor
    }

def _compute_arm(self, events, origin, target, start_t, radius):
    entered_zone_t = None
    for ts, etype, x, y in events:
        if etype != "move":
            continue
        dist_from_origin = math.hypot(x - origin["x"], y - origin["y"])
        if dist_from_origin < radius and entered_zone_t is None:
            entered_zone_t = ts
        if entered_zone_t is not None:
            # Check if moving toward target
            dx = target["x"] - origin["x"]
            dy = target["y"] - origin["y"]
            # Dot product of current velocity with displacement vector
            # (approximate: just check if moving in right direction)
            if x * dx + y * dy > 0:
                raw_arm_ms = (ts - entered_zone_t) * 1000
                return min(raw_arm_ms / 800.0, 1.0)
    return 0.5  # no clear zone entry detected

def _compute_mrc(self, events, target):
    move_events = [(ts, x, y) for ts, t, x, y in events if t == "move"]
    if len(move_events) < 5:
        return 0.5
    # Find first approach toward target
    velocities = []
    for i in range(1, len(move_events)):
        dt = move_events[i][0] - move_events[i-1][0]
        if dt <= 0:
            continue
        dist = math.hypot(move_events[i][1] - move_events[i-1][1],
                          move_events[i][2] - move_events[i-1][2])
        velocities.append(dist / dt)
    if len(velocities) < 3:
        return 0.5
    # Slope of velocity over time (normalized)
    from scipy.stats import linregress
    xs = list(range(len(velocities)))
    slope, *_ = linregress(xs, velocities)
    # Normalize: negative slope (decelerating) is typical correct behavior
    return max(0.0, min(1.0, (slope + 500) / 1000.0))

def _compute_sor(self, events, target, displacement):
    move_events = [(x, y) for _, t, x, y in events if t == "move"]
    if len(move_events) < 3:
        return 0.5
    tx, ty = target["x"], target["y"]
    overshoots = [
        math.hypot(x - tx, y - ty)
        for x, y in move_events
    ]
    max_overshoot = max(overshoots) if overshoots else 0
    return min(max_overshoot / max(displacement, 1), 2.0) / 2.0

def _compute_hrr(self, recent_arm_values):
    if len(recent_arm_values) < 3:
        return 0.5
    from scipy.stats import linregress
    xs = list(range(len(recent_arm_values)))
    slope, *_ = linregress(xs, recent_arm_values)
    # Negative slope = habituation = high HRR
    return max(0.0, min(1.0, abs(min(slope, 0)) * 10))
```

---

### G.6 ML Backend Changes for 12-Feature Vector

#### Updated `METRIC_NAMES`

```python
METRIC_NAMES = ["SE", "KDV", "DFT", "HHE", "PAR", "MJA", "SWV", "ECR",
                "ARM", "MRC", "HRR", "SOR"]
```

#### Adaptation Feature Handling in `features_to_array()`

Adaptation metrics are only available during/after probe windows. Between probes they decay using EMA with `alpha=0.05` (very slow decay — these values are meaningful across minutes, not seconds):

```python
def features_to_array(self, features: dict, user_id: str) -> np.ndarray:
    ema = self.adaptation_ema.setdefault(user_id, {
        "ARM": 0.5, "MRC": 0.5, "HRR": 0.5, "SOR": 0.5
    })
    for key in ["ARM", "MRC", "HRR", "SOR"]:
        if key in features and features[key] is not None:
            ema[key] = 0.3 * features[key] + 0.7 * ema[key]
        features[key] = ema[key]  # inject EMA value

    return np.array([[features.get(m, 0.0) for m in METRIC_NAMES]])
```

#### New Adaptation Sub-Model

Add a 5th sub-model to the ensemble for adaptation metrics:

```python
clf_adapt = IsolationForest(
    n_estimators=100,
    contamination=0.08,
    random_state=42
)
clf_adapt.fit(X_adapt)  # X_adapt = columns for ARM, MRC, HRR, SOR

models["ensemble"]["adapt"] = clf_adapt
```

In `verify()`, the adaptation sub-model is active when any of the 4 adaptation metrics has a non-default value (i.e., at least one probe has been scored in this session).

---

### G.7 Training Data for Adaptation Metrics

The probe system generates training data automatically during normal use. However, the initial enrollment session should include at least **10 probe windows** to bootstrap the adaptation model. The guided enrollment task flow in `EnrollmentTasks.jsx` should be updated to:

1. Inform the user that the system will occasionally shift UI elements slightly during enrollment — this is intentional and part of calibration.
2. Automatically fire 10 displacement probes at 30-second intervals during the enrollment session (much tighter than the production 8-minute average, to gather calibration data quickly).
3. Display a subtle message like "Calibration probe active..." in the corner of the enrollment UI when a probe is running (enrollment only — not during production use).

Add a new `ENROLLMENT_PROBE_MODE` state to the probe scheduler that fires probes every 30 seconds with a maximum of 10 probes total, then automatically exits enrollment probe mode.

---

### G.8 Probe Result Forwarding (Electron → React)

Add `probe_result` to the forwarded IPC types in `main.js`:

```javascript
if (payload.type === 'probe_result') {
    mainWindow.webContents.send('probe-result', payload.data);
}
```

In `preload.js`:

```javascript
onProbeResult: (callback) =>
    ipcRenderer.on('probe-result', (_event, data) => callback(data)),
```

In `SentinelDashboard.jsx`, optionally display the 4 adaptation metrics in the cognitive radar chart alongside the 8 passive metrics, using a slightly different visual treatment (e.g., dashed border on the radar polygon for adaptation metrics) to indicate they update less frequently.

---

### G.9 Probe System Toggle

Add to the Security Settings panel in `SentinelDashboard.jsx`:

```jsx
<label>
    <span>Cognitive Probe System</span>
    <input
        type="checkbox"
        checked={probeEnabled}
        onChange={(e) => {
            setProbeEnabled(e.target.checked);
            window.electronAPI.sendCommand(JSON.stringify({
                command: "SET_PROBE_ENABLED",
                enabled: e.target.checked
            }));
        }}
    />
</label>
<p>Occasionally shifts UI elements to measure your adaptation signature. Reverts automatically.</p>
```

The `SET_PROBE_ENABLED` command toggles `scheduler.enabled` in the Electron main process.

---

### G.10 Updated File Checklist Additions

These files require additional changes beyond Part A–F:

- `cognitive_mapper.py` — Add `compute_adaptation_metrics()`, 4 sub-methods, `probe_arm_history` instance var
- `ml_backend.py` — Expand `METRIC_NAMES` to 12; add `adaptation_ema` dict; add 5th sub-model; update `features_to_array()`
- `main.py` — Add `probe_active`, `probe_meta`, `probe_event_buffer`, `last_adaptation_metrics` to state; add `PROBE_START` and `PROBE_END` handlers
- `frontend/main.js` — Add `ProbeScheduler` class; add `deliverDisplacementProbe()` and `revertProbe()` functions; forward `probe_result` IPC type; instantiate scheduler after Python daemon is ready
- `frontend/preload.js` — Expose `onProbeResult` API
- `frontend/src/components/EnrollmentTasks.jsx` — Add enrollment probe mode UI; add calibration probe messaging
- `frontend/src/components/SentinelDashboard.jsx` — Add probe toggle to Security Settings; optionally add adaptation metrics to radar; add `onProbeResult` listener


---

## Part H — Forced Fullscreen Lock Window

### H.1 Architecture Overview

The lock system is implemented as a **second BrowserWindow** spawned by Electron's main process when the FSM enters LOCK state and `lock_enabled` is true. This window:

- Covers the entire primary display at native resolution
- Is set `always-on-top` at the highest level (`screen-saver` level on Windows)
- Runs in kiosk mode — all keyboard shortcuts, context menus, and devtools are disabled
- Is watched by a relaunch watchdog — if it is closed or crashes, it is immediately respawned
- Cannot be moved, resized, or minimized
- Has no frame, title bar, or taskbar entry

The main dashboard window (`mainWindow`) is hidden (not closed) while the lock window is active. It is shown again only after successful unlock.

---

### H.2 Lock Window Creation (`frontend/main.js`)

```javascript
let lockWindow = null;
let lockWatchdogInterval = null;

function createLockWindow() {
    if (lockWindow && !lockWindow.isDestroyed()) return; // already open

    const { width, height } = require('electron').screen.getPrimaryDisplay().workAreaSize;

    lockWindow = new BrowserWindow({
        width,
        height,
        x: 0,
        y: 0,
        fullscreen: true,
        alwaysOnTop: true,
        frame: false,
        skipTaskbar: true,
        resizable: false,
        movable: false,
        minimizable: false,
        closable: false,          // prevents Alt+F4 on Windows
        focusable: true,
        kiosk: true,              // fullscreen kiosk — blocks most OS shortcuts
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            devTools: false       // devtools disabled entirely
        }
    });

    // Set always-on-top at the highest possible level
    lockWindow.setAlwaysOnTop(true, 'screen-saver');
    lockWindow.setVisibleOnAllWorkspaces(true);

    // Load the lock screen route
    if (!app.isPackaged) {
        lockWindow.loadURL('http://localhost:5173/lock');
    } else {
        lockWindow.loadFile(path.join(__dirname, '../dist/index.html'), {
            hash: '/lock'
        });
    }

    lockWindow.once('ready-to-show', () => {
        lockWindow.show();
        lockWindow.focus();
        lockWindow.moveTop();
        mainWindow.hide(); // hide dashboard while locked
    });

    // Watchdog: if the lock window is somehow closed, respawn it
    lockWindow.on('closed', () => {
        lockWindow = null;
        if (isLocked) { // only respawn if still in locked state
            setTimeout(createLockWindow, 200);
        }
    });

    // Prevent navigation away from the lock screen
    lockWindow.webContents.on('will-navigate', (e) => e.preventDefault());
    lockWindow.webContents.on('new-window', (e) => e.preventDefault());

    startLockWatchdog();
}

let isLocked = false;

function triggerLock() {
    if (isLocked) return;
    isLocked = true;
    createLockWindow();
    pythonProcess.stdin.write(JSON.stringify({
        command: 'START_CHALLENGE'
    }) + '\n');
}

function triggerUnlock() {
    isLocked = false;
    stopLockWatchdog();
    if (lockWindow && !lockWindow.isDestroyed()) {
        lockWindow.destroy(); // destroy, not close — bypasses closable:false
        lockWindow = null;
    }
    mainWindow.show();
    mainWindow.focus();
}
```

---

### H.3 Relaunch Watchdog

The watchdog runs every 500ms and ensures the lock window is always on top and focused while locked. It also handles edge cases where the window loses always-on-top status (some OS-level apps can override it).

```javascript
function startLockWatchdog() {
    lockWatchdogInterval = setInterval(() => {
        if (!isLocked) {
            stopLockWatchdog();
            return;
        }
        // Respawn if destroyed
        if (!lockWindow || lockWindow.isDestroyed()) {
            createLockWindow();
            return;
        }
        // Re-assert always-on-top and focus
        lockWindow.setAlwaysOnTop(true, 'screen-saver');
        lockWindow.moveTop();
        if (!lockWindow.isFocused()) {
            lockWindow.focus();
        }
    }, 500);
}

function stopLockWatchdog() {
    if (lockWatchdogInterval) {
        clearInterval(lockWatchdogInterval);
        lockWatchdogInterval = null;
    }
}
```

---

### H.4 IPC Wiring for Lock/Unlock

Add these IPC handlers in `main.js`:

```javascript
// Python signals a LOCK state — trigger the lock window
ipcMain.on('trigger-lock', () => triggerLock());

// Lock screen reports successful unlock — destroy lock window
ipcMain.on('unlock-success', () => {
    triggerUnlock();
    pythonProcess.stdin.write(JSON.stringify({
        command: 'SCORE_CHALLENGE'
    }) + '\n');
});

// Lock screen reports cancelled / failed — keep locked, reset challenge
ipcMain.on('unlock-failed', () => {
    pythonProcess.stdin.write(JSON.stringify({
        command: 'CANCEL_CHALLENGE'
    }) + '\n');
    // Restart challenge on lock screen
    lockWindow.webContents.send('reset-challenge');
});
```

In the existing Python stdout parser, when a `metrics` payload arrives with `state === "LOCK"` and `lock_enabled` is true:

```javascript
if (payload.type === 'metrics' && payload.data.state === 'LOCK' && lockEnabled) {
    mainWindow.webContents.send('telemetry-data', payload.data); // still update dashboard
    if (!isLocked) {
        triggerLock();
    }
}
```

Expose to renderer via `preload.js`:

```javascript
triggerUnlockSuccess: () => ipcRenderer.send('unlock-success'),
triggerUnlockFailed:  () => ipcRenderer.send('unlock-failed'),
onResetChallenge: (cb) => ipcRenderer.on('reset-challenge', cb),
onChallengeResult: (cb) => ipcRenderer.on('challenge-result', (_e, d) => cb(d)),
```

---

### H.5 React Routing for the Lock Screen

Add a `/lock` route to `App.jsx`. The lock screen is a completely self-contained route — it does not share state with the main dashboard.

```jsx
// App.jsx
import { HashRouter, Routes, Route } from 'react-router-dom';
import LockScreen from './components/LockScreen';
import SentinelDashboard from './components/SentinelDashboard';
import AuthPage from './components/AuthPage';

export default function App() {
    return (
        <HashRouter>
            <Routes>
                <Route path="/"     element={<AuthOrDashboard />} />
                <Route path="/lock" element={<LockScreen />} />
            </Routes>
        </HashRouter>
    );
}
```

Add `react-router-dom` to `package.json` dependencies if not already present.

---

### H.6 LockScreen Component (`frontend/src/components/LockScreen.jsx`)

#### Overview

The lock screen has **4 internal stages**:

| Stage | ID | Description |
|-------|----|-------------|
| 0 | `LOCKED` | Initial locked state — shows identity warning, no tasks yet |
| 1 | `MOUSE_TASK` | Mouse target clicking task (6 targets) |
| 2 | `PUZZLE_TASK` | Cognitive puzzle (mental arithmetic sequence) |
| 3 | `SCORING` | Submitting events to Python, waiting for result |
| 4 | `FAILED` | Biometric score below threshold — resets after countdown |

There is no SUCCESS stage displayed to the user — on success, the Electron main process destroys the window immediately.

#### Stage 0 — LOCKED (Identity Warning)

Full screen. Centered content. Shows:
- Large lock icon (SVG, not emoji)
- Heading: **"Session Locked"**
- Subtext: *"An anomaly was detected in your cognitive signature. Complete the verification tasks to restore access."*
- Username shown (passed via `window.electronAPI` or a query param on the route)
- Button: **"Begin Verification"** → advances to stage 1 and sends `START_CHALLENGE` command

#### Stage 1 — MOUSE_TASK

A dark fullscreen panel. 6 circular targets (52px diameter) appear **one at a time** at randomized positions spread across the full screen. Each target pulses with a subtle scale animation to draw attention. When clicked, it disappears and the next appears after a 400ms pause (to capture inter-target cursor path). Positions are generated to ensure no two consecutive targets are closer than 200px and none appear within 80px of any screen edge.

All mouse events during this stage are captured via `window.electronAPI.sendCommand` with a `PROBE_START` command at stage entry. The 400ms pause between targets is deliberate — it measures PAR (pause-to-action ratio) as part of the biometric signal.

On 6th target clicked: automatically advance to stage 2.

#### Stage 2 — PUZZLE_TASK

A cognitive arithmetic sequence task. Presents **3 questions** in sequence, each a simple 2-step mental arithmetic problem (e.g. "What is 14 + 27 - 8?", "What is 6 × 4 + 11?"). Each question:
- Appears with a 600ms fade-in
- Has 4 multiple choice options (one correct, three plausible wrong answers)
- Has a 12-second countdown timer per question
- Records click position and response latency for HHE scoring

The purpose is not accuracy (an impostor could get them right) — it is the *decision latency signature*: how long the user takes to respond, and the specific mouse path to their answer. These map directly to PAR and HHE.

After all 3 questions answered (or timed out): advance to stage 3.

Question corpus (hardcoded array of 12 questions, 3 randomly selected per session):

```javascript
const PUZZLE_CORPUS = [
    { q: "14 + 27 − 8 = ?",     answer: 33, distractors: [31, 35, 29] },
    { q: "6 × 4 + 11 = ?",       answer: 35, distractors: [33, 37, 31] },
    { q: "52 − 17 + 9 = ?",      answer: 44, distractors: [42, 46, 38] },
    { q: "8 × 7 − 19 = ?",       answer: 37, distractors: [35, 39, 33] },
    { q: "33 + 45 − 16 = ?",     answer: 62, distractors: [60, 64, 58] },
    { q: "9 × 6 − 23 = ?",       answer: 31, distractors: [29, 33, 27] },
    { q: "71 − 28 + 14 = ?",     answer: 57, distractors: [55, 59, 53] },
    { q: "7 × 8 + 6 = ?",        answer: 62, distractors: [60, 64, 58] },
    { q: "45 + 38 − 21 = ?",     answer: 62, distractors: [60, 64, 56] },
    { q: "12 × 4 − 17 = ?",      answer: 31, distractors: [29, 33, 27] },
    { q: "84 − 36 + 19 = ?",     answer: 67, distractors: [65, 69, 63] },
    { q: "11 × 5 − 14 = ?",      answer: 41, distractors: [39, 43, 37] },
];
```

#### Stage 3 — SCORING

Shows a centered spinner and text: *"Analyzing biometric signature..."*

Calls `SCORE_CHALLENGE` via IPC. Registers a one-time listener on `onChallengeResult`. On result:
- If `passed`: calls `window.electronAPI.triggerUnlockSuccess()` — main process destroys lock window
- If `!passed`: advances to stage 4

#### Stage 4 — FAILED

Shows:
- Red warning indicator
- Text: *"Verification failed. Identity could not be confirmed."*
- Vote details: *"X of Y cognitive metrics flagged anomalies"*
- 5-second countdown, then auto-resets to stage 0

On reset: sends `CANCEL_CHALLENGE` (which resets Python FSM state), then returns to stage 0.

---

### H.7 Complete `LockScreen.jsx` Implementation

```jsx
import { useState, useEffect, useRef, useCallback } from 'react';

const PUZZLE_CORPUS = [
    { q: "14 + 27 − 8 = ?",  answer: 33, distractors: [31, 35, 29] },
    { q: "6 × 4 + 11 = ?",   answer: 35, distractors: [33, 37, 31] },
    { q: "52 − 17 + 9 = ?",  answer: 44, distractors: [42, 46, 38] },
    { q: "8 × 7 − 19 = ?",   answer: 37, distractors: [35, 39, 33] },
    { q: "33 + 45 − 16 = ?", answer: 62, distractors: [60, 64, 58] },
    { q: "9 × 6 − 23 = ?",   answer: 31, distractors: [29, 33, 27] },
    { q: "71 − 28 + 14 = ?", answer: 57, distractors: [55, 59, 53] },
    { q: "7 × 8 + 6 = ?",    answer: 62, distractors: [60, 64, 58] },
    { q: "45 + 38 − 21 = ?", answer: 62, distractors: [60, 64, 56] },
    { q: "12 × 4 − 17 = ?",  answer: 31, distractors: [29, 33, 27] },
    { q: "84 − 36 + 19 = ?", answer: 67, distractors: [65, 69, 63] },
    { q: "11 × 5 − 14 = ?",  answer: 41, distractors: [39, 43, 37] },
];

function pickQuestions(n = 3) {
    const shuffled = [...PUZZLE_CORPUS].sort(() => Math.random() - 0.5);
    return shuffled.slice(0, n).map(q => ({
        ...q,
        options: [...q.distractors, q.answer].sort(() => Math.random() - 0.5)
    }));
}

function generateTargetPositions(count, screenW, screenH, minDist = 200, padding = 80) {
    const positions = [];
    let attempts = 0;
    while (positions.length < count && attempts < 1000) {
        attempts++;
        const x = padding + Math.random() * (screenW - padding * 2);
        const y = padding + Math.random() * (screenH - padding * 2);
        const tooClose = positions.some(p =>
            Math.hypot(p.x - x, p.y - y) < minDist
        );
        if (!tooClose) positions.push({ x, y });
    }
    return positions;
}

export default function LockScreen() {
    const [stage, setStage] = useState('LOCKED'); // LOCKED | MOUSE_TASK | PUZZLE_TASK | SCORING | FAILED
    const [targetIndex, setTargetIndex] = useState(0);
    const [targets, setTargets] = useState([]);
    const [questions, setQuestions] = useState([]);
    const [questionIndex, setQuestionIndex] = useState(0);
    const [questionTimer, setQuestionTimer] = useState(12);
    const [failResult, setFailResult] = useState(null);
    const [countdown, setCountdown] = useState(5);
    const screenW = window.screen.width;
    const screenH = window.screen.height;
    const timerRef = useRef(null);

    // Reset challenge on signal from main process
    useEffect(() => {
        const unsub = window.electronAPI.onResetChallenge(() => {
            setStage('LOCKED');
            setTargetIndex(0);
        });
        return () => unsub?.();
    }, []);

    // Challenge result listener
    useEffect(() => {
        const unsub = window.electronAPI.onChallengeResult((result) => {
            if (result.passed) {
                window.electronAPI.triggerUnlockSuccess();
            } else {
                setFailResult(result);
                setStage('FAILED');
                setCountdown(5);
            }
        });
        return () => unsub?.();
    }, []);

    // Question countdown timer
    useEffect(() => {
        if (stage !== 'PUZZLE_TASK') return;
        setQuestionTimer(12);
        timerRef.current = setInterval(() => {
            setQuestionTimer(t => {
                if (t <= 1) {
                    advanceQuestion();
                    return 12;
                }
                return t - 1;
            });
        }, 1000);
        return () => clearInterval(timerRef.current);
    }, [stage, questionIndex]);

    // Failed countdown
    useEffect(() => {
        if (stage !== 'FAILED') return;
        const t = setInterval(() => {
            setCountdown(c => {
                if (c <= 1) {
                    window.electronAPI.sendCommand(JSON.stringify({ command: 'CANCEL_CHALLENGE' }));
                    setStage('LOCKED');
                    setTargetIndex(0);
                    setFailResult(null);
                    return 5;
                }
                return c - 1;
            });
        }, 1000);
        return () => clearInterval(t);
    }, [stage]);

    const beginVerification = useCallback(() => {
        const pos = generateTargetPositions(6, screenW, screenH);
        setTargets(pos);
        setTargetIndex(0);
        setQuestions(pickQuestions(3));
        setQuestionIndex(0);
        window.electronAPI.sendCommand(JSON.stringify({ command: 'START_CHALLENGE' }));
        setStage('MOUSE_TASK');
    }, [screenW, screenH]);

    const handleTargetClick = useCallback(() => {
        if (targetIndex >= 5) {
            // Last target — move to puzzle
            setTimeout(() => setStage('PUZZLE_TASK'), 400);
        } else {
            setTargetIndex(i => i + 1);
        }
    }, [targetIndex]);

    const advanceQuestion = useCallback(() => {
        clearInterval(timerRef.current);
        if (questionIndex >= 2) {
            setStage('SCORING');
            window.electronAPI.sendCommand(JSON.stringify({ command: 'SCORE_CHALLENGE' }));
        } else {
            setQuestionIndex(i => i + 1);
        }
    }, [questionIndex]);

    const handleAnswer = useCallback(() => {
        advanceQuestion();
    }, [advanceQuestion]);

    // --- Render stages ---

    if (stage === 'LOCKED') return (
        <div style={styles.root}>
            <div style={styles.noise} />
            <div style={styles.center}>
                <LockIcon />
                <h1 style={styles.heading}>Session Locked</h1>
                <p style={styles.sub}>
                    An anomaly was detected in your cognitive signature.<br />
                    Complete the verification tasks to restore access.
                </p>
                <button style={styles.btn} onClick={beginVerification}>
                    Begin Verification
                </button>
            </div>
        </div>
    );

    if (stage === 'MOUSE_TASK') return (
        <div style={styles.root}>
            <div style={styles.noise} />
            <div style={styles.hud}>
                <span style={styles.hudLabel}>Task 1 of 2 — Click all targets</span>
                <span style={styles.hudCount}>{targetIndex + 1} / 6</span>
            </div>
            {targets[targetIndex] && (
                <Target
                    key={targetIndex}
                    x={targets[targetIndex].x}
                    y={targets[targetIndex].y}
                    onClick={handleTargetClick}
                />
            )}
        </div>
    );

    if (stage === 'PUZZLE_TASK') {
        const q = questions[questionIndex];
        return (
            <div style={styles.root}>
                <div style={styles.noise} />
                <div style={styles.hud}>
                    <span style={styles.hudLabel}>Task 2 of 2 — Answer the questions</span>
                    <span style={styles.hudTimer}>{questionTimer}s</span>
                </div>
                <div style={styles.center}>
                    <p style={styles.qProgress}>Question {questionIndex + 1} of 3</p>
                    <h2 style={styles.question}>{q.q}</h2>
                    <div style={styles.options}>
                        {q.options.map((opt, i) => (
                            <button
                                key={i}
                                style={styles.optionBtn}
                                onClick={handleAnswer}
                            >
                                {opt}
                            </button>
                        ))}
                    </div>
                </div>
            </div>
        );
    }

    if (stage === 'SCORING') return (
        <div style={styles.root}>
            <div style={styles.noise} />
            <div style={styles.center}>
                <Spinner />
                <p style={styles.sub}>Analyzing biometric signature...</p>
            </div>
        </div>
    );

    if (stage === 'FAILED') return (
        <div style={styles.root}>
            <div style={styles.noise} />
            <div style={styles.center}>
                <FailIcon />
                <h1 style={{ ...styles.heading, color: '#ef4444' }}>Verification Failed</h1>
                <p style={styles.sub}>Identity could not be confirmed.</p>
                {failResult && (
                    <p style={styles.voteDetail}>
                        {failResult.vote_count} of {failResult.vote_active} active metrics flagged anomalies
                        &nbsp;(threshold: {failResult.threshold})
                    </p>
                )}
                <p style={styles.countdownText}>Retrying in {countdown}...</p>
            </div>
        </div>
    );

    return null;
}

// --- Sub-components ---

function Target({ x, y, onClick }) {
    return (
        <div
            onClick={onClick}
            style={{
                position: 'fixed',
                left: x - 26,
                top: y - 26,
                width: 52,
                height: 52,
                borderRadius: '50%',
                background: 'rgba(34,197,94,0.15)',
                border: '2px solid #22c55e',
                cursor: 'crosshair',
                animation: 'pulse 1.2s ease-in-out infinite',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
            }}
        >
            <div style={{
                width: 12,
                height: 12,
                borderRadius: '50%',
                background: '#22c55e',
            }} />
        </div>
    );
}

function LockIcon() {
    return (
        <svg width="64" height="64" viewBox="0 0 64 64" fill="none" style={{ marginBottom: 24 }}>
            <rect x="12" y="28" width="40" height="28" rx="6" fill="none" stroke="#e2e8f0" strokeWidth="2.5"/>
            <path d="M20 28V20a12 12 0 0124 0v8" fill="none" stroke="#e2e8f0" strokeWidth="2.5" strokeLinecap="round"/>
            <circle cx="32" cy="42" r="4" fill="#e2e8f0"/>
            <line x1="32" y1="46" x2="32" y2="51" stroke="#e2e8f0" strokeWidth="2.5" strokeLinecap="round"/>
        </svg>
    );
}

function FailIcon() {
    return (
        <svg width="64" height="64" viewBox="0 0 64 64" fill="none" style={{ marginBottom: 24 }}>
            <circle cx="32" cy="32" r="28" stroke="#ef4444" strokeWidth="2.5"/>
            <line x1="20" y1="20" x2="44" y2="44" stroke="#ef4444" strokeWidth="2.5" strokeLinecap="round"/>
            <line x1="44" y1="20" x2="20" y2="44" stroke="#ef4444" strokeWidth="2.5" strokeLinecap="round"/>
        </svg>
    );
}

function Spinner() {
    return (
        <div style={{
            width: 48, height: 48,
            border: '3px solid rgba(255,255,255,0.1)',
            borderTop: '3px solid #e2e8f0',
            borderRadius: '50%',
            animation: 'spin 0.9s linear infinite',
            marginBottom: 24,
        }} />
    );
}

// --- Styles ---

const styles = {
    root: {
        position: 'fixed', inset: 0,
        background: '#0a0a0f',
        color: '#e2e8f0',
        fontFamily: '"Segoe UI", system-ui, sans-serif',
        userSelect: 'none',
        overflow: 'hidden',
    },
    noise: {
        position: 'fixed', inset: 0,
        backgroundImage: 'url("data:image/svg+xml,%3Csvg viewBox=\'0 0 256 256\' xmlns=\'http://www.w3.org/2000/svg\'%3E%3Cfilter id=\'n\'%3E%3CfeTurbulence type=\'fractalNoise\' baseFrequency=\'0.9\' numOctaves=\'4\' stitchTiles=\'stitch\'/%3E%3C/filter%3E%3Crect width=\'100%25\' height=\'100%25\' filter=\'url(%23n)\' opacity=\'0.04\'/%3E%3C/svg%3E")',
        pointerEvents: 'none',
        opacity: 0.4,
    },
    center: {
        position: 'fixed', inset: 0,
        display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center',
        textAlign: 'center', padding: '0 48px',
    },
    heading: {
        fontSize: 36, fontWeight: 300,
        letterSpacing: '0.04em', margin: '0 0 16px',
        color: '#e2e8f0',
    },
    sub: {
        fontSize: 16, color: '#94a3b8',
        lineHeight: 1.7, margin: '0 0 40px',
        maxWidth: 480,
    },
    btn: {
        padding: '14px 48px',
        background: 'transparent',
        border: '1px solid rgba(226,232,240,0.3)',
        borderRadius: 6,
        color: '#e2e8f0',
        fontSize: 15,
        letterSpacing: '0.06em',
        cursor: 'pointer',
        transition: 'all 0.2s',
    },
    hud: {
        position: 'fixed', top: 32, left: 0, right: 0,
        display: 'flex', justifyContent: 'space-between',
        padding: '0 48px',
        color: '#64748b', fontSize: 13,
        letterSpacing: '0.08em',
        textTransform: 'uppercase',
    },
    hudLabel: { color: '#64748b' },
    hudCount: { color: '#22c55e', fontWeight: 500 },
    hudTimer: { color: '#f59e0b', fontWeight: 500, fontSize: 15 },
    qProgress: { color: '#64748b', fontSize: 13, letterSpacing: '0.08em', textTransform: 'uppercase', margin: '0 0 24px' },
    question: { fontSize: 42, fontWeight: 200, letterSpacing: '0.02em', margin: '0 0 48px', color: '#f1f5f9' },
    options: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, width: 400 },
    optionBtn: {
        padding: '20px 0',
        background: 'rgba(255,255,255,0.04)',
        border: '1px solid rgba(255,255,255,0.1)',
        borderRadius: 8,
        color: '#e2e8f0',
        fontSize: 24, fontWeight: 300,
        cursor: 'pointer',
        transition: 'all 0.15s',
    },
    voteDetail: { color: '#64748b', fontSize: 13, margin: '8px 0 0' },
    countdownText: { color: '#475569', fontSize: 14, marginTop: 32 },
};
```

Add the required keyframe animations to `index.css`:

```css
@keyframes pulse {
    0%, 100% { transform: scale(1); opacity: 1; }
    50%       { transform: scale(1.15); opacity: 0.7; }
}
@keyframes spin {
    to { transform: rotate(360deg); }
}
```

---

### H.8 State Machine Integration

In `SentinelDashboard.jsx`, when the telemetry listener receives `state === "LOCK"` and `lockEnabled` is true, send the trigger to Electron:

```javascript
useEffect(() => {
    if (currentOverallState === 'LOCK' && lockEnabled) {
        window.electronAPI.sendCommand(JSON.stringify({ command: 'TRIGGER_LOCK' }));
    }
}, [currentOverallState, lockEnabled]);
```

Add `TRIGGER_LOCK` as a passthrough IPC command in `main.js`:

```javascript
ipcMain.on('backend-command', (_event, raw) => {
    const cmd = JSON.parse(raw);
    if (cmd.command === 'TRIGGER_LOCK') {
        triggerLock();
        return; // don't forward to Python
    }
    pythonProcess.stdin.write(raw + '\n');
});
```

---

### H.9 Updated File Checklist (Part H additions)

| File | Change |
|------|--------|
| `frontend/main.js` | Add `createLockWindow()`, `triggerLock()`, `triggerUnlock()`, `startLockWatchdog()`, `stopLockWatchdog()`, IPC handlers for `trigger-lock`, `unlock-success`, `unlock-failed`, `TRIGGER_LOCK` passthrough |
| `frontend/preload.js` | Expose `triggerUnlockSuccess`, `triggerUnlockFailed`, `onResetChallenge`, `onChallengeResult` |
| `frontend/src/App.jsx` | Add `HashRouter` + `Routes`, add `/lock` route pointing to `LockScreen` |
| `frontend/src/components/LockScreen.jsx` | New file — full implementation above |
| `frontend/src/index.css` | Add `@keyframes pulse` and `@keyframes spin` |
| `frontend/src/components/SentinelDashboard.jsx` | Add `TRIGGER_LOCK` dispatch on FSM LOCK state |
| `frontend/package.json` | Add `react-router-dom` dependency |

