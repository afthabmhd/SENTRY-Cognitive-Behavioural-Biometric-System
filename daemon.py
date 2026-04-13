import time
import threading
from pynput import mouse, keyboard
import psutil

class InputCapture:
    def __init__(self, session_duration=10.0, callback=None, track_unfocused=True):
        """
        :param session_duration: Length of micro-session in seconds
        :param callback: Function to call with data at the end of each session
            signature: callback(mouse_data, keyboard_data, context_data)
        """
        self.session_duration = session_duration
        self.callback = callback
        
        self.mouse_events = []
        self.key_events = []
        
        self.lock = threading.Lock()
        
        self.mouse_listener = mouse.Listener(
            on_move=self.on_move,
            on_click=self.on_click,
            on_scroll=self.on_scroll
        )
            
        self.keyboard_listener = keyboard.Listener(
            on_press=self.on_press,
            on_release=self.on_release
        )
            
        self.running = False
        self.timer_thread = None
        self.is_focused = True  # Electron window focus state
        # Continuous authentication should keep collecting activity even when
        # users work in other applications.
        self.track_unfocused = bool(track_unfocused)

    def set_focus(self, focused: bool):
        self.is_focused = focused

    def _should_capture(self):
        return self.track_unfocused or self.is_focused

    def start(self):
        self.running = True
        self.mouse_listener.start()
        self.keyboard_listener.start()
        self.timer_thread = threading.Thread(target=self._session_loop, daemon=True)
        self.timer_thread.start()
        print(f"[InputCapture] Started capturing input with {self.session_duration}s micro-sessions.")
        
    def stop(self):
        self.running = False
        self.mouse_listener.stop()
        self.keyboard_listener.stop()
        if self.timer_thread.is_alive():
            self.timer_thread.join(timeout=1.0)
        print("[InputCapture] Stopped capturing input.")

    def snapshot_events(self, reset=False):
        with self.lock:
            mouse_events = self.mouse_events.copy()
            key_events = self.key_events.copy()
            if reset:
                self.mouse_events.clear()
                self.key_events.clear()
        return mouse_events, key_events

    def on_move(self, x, y):
        if not self._should_capture(): return
        with self.lock:
            self.mouse_events.append((time.time(), 'move', x, y))

    def on_click(self, x, y, button, pressed):
        if not self._should_capture(): return
        with self.lock:
            self.mouse_events.append((time.time(), 'click', x, y, str(button), pressed))

    def on_scroll(self, x, y, dx, dy):
        if not self._should_capture(): return
        with self.lock:
            self.mouse_events.append((time.time(), 'scroll', x, y, dx, dy))

    def on_press(self, key):
        if not self._should_capture(): return
        try:
            k = key.char
        except AttributeError:
            k = str(key)
        with self.lock:
            self.key_events.append((time.time(), 'down', k))

    def on_release(self, key):
        if not self._should_capture(): return
        try:
            k = key.char
        except AttributeError:
            k = str(key)
        with self.lock:
            self.key_events.append((time.time(), 'up', k))

    def _session_loop(self):
        while self.running:
            time.sleep(self.session_duration)
            
            with self.lock:
                m_events = self.mouse_events.copy()
                k_events = self.key_events.copy()
                self.mouse_events.clear()
                self.key_events.clear()
                
            # Basic context awareness
            cpu_usage = psutil.cpu_percent()
            ctx = {"timestamp": time.time(), "cpu_idle": 100.0 - cpu_usage}
            
            if self.callback:
                # Optionally offload to another thread if computation is heavy
                threading.Thread(
                    target=self.callback, 
                    args=(m_events, k_events, ctx), 
                    daemon=True
                ).start()

if __name__ == "__main__":
    def dummy_callback(m, k, c):
        print(f"Session ended. Mouse events: {len(m)}, Key events: {len(k)}")
    
    cap = InputCapture(session_duration=2.0, callback=dummy_callback)
    cap.start()
    try:
        time.sleep(6)
    except KeyboardInterrupt:
        pass
    finally:
        cap.stop()
