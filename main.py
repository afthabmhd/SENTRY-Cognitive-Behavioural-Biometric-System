import argparse
import ctypes
import time
import json
import sys
import os
import platform
import threading
from daemon import InputCapture
from cognitive_mapper import CognitiveMapper
from ml_backend import MLBackend
from auth_orchestrator import AuthOrchestrator


def _trigger_os_lock():
    """Lock the Windows workstation. No-op on non-Windows platforms."""
    try:
        if platform.system() == "Windows":
            ctypes.windll.user32.LockWorkStation()
    except Exception as e:
        print(json.dumps({
            "type": "alert",
            "data": {"message": f"OS lock failed: {e}"}
        }), flush=True)


def _derive_session_duration(mouse_events, key_events, fallback=3.0):
    timestamps = [event[0] for event in mouse_events] + [event[0] for event in key_events]
    if len(timestamps) < 2:
        return fallback
    return max(fallback, max(timestamps) - min(timestamps))


def main():
    parser = argparse.ArgumentParser(description="Bio-Auth Cognitive Biometric Authentication")
    parser.add_argument("--user", type=str, default="user_1", help="User ID to enroll/verify")
    parser.add_argument("--replay", type=str, default="", help="Path to raw telemetry JSON to replay for offline ML training")
    args = parser.parse_args()

    mapper = CognitiveMapper()
    ml = MLBackend()
    capture = None

    if args.replay:
        if os.path.exists(args.replay):
            print(f"Importing raw sessions from {args.replay} to input data folder...", flush=True)
            import shutil
            raw_dir = ml._get_raw_data_dir()
            timestamp = time.strftime("%Y%m%d-%H%M%S")
            dest = os.path.join(raw_dir, f"{args.user}_{timestamp}.json")
            shutil.copy2(args.replay, dest)
            print(f"Copied to {dest}", flush=True)
            
            success = ml.train_from_raw(args.user, mapper)
            if success:
                print("Offline replay and Isolation Forest training complete.", flush=True)
            else:
                print("Not enough valid data in replay file to train model.", flush=True)
        else:
            print(f"Replay file not found: {args.replay}", flush=True)
        return
    
    # Check if a model exists. If not, default to training.
    # __INACTIVE__ sentinel means no user is logged in — go dormant.
    if args.user == "__INACTIVE__":
        has_model = False
        initial_mode = "idle"
    else:
        has_model = ml._load_model(args.user) is not None
        initial_mode = "verify" if has_model else "unenrolled"
    
    state = {
        "mode": initial_mode,
        "raw_session_buffer": [],
        "sensitivity": {"mouse": 1.0, "typing": 1.0, "scroll": 1.0, "backspace": 1.0},
        "lock_enabled": False,
        "lock_threshold": 3,
        "challenge_pending": False,
        "challenge_events": {
            "mouse_events": [],
            "key_events": []
        },
        "session_seq": 0,
        # Part G — Perturbation probe state
        "probe_active": False,
        "probe_meta": None,
        "probe_event_buffer": [],
        "last_adaptation_metrics": None,
    }

    orchestrator = AuthOrchestrator(lock_threshold=state["lock_threshold"])
    state_lock = threading.Lock()  # Task 3A: protect multi-step state mutations
    probe_enabled = False          # Task 3D: tracks whether probe system is active
    
    # IPC Command Listener
    def command_listener():
        nonlocal capture, probe_enabled
        for line in sys.stdin:
            try:
                cmd = json.loads(line.strip())
                
                if cmd.get("command") == "SET_USER":
                    new_user = cmd.get("user")
                    if new_user:
                        with state_lock:  # Task 3A
                            args.user = new_user
                            state["raw_session_buffer"] = []
                            state["challenge_pending"] = False
                            state["challenge_events"] = {"mouse_events": [], "key_events": []}
                        ml.score_ema.pop(new_user, None)
                        
                        if new_user == "__INACTIVE__":
                            state["mode"] = "idle"
                            # Wipe the frontend metrics visualizer
                            payload = {
                                "type": "metrics",
                                "data": {
                                    "features": {},
                                    "z_score": 0.0,
                                    "state": "IDLE",
                                    "metric_votes": {},
                                    "vote_count": 0,
                                    "vote_active": 0
                                }
                            }
                            print(json.dumps(payload), flush=True)
                            print(json.dumps({"type": "alert", "data": {"message": "SESSION TERMINATED. SYSTEM DORMANT."}}), flush=True)
                        else:
                            has_user_model = ml._load_model(args.user) is not None
                            state["mode"] = "verify" if has_user_model else "unenrolled"
                            orchestrator.state = "IDLE"
                            orchestrator.risk_count = 0
                            orchestrator.clean_count = 0
                            # Wipe the frontend metrics visualizer dots
                            payload = {
                                "type": "metrics",
                                "data": {
                                    "features": {},
                                    "z_score": 0.0,
                                    "state": "UNENROLLED" if not has_user_model else "AUTH_OK",
                                    "metric_votes": {},
                                    "vote_count": 0,
                                    "vote_active": 0
                                }
                            }
                            print(json.dumps(payload), flush=True)
                            print(json.dumps({"type": "alert", "data": {"message": f"SYSTEM IDENTITY SWITCHED TO: {args.user}"}}), flush=True)

                elif cmd.get("command") == "START_TRAINING":
                    with state_lock:  # Task 3A
                        state["mode"] = "train"
                        state["raw_session_buffer"] = []
                    print(json.dumps({"type": "alert", "data": {"message": "CONTINUOUS LEARNING INITIATED. INGESTING RAW DATA."}}), flush=True)
                elif cmd.get("command") == "STOP_TRAINING":
                    # Save raw input events to ~/Documents/input data/
                    raw_dir = ml._get_raw_data_dir()
                    timestamp = time.strftime("%Y%m%d-%H%M%S")
                    raw_filename = f"{args.user}_{timestamp}.json"
                    raw_path = os.path.join(raw_dir, raw_filename)
                    try:
                        existing_inputs = list(state["raw_session_buffer"])
                        with open(raw_path, 'w') as f:
                            json.dump(existing_inputs, f)
                        state["raw_session_buffer"] = []
                        print(json.dumps({"type": "alert", "data": {"message": f"RAW INPUTS SAVED: {raw_filename} ({len(existing_inputs)} sessions)"}}), flush=True)
                    except Exception as e:
                        print(json.dumps({"type": "alert", "data": {"message": f"EXPORT ERROR: {str(e)}"}}), flush=True)
                        
                    success = ml.train_from_raw(args.user, mapper)
                    if success:
                        state["mode"] = "verify"
                        print(json.dumps({"type": "alert", "data": {"message": "ISOLATION FOREST COMPILED. SECURING LIVE SESSION."}}), flush=True)
                        print(json.dumps({
                            "type": "metrics",
                            "data": {
                                "features": {},
                                "z_score": 0.0,
                                "state": "AUTH_OK",
                                "metric_votes": {},
                                "vote_count": 0,
                                "vote_active": 0
                            }
                        }), flush=True)
                    else:
                        state["mode"] = "unenrolled"
                        print(json.dumps({"type": "alert", "data": {"message": "NEED MORE ACTIVE USE DATA TO TRAIN. KEEP TYPING/MOVING OR USE REPLAY."}}), flush=True)
                        print(json.dumps({
                            "type": "metrics",
                            "data": {
                                "features": {},
                                "z_score": 0.0,
                                "state": "UNENROLLED",
                                "metric_votes": {},
                                "vote_count": 0,
                                "vote_active": 0
                            }
                        }), flush=True)
                
                elif cmd.get("command") == "CANCEL_TRAINING":
                    # Discard buffered raw data from this aborted session (not saved to disk)
                    with state_lock:  # Task 3A
                        discarded = len(state["raw_session_buffer"])
                        state["raw_session_buffer"] = []
                        state["mode"] = "unenrolled"
                    print(json.dumps({"type": "alert", "data": {"message": f"CALIBRATION ABORTED. {discarded} buffered sessions discarded."}}), flush=True)
                
                elif cmd.get("command") == "CLEAR_TELEMETRY":
                    # Purge model for the current user (raw data files preserved for tuning)
                    try:
                        model_path = ml._get_model_path(args.user)  # Task 2D: use resolved path
                        try:
                            if os.path.exists(model_path):
                                os.remove(model_path)
                        except OSError:
                            pass
                        
                        # Clear in-memory models
                        ml.models.pop(args.user, None)
                        ml.score_ema.pop(args.user, None)
                        with state_lock:  # Task 3A
                            state["mode"] = "unenrolled"
                            state["raw_session_buffer"] = []
                        
                        raw_files = ml.get_user_raw_files(args.user)
                        payload = {
                            "type": "metrics",
                            "data": {
                                "features": {},
                                "z_score": 0.0,
                                "state": "UNENROLLED",
                                "metric_votes": {},
                                "vote_count": 0,
                                "vote_active": 0
                            }
                        }
                        print(json.dumps(payload), flush=True)
                        print(json.dumps({"type": "alert", "data": {"message": f"MODEL PURGED. {len(raw_files)} raw data file(s) preserved for retraining. Re-enrollment required."}}), flush=True)
                    except Exception as e:
                        print(json.dumps({"type": "alert", "data": {"message": f"PURGE ERROR: {str(e)}"}}), flush=True)

                elif cmd.get("command") == "REPLAY_DESKTOP":
                    # Train from all raw data files for this user in ~/Documents/input data/
                    raw_files = ml.get_user_raw_files(args.user)
                    
                    if raw_files:
                        filenames = [os.path.basename(f) for f in raw_files]
                        print(json.dumps({"type": "alert", "data": {"message": f"REPLAYING {len(raw_files)} RAW FILE(S) FOR {args.user}..."}}), flush=True)
                        try:
                            success = ml.train_from_raw(args.user, mapper)
                            if success:
                                state["mode"] = "verify"
                                print(json.dumps({"type": "alert", "data": {"message": "OFFLINE REPLAY COMPLETE. SECURING LIVE SESSION."}}), flush=True)
                            else:
                                print(json.dumps({"type": "alert", "data": {"message": "REPLAY DATA WAS INSUFFICIENT OR EMPTY."}}), flush=True)
                        except Exception as e:
                            print(json.dumps({"type": "alert", "data": {"message": f"REPLAY ERROR: {str(e)}"}}), flush=True)
                    else:
                        print(json.dumps({"type": "alert", "data": {"message": f"NO RAW DATA FILES FOUND FOR {args.user} IN DOCUMENTS."}}), flush=True)
                        
                elif cmd.get("command") == "IMPORT_TRAINING_DATA":
                    file_path = cmd.get("path")
                    if file_path and os.path.exists(file_path):
                        print(json.dumps({"type": "alert", "data": {"message": f"IMPORTING {os.path.basename(file_path)}..."}}), flush=True)
                        try:
                            # Copy the imported file into ~/Documents/input data/ with proper naming
                            import shutil
                            raw_dir = ml._get_raw_data_dir()
                            timestamp = time.strftime("%Y%m%d-%H%M%S")
                            dest_filename = f"{args.user}_{timestamp}.json"
                            dest_path = os.path.join(raw_dir, dest_filename)
                            shutil.copy2(file_path, dest_path)
                            print(json.dumps({"type": "alert", "data": {"message": f"COPIED TO {dest_filename}"}}), flush=True)
                            
                            # Now train from all raw files for this user
                            success = ml.train_from_raw(args.user, mapper)
                            if success:
                                state["mode"] = "verify"
                                print(json.dumps({"type": "alert", "data": {"message": "IMPORT COMPLETE. MODEL COMPILED."}}), flush=True)
                            else:
                                print(json.dumps({"type": "alert", "data": {"message": "IMPORTED FILE DATA INSUFFICIENT."}}), flush=True)
                        except Exception as e:
                            print(json.dumps({"type": "alert", "data": {"message": f"IMPORT ERROR: {str(e)}"}}), flush=True)
                    else:
                        print(json.dumps({"type": "alert", "data": {"message": "INVALID IMPORT FILE PATH."}}), flush=True)
                        
                elif cmd.get("command") == "SET_SENSITIVITY":
                    config = cmd.get("config", {})
                    state["sensitivity"].update(config)
                    print(json.dumps({"type": "alert", "data": {"message": "SENSITIVITY CONTROLS UPDATED LIVE."}}), flush=True)

                elif cmd.get("command") == "SET_LOCK_ENABLED":
                    state["lock_enabled"] = bool(cmd.get("enabled", False))
                    print(json.dumps({
                        "type": "alert",
                        "data": {"message": f"OS lock {'enabled' if state['lock_enabled'] else 'disabled'}"}
                    }), flush=True)

                elif cmd.get("command") == "SET_LOCK_THRESHOLD":
                    threshold = max(1, min(8, int(cmd.get("threshold", 3))))
                    state["lock_threshold"] = threshold
                    orchestrator.update_lock_threshold(threshold)
                    print(json.dumps({
                        "type": "alert",
                        "data": {"message": f"Lock threshold set to {threshold}"}
                    }), flush=True)

                elif cmd.get("command") == "START_CHALLENGE":
                    state["challenge_pending"] = True
                    state["challenge_events"] = {"mouse_events": [], "key_events": []}
                    print(json.dumps({
                        "type": "alert",
                        "data": {"message": "challenge_started"}
                    }), flush=True)

                elif cmd.get("command") == "SCORE_CHALLENGE":
                    state["challenge_pending"] = False
                    if capture:
                        mouse_flush, key_flush = capture.snapshot_events(reset=True)
                        state["challenge_events"]["mouse_events"].extend(mouse_flush)
                        state["challenge_events"]["key_events"].extend(key_flush)

                    challenge_mouse = state["challenge_events"]["mouse_events"]
                    challenge_keys = state["challenge_events"]["key_events"]
                    duration = _derive_session_duration(challenge_mouse, challenge_keys)
                    features = mapper.map_session(challenge_mouse, challenge_keys, duration)
                    result = ml.verify(args.user, features, state["sensitivity"])

                    if result is None:
                        passed = False
                        vote_count = state["lock_threshold"]
                        metric_votes = {}
                    else:
                        passed = result["vote_count"] < state["lock_threshold"]
                        vote_count = result["vote_count"]
                        metric_votes = {key: value for key, value in result["metric_votes"].items() if value is not None}

                    if passed:
                        orchestrator.state = "AUTH_OK"
                        orchestrator.risk_count = 0
                        orchestrator.clean_count = 0
                    elif state["lock_enabled"]:
                        _trigger_os_lock()

                    state["challenge_events"] = {"mouse_events": [], "key_events": []}
                    print(json.dumps({
                        "type": "challenge_result",
                        "data": {
                            "passed": passed,
                            "vote_count": vote_count,
                            "metric_votes": metric_votes,
                            "threshold": state["lock_threshold"]
                        }
                    }), flush=True)

                elif cmd.get("command") == "CANCEL_CHALLENGE":
                    state["challenge_pending"] = False
                    state["challenge_events"] = {"mouse_events": [], "key_events": []}
                    if state["lock_enabled"]:
                        _trigger_os_lock()
                    print(json.dumps({
                        "type": "alert",
                        "data": {"message": "challenge_cancelled"}
                    }), flush=True)

                elif cmd.get("command") == "PROBE_START":
                    state["probe_active"] = True
                    state["probe_event_buffer"] = []
                    state["probe_meta"] = {
                        "id":          cmd.get("probe_id"),
                        "origin":      cmd.get("origin"),
                        "target":      cmd.get("target"),
                        "displacement": cmd.get("displacement"),
                        "direction":   cmd.get("direction"),
                        "start_time":  time.time()
                    }

                elif cmd.get("command") == "PROBE_END":
                    if state["probe_active"] and state["probe_meta"]:
                        probe_events = state["probe_event_buffer"]
                        meta = state["probe_meta"]
                        try:
                            adaptation_metrics = mapper.compute_adaptation_metrics(probe_events, meta)
                            state["last_adaptation_metrics"] = adaptation_metrics
                        except Exception as probe_err:
                            adaptation_metrics = {"ARM": 0.5, "MRC": 0.5, "HRR": 0.5, "SOR": 0.5}
                            print(json.dumps({"type": "alert", "data": {"message": f"Probe compute error: {probe_err}"}}), flush=True)
                        state["probe_active"] = False
                        state["probe_event_buffer"] = []
                        print(json.dumps({
                            "type": "probe_result",
                            "data": adaptation_metrics
                        }), flush=True)

                elif cmd.get("command") == "SET_PROBE_ENABLED":  # Task 3D
                    probe_enabled = bool(cmd.get("enabled", False))
                    print(json.dumps({
                        "type": "alert",
                        "data": {"message": f"Probe system {'enabled' if probe_enabled else 'disabled'}"}
                    }), flush=True)

                elif cmd.get("command") == "WINDOW_FOCUS":
                    is_active = cmd.get("active", True)
                    if capture:
                        capture.set_focus(is_active)
                        
            except Exception as e:
                import traceback
                error_msg = f"IPC FATAL ERROR: {str(e)}"
                print(json.dumps({"type": "alert", "data": {"message": error_msg}}), flush=True)
                print(traceback.format_exc(), file=sys.stderr, flush=True)
                
    cmd_thread = threading.Thread(target=command_listener, daemon=True)
    cmd_thread.start()
    
    def on_session_data(mouse_events, key_events, ctx):
        state["session_seq"] += 1
        session_seq = state["session_seq"]
        mouse_count = len(mouse_events)
        key_count = len(key_events)

        # System dormant — no user logged in, discard all input
        if state["mode"] == "idle":
            return
        
        duration = _derive_session_duration(mouse_events, key_events)
        features = mapper.map_session(mouse_events, key_events, duration)

        # Always emit a heartbeat payload so the UI can confirm monitoring is live,
        # even when a specific slice has too little activity to score.
        if state["mode"] in ("verify", "train") and mouse_count == 0 and key_count == 0:
            heartbeat_state = "TRAINING" if state["mode"] == "train" else orchestrator.state
            if heartbeat_state == "IDLE":
                heartbeat_state = "AUTH_OK"
            print(json.dumps({
                "type": "metrics",
                "data": {
                    "features": {},
                    "z_score": 0.0,
                    "state": heartbeat_state,
                    "metric_votes": {},
                    "vote_count": 0,
                    "vote_active": 0,
                    "session_seq": session_seq,
                    "mouse_events": mouse_count,
                    "key_events": key_count,
                    "heartbeat": True,
                }
            }), flush=True)
            return
            
        if state["mode"] == "train":
            # Buffer raw input events only — no processed data stored
            state["raw_session_buffer"].append({
                "mouse_events": mouse_events,
                "key_events": key_events,
                "context": ctx
            })
            
            payload = {
                "type": "metrics",
                "data": {
                    "features": features,
                    "z_score": 0.0,
                    "state": "TRAINING",
                    "metric_votes": {},
                    "vote_count": 0,
                    "vote_active": 0,
                    "session_seq": session_seq,
                    "mouse_events": mouse_count,
                    "key_events": key_count,
                    "heartbeat": False,
                }
            }
            print(json.dumps(payload), flush=True)

        elif state["mode"] == "verify":
            if state["challenge_pending"]:
                state["challenge_events"]["mouse_events"].extend(mouse_events)
                state["challenge_events"]["key_events"].extend(key_events)
                return

            result = ml.verify(args.user, features, state["sensitivity"], probe_active=probe_enabled)  # Task 3D
            
            if result is None:
                payload = {
                    "type": "metrics",
                    "data": {
                        "features": features,
                        "z_score": 0.0,
                        "state": "UNENROLLED",
                        "metric_votes": {},
                        "vote_count": 0,
                        "vote_active": 0,
                        "session_seq": session_seq,
                        "mouse_events": mouse_count,
                        "key_events": key_count,
                        "heartbeat": False,
                    }
                }
                print(json.dumps(payload), flush=True)
                return
                
            vote_count = result["vote_count"]
            active_count = sum(1 for value in result["metric_votes"].values() if value is not None)
            current_state = orchestrator.process_score(vote_count, active_count)
            
            model_bundle = ml.models.get(args.user, {})
            low_confidence = model_bundle.get("low_confidence", False)   # Task 3E
            session_count  = model_bundle.get("session_count", 0)        # Task 3E
            payload = {
                "type": "metrics",
                "data": {
                    "features": features,
                    "z_score": result["z_score"],
                    "state": current_state,
                    "metric_votes": {
                        key: value for key, value in result["metric_votes"].items() if value is not None
                    },
                    "vote_count": vote_count,
                    "vote_active": active_count,
                    "session_seq": session_seq,
                    "mouse_events": mouse_count,
                    "key_events": key_count,
                    "heartbeat": False,
                    "low_confidence": low_confidence,  # Task 3E
                    "session_count":  session_count,   # Task 3E
                }
            }
            print(json.dumps(payload), flush=True)
            
            if current_state == "LOCK":
                if state["lock_enabled"]:
                    _trigger_os_lock()
                print(json.dumps({"type": "alert", "data": {"message": "SYSTEM LOCKED - ANOMALY DETECTED"}}), flush=True)

    print(json.dumps({"type": "alert", "data": {"message": f"Daemon started for user '{args.user}' (continuous monitoring enabled)"}}), flush=True)

    # Broadcast initial state to awaken the frontend UI instantly without waiting for input
    initial_state_label = "IDLE" if initial_mode == "idle" else ("UNENROLLED" if not has_model else "AUTH_OK")
    initial_payload = {
        "type": "metrics",
        "data": {
            "features": {},
            "z_score": 0.0,
            "state": initial_state_label,
            "metric_votes": {},
            "vote_count": 0,
            "vote_active": 0
        }
    }
    print(json.dumps(initial_payload), flush=True)
    
    capture = InputCapture(session_duration=3.0, callback=on_session_data, track_unfocused=True)
    capture.start()
    
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        pass
    finally:
        capture.stop()

if __name__ == "__main__":
    main()
