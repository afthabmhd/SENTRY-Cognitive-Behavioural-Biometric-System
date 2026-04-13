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