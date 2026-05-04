import math
import numpy as np
from scipy.stats import entropy, linregress


class CognitiveMapper:
    def __init__(self):
        # Top English digrams to focus on (case-insensitive)
        self.common_digrams = {"th", "he", "in", "er", "an", "re", "nd", "at", "on", "nt"}
        # Rolling history of ARM values for HRR computation across probe windows
        self.probe_arm_history = []

    def compute_se(self, mouse_events):
        """
        Saccade Entropy (SE): Randomness of cursor scanning patterns.
        Computes curvature (angle changes) per 100ms segments and bins them into 8 directions.
        """
        moves = [e for e in mouse_events if e[1] == 'move']
        if len(moves) < 2:
            return 0.0 # Not enough movement
            
        directions = []
        last_x, last_y = moves[0][2], moves[0][3]
        
        for i in range(1, len(moves)):
            dx = moves[i][2] - last_x
            dy = moves[i][3] - last_y
            
            # Filter out tiny sensor jitter (e.g. 1-2 pixel trembling while hand rests)
            if math.hypot(dx, dy) < 3.0:
                continue
                
            angle = math.degrees(math.atan2(dy, dx)) % 360
            # Bin into 8 directions (0-7)
            bin_idx = int((angle + 22.5) // 45) % 8
            directions.append(bin_idx)
            
            last_x, last_y = moves[i][2], moves[i][3]
            
        if len(directions) < 20:
            # fewer than 20 directional samples produces unreliable entropy estimates
            return 0.0
            
        # Count frequencies
        counts = np.bincount(directions, minlength=8)
        probs = counts / np.sum(counts)
        # Shannon entropy
        return entropy(probs, base=2)

    def compute_kdv(self, key_events):
        """
        Key Dwell Variability (KDV): Standard deviation of key dwell times.
        """
        dwells = []
        pending_downs = {}
        for event in key_events:
            t, action, key = event[0], event[1], event[2]
            if action == 'down':
                pending_downs[key] = t
            elif action == 'up' and key in pending_downs:
                dwells.append(t - pending_downs[key])
                del pending_downs[key]
                
        if len(dwells) < 6:
            # std of fewer than 6 samples is statistically unreliable in a 3s window
            return 0.0
            
        return float(np.std(dwells))

    def compute_dft(self, key_events):
        """
        Digram Flight Time (DFT): Time between releasing one key and pressing next.
        Expanded to ALL keystrokes to properly detect erratic mashing speeds 
        (which rarely produce common English digrams).
        """
        flights = []
        last_up_time = None
        
        for event in key_events:
            t, action, key = event[0], event[1], event[2]
            if action == 'up':
                last_up_time = t
            elif action == 'down' and last_up_time is not None:
                flight = t - last_up_time
                # Allow negative flight times (key overlap during fast typing/mashing)
                if flight > -0.5 and flight < 2.0: 
                    flights.append(flight)
        
        if len(flights) < 6:
            # std of fewer than 6 samples is statistically unreliable in a 3s window
            return 0.0
        
        # Mashing produces highly erratic flight times (some negative overlaps, some long gaps).
        # Return raw variance and let the model scaler normalize feature magnitude.
        return float(np.std(flights))

    def compute_hhe(self, mouse_events):
        """
        Hick-Hyman Entropy Slope (HHE b): How movement time scales with decision complexity.
        Approximated without UI DOM by using distance to click as pseudo-complexity.
        """
        clicks = [e for e in mouse_events if e[1] == 'click' and e[5] is True] # button down clicks
        if len(clicks) < 3:
            return 0.0
            
        rts = []
        complexities = []
        
        last_t = clicks[0][0]
        last_x, last_y = clicks[0][2], clicks[0][3]
        
        for i in range(1, len(clicks)):
            t, _, x, y, _, _ = clicks[i]
            rt = t - last_t
            
            dist = math.hypot(x - last_x, y - last_y)
            # pseudo-options based on distance, minimum 2 choices
            options = max(2.0, dist / 150.0) 
            
            if rt > 0.1 and rt < 5.0: # filter noise and afk
                rts.append(rt)
                complexities.append(math.log2(options))
                
            last_t = t
            last_x = x
            last_y = y
            
        if len(rts) < 5:
            # linregress on fewer than 5 points is statistically meaningless
            return 0.0
            
        try:
            slope, intercept, r_value, p_value, std_err = linregress(complexities, rts)
            if math.isnan(slope):
                return 0.0
            return float(slope)
        except Exception:
            return 0.0

    def compute_par(self, mouse_events, key_events, session_duration):
        """
        Pause-to-Action Ratio (PAR): Proportion of time spent thinking vs. acting.
        """
        all_action_times = []
        
        for e in key_events:
            if e[1] == 'down':
                all_action_times.append(e[0])
                
        for e in mouse_events:
            if e[1] == 'click' and e[5] is True:
                all_action_times.append(e[0])
                
        if len(all_action_times) < 2:
            return 0.0  # not enough data to compute a meaningful ratio — skip metric
            
        all_action_times.sort()
        
        pause_duration = 0.0
        for i in range(1, len(all_action_times)):
            gap = all_action_times[i] - all_action_times[i-1]
            if gap > 0.5: # greater than 500ms
                pause_duration += gap
                
        # Total session duration is assumed exactly session_duration
        if session_duration > 0:
            par = pause_duration / session_duration
            return min(1.0, float(par))
        return 0.0

    def compute_mja(self, mouse_events):
        """
        Mouse Jerk/Acceleration (MJA): Derivative of velocity indicating abrupt stops.
        Measures micro-tremors and stopping control over targets.
        """
        moves = [e for e in mouse_events if e[1] == 'move']
        if len(moves) < 15:
            # jerk computed from fewer than 15 events is statistically meaningless
            return 0.0
            
        velocities = []
        for i in range(1, len(moves)):
            dt = moves[i][0] - moves[i-1][0]
            if dt > 0.001:  # Prevent div-by-zero
                dist = math.hypot(moves[i][2] - moves[i-1][2], moves[i][3] - moves[i-1][3])
                velocities.append(dist / dt)
                
        if len(velocities) < 2:
            return 0.0
            
        accelerations = []
        for i in range(1, len(velocities)):
            dt = moves[i+1][0] - moves[i][0] # Match time alignment roughly
            if dt > 0.001:
                accel = abs(velocities[i] - velocities[i-1]) / dt
                if accel < 50000: # Filter outrageous sensor jumps
                    accelerations.append(accel)
                    
        # median is immune to single-sample outliers (desk bumps, mouse lifts)
        return float(np.median(accelerations)) if accelerations else 0.0

    def compute_swv(self, mouse_events):
        """
        Scroll Wheel Variance (SWV): Reading/scrolling rhythm standard deviation.
        """
        scrolls = [e for e in mouse_events if e[1] == 'scroll']
        if len(scrolls) < 5:  # need ≥5 events for statistically meaningful std
            return 0.0
            
        gaps = []
        for i in range(1, len(scrolls)):
            gaps.append(scrolls[i][0] - scrolls[i-1][0])
            
        # Multiply by 100 to scale scroll gap variance into usable float space.
        # Clipped at 500 to prevent extreme single-session outliers dominating the model.
        return float(min(np.std(gaps) * 100.0, 500.0))

    def compute_ecr(self, key_events):
        """
        Error Correction Rate (ECR): Ratio of backspace/delete events to total keystrokes.
        """
        downs = [e for e in key_events if e[1] == 'down']
        if not downs:
            return 0.0
            
        corrections = len([e for e in downs if e[2] is not None and ('backspace' in e[2].lower() or 'delete' in e[2].lower())])
        # Denominator padded to 100 to absorb short backspace bursts without spiking the ratio.
        # Hard ceiling at 0.15: above that is always noise, not a genuine behavioural signal.
        return float(min(corrections / max(len(downs), 100), 0.15))

    def is_quality_session(self, features):
        nonzero = sum(1 for value in features.values() if value > 0)
        return nonzero >= 3

    def compute_session_quality(self, mouse_events, key_events, features=None):
        if features is None:
            features = self.map_session(mouse_events, key_events)

        move_count = sum(1 for event in mouse_events if len(event) > 1 and event[1] == 'move')
        key_count = len(key_events)
        active_metrics = sum(1 for value in features.values() if value > 0)

        has_activity = key_count >= 5 or move_count >= 10
        has_signal = any(value > 0 for value in features.values())
        is_quality = has_activity and has_signal and self.is_quality_session(features)

        quality_score = min(1.0, ((move_count / 10.0) + (key_count / 5.0) + active_metrics) / 10.0)
        return {
            "quality_score": float(quality_score),
            "active_metrics": active_metrics,
            "move_events": move_count,
            "key_events": key_count,
            "is_quality": is_quality,
        }

    def map_session(self, mouse_events, key_events, session_duration=10.0):
        """
        Compute the 8D cognitive vector for a micro-session.
        """
        se = self.compute_se(mouse_events)
        kdv = self.compute_kdv(key_events)
        dft = self.compute_dft(key_events)
        hhe = self.compute_hhe(mouse_events)
        par = self.compute_par(mouse_events, key_events, session_duration)
        
        mja = self.compute_mja(mouse_events)
        swv = self.compute_swv(mouse_events)
        ecr = self.compute_ecr(key_events)
        
        # Standardize return object
        return {
            "SE": se,
            "KDV": kdv,
            "DFT": dft,
            "HHE": hhe,
            "PAR": par,
            "MJA": mja,
            "SWV": swv,
            "ECR": ecr
        }

    # -----------------------------------------------------------------------
    # Part G — Adaptation Metric Computation (Probe Windows)
    # -----------------------------------------------------------------------

    def compute_adaptation_metrics(self, probe_events, probe_meta):
        """
        Compute ARM, MRC, HRR, SOR from events captured during a probe window.

        probe_events: list of (timestamp, type, x, y) mouse events
        probe_meta:   dict with origin, target, displacement, direction, start_time
        """
        origin = probe_meta["origin"]
        target = probe_meta["target"]
        disp   = probe_meta["displacement"]

        ORIGIN_RADIUS = 60  # px

        arm = self._compute_arm(probe_events, origin, target, ORIGIN_RADIUS)
        mrc = self._compute_mrc(probe_events, target)
        sor = self._compute_sor(probe_events, target, disp)

        # HRR requires history across probes
        self.probe_arm_history.append(arm)
        hrr = self._compute_hrr(self.probe_arm_history[-5:])

        return {
            "ARM": arm,
            "MRC": mrc,
            "HRR": hrr,
            "SOR": sor,
        }

    def _compute_arm(self, events, origin, target, radius):
        """
        Adaptation Reaction Margin — latency between cursor entering the expected
        zone and the first corrective movement toward the displaced target.
        """
        entered_zone_t = None
        for ts, etype, x, y in events:
            if etype != "move":
                continue
            dist_from_origin = math.hypot(x - origin["x"], y - origin["y"])
            if dist_from_origin < radius and entered_zone_t is None:
                entered_zone_t = ts
            if entered_zone_t is not None:
                # Check if moving toward target (dot-product heuristic)
                dx = target["x"] - origin["x"]
                dy = target["y"] - origin["y"]
                if x * dx + y * dy > 0:
                    raw_arm_ms = (ts - entered_zone_t) * 1000
                    return min(raw_arm_ms / 800.0, 1.0)
        return 0.5  # no clear zone entry detected

    def _compute_mrc(self, events, target):
        """
        Motor Recovery Curve — slope of cursor velocity normalization in the
        600 ms window after first contact with the displaced element.
        """
        move_events = [(ts, x, y) for ts, t, x, y in events if t == "move"]
        if len(move_events) < 5:
            return 0.5
        velocities = []
        for i in range(1, len(move_events)):
            dt = move_events[i][0] - move_events[i - 1][0]
            if dt <= 0:
                continue
            dist = math.hypot(
                move_events[i][1] - move_events[i - 1][1],
                move_events[i][2] - move_events[i - 1][2],
            )
            velocities.append(dist / dt)
        if len(velocities) < 3:
            return 0.5
        xs = list(range(len(velocities)))
        try:
            slope, *_ = linregress(xs, velocities)
        except Exception:
            return 0.5
        # Normalize: negative slope (decelerating toward target) is typical
        return max(0.0, min(1.0, (slope + 500) / 1000.0))

    def _compute_sor(self, events, target, displacement):
        """
        Spatial Overshoot Ratio — ratio of maximum overshoot distance to
        target displacement distance when the user clicks a displaced target.
        """
        move_events = [(x, y) for _, t, x, y in events if t == "move"]
        if len(move_events) < 3:
            return 0.5
        tx, ty = target["x"], target["y"]
        overshoots = [math.hypot(x - tx, y - ty) for x, y in move_events]
        max_overshoot = max(overshoots) if overshoots else 0
        return min(max_overshoot / max(displacement, 1), 2.0) / 2.0

    def _compute_hrr(self, recent_arm_values):
        """
        Habituation Response Rate — how quickly ARM shrinks across repeated probes.
        Requires at least 3 ARM values; returns 0.5 (neutral) otherwise.
        """
        if len(recent_arm_values) < 3:
            return 0.5
        xs = list(range(len(recent_arm_values)))
        try:
            slope, *_ = linregress(xs, recent_arm_values)
        except Exception:
            return 0.5
        # Negative slope = habituation = high HRR
        return max(0.0, min(1.0, abs(min(slope, 0)) * 10))

