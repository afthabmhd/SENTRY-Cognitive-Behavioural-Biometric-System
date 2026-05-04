# SENTRY: System & Machine Learning Glossary

This document defines the specialized terminology, concepts, and phrasing used throughout the SENTRY (Bio-Auth MK2) project.

---

## Machine Learning Concepts

* **Anomaly Detection**: A branch of machine learning focused on identifying data points that deviate significantly from the norm. Unlike *classification* (which identifies "cat" vs. "dog"), anomaly detection only learns what "normal" looks like, assuming anything else is an anomaly.
* **Isolation Forest**: An unsupervised anomaly detection algorithm. It randomly selects a feature and randomly splits the data. Anomalies (outliers) are easier to isolate and require fewer splits to separate from the rest of the data. Short path length = Anomaly.
* **Contamination**: A specific parameter passed to the Isolation Forest model (`contamination=0.05`). It tells the model what percentage of the training data it should *expect* to be garbage or anomalous.
* **Decision Function**: The mathematical formula used by the model to score a session. It outputs a continuous number (e.g., `0.12` or `-0.05`). SENTRY treats anything `< 0.0` as an anomaly.
* **StandardScaler**: A mathematical tool that standardizes features by removing the mean and scaling to unit variance. It ensures that a feature measuring 5,000 (mouse acceleration) doesn't mathematically overpower a feature measuring 0.15 (error rate).
* **EMA (Exponential Moving Average)**: A smoothing technique. Instead of looking at a single 3-second session in isolation, EMA blends the current score with the previous average. SENTRY uses an *asymmetric EMA* (recovering fast when behavior is normal, accumulating slowly when it's suspicious).
* **Worst-Score Ensemble**: A decision-making strategy where multiple models (keyboard, mouse, backspace) vote independently. The system adopts the score of the most suspicious model. If one model thinks you're a threat, the whole system acts on it.
* **Sub-Models**: Splitting the overall learning task into domain-specific chunks. Rather than one massive model, SENTRY uses specialized models (e.g., `mouse_model`) so that a user reading a document (using only the mouse) isn't flagged as a typing anomaly.

## System Architecture & Logic

* **Micro-Session**: The fundamental unit of time in SENTRY. Every 3.0 seconds, the OS events are sliced into a micro-session, processed, and scored.
* **Hysteresis**: A principle where the state of a system depends on its history. In SENTRY, this means requiring *two* consecutive anomalous sessions to trigger a `LOCK` instead of panicking on a single bad session.
* **Finite State Machine (FSM)**: A logic system that can only be in one state at a time. SENTRY's FSM transitions between `IDLE`, `AUTH_OK`, `RISK`, and `LOCK` based on strict rules.
* **Cognitive Probe**: A covert UI challenge. SENTRY randomly shifts the cursor a few pixels. The user's subconscious correction is measured to prove they are physically present and reactive.
* **Poisson-like Distribution**: A mathematical curve used to schedule Cognitive Probes. It ensures probes happen randomly (between 30-90 seconds) so a malicious script cannot predict or time them.
* **Data Deduplication (Hashing)**: If a user holds down the 'W' key while gaming, they generate hundreds of identical micro-sessions. SENTRY converts the session to a string, mathematically hashes it, and ignores duplicates to prevent the model from skewing toward that specific repetitive action.

## Inter-Process Communication (IPC)

* **NDJSON (Newline Delimited JSON)**: The format Python uses to talk to Electron. It is simply a stream of text where every individual line is a valid JSON object. It is extremely fast and lightweight for continuous streams.
* **Daemon**: A background process that runs continuously without user intervention. `daemon.py` captures OS inputs silently.
* **Standard Input/Output (`stdin` / `stdout`)**: The primary communication pipelines of a command-line program. Python prints to `stdout`, and Electron reads that output directly.
* **Context Bridge (`contextBridge`)**: A security feature in Electron. It acts as a firewall between the secure Node.js backend and the insecure Chromium frontend (React). It strictly controls which functions the UI is allowed to call.
* **Preload Script (`preload.js`)**: A script that runs in the Chromium browser context *before* the React app loads, used to set up the Context Bridge.

## SENTRY Biometric Features

* **SE (Saccade Entropy)**: The randomness/chaos of mouse direction.
* **KDV (Key Dwell Variability)**: The variance in how long keys are held down.
* **DFT (Digram Flight Time)**: The variance in time between releasing one key and pressing the next.
* **HHE (Hick-Hyman Entropy)**: Mouse click decision time based on distance.
* **PAR (Pause Action Ratio)**: The ratio of active typing bursts to idle pauses.
* **MJA (Mouse Jerk Acceleration)**: The rate of change of mouse velocity (micro-tremors).
* **SWV (Scroll Wheel Variance)**: The variance in time between scroll ticks.
* **ECR (Error Correction Rate)**: The ratio of backspaces/deletes to normal keys.
