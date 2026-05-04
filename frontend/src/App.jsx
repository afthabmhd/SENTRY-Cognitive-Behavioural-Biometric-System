import { useState, useEffect } from 'react'
import { HashRouter, Routes, Route } from 'react-router-dom'
import AuthPage from './components/AuthPage'
import SentinelDashboard from './components/SentinelDashboard'
import LockScreen from './components/LockScreen'

// Phase management: 'LOADING' -> 'AUTH' -> 'SENTINEL'
function MainApp() {
  const [phase, setPhase] = useState('LOADING')  // Task 5D: start in LOADING until session check
  const [user, setUser] = useState(null)

  // Task 5D — check for a valid persisted session on startup
  useEffect(() => {
    if (!window.electronAPI?.sessionRead) {
      setPhase('AUTH');
      return;
    }
    window.electronAPI.sessionRead().then((session) => {
      if (session && session.username) {
        // Valid session found — skip login screen
        setUser(session.username);
        setPhase('SENTINEL');
        // Immediately notify Python of the restored user
        window.electronAPI.sendCommand(JSON.stringify({ command: 'SET_USER', user: session.username }));
      } else {
        setPhase('AUTH');
      }
    }).catch(() => setPhase('AUTH'));
  }, []);

  const handleLogin = (u) => {
    setUser(u);
    setPhase('SENTINEL');
    window.electronAPI?.sessionWrite?.(u);  // Task 5D: persist session
  };

  const handleLogout = () => {
    setUser(null);
    setPhase('AUTH');
    // Note: sessionClear() is called in SentinelDashboard's logout button (Task 5D)
    if (window.electronAPI) {
      window.electronAPI.sendCommand(JSON.stringify({ command: 'SET_USER', user: '__INACTIVE__' }));
    }
  };

  if (phase === 'LOADING') {
    // Brief loading state while checking session — prevents flash of login screen
    return (
      <div style={{ width: '100vw', height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#050505', color: '#444', fontSize: 14, fontFamily: 'monospace' }}>
        Initializing…
      </div>
    );
  }

  return (
    <div className="app-container" style={{ width: '100vw', height: '100vh', overflow: 'hidden' }}>
      {phase === 'AUTH' && (
        <AuthPage onLogin={handleLogin} />
      )}
      {phase === 'SENTINEL' && (
        <SentinelDashboard
          userId={user}
          onLogout={handleLogout}
        />
      )}
    </div>
  )
}

function App() {
  return (
    <HashRouter>
      <Routes>
        <Route path="/lock" element={<LockScreen />} />
        <Route path="*" element={<MainApp />} />
      </Routes>
    </HashRouter>
  )
}

export default App
