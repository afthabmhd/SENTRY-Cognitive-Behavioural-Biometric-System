# SENTRY — Cognitive Biometric Authentication System

> **Continuous, passive authentication through cognitive fingerprinting.**
> SENTRY silently verifies users by analyzing *how* they interact with their computer — not *what* they type — making impersonation virtually impossible.

---

## Table of Contents

- [Overview](#overview)
- [Core Concept](#core-concept)
- [System Architecture](#system-architecture)
- [Technology Stack](#technology-stack)
- [Cognitive Metrics](#cognitive-metrics)
- [Machine Learning Engine](#machine-learning-engine)
- [Threat Response & State Machine](#threat-response--state-machine)
- [Frontend Dashboard](#frontend-dashboard)
- [Enrollment Workflow](#enrollment-workflow)
- [Performance Specifications](#performance-specifications)
- [Competitive Advantages](#competitive-advantages)
- [Pros & Cons](#pros--cons)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)

---

## Overview

SENTRY (formerly Bio-Auth MK 2) is a **desktop-native, continuous authentication platform** for Windows. It runs as a lightweight background daemon that passively captures mouse and keyboard telemetry, maps low-level inputs to higher cognitive processes, and uses an **Isolation Forest** anomaly detection model to verify the user's identity in real time.

If an unauthorized person sits down at the machine, SENTRY detects the behavioral shift within **< 3.5 seconds** and locks the system.

---

## Core Concept

Traditional authentication asks: *"Do you know the password?"*
SENTRY asks: *"Do you move and think like the owner?"*

The system captures **100 Hz telemetry** from the mouse and keyboard, breaks it into **3-second micro-sessions**, and computes a **5-dimensional cognitive vector** for each session. These vectors are compared against the enrolled user's baseline profile using anomaly detection. Because the metrics are rooted in neuromuscular and cognitive traits — not memorizable behaviors — they are **extremely difficult to impersonate**.

**Privacy by design**: SENTRY records only timestamps, coordinates, and durations. It **never captures keystroke content**.

---

## System Architecture

```
┌──────────────┐    ┌──────────────────┐    ┌──────────────────┐    ┌─────────────────┐    ┌──────────────────┐
│ Input Capture│───▶│ Cognitive Mapping │───▶│  ML Backend      │───▶│  Auth            │───▶│  Sentinel        │
│ Daemon       │    │ Engine           │    │  (Isolation       │    │  Orchestrator    │    │  Dashboard       │
│ (daemon.py)  │    │(cognitive_mapper) │    │   Forest)        │    │ (auth_orchestr.) │    │  (Electron/React)│
└──────────────┘    └──────────────────┘    └──────────────────┘    └─────────────────┘    └──────────────────┘
     pynput              NumPy/SciPy           scikit-learn              FSM                  React + Recharts
     100 Hz              5D Vectors            Z-Score Scoring         AUTH_OK/RISK/LOCK      Live Monitoring
```

### Data Flow

```mermaid
graph LR
    A["User Inputs"] --> B["Input Capture Daemon"]
    B -->|"3s micro-sessions"| C["Cognitive Mapper"]
    C -->|"5D Vector"| D["Isolation Forest Model"]
    D -->|"Anomaly Score"| E["Auth Orchestrator FSM"]
    E -->|"State Updates"| F["Sentinel Dashboard"]
    C -->|"Historical Data"| G[("SQLite DB")]
    G -->|"Training Data"| D
```

---

## Technology Stack

### Backend (Python)

| Component | Technology | Purpose |
|-----------|-----------|---------|
| Input Capture | `pynput`, `psutil` | System-wide mouse/keyboard hooks at 100 Hz |
| Cognitive Mapping | `numpy`, `scipy` | Feature extraction — 5D cognitive vectors |
| ML Engine | `scikit-learn` | Isolation Forest anomaly detection |
| Data Storage | `SQLite` | Local encrypted user profiles and session data |
| Orchestrator | Custom FSM | State management (AUTH_OK → RISK → LOCK) |

### Frontend (JavaScript / Electron)

| Component | Technology | Purpose |
|-----------|-----------|---------|
| Desktop Shell | `Electron 40` | Native Windows application window |
| UI Framework | `React 19` + `Vite 7` | Component-based dashboard UI |
| Charts | `Recharts` | Real-time cognitive metric visualization |
| Icons | `Lucide React` | UI iconography |
| Auth Server | `Express 5` + `bcrypt` | Local user account management |
| User DB | `SQLite (sqlite3)` | Frontend user credentials storage |

### Python Dependencies (`requirements.txt`)

```
pynput
numpy
scipy
scikit-learn
psutil
```

---

## Cognitive Metrics

SENTRY computes **5 cognitive dimensions** per micro-session, covering distinct neuromuscular and cognitive domains:

| # | Metric | Abbreviation | Cognitive Domain | What It Captures |
|---|--------|-------------|-----------------|------------------|
| 1 | **Typing Speed** | SE | Motor Rhythm | Keystroke speed bursts and rhythmic variance |
| 2 | **Error Correction Rate** | ECR | Motor Recovery | Backspace frequency and correction timing patterns |
| 3 | **Mouse Movement** | Dist/Vel | Spatial Navigation | Cursor distance, velocity, and directional hesitancy |
| 4 | **Mouse Jerk Acceleration** | MJA | Motor Smoothness | Hand steadiness — jerkiness implies a different user |
| 5 | **Scroll Wheel Variance** | SWV | Reading Behavior | Scrolling rhythm — short bursts vs. long smooth glides |

### Peripheral Decoupling

To prevent false positives, SENTRY intelligently decouples evaluation:

- **Keyboard only** (user typing) → evaluates only SE + ECR
- **Mouse only** (user browsing) → evaluates only Dist/Vel + MJA + SWV
- **Both active** → full 5D evaluation

### Combined Output

Each micro-session produces a 5D vector:
```
[SE, ECR, Dist/Vel, MJA, SWV]
```

---

## Machine Learning Engine

### Model: Isolation Forest

Unlike standard clustering algorithms that try to group similar data, an **Isolation Forest** builds decision trees designed to *isolate* anomalies. It maps the user's 5D cognitive vectors into a hyper-plane and flags new vectors that fall outside the dense cluster of legitimate behavior.

### Lifecycle

| Phase | Details |
|-------|---------|
| **Enrollment** | Minimum 3 active micro-sessions (ideally 600+) of natural work |
| **Training** | Isolation Forest fitted on enrolled 5D vectors |
| **Verification** | Live Z-score deviation against the trained model |
| **Adaptation** | Bayesian daily updates + cognitive drift detection |

### Storage

- User profiles stored in local **SQLite** database
- Per-user `.pkl` model files (serialized scikit-learn models)
- Profile size: ~50 KB per user (core), ~2 MB per trained model

---

## Threat Response & State Machine

The **Auth Orchestrator** runs a deterministic Finite State Machine:

```mermaid
stateDiagram-v2
    [*] --> IDLE
    IDLE --> AUTH_OK : Enrollment complete
    AUTH_OK --> AUTH_OK : Score within normal range (every 5 min)
    AUTH_OK --> RISK : 1-2 metric variances detected
    RISK --> AUTH_OK : Behavior normalizes
    RISK --> LOCK : 3× RISK events OR severe deviation
    LOCK --> AUTH_OK : Password fallback verified
```

### Severity Matrix

| Level | Trigger | Action |
|-------|---------|--------|
| **Normal** | All metrics within baseline | Continue silently |
| **Cognitive Drift** | 1–2 metric variances | Alert raised, work continues |
| **System Lock** | Multiple variances or extreme deviation | Immediate UI lockout, password fallback required |

---

## Frontend Dashboard

The **Sentinel Dashboard** is an Electron desktop application built with React and Vite. It provides:

### Pages

| Page | File | Purpose |
|------|------|---------|
| **Auth Page** | `AuthPage.jsx` | User login/registration via local Express auth server |
| **Calibration Page** | `CalibrationPage.jsx` | Initial model calibration interface |
| **Enrollment Tasks** | `EnrollmentTasks.jsx` | Guided enrollment activities (browsing, typing, editing) |
| **Sentinel Dashboard** | `SentinelDashboard.jsx` | Real-time monitoring — live metric charts, threat status, ML controls |

### Key Features

- 📊 **Real-time metric visualization** via Recharts
- 🔴 **Live threat status indicator** (AUTH_OK / RISK / LOCK)
- 🧠 **ML Control Hub** — train model, load data, view anomaly scores
- 👤 **Per-user session isolation** — data doesn't leak between accounts
- 🔒 **Logout functionality** — secure session termination

### IPC Bridge

The frontend communicates with the Python backend via an **IPC bridge** (Electron `preload.js` → `main.js`), enabling:
- Starting/stopping the daemon
- Sending commands (train, predict, enroll)
- Receiving live telemetry and anomaly scores

---

## Enrollment Workflow

```
Step 1 │ "Browse files, open 3 documents"          │ ~120 seconds
Step 2 │ "Compose a sample email"                   │ ~120 seconds
Step 3 │ "Edit a document with tab switching"        │ ~120 seconds
Step 4 │ Complete interactive calibration tasks      │ Variable
Step 5 │ Model training → 5D baseline stored         │ Automatic
```

**Total time**: ~5 minutes of natural work
**Success criteria**: FRR < 5%, FAR < 1%

---

## Performance Specifications

| Metric | Target |
|--------|--------|
| **Latency** | < 100 ms per micro-session evaluation |
| **True Acceptance Rate** | 98.7% |
| **False Acceptance Rate** | < 0.05% |
| **Breach Reaction Time** | < 3.5 seconds |
| **CPU Usage (idle)** | < 0.5% |
| **CPU Usage (active)** | 2–3% |
| **Profile Storage** | ~50 KB per user |
| **Sampling Rate** | 100 Hz |

---

## Competitive Advantages

| Feature | SENTRY | Traditional 2FA | Enterprise Endpoint Security |
|---------|--------|-----------------|------------------------------|
| **Auth Type** | Continuous / Passive | Discrete / Active | Discrete / Signature-based |
| **Bypass Difficulty** | Extreme (requires neuromuscular cloning) | Low (stolen credentials) | Medium (malware evasion) |
| **User Friction** | Zero (silent background) | High (context switching) | Low (background agent) |
| **Threat Coverage** | Physical impersonation (insider threat) | Remote network breaches | File system / network only |

### Key Differentiators

1. **Cognitive > Behavioral** — maps to mental traits that are fundamentally harder to mimic
2. **Zero Friction** — completely passive during natural workflows
3. **Local-First** — no cloud dependency, GDPR-compliant by design
4. **Adaptive** — continuously updates profiles without re-enrollment
5. **Desktop Native** — 100 Hz precision vs. web sampling limitations
6. **Privacy Defending** — records timestamps and distances only, never keystroke content

---

## Pros & Cons

### ✅ Pros

- **Complete Zero-Trust**: Even if a machine is left unlocked, an attacker is locked out within seconds
- **Privacy Defending**: No keylogger — only timestamps, coordinates, and durations are recorded
- **Persistent Security**: Never logs a user out on arbitrary timers, only on behavioral anomalies
- **No External Dependencies**: Fully offline, no cloud services required

### ⚠️ Cons

- **Initial Training Phase**: The system requires the legitimate user to interact with the machine for a baseline period before it can authenticate
- **False Positives under Duress**: If the user is heavily fatigued, intoxicated, or physically injured, their cognitive signature may change enough to cause false lockouts

---

## Project Structure

```
Bio-Auth/MK 2/
├── main.py                    # Entry point — orchestrates all backend layers
├── daemon.py                  # Input capture daemon (pynput, 100 Hz)
├── cognitive_mapper.py        # Cognitive metric extraction engine
├── ml_backend.py              # Isolation Forest ML model management
├── auth_orchestrator.py       # FSM: AUTH_OK → RISK → LOCK
├── bioauth.db                 # SQLite database (session data)
├── requirements.txt           # Python dependencies
│
├── frontend/                  # Electron + React + Vite application
│   ├── main.js                # Electron main process
│   ├── preload.js             # IPC bridge (renderer ↔ main)
│   ├── auth_server.js         # Express auth server (bcrypt + SQLite)
│   ├── package.json           # Node.js dependencies
│   ├── vite.config.js         # Vite bundler config
│   ├── index.html             # HTML entry point
│   ├── src/
│   │   ├── main.jsx           # React entry point
│   │   ├── App.jsx            # Root component + routing
│   │   ├── App.css            # Application styles
│   │   ├── index.css          # Global styles
│   │   └── components/
│   │       ├── AuthPage.jsx           # Login / Registration
│   │       ├── CalibrationPage.jsx    # Model calibration UI
│   │       ├── EnrollmentTasks.jsx    # Guided enrollment activities
│   │       └── SentinelDashboard.jsx  # Real-time monitoring dashboard
│   ├── *.pkl                  # Trained user models
│   └── users.db               # User credentials database
│
├── Project Description.md     # Detailed project description
├── Cognitive Metrics.md       # Metric computation documentation
├── System_Documentation.md    # Full system documentation
├── System_Diagrams.md         # Architecture & data flow diagrams
└── Open Source components.md  # Referenced open-source libraries
```

---

## Getting Started

### Prerequisites

- **Python 3.10+** with pip
- **Node.js 18+** with npm
- **Windows OS** (required for `pynput` system-wide hooks)

### Backend Setup

```bash
cd "Bio-Auth/MK 2"
pip install -r requirements.txt
python main.py
```

### Frontend Setup

```bash
cd "Bio-Auth/MK 2/frontend"
npm install
npm run dev        # Start Vite dev server
npm run electron   # Launch Electron shell (waits for Vite on port 5173)
```

### Quick Start

1. Launch the frontend and create an account on the Auth Page
2. Start the Python backend (`python main.py`)
3. Complete the guided enrollment tasks (~5 minutes)
4. Train the Isolation Forest model via the ML Control Hub
5. SENTRY begins continuous, passive authentication automatically

---

*SENTRY transforms involuntary mouse and keyboard patterns into your unique **cognitive fingerprint** — providing continuous authentication as natural as breathing while you work.*
