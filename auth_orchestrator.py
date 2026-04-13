class AuthOrchestrator:
    def __init__(self, lock_threshold: int = 3):
        self.state = "IDLE"
        self.lock_threshold = lock_threshold
        self.risk_count = 0
        self.clean_count = 0
        self.RISK_ESCALATION_THRESHOLD = 3
        self.RECOVERY_CLEAN_THRESHOLD = 2

    def process_score(self, vote_count: int, active_metric_count: int) -> str:
        if active_metric_count == 0:
            return self.state

        if vote_count == 0:
            session_class = "CLEAN"
        elif vote_count < self.lock_threshold:
            session_class = "SUSPICIOUS"
        else:
            session_class = "ANOMALOUS"

        if self.state == "IDLE":
            self.state = "AUTH_OK"
            if session_class == "SUSPICIOUS":
                self.state = "RISK"
                self.risk_count = 1
            elif session_class == "ANOMALOUS":
                self.state = "LOCK"
                self.risk_count = 0
            return self.state

        if self.state == "AUTH_OK":
            if session_class == "ANOMALOUS":
                self.state = "LOCK"
                self.risk_count = 0
            elif session_class == "SUSPICIOUS":
                self.state = "RISK"
                self.risk_count = 1

        elif self.state == "RISK":
            if session_class == "ANOMALOUS":
                self.state = "LOCK"
                self.risk_count = 0
            elif session_class == "SUSPICIOUS":
                self.risk_count += 1
                if self.risk_count >= self.RISK_ESCALATION_THRESHOLD:
                    self.state = "LOCK"
                    self.risk_count = 0
            else:
                self.risk_count = max(0, self.risk_count - 1)
                if self.risk_count == 0:
                    self.state = "AUTH_OK"

        elif self.state == "LOCK":
            if session_class == "CLEAN":
                self.clean_count += 1
                if self.clean_count >= self.RECOVERY_CLEAN_THRESHOLD:
                    self.state = "AUTH_OK"
                    self.clean_count = 0
            else:
                self.clean_count = 0

        return self.state

    def update_lock_threshold(self, new_threshold: int):
        self.lock_threshold = max(1, min(8, int(new_threshold)))
            
    def manual_unlock(self):
        """
        Resets the FSM after a lock event logic.
        """
        self.state = "IDLE"
        self.risk_count = 0
        self.clean_count = 0
        print("[Orchestrator] System manually unlocked. Returning to IDLE state.")
