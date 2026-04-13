import { useState } from 'react'
import { HashRouter, Routes, Route } from 'react-router-dom'
import AuthPage from './components/AuthPage'
import SentinelDashboard from './components/SentinelDashboard'
import LockScreen from './components/LockScreen'

// Phase management: 'AUTH' -> 'SENTINEL'
function MainApp() {
  const [phase, setPhase] = useState('AUTH')
  const [user, setUser] = useState(null)

  return (
    <div className="app-container" style={{ width: '100vw', height: '100vh', overflow: 'hidden' }}>
      {phase === 'AUTH' && (
        <AuthPage
          onLogin={(u) => { setUser(u); setPhase('SENTINEL'); }}
        />
      )}
      {phase === 'SENTINEL' && (
        <SentinelDashboard
          userId={user}
          onLogout={() => {
            setUser(null);
            setPhase('AUTH');
            if (window.electronAPI) {
              window.electronAPI.sendCommand(JSON.stringify({ command: "SET_USER", user: "__INACTIVE__" }));
            }
          }}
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
