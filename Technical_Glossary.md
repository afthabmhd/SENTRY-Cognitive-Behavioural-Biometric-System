# SENTRY — Technical Glossary & Calculations Reference

> A comprehensive breakdown of every system, metric, algorithm, and calculation used in the SENTRY Cognitive Biometric Authentication platform.

---

## Table of Contents

- [Input Capture System](#input-capture-system)
- [Cognitive Metrics (8D Vector)](#cognitive-metrics-8d-vector)
  - [SE — Saccade Entropy](#1-se--saccade-entropy)
  - [KDV — Key Dwell Variability](#2-kdv--key-dwell-variability)
  - [DFT — Digram Flight Time](#3-dft--digram-flight-time)
  - [HHE — Hick-Hyman Entropy Slope](#4-hhe--hickhyman-entropy-slope)
  - [PAR — Pause-to-Action Ratio](#5-par--pausetoaction-ratio)
  - [MJA — Mouse Jerk Acceleration](#6-mja--mouse-jerk-acceleration)
  - [SWV — Scroll Wheel Variance](#7-swv--scroll-wheel-variance)
  - [ECR — Error Correction Rate](#8-ecr--error-correction-rate)
- [Peripheral Decoupling](#peripheral-decoupling)
- [Machine Learning Engine](#machine-learning-engine)
  - [Isolation Forest](#isolation-forest)
  - [4-Way Decoupled Models](#4-way-decoupled-models)
  - [Contamination Rates](#contamination-rates)
  - [Decision Scoring](#decision-scoring)
  - [Sensitivity Scaling](#sensitivity-scaling)
- [Auth Orchestrator FSM](#auth-orchestrator-fsm)
- [Raw Data Storage](#raw-data-storage)

---

## Input Capture System

**File**: `daemon.py`  
**Library**: `pynput` (system-wide OS hooks), `psutil` (CPU context)

The Input Capture Daemon (`InputCapture` class) installs **system-wide hooks** on the mouse and keyboard using `pynput`. These hooks intercept all HID (Human Interface Device) events at the OS level, regardless of which application has focus.

### Micro-Sessions

Input is **not** processed continuously. Instead, the daemon operates on a fixed **3-second micro-session** cycle:

1. Events accumulate in thread-safe buffers for 3 seconds
2. At the end of each 3s window, buffers are **snapshotted and cleared**
3. The snapshot is dispatched to the Cognitive Mapper for feature extraction
4. The next 3s window begins immediately

### Captured Event Format

| Event Type | Tuple Format | Fields |
|-----------|-------------|--------|
| **Mouse Move** | `(timestamp, 'move', x, y)` | Unix timestamp, cursor position |
| **Mouse Click** | `(timestamp, 'click', x, y, button, pressed)` | Position, button name, press/release boolean |
| **Mouse Scroll** | `(timestamp, 'scroll', x, y, dx, dy)` | Position, horizontal delta, vertical delta |
| **Key Down** | `(timestamp, 'down', key)` | Key character or special key name |
| **Key Up** | `(timestamp, 'up', key)` | Key character or special key name |

> **Privacy**: The daemon records the **key name** (e.g., `'a'`, `'Key.backspace'`) only for timing calculations. The semantic content of what the user types is never stored or analyzed.

### Focus Gating

The daemon supports **focus gating** — when the SENTRY Electron window receives blur/focus events, it sends `WINDOW_FOCUS` commands to disable/enable capture. This prevents tracking the user's input when they're interacting with the SENTRY dashboard itself.

---

## Cognitive Metrics (8D Vector)

**File**: `cognitive_mapper.py`

Every 3-second micro-session produces an **8-dimensional cognitive vector** — a set of 8 floating-point numbers that describe *how* the user interacted with the machine, not *what* they did.

```
Vector = [SE, KDV, DFT, HHE, PAR, MJA, SWV, ECR]
```

---

### 1. SE — Saccade Entropy

**Full Name**: Saccade Entropy  
**Cognitive Domain**: Spatial Scanning / Visual Attention  
**Input**: Mouse move events  
**Unit**: Bits (Shannon entropy, base-2)

#### What It Measures
How *randomly* the user moves their cursor across the screen. Named after ocular saccades (rapid eye movements), this metric treats the cursor as a proxy for where the user is looking.

#### Calculation

1. **Compute direction vectors**: For each consecutive pair of mouse move events, compute the angle of movement using `atan2(dy, dx)`.
2. **Filter jitter**: Movements smaller than **3 pixels** (Euclidean distance) are discarded as sensor noise or resting-hand tremor.
3. **Bin into 8 directions**: The 360° angle space is divided into **8 cardinal/intercardinal bins** of 45° each (N, NE, E, SE, S, SW, W, NW).
4. **Compute Shannon Entropy**: Count the frequency of each bin and calculate:

```
SE = -Σ p(i) × log₂(p(i))   for i = 0..7
```

Where `p(i)` is the probability of direction bin `i`.

#### Interpretation

| SE Value | Meaning |
|----------|---------|
| **0.0** | All movement in one direction (linear cursor path) |
| **~2.0** | Moderate directional variety (normal browsing) |
| **3.0** | Maximum entropy — equally distributed across all 8 directions (erratic scanning) |

---

### 2. KDV — Key Dwell Variability

**Full Name**: Key Dwell Variability  
**Cognitive Domain**: Motor Rhythm / Finger Control  
**Input**: Key down/up event pairs  
**Unit**: Seconds (standard deviation)

#### What It Measures
How *consistently* the user holds down keys. Each person has a characteristic "press-and-release" rhythm shaped by their finger strength, typing style, and neuromuscular control.

#### Calculation

1. **Pair key events**: For each `key_down` event, find the matching `key_up` event for the same key.
2. **Compute dwell time**: `dwell = t_up - t_down` (in seconds).
3. **Return standard deviation**: `KDV = σ(dwells)`

```
KDV = √(Σ(dᵢ - d̄)² / (n-1))
```

Where `dᵢ` is the dwell time for keystroke `i`, and `d̄` is the mean dwell time.

#### Interpretation

| KDV Value | Meaning |
|-----------|---------|
| **< 0.02** | Very consistent key holds (touch typist) |
| **0.02 – 0.08** | Normal variation |
| **> 0.10** | Highly variable holds (hunt-and-peck, or different user) |

---

### 3. DFT — Digram Flight Time

**Full Name**: Digram Flight Time (Variance)  
**Cognitive Domain**: Motor Sequencing / Typing Rhythm  
**Input**: Key up/down event sequences  
**Unit**: Dimensionless (scaled standard deviation)

#### What It Measures
The *rhythmic consistency* of transitions between consecutive keystrokes. "Flight time" is the gap between releasing one key and pressing the next. Natural typing has a characteristic flight-time rhythm; keyboard mashing produces chaotic, overlapping events.

#### Calculation

1. **Track all key transitions**: For every `key_up` → `key_down` pair (any keys, not just common digrams), compute `flight = t_down_next - t_up_previous`.
2. **Allow negative flights**: Values down to **-0.5s** are kept (indicates key overlap during fast typing). Values above **2.0s** are discarded (long pauses, not rhythmic data).
3. **Return scaled standard deviation**: `DFT = σ(flights) × 10.0`

```
DFT = σ(flights) × 10.0
```

The **10× scaling factor** amplifies the variance into a range the ML model can effectively discriminate on.

#### Interpretation

| DFT Value | Meaning |
|-----------|---------|
| **< 0.5** | Very consistent typing rhythm |
| **0.5 – 2.0** | Normal variation |
| **> 3.0** | Erratic/mashing — overlapping keys, wildly inconsistent gaps |

---

### 4. HHE — Hick-Hyman Entropy Slope

**Full Name**: Hick-Hyman Entropy Slope (b coefficient)  
**Cognitive Domain**: Decision-Making Speed  
**Input**: Mouse click events  
**Unit**: Seconds per bit (regression slope)

#### Background: Hick's Law
Hick's Law (1952) states that reaction time increases logarithmically with the number of choices:

```
RT = a + b × log₂(n)
```

Where `n` = number of choices, `a` = base reaction time, and `b` = the **cognitive processing slope** unique to each individual. SENTRY estimates `b`.

#### Calculation

1. **Extract click-down events**: Only button-press events (not releases) are used.
2. **Compute inter-click metrics**: For consecutive clicks, calculate:
   - `RT` = time between clicks (reaction time)
   - `distance` = Euclidean pixel distance between click positions
3. **Estimate choice complexity**: `options = max(2.0, distance / 150.0)` — farther clicks imply more spatial "choices" the user considered.
4. **Log-transform complexity**: `complexity = log₂(options)`
5. **Linear regression**: Fit `RT = a + b × complexity` using least-squares regression.
6. **Return slope `b`**: This is the HHE value.

Filters: Only clicks with `0.1s < RT < 5.0s` are included (removes noise and AFK pauses). Minimum 3 clicks required.

#### Interpretation

| HHE Value | Meaning |
|-----------|---------|
| **< 0.1** | Fast decision-maker — little slowdown with complexity |
| **0.1 – 0.5** | Normal cognitive processing slope |
| **> 0.5** | Deliberate/cautious — significant slowdown for complex clicks |
| **0.0** | Insufficient click data in this micro-session |

---

### 5. PAR — Pause-to-Action Ratio

**Full Name**: Pause-to-Action Ratio  
**Cognitive Domain**: Cognitive Load / Think-vs-Act Balance  
**Input**: All key down + mouse click events  
**Unit**: Ratio (0.0 to 1.0)

#### What It Measures
The proportion of time the user spends *thinking* (pausing) versus *acting* (typing/clicking). Each person has a characteristic think/act rhythm.

#### Calculation

1. **Merge all action timestamps**: Collect all `key_down` and `click_pressed` timestamps into a single sorted list.
2. **Identify pauses**: Any gap between consecutive actions **> 500ms** is classified as a "pause".
3. **Sum pause duration**: Total pause time across the session.
4. **Compute ratio**: `PAR = pause_duration / session_duration`, capped at 1.0.

```
PAR = min(1.0, Σ(pauses > 0.5s) / 3.0)
```

#### Interpretation

| PAR Value | Meaning |
|-----------|---------|
| **0.0** | Non-stop action, no pauses (continuous typing) |
| **0.3 – 0.6** | Normal mix of thinking and acting |
| **1.0** | 100% pause — user idle or only thinking |

---

### 6. MJA — Mouse Jerk Acceleration

**Full Name**: Mouse Jerk/Acceleration  
**Cognitive Domain**: Motor Smoothness / Hand Steadiness  
**Input**: Mouse move events  
**Unit**: Pixels/second² (mean acceleration)

#### What It Measures
How *smoothly* or *jerkily* the user moves their mouse. This is the second derivative of position — it captures abrupt stops, sharp direction changes, and micro-tremors that are unique to each person's hand physiology.

#### Calculation

1. **Compute velocities**: For each consecutive mouse move pair:
   ```
   velocity = distance(p₁, p₂) / Δt
   ```
   (Filtered: `Δt > 0.001s` to prevent division by zero)

2. **Compute accelerations**: For each consecutive velocity pair:
   ```
   acceleration = |v₂ - v₁| / Δt
   ```
   (Filtered: accelerations > 50,000 are discarded as sensor jumps)

3. **Return mean**: `MJA = mean(accelerations)`

#### Interpretation

| MJA Value | Meaning |
|-----------|---------|
| **< 500** | Very smooth, controlled movement (experienced user) |
| **500 – 2000** | Normal jerkiness |
| **> 3000** | Highly erratic movement (different user, stress, or physical impairment) |

---

### 7. SWV — Scroll Wheel Variance

**Full Name**: Scroll Wheel Variance  
**Cognitive Domain**: Reading Behavior / Content Consumption  
**Input**: Mouse scroll events  
**Unit**: Dimensionless (scaled standard deviation)

#### What It Measures
How *rhythmically* the user scrolls through content. Some people scroll in short, rapid bursts; others use long, smooth glides. This pattern reflects reading speed, attention span, and motor habits.

#### Calculation

1. **Extract scroll events**: Filter mouse events for `type == 'scroll'`.
2. **Compute inter-scroll gaps**: Time between consecutive scroll events.
3. **Return scaled standard deviation**: `SWV = σ(gaps) × 100.0`

```
SWV = σ(scroll_gaps) × 100.0
```

The **100× scaling factor** brings the variance (which is typically < 0.01s) into a useful numeric range for ML discrimination.

Minimum 3 scroll events required; returns 0.0 otherwise.

#### Interpretation

| SWV Value | Meaning |
|-----------|---------|
| **< 1.0** | Very consistent scroll rhythm |
| **1.0 – 5.0** | Normal reading variation |
| **> 8.0** | Erratic scrolling (different reading style or user) |

---

### 8. ECR — Error Correction Rate

**Full Name**: Error Correction Rate  
**Cognitive Domain**: Motor Recovery / Error Awareness  
**Input**: Key down events  
**Unit**: Ratio (0.0 to 1.0)

#### What It Measures
How frequently the user corrects typing errors using Backspace or Delete. The *rate* and *rhythm* of error correction is a strong biometric signal — each person has a characteristic error-awareness and correction speed.

#### Calculation

1. **Count all key-down events**: `total_keys`
2. **Count correction keys**: Keys containing `'backspace'` or `'delete'` in their name.
3. **Compute dampened ratio**:

```
ECR = corrections / max(total_keys, 40)
```

The **minimum denominator of 40** prevents small sessions from producing inflated error rates (e.g., 1 backspace out of 4 keys = 25% without dampening, but only 2.5% with it).

#### Interpretation

| ECR Value | Meaning |
|-----------|---------|
| **0.0** | No corrections (clean typing or no typing) |
| **0.02 – 0.08** | Normal error correction rate |
| **> 0.15** | Heavy correction (unfamiliar content, different user, or intentional deletion) |

---

## Peripheral Decoupling

SENTRY doesn't evaluate all 8 metrics blindly. It detects **which peripherals are active** and only scores the relevant sub-model:

| Activity State | Keyboard Active? | Mouse Active? | Models Evaluated |
|---------------|:-:|:-:|-----------------|
| **Keyboard Only** | ✓ | ✗ | Keyboard (KDV, DFT) + Backspace (ECR) |
| **Mouse Only** | ✗ | ✓ | Mouse (SE, HHE, MJA) |
| **Both Active** | ✓ | ✓ | Keyboard + Mouse + Backspace + Combined (all 8D) |
| **Idle** | ✗ | ✗ | None — returns AUTH_OK |

**Detection rules**:
- Keyboard active: `KDV > 0` or `DFT > 0`
- Mouse active: `SE > 0` or `HHE > 0` or `MJA > 0`
- Backspace active: `ECR > 0`

This prevents false positives from a stationary mouse while the user is typing, or vice versa.

---

## Machine Learning Engine

**File**: `ml_backend.py`

### Isolation Forest

The **Isolation Forest** is an unsupervised anomaly detection algorithm from scikit-learn. Unlike clustering algorithms that try to group *similar* data, an Isolation Forest builds decision trees designed to *isolate* anomalies.

#### How It Works

1. **Random partitioning**: The algorithm randomly selects a feature and a split value, recursively partitioning the data.
2. **Path length as anomaly score**: Anomalies (outliers) require **fewer splits** to isolate because they sit far from the dense cluster of normal data.
3. **Scoring**: Each sample gets an anomaly score based on the average path length across all trees. Shorter average path = more anomalous.

```
score(x) ≈ 2^(-E(h(x)) / c(n))
```

Where `h(x)` is the path length for sample `x`, `E()` is the expectation over all trees, and `c(n)` is the average path length of an unsuccessful search in a BST.

#### Why Isolation Forest (vs. Other Models)

| Feature | Isolation Forest | K-Means/DBSCAN | One-Class SVM |
|---------|:---:|:---:|:---:|
| Unsupervised | ✓ | ✓ | ✓ |
| No density estimation needed | ✓ | ✗ | ✗ |
| Handles high-dimensional data | ✓ | ✗ | ✓ |
| Fast training | ✓ | ✓ | ✗ |
| Designed for anomaly detection | ✓ | ✗ | ✓ |
| Works with small datasets | ✓ | ✗ | ✗ |

### 4-Way Decoupled Models

Instead of a single model scoring all 8 dimensions, SENTRY trains **4 independent Isolation Forests**:

| Model | Features Used | Purpose |
|-------|---------------|---------|
| **Combined** | All 8: SE, KDV, DFT, HHE, PAR, MJA, SWV, ECR | Holistic check when both peripherals active |
| **Keyboard** | KDV, DFT | Typing rhythm anomaly detection |
| **Mouse** | SE, HHE, MJA | Cursor dynamics anomaly detection |
| **Backspace** | ECR | Error correction pattern anomaly detection |

This decoupling prevents cross-contamination — e.g., a user who is only browsing shouldn't be penalized for "abnormal" typing metrics (which would be zero).

### Contamination Rates

The `contamination` parameter tells the Isolation Forest what fraction of the training data to treat as outliers. Higher contamination = tighter decision boundary = more sensitive.

| Model | Contamination | Rationale |
|-------|:---:|-----------|
| **Combined** | 0.10 | Holistic check — moderately strict |
| **Keyboard** | 0.07 | Typing rhythm needs moderate sensitivity for anomaly detection |
| **Mouse** | 0.05 | Catches erratic movement patterns |
| **Backspace** | 0.05 | Single feature is inherently noisy |

### Decision Scoring

The Isolation Forest's raw `decision_function()` output is converted into a **(variance_count, pseudo_z)** pair:

| Raw Decision Score | Variance Count | Pseudo Z-Score | State |
|:---:|:---:|:---:|:---:|
| **≥ 0.0** | 0 | 0.0 | AUTH_OK |
| **< 0.0** | 1 | 1.0 + \|d\| × 5 | RISK |
| **< -0.05** | 2 | 1.5 + \|d\| × 10 | RISK |
| **< -0.10** | 3 | 2.5 + \|d\| × 15 | LOCK |
| **< -0.15** | 4 | 3.5 + \|d\| × 20 | LOCK |

The **worst (most anomalous) score** across all active sub-models determines the final state.

### Sensitivity Scaling

The frontend provides per-channel sensitivity sliders (Mouse, Typing, Scroll, Backspace) that scale the raw decision score before state determination:

```python
shifted_score = raw_score - ((sensitivity - 1.0) × 0.05)
if shifted_score < 0:
    final_score = shifted_score × sensitivity
else:
    final_score = shifted_score
```

- **Sensitivity = 1.0**: No modification (default)
- **Sensitivity > 1.0**: Shifts the threshold down and amplifies negative scores → more anomalies flagged
- **Sensitivity < 1.0**: Shifts the threshold up and dampens negative scores → fewer anomalies flagged

---

## Auth Orchestrator FSM

**File**: `auth_orchestrator.py`

The Auth Orchestrator runs a **deterministic Finite State Machine (FSM)** that accumulates micro-session scores over time:

```mermaid
stateDiagram-v2
    [*] --> IDLE
    IDLE --> AUTH_OK : First valid session
    AUTH_OK --> AUTH_OK : Normal score
    AUTH_OK --> RISK : Z > threshold
    RISK --> AUTH_OK : Score normalizes (risk_count decays by 1)
    RISK --> LOCK : 3× consecutive RISK OR severe deviation
    LOCK --> AUTH_OK : Valid biometric auto-recovery
```

### State Transitions

| From | To | Condition |
|------|-----|-----------|
| IDLE | AUTH_OK | First enrollment complete |
| AUTH_OK | RISK | ML engine returns `RISK` suggestion |
| RISK | AUTH_OK | ML engine returns `AUTH_OK` (risk counter decays by 1) |
| RISK | LOCK | Risk counter reaches **3** or ML returns `LOCK` |
| LOCK | AUTH_OK | Subsequent micro-session produces valid AUTH_OK |

### Risk Counter

The risk counter provides **temporal smoothing** — a single anomalous micro-session doesn't lock the system:

- Each `RISK` event: `risk_count += 1`
- Each `AUTH_OK` event: `risk_count = max(0, risk_count - 1)`
- If `risk_count ≥ 3`: Escalate to `LOCK`

---

## Raw Data Storage

**Directory**: `~/Documents/input data/`

Raw input data is stored as the **single source of truth**. No processed metrics or telemetry are persisted — all cognitive metrics are computed fresh from raw data each time the model is trained.

### File Naming

```
{Username}_{YYYYMMDD-HHMMSS}.json
```

Example: `Chota_20260308-231500.json`

### File Structure

Each file is a JSON array of micro-sessions:

```json
[
  {
    "mouse_events": [
      [1709942100.123, "move", 512, 384],
      [1709942100.234, "click", 600, 400, "Button.left", true]
    ],
    "key_events": [
      [1709942100.500, "down", "h"],
      [1709942100.580, "up", "h"]
    ],
    "context": {
      "timestamp": 1709942103.0,
      "cpu_idle": 85.2
    }
  }
]
```

### Training Pipeline

When the model is trained (manually or via replay):

```
Raw JSON files → Cognitive Mapper → 8D Feature Vectors → Isolation Forest → .pkl Model
     (stored)     (computed fresh)    (ephemeral)         (serialized)
```

This architecture allows the user to freely modify the cognitive mapper calculations (scaling factors, filters, etc.) and retrain without re-collecting data.
