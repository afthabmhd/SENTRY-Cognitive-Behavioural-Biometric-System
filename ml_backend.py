import numpy as np
import json
import os
import glob
import pickle
from sklearn.ensemble import IsolationForest
from sklearn.preprocessing import StandardScaler


METRIC_NAMES = ["SE", "KDV", "DFT", "HHE", "PAR", "MJA", "SWV", "ECR",
                "ARM", "MRC", "HRR", "SOR"]
MIN_SESSIONS_REQUIRED = 50   # full-confidence threshold
BASELINE_SESSIONS = 25       # low-confidence threshold (Task 3E)
ENSEMBLE_KEYS = ("combined", "kb", "mouse", "bs")
ADAPTATION_METRICS = ["ARM", "MRC", "HRR", "SOR"]
ADAPTATION_EMA_DEFAULT = 0.5


class MLBackend:
    def __init__(self):
        self.models = {}
        self.score_ema = {}
        # Per-user EMA state for adaptation metrics (slow decay, alpha=0.05 between probes)
        self.adaptation_ema = {}

    def features_to_array(self, features, user_id=None):
        """Convert feature dict to ordered numpy array, applying EMA decay for adaptation metrics."""
        if user_id is not None:
            ema = self.adaptation_ema.setdefault(user_id, {
                k: ADAPTATION_EMA_DEFAULT for k in ADAPTATION_METRICS
            })
            for key in ADAPTATION_METRICS:
                if key in features and features[key] is not None:
                    # Fresh probe value — apply strong EMA update
                    ema[key] = 0.3 * features[key] + 0.7 * ema[key]
                else:
                    # No probe this session — slow decay toward 0.5
                    ema[key] = 0.05 * ADAPTATION_EMA_DEFAULT + 0.95 * ema[key]
                features[key] = ema[key]
        return [
            features.get("SE",  0.0),
            features.get("KDV", 0.0),
            features.get("DFT", 0.0),
            features.get("HHE", 0.0),
            features.get("PAR", 1.0),
            features.get("MJA", 0.0),
            features.get("SWV", 0.0),
            features.get("ECR", 0.0),
            features.get("ARM", ADAPTATION_EMA_DEFAULT),
            features.get("MRC", ADAPTATION_EMA_DEFAULT),
            features.get("HRR", ADAPTATION_EMA_DEFAULT),
            features.get("SOR", ADAPTATION_EMA_DEFAULT),
        ]

    def _get_model_path(self, user_id):
        """Return writable model path, preferring BIOAUTH_DATA_DIR (Task 2D)."""
        data_dir = os.environ.get("BIOAUTH_DATA_DIR", "")
        if data_dir:
            os.makedirs(data_dir, exist_ok=True)
            return os.path.join(data_dir, f"{user_id}_model.pkl")
        return f"{user_id}_model.pkl"  # fallback: CWD (dev mode)

    def _estimate_contamination(self, n_sessions):
        """Conservative contamination — realistic for a single enrolled user on their own machine."""
        if n_sessions < 50:
            return 0.05
        if n_sessions < 100:
            return 0.05
        if n_sessions < 200:
            return 0.04
        return 0.03

    def _feature_hash(self, features):
        rounded = {key: round(value, 4) for key, value in sorted(features.items())}
        return json.dumps(rounded, sort_keys=True)

    def _is_quality_session(self, features):
        nonzero = sum(1 for value in features.values() if value > 0)
        return nonzero >= 3

    def _apply_sensitivity(self, raw_score, sens_factor):
        shifted_score = raw_score - ((sens_factor - 1.0) * 0.05)
        if shifted_score < 0:
            return shifted_score * sens_factor
        return shifted_score

    def _metric_sensitivity(self, metric_name, sensitivity):
        metric_groups = {
            "SE": "mouse",
            "HHE": "mouse",
            "MJA": "mouse",
            "KDV": "typing",
            "DFT": "typing",
            "PAR": "scroll",
            "SWV": "scroll",
            "ECR": "backspace",
        }
        return sensitivity.get(metric_groups.get(metric_name, "typing"), 1.0)

    def _get_raw_data_dir(self):
        """Return writable raw-data directory, preferring BIOAUTH_DATA_DIR (Task 2D)."""
        data_dir = os.environ.get("BIOAUTH_DATA_DIR", "")
        if data_dir:
            raw_dir = os.path.join(data_dir, "input_data")
        else:
            raw_dir = os.path.join(os.path.expanduser("~"), "Documents", "input data")
        os.makedirs(raw_dir, exist_ok=True)
        return raw_dir

    def get_user_raw_files(self, user_id):
        """Find all raw data JSON files for a given user in the input data directory."""
        raw_dir = self._get_raw_data_dir()
        pattern = os.path.join(raw_dir, f"{user_id}_*.json")
        return sorted(glob.glob(pattern))

    def train_from_raw(self, user_id, cognitive_mapper):
        """
        Train Isolation Forest by replaying ALL raw data files for this user
        through the cognitive mapper. No pre-processed data is stored — metrics
        are always computed fresh from raw inputs.
        """
        raw_files = self.get_user_raw_files(user_id)
        
        if not raw_files:
            print(f"[ML Backend] No raw data files found for '{user_id}'.")
            return False
        
        all_features = []
        
        for filepath in raw_files:
            try:
                with open(filepath, 'r') as f:
                    raw_sessions = json.load(f)
                
                for session in raw_sessions:
                    m_events = session.get("mouse_events", [])
                    k_events = session.get("key_events", [])
                    
                    # Skip completely idle sessions
                    if len(m_events) == 0 and len(k_events) == 0:
                        continue
                    
                    # Compute features fresh from raw data
                    features = cognitive_mapper.map_session(m_events, k_events, 3.0)
                    quality = cognitive_mapper.compute_session_quality(m_events, k_events, features)

                    if not quality["is_quality"] or not self._is_quality_session(features):
                        continue

                    all_features.append(features)
                    
            except Exception as e:
                print(f"[ML Backend] Error reading {os.path.basename(filepath)}: {e}")
                continue
        
        unique_feats = list({self._feature_hash(features): features for features in all_features}.values())

        # Task 3E — tiered threshold: allow low-confidence training at BASELINE_SESSIONS
        if len(unique_feats) < BASELINE_SESSIONS:
            print(
                f"[ML Backend] Not enough quality data to train Isolation Forest. "
                f"Need at least {BASELINE_SESSIONS} sessions. Have {len(unique_feats)} from {len(raw_files)} file(s)."
            )
            return False

        low_confidence = len(unique_feats) < MIN_SESSIONS_REQUIRED
        if low_confidence:
            print(
                f"[ML Backend] Training with LOW CONFIDENCE ({len(unique_feats)} sessions, "
                f"target is {MIN_SESSIONS_REQUIRED}). Model will improve with more data."
            )
        
        feature_array = np.array([self.features_to_array(features) for features in unique_feats], dtype=float)
        scaler = StandardScaler()
        feature_array_scaled = scaler.fit_transform(feature_array)

        contamination = self._estimate_contamination(len(unique_feats))

        # Indices: SE=0 KDV=1 DFT=2 HHE=3 PAR=4 MJA=5 SWV=6 ECR=7 ARM=8 MRC=9 HRR=10 SOR=11
        ensemble = {
            "combined": IsolationForest(n_estimators=100, contamination=contamination, random_state=42).fit(feature_array_scaled),
            "kb":       IsolationForest(n_estimators=100, contamination=contamination, random_state=42).fit(feature_array_scaled[:, [1, 2]]),
            "mouse":    IsolationForest(n_estimators=100, contamination=contamination, random_state=42).fit(feature_array_scaled[:, [0, 3, 5]]),
            "bs":       IsolationForest(n_estimators=100, contamination=contamination, random_state=42).fit(feature_array_scaled[:, [7]]),
            "adapt":    IsolationForest(n_estimators=100, contamination=contamination, random_state=42).fit(feature_array_scaled[:, [8, 9, 10, 11]]),
        }

        per_metric = {}
        for index, name in enumerate(METRIC_NAMES):
            metric_column = feature_array_scaled[:, index].reshape(-1, 1)
            per_metric[name] = IsolationForest(
                n_estimators=100,
                contamination=contamination,
                random_state=42,
            ).fit(metric_column)

        model_bundle = {
            "ensemble":      ensemble,
            "per_metric":    per_metric,
            "scaler":        scaler,
            "low_confidence": low_confidence,   # Task 3E
            "session_count": len(unique_feats), # Task 3E
        }

        with open(self._get_model_path(user_id), "wb") as f:
            pickle.dump(model_bundle, f)

        self.models[user_id] = model_bundle
        self.score_ema.pop(user_id, None)
        print(
            f"[ML Backend] Isolation Forest ensemble trained for '{user_id}' "
            f"using {len(feature_array)} quality sessions from {len(raw_files)} raw file(s)."
        )
        return True

    def _load_model(self, user_id):
        if user_id in self.models:
            return self.models[user_id]

        filepath = self._get_model_path(user_id)
        if os.path.exists(filepath):
            with open(filepath, "rb") as f:
                model_bundle = pickle.load(f)

            if not isinstance(model_bundle, dict) or "ensemble" not in model_bundle or "per_metric" not in model_bundle:
                print(f"[ML Backend] Invalidating legacy model for '{user_id}' — incompatible dimensions. Retrain required.")
                try:
                    os.remove(filepath)
                except OSError:
                    pass
                return None

            ensemble = model_bundle.get("ensemble", {})
            per_metric = model_bundle.get("per_metric", {})
            if any(key not in ensemble for key in ENSEMBLE_KEYS) or any(name not in per_metric for name in METRIC_NAMES):
                print(f"[ML Backend] Invalidating incomplete model for '{user_id}' — retrain required.")
                try:
                    os.remove(filepath)
                except OSError:
                    pass
                return None

            self.models[user_id] = model_bundle
            return model_bundle
        return None

    def _score_decision(self, decision):
        """Convert a raw Isolation Forest decision score into (variance_count, pseudo_z)."""
        variance_count = 0
        pseudo_z = 0.0
        
        if decision < 0.0:
            variance_count = 1
            pseudo_z = 1.0 + abs(decision) * 5.0
        if decision < -0.05:
            variance_count = 2
            pseudo_z = 1.5 + abs(decision) * 10.0
        if decision < -0.10:
            variance_count = 3
            pseudo_z = 2.5 + abs(decision) * 15.0
        if decision < -0.15:
            variance_count = 4
            pseudo_z = 3.5 + abs(decision) * 20.0
        
        return variance_count, pseudo_z

    def verify(self, user_id, features, sensitivity=None, probe_active=True):
        """
        Verify real-time vector against the Decoupled Isolation Forest ensemble.
        Each active sub-model is evaluated independently with its own sensitivity.
        The worst (most anomalous) score wins.

        probe_active (Task 3D): when False, the adapt sub-model is excluded from
        the ensemble to avoid scoring constant neutral EMA values as anomalies.
        """
        if sensitivity is None:
            sensitivity = {"mouse": 1.0, "typing": 1.0, "scroll": 1.0, "backspace": 1.0}
            
        model_bundle = self._load_model(user_id)
        if not model_bundle:
            return None

        ensemble = model_bundle["ensemble"]
        per_metric_models = model_bundle["per_metric"]
        scaler = model_bundle.get("scaler")

        x_raw = np.array(self.features_to_array(features, user_id=user_id), dtype=float).reshape(1, -1)
        x_scaled = scaler.transform(x_raw) if scaler is not None else x_raw

        active_metrics = [name for index, name in enumerate(METRIC_NAMES) if x_raw[0, index] > 0.0]
        if not active_metrics:
            return {
                "metric_votes": {name: None for name in METRIC_NAMES},
                "vote_count": 0,
                "ensemble_score": 0.0,
                "z_score": 0.0,
                "state_suggestion": "AUTH_OK",
            }

        kb_active = any(name in active_metrics for name in ("KDV", "DFT"))
        mouse_active = any(name in active_metrics for name in ("SE", "HHE", "MJA"))
        bs_active = "ECR" in active_metrics
        adapt_active = any(name in active_metrics for name in ("ARM", "MRC", "HRR", "SOR"))

        ensemble_scores = []
        if kb_active:
            raw = ensemble["kb"].decision_function(x_scaled[:, [1, 2]])[0]
            ensemble_scores.append(self._apply_sensitivity(raw, sensitivity.get("typing", 1.0)))
        if mouse_active:
            raw = ensemble["mouse"].decision_function(x_scaled[:, [0, 3, 5]])[0]
            ensemble_scores.append(self._apply_sensitivity(raw, sensitivity.get("mouse", 1.0)))
        if bs_active:
            raw = ensemble["bs"].decision_function(x_scaled[:, [7]])[0]
            ensemble_scores.append(self._apply_sensitivity(raw, sensitivity.get("backspace", 1.0)))
        if adapt_active and "adapt" in ensemble and probe_active:  # Task 3D: gate on probe_active
            raw = ensemble["adapt"].decision_function(x_scaled[:, [8, 9, 10, 11]])[0]
            ensemble_scores.append(self._apply_sensitivity(raw, 1.0))
        if len(active_metrics) >= 2:
            average_sensitivity = sum(sensitivity.get(key, 1.0) for key in ("mouse", "typing", "scroll", "backspace")) / 4.0
            raw = ensemble["combined"].decision_function(x_scaled)[0]
            ensemble_scores.append(self._apply_sensitivity(raw, average_sensitivity))

        worst_ensemble_score = min(ensemble_scores) if ensemble_scores else 0.0
        variance_count, pseudo_z = self._score_decision(worst_ensemble_score)
        if variance_count > 2:
            state = "LOCK"
        elif variance_count > 0:
            state = "RISK"
        else:
            state = "AUTH_OK"

        metric_votes = {}
        ema_bucket = self.score_ema.setdefault(user_id, {})
        for index, name in enumerate(METRIC_NAMES):
            raw_value = x_raw[0, index]
            if raw_value == 0.0:
                metric_votes[name] = None
                continue

            raw_score = per_metric_models[name].decision_function(x_scaled[:, [index]])[0]
            # Asymmetric EMA: slow to flag (alpha=0.15), fast to recover (alpha=0.25)
            prev_ema = ema_bucket.get(name, 0.08)
            alpha = 0.15 if raw_score < prev_ema else 0.25
            smoothed = alpha * raw_score + (1 - alpha) * prev_ema
            ema_bucket[name] = smoothed
            adjusted = self._apply_sensitivity(smoothed, self._metric_sensitivity(name, sensitivity))
            metric_votes[name] = bool(adjusted < 0.0)

        vote_count = sum(1 for value in metric_votes.values() if value is True)
        return {
            "metric_votes": metric_votes,
            "vote_count": vote_count,
            "ensemble_score": float(worst_ensemble_score),
            "z_score": float(pseudo_z),
            "state_suggestion": state,
        }
