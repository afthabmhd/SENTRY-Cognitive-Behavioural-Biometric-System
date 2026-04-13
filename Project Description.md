**Bio-Auth: Cognitive Biometric Authentication System - Detailed Project Description**

Bio-Auth is a **desktop-native, continuous authentication platform** that passively verifies users through their unique cognitive signatures derived from everyday mouse and keyboard interactions. Unlike traditional behavioral biometrics (speed/dwell), Bio-Auth maps low-level inputs to higher cognitive processes (visual search, working memory, decision-making), achieving superior impersonation resistance while requiring zero user training or workflow disruption.

## Core System Architecture

**5-Layer Python Stack** (daemon service, <0.5% CPU idle):
```
Input Capture → Cognitive Mapping → Feature Processing → ML Backend → Security Orchestrator
```

**Deployment**: Windows Service

## Technical Components

### 1. **Input Capture Module** (`daemon.py`)
- **100Hz sampling**: Mouse trajectories (x,y,t), clicks, keyboard down/up events
- **Context awareness**: Active window, app ID, multi-monitor mapping
- **Tech**: `pynput` + `psutil` ring buffer (10s micro-sessions)
- **Privacy**: Ephemeral storage, no content capture (keystroke timings only)

### 2. **Cognitive Mapping Engine** (`cognitive_mapper.py`)
**5 Core Cognitive Metrics** (all mouse + keyboard):

| Metric | Cognitive Domain | Computation |
|--------|------------------|-------------|
| **Saccade Entropy (SE)** | Visual Search | Shannon entropy of cursor curvature angles |
| **Key Dwell Variability (KDV)** | Working Memory | Std. dev. of key hold times |
| **Digram Flight Time (DFT)** | Motor Automaticity | Time between common letter pairs |
| **Hick-Hyman Slope (HHE b)** | Executive Function | Decision time vs. choice entropy |
| **Pause-to-Action Ratio (PAR)** | Cognitive Tempo | Pauses(>500ms) / total actions |

**Output**: 5D cognitive vector `[SE=2.1, KDV=42ms, DFT=210ms, HHE_b=155ms/bit, PAR=0.31]`

### 3. **ML Backend** (`ml_backend.py`)
- **Per-user KDE models**: Gaussian kernel density estimation (scikit-learn)
- **Enrollment**: 2-3min natural workflows → 300+ micro-sessions
- **Verification**: Mahalanobis distance to baseline; threshold -2σ = risk
- **Adaptation**: Daily Bayesian updates, drift detection
- **Storage**: SQLite + SQLCipher (AES-256 encrypted)

### 4. **Verification Orchestrator** (`auth_orchestrator.py`)
**Finite State Machine**:
```
IDLE → AUTH_OK (score > -1.5σ every 5min)
    → RISK (-1.5σ < score < -2σ, notify)
    → LOCK (3x RISK or score < -2.5σ, password fallback)
```

### 5. **Integration Layer**
- **App whitelisting**: Browsers, IDEs, Office via accessibility APIs
- **Risk triggers**: Geo-fence, new device, sustained cognitive drift
- **Fallbacks**: SMS, biometrics, admin unlock

## Enrollment Workflow (5 Minutes)

```
1. "Browse files, open 3 documents" (120s)
2. "Compose sample email" (120s)  
3. "Edit document with tab switching" (120s)
4. Complete tasks (game like aspect) to obtain data about user
4. Model training → Store 5D profile ± σ
```

**Success criteria**: Intra-session FRR <5%, FAR <1%

## Performance Specifications

```
• Latency: <100ms per micro-session
• Accuracy: 95-97% (cognitive fusion advantage)
• CPU: <0.5% idle, 2-3% active workflows
• Storage: 50KB per user profile
• FAR/FRR: <1% / <5% (production targets)
```


## Key Differentiators

1. **Cognitive > Behavioral**: Maps to mental traits (harder to mimic)
2. **Zero Friction**: Passive during natural workflows
3. **Local-First**: No cloud dependency, GDPR-compliant
4. **Adaptive**: Updates profiles without re-enrollment
5. **Desktop Native**: 100Hz precision vs. web sampling limits

Bio-Auth transforms involuntary mouse/keyboard patterns into your unique **cognitive fingerprint**, providing continuous authentication as natural as breathing while you work.