import { useEffect, useRef, useState } from 'react';
import { ScatterChart, Scatter, XAxis, YAxis, CartesianGrid, ResponsiveContainer, Radar, RadarChart, PolarGrid, PolarAngleAxis, AreaChart, Area } from 'recharts';
import { AlertTriangle, Lock, Settings, Shield, X, Wifi, WifiOff } from 'lucide-react';
import EnrollmentTasks from './EnrollmentTasks';
import UnlockChallenge from './UnlockChallenge';
import ProbeIndicator from './ProbeIndicator';

const METRIC_NAMES = ['SE', 'KDV', 'DFT', 'HHE', 'PAR', 'MJA', 'SWV', 'ECR'];
const TARGET_TRAINING_SESSIONS = 50;
const BASELINE_SESSIONS = 25; // Task 3E

const SensitivitySlider = ({ label, value, onChange }) => (
    <div style={{ marginBottom: '15px', padding: '10px', background: 'rgba(255,255,255,0.05)', borderRadius: '6px', border: '1px solid rgba(255,255,255,0.1)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '14px', color: 'white' }}>
            <span>{label}</span>
            <span style={{ color: value > 1.0 ? 'var(--accent-magenta)' : value < 1.0 ? 'var(--text-dim)' : 'var(--accent-cyan)', fontWeight: 'bold' }}>{value.toFixed(1)}x</span>
        </div>
        <input
            type="range"
            min="0.1"
            max="5.0"
            step="0.1"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            style={{ width: '100%', cursor: 'pointer', accentColor: 'var(--accent-cyan)' }}
        />
    </div>
);

const generateScatterData = (count, baseY) => (
    Array.from({ length: count }).map((_, index) => ({
        x: index * (100 / count),
        y: baseY,
        z: 5,
    }))
);

const SentinelDashboard = ({ userId, onLogout }) => {
    const [anomaly, setAnomaly] = useState(false);
    const [showEnrollment, setShowEnrollment] = useState(false);
    const [trainingMode, setTrainingMode] = useState(false);
    const [trainingCount, setTrainingCount] = useState(0);
    const [pulseHistory, setPulseHistory] = useState(Array.from({ length: 50 }).map((_, index) => ({ time: index, pulse: 0 })));
    const [keyboardDots, setKeyboardDots] = useState(generateScatterData(100, 50));
    const [mouseDots, setMouseDots] = useState(generateScatterData(100, 50));
    const [currentFeatures, setCurrentFeatures] = useState({ SE: 0, KDV: 0, DFT: 0, HHE: 0, PAR: 0, MJA: 0, SWV: 0, ECR: 0 });
    const [logs, setLogs] = useState([]);
    const [currentOverallState, setCurrentOverallState] = useState('UNENROLLED');
    const [showSettings, setShowSettings] = useState(false);
    const [sensitivity, setSensitivity] = useState({ mouse: 1.0, typing: 1.0, scroll: 1.0, backspace: 1.0 });
    const [lockEnabled, setLockEnabled] = useState(true);
    const [lockThreshold, setLockThreshold] = useState(3);
    const [metricVotes, setMetricVotes] = useState({});
    const [showChallenge, setShowChallenge] = useState(false);
    const [lastSessionSeq, setLastSessionSeq] = useState(0);
    const [lastEventCounts, setLastEventCounts] = useState({ mouse: 0, key: 0 });
    const [probeEnabled, setProbeEnabled] = useState(false);
    const [backendOffline, setBackendOffline] = useState(false);  // Task 5E
    const [lowConfidence, setLowConfidence] = useState(false);    // Task 3E
    const [sessionCount, setSessionCount] = useState(0);          // Task 3E
    const [lockPaused, setLockPaused] = useState(false);
    const [pauseCountdown, setPauseCountdown] = useState('');
    const [showPausePicker, setShowPausePicker] = useState(false);
    const lockEnabledRef = useRef(lockEnabled);
    const lockPausedRef  = useRef(false);                            // mirror of lockPaused for closure access
    const logDebounceRef = useRef(null);                          // Task 5F
    const pauseTimerRef = useRef(null);

    useEffect(() => {
        lockEnabledRef.current = lockEnabled;
    }, [lockEnabled]);

    useEffect(() => {
        lockPausedRef.current = lockPaused;
    }, [lockPaused]);

    const handleSensitivityChange = (key, value) => {
        const newValue = parseFloat(value);
        setSensitivity((previous) => {
            const next = { ...previous, [key]: newValue };
            window.electronAPI?.sendCommand(JSON.stringify({ command: 'SET_SENSITIVITY', config: next }));
            return next;
        });
    };

    const pauseLock = (minutes) => {
        setShowPausePicker(false);
        const endsAt = minutes ? Date.now() + minutes * 60 * 1000 : null;
        setLockPaused(true);
        window.electronAPI?.sendCommand(JSON.stringify({ command: 'SET_LOCK_ENABLED', enabled: false }));
        if (pauseTimerRef.current) clearInterval(pauseTimerRef.current);
        pauseTimerRef.current = setInterval(() => {
            if (endsAt && Date.now() >= endsAt) {
                resumeLock();
            } else if (endsAt) {
                const remaining = Math.ceil((endsAt - Date.now()) / 1000);
                const mins = Math.floor(remaining / 60);
                const secs = remaining % 60;
                setPauseCountdown(`${mins}:${secs.toString().padStart(2, '0')}`);
            } else {
                setPauseCountdown('∞');
            }
        }, 1000);
        // Set initial countdown immediately
        if (minutes) {
            setPauseCountdown(`${minutes}:00`);
        } else {
            setPauseCountdown('∞');
        }
    };

    const resumeLock = () => {
        setLockPaused(false);
        setPauseCountdown('');
        setShowPausePicker(false);
        if (pauseTimerRef.current) { clearInterval(pauseTimerRef.current); pauseTimerRef.current = null; }
        window.electronAPI?.sendCommand(JSON.stringify({ command: 'SET_LOCK_ENABLED', enabled: lockEnabled }));
    };

    const radarData = [
        { subject: 'Cursor Entropy', base: 50, current: Math.min(100, (currentFeatures.SE / 3.0) * 50) },
        { subject: 'Mouse Speed', base: 50, current: Math.min(100, (currentFeatures.HHE / 3.0) * 50) },
        { subject: 'Mouse Jerk', base: 50, current: Math.min(100, (currentFeatures.MJA / 15000.0) * 50) },
        { subject: 'Typing Rhythm', base: 50, current: Math.min(100, (currentFeatures.KDV / 0.05) * 50) },
        { subject: 'Digram Flight', base: 50, current: Math.min(100, (currentFeatures.DFT / 0.3) * 50) },
        { subject: 'Scroll Rhythm', base: 50, current: Math.min(100, (currentFeatures.SWV / 50.0) * 50) },
        { subject: 'Error Rate', base: 50, current: Math.min(100, (currentFeatures.ECR / 0.15) * 50) },
    ];

    useEffect(() => {
        if (!window.electronAPI) {
            return undefined;
        }

        window.electronAPI.sendCommand(JSON.stringify({ command: 'SET_USER', user: userId }));
        window.electronAPI.sendCommand(JSON.stringify({ command: 'SET_LOCK_ENABLED', enabled: true }));

        const unsubscribeTelemetry = window.electronAPI.onTelemetryData((data) => {
            const {
                features = {},
                z_score = 0,
                state = 'UNENROLLED',
                metric_votes = {},
                vote_count = 0,
                vote_active = 0,
                session_seq = 0,
                mouse_events = 0,
                key_events = 0,
                heartbeat = false,
                low_confidence = false,  // Task 3E
                session_count = 0,       // Task 3E
            } = data;

            // Task 3E — update confidence indicators
            setLowConfidence(low_confidence);
            setSessionCount(session_count);

            setKeyboardDots((previous) => {
                const next = [...previous.slice(1)];
                const rawKdv = features.KDV || 0;
                const mappedIntensity = Math.min(90, Math.max(10, 50 + (rawKdv * 150) + (Math.random() * 2 - 1)));
                next.push({ y: mappedIntensity, z: 5 });
                return next.map((dot, index) => ({ ...dot, x: index }));
            });

            setMouseDots((previous) => {
                const next = [...previous.slice(1)];
                const rawSe = features.SE || 0;
                const mappedIntensity = Math.min(90, Math.max(10, 50 + (rawSe * 20) + (Math.random() * 2 - 1)));
                next.push({ y: mappedIntensity, z: 5 });
                return next.map((dot, index) => ({ ...dot, x: index }));
            });

            setCurrentFeatures((previous) => {
                const alpha = 0.2;
                const decay = 0.1;
                return {
                    SE: features.SE > 0 ? previous.SE * (1 - alpha) + features.SE * alpha : previous.SE * (1 - decay),
                    KDV: features.KDV > 0 ? previous.KDV * (1 - alpha) + features.KDV * alpha : previous.KDV * (1 - decay),
                    DFT: features.DFT > 0 ? previous.DFT * (1 - alpha) + features.DFT * alpha : previous.DFT * (1 - decay),
                    HHE: features.HHE > 0 ? previous.HHE * (1 - alpha) + features.HHE * alpha : previous.HHE * (1 - decay),
                    PAR: previous.PAR * (1 - alpha) + (features.PAR || 0) * alpha,
                    MJA: features.MJA > 0 ? previous.MJA * (1 - alpha) + features.MJA * alpha : previous.MJA * (1 - decay),
                    SWV: features.SWV > 0 ? previous.SWV * (1 - alpha) + features.SWV * alpha : previous.SWV * (1 - decay),
                    ECR: features.ECR > 0 ? previous.ECR * (1 - alpha) + features.ECR * alpha : previous.ECR * (1 - decay),
                };
            });

            setPulseHistory((previous) => {
                const next = [...previous.slice(1)];
                const baselineNoise = state !== 'TRAINING' ? 2 + Math.random() * 3 : 0;
                const signal = Math.abs(z_score) * 15;
                next.push({ time: next[next.length - 1].time + 1, pulse: Math.min(95, baselineNoise + signal) });
                return next;
            });

            setMetricVotes(metric_votes || {});
            setCurrentOverallState(state);
            if (session_seq) {
                setLastSessionSeq(session_seq);
                setLastEventCounts({ mouse: mouse_events, key: key_events });
            }
            if (state === 'LOCK' && lockEnabledRef.current && !lockPausedRef.current) {
                setShowChallenge(true);
            }

            const logMsg = state === 'TRAINING'
                ? 'Quality session sampled for enrollment.'
                : state === 'UNENROLLED'
                    ? 'Awaiting calibration.'
                    : heartbeat
                        ? `Heartbeat #${session_seq}: idle slice (mouse ${mouse_events}, key ${key_events})`
                        : `Telemetry #${session_seq}: Z ${z_score.toFixed(2)} | Votes ${vote_count}/${vote_active || 0} | events m${mouse_events}/k${key_events}`;
            const newEntry = `[${new Date().toLocaleTimeString()}] ${logMsg}`;
            setLogs((previous) => {
                const next = [newEntry, ...previous].slice(0, 50);
                // Task 5F: debounced write (only on significant events or every 10s)
                if (state === 'LOCK' || state === 'RISK' || !heartbeat) {
                    if (logDebounceRef.current) clearTimeout(logDebounceRef.current);
                    logDebounceRef.current = setTimeout(() => {
                        window.electronAPI?.logAppend?.([newEntry]);
                    }, heartbeat ? 10000 : 500);
                }
                return next;
            });

            if (state === 'TRAINING') {
                setTrainingMode(true);
                setAnomaly(false);

                const isActive = METRIC_NAMES.some((name) => (features[name] || 0) > 0);
                if (isActive) {
                    setTrainingCount((count) => count + 1);
                }
            } else {
                setTrainingMode(false);
                setAnomaly(state === 'RISK' || state === 'LOCK');
            }
        });

        const unsubscribeAlert = window.electronAPI.onSentinelAlert((data) => {
            const alertEntry = `[!] ${data.message}`;
            setLogs((previous) => [alertEntry, ...previous].slice(0, 50));
            if (data.message.includes('DETECTED')) {
                setAnomaly(true);
            }
        });

        const unsubscribeProbe = window.electronAPI.onProbeResult?.(
            (result) => setLogs((previous) =>
                [`[Probe] ARM=${result.ARM?.toFixed(2)} MRC=${result.MRC?.toFixed(2)} HRR=${result.HRR?.toFixed(2)} SOR=${result.SOR?.toFixed(2)}`, ...previous].slice(0, 50)
            )
        );

        // Task 5E — backend offline watchdog
        const unsubscribeStatus = window.electronAPI.onBackendStatus?.((data) => {
            setBackendOffline(data.status === 'offline');
        });

        // Task 5F — load historical log on mount
        window.electronAPI.logRead?.().then((history) => {
            if (history && history.length > 0) {
                setLogs((previous) => [...history.slice(-50), ...previous].slice(0, 50));
            }
        });

        return () => {
            unsubscribeTelemetry?.();
            unsubscribeAlert?.();
            unsubscribeProbe?.();
            unsubscribeStatus?.();
            if (logDebounceRef.current) clearTimeout(logDebounceRef.current);
            if (pauseTimerRef.current) clearInterval(pauseTimerRef.current);
        };
    }, [userId]);

    const stateBadge = trainingMode
        ? '● INGESTING RAW DATA (TRAINING)'
        : currentOverallState === 'UNENROLLED'
            ? '○ UNENROLLED — CALIBRATION REQUIRED'
            : currentOverallState === 'LOCK'
                ? '● LOCK STATE'
                : currentOverallState === 'RISK'
                    ? '● ELEVATED RISK'
                    : '● ACTIVE MONITORING (VERIFYING)';

    const trainingReady = trainingCount >= TARGET_TRAINING_SESSIONS;

    return (
        <>
        <ProbeIndicator />
        <div style={styles.container}>
            <nav style={styles.nav}>
                <div style={styles.navBrand}>SENTRY <span style={{ color: 'var(--text-dim)', fontSize: '0.9rem', marginLeft: '8px' }}>Biometric Guard</span></div>

                <div style={{ display: 'flex', gap: '15px', alignItems: 'center' }}>
                    <button
                        className="btn-glow"
                        style={{ backgroundColor: 'transparent', borderColor: 'var(--border-light)', padding: '8px 15px', fontSize: '0.8rem' }}
                        onClick={() => setShowSettings((value) => !value)}
                    >
                        <Settings size={14} style={{ marginRight: '8px', verticalAlign: 'middle' }} />
                        SETTINGS
                    </button>
                    <div style={{
                        padding: '6px 16px',
                        borderRadius: '4px',
                        fontSize: '0.8rem',
                        fontWeight: 'bold',
                        letterSpacing: '2px',
                        background: trainingMode ? 'rgba(0, 255, 255, 0.1)' : currentOverallState === 'UNENROLLED' ? 'rgba(255, 165, 0, 0.1)' : currentOverallState === 'LOCK' ? 'rgba(239, 68, 68, 0.12)' : 'rgba(255, 0, 255, 0.1)',
                        border: `1px solid ${trainingMode ? 'var(--accent-cyan)' : currentOverallState === 'UNENROLLED' ? 'orange' : currentOverallState === 'LOCK' ? '#ef4444' : 'var(--accent-magenta)'}`,
                        color: trainingMode ? 'var(--accent-cyan)' : currentOverallState === 'UNENROLLED' ? 'orange' : currentOverallState === 'LOCK' ? '#ef4444' : 'var(--accent-magenta)',
                    }}>
                        {stateBadge}
                    </div>
                    <div style={styles.sessionBadge}>
                        Session #{lastSessionSeq || '-'} | m:{lastEventCounts.mouse} k:{lastEventCounts.key}
                    </div>
                </div>
            </nav>

            {/* Task 5E — Backend offline banner */}
            {backendOffline && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 24px', background: 'rgba(251,191,36,0.08)', borderBottom: '1px solid rgba(251,191,36,0.2)', color: '#fde68a', fontSize: 13 }}>
                    <WifiOff size={14} />
                    <span>Sensor offline — reconnecting…</span>
                </div>
            )}

            {/* Task 3E — Low confidence indicator */}
            {lowConfidence && currentOverallState !== 'UNENROLLED' && (
                <div style={{ padding: '8px 24px', background: 'rgba(99,102,241,0.07)', borderBottom: '1px solid rgba(99,102,241,0.2)', fontSize: 13, color: '#a5b4fc' }}>
                    <span style={{ marginRight: 12 }}>⚠ Model confidence: low ({sessionCount}/{TARGET_TRAINING_SESSIONS} sessions)</span>
                    <span style={{ display: 'inline-block', width: 120, height: 4, background: 'rgba(255,255,255,0.1)', borderRadius: 2, verticalAlign: 'middle' }}>
                        <span style={{ display: 'block', height: '100%', width: `${Math.min(100, ((sessionCount - BASELINE_SESSIONS) / (TARGET_TRAINING_SESSIONS - BASELINE_SESSIONS)) * 100)}%`, background: '#818cf8', borderRadius: 2, transition: 'width 1s' }} />
                    </span>
                    <span style={{ marginLeft: 8, color: '#6366f1' }}>collecting more data will improve accuracy</span>
                </div>
            )}

            <div style={styles.pulseHeader}>
                <div style={styles.pulseLabel}>Risk Assessment Graph</div>
                <div style={styles.pulseTrack}>
                    <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={pulseHistory} margin={{ top: 20, right: 0, left: 0, bottom: 0 }}>
                            <defs>
                                <linearGradient id="colorPulse" x1="0" y1="0" x2="0" y2="1">
                                    <stop offset="5%" stopColor={anomaly ? 'var(--accent-magenta)' : 'var(--accent-cyan)'} stopOpacity={0.8} />
                                    <stop offset="95%" stopColor={anomaly ? 'var(--accent-magenta)' : 'var(--accent-cyan)'} stopOpacity={0} />
                                </linearGradient>
                            </defs>
                            <Area type="monotone" dataKey="pulse" stroke={anomaly ? 'var(--accent-magenta)' : 'var(--accent-cyan)'} fillOpacity={1} fill="url(#colorPulse)" isAnimationActive={false} />
                        </AreaChart>
                    </ResponsiveContainer>
                    {anomaly && (
                        <div style={styles.alertPill} className="glow-magenta">
                            <AlertTriangle size={14} style={{ marginRight: '6px' }} />
                            COGNITIVE DRIFT DETECTED
                        </div>
                    )}
                </div>
            </div>

            <div style={styles.grid}>
                <div style={styles.leftCol}>
                    <div className="glass-panel" style={styles.panel}>
                        <div style={styles.panelHeader}>
                            Kinetic Grid: Input Dynamics
                            <div style={styles.legend}>
                                <span style={{ color: 'var(--accent-purple)' }}>■ Mouse Velocity</span>
                                <span style={{ color: 'var(--accent-cyan)' }}>● Keystroke Rhythm</span>
                            </div>
                        </div>

                        <div style={{ width: '100%', height: '220px' }}>
                            <ResponsiveContainer>
                                <ScatterChart margin={{ top: 10, right: 10, bottom: -10, left: -20 }}>
                                    <CartesianGrid stroke="var(--border-light)" strokeDasharray="3 3" />
                                    <XAxis type="number" dataKey="x" hide domain={[0, 100]} />
                                    <YAxis type="number" dataKey="y" stroke="var(--text-dim)" tick={{ fontSize: 10 }} domain={[10, 90]} />
                                    <Scatter name="Mouse" data={mouseDots} fill="var(--accent-magenta)" shape="square" />
                                    <Scatter name="Keyboard" data={keyboardDots} fill="var(--accent-cyan)" />
                                </ScatterChart>
                            </ResponsiveContainer>
                        </div>
                    </div>

                    <div className="glass-panel" style={{ ...styles.panel, flex: 1, marginTop: '1rem', minHeight: 0, overflow: 'hidden' }}>
                        <div style={styles.panelHeader}>Live Forensic Feed</div>
                        <div style={styles.logStream}>
                            {logs.map((log, index) => (
                                <div key={`${log}-${index}`} style={{
                                    color: log.includes('DRIFT') ? 'var(--accent-magenta)' : 'var(--text-dim)',
                                    marginBottom: '6px',
                                    fontWeight: log.includes('DRIFT') ? '700' : '400',
                                }}>
                                    {log}
                                </div>
                            ))}
                        </div>
                    </div>
                </div>

                <div style={styles.rightCol}>
                    <div className="glass-panel" style={{ ...styles.panel, flex: 1 }}>
                        <div style={styles.panelHeader}>Biometric Core: Cognitive Radar</div>
                        <div style={{ width: '100%', flex: 1, minHeight: 0 }}>
                            <ResponsiveContainer width="100%" height="100%">
                                <RadarChart cx="50%" cy="50%" outerRadius="72%" data={radarData}>
                                    <PolarGrid stroke="var(--border-light)" />
                                    <PolarAngleAxis dataKey="subject" tick={{ fill: 'var(--text-dim)', fontSize: 11 }} />
                                    <Radar name="Baseline" dataKey="base" stroke="#555" fill="#333" fillOpacity={0.8} />
                                    <Radar name="Live" dataKey="current" stroke="var(--accent-cyan)" strokeWidth={2} fill="transparent" />
                                </RadarChart>
                            </ResponsiveContainer>
                        </div>

                        <div style={styles.statusDisplay}>
                            Status:{' '}
                            <span style={{ color: currentOverallState === 'UNENROLLED' ? 'var(--text-dim)' : anomaly ? 'var(--accent-magenta)' : 'var(--accent-cyan)', fontWeight: 'bold' }}>
                                {currentOverallState === 'UNENROLLED' ? 'AWAITING CALIBRATION' : anomaly ? 'COMPROMISED' : 'SECURE'}
                            </span>
                        </div>
                    </div>
                </div>
            </div>

            {showEnrollment && (
                <EnrollmentTasks
                    sessionCount={trainingCount}
                    targetSessions={TARGET_TRAINING_SESSIONS}
                    onComplete={() => {
                        setShowEnrollment(false);
                        window.electronAPI.sendCommand(JSON.stringify({ command: 'STOP_TRAINING' }));
                    }}
                    onCancel={() => {
                        setShowEnrollment(false);
                        setTrainingCount(0);
                        window.electronAPI.sendCommand(JSON.stringify({ command: 'CANCEL_TRAINING' }));
                    }}
                />
            )}




            {showSettings && (
                <div style={styles.settingsOverlay} onClick={(e) => { if (e.target === e.currentTarget) setShowSettings(false); }}>
                    <div className="glass-panel" style={styles.settingsPanel}>

                        {/* Header */}
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px', flexShrink: 0 }}>
                            <h3 style={{ margin: 0, color: 'white', display: 'flex', alignItems: 'center', gap: 10 }}>
                                <Settings size={20} color="var(--accent-cyan)" />
                                System Settings
                            </h3>
                            <button onClick={() => setShowSettings(false)} style={{ background: 'transparent', border: 'none', color: 'var(--text-dim)', fontSize: '22px', cursor: 'pointer', lineHeight: 1 }}>×</button>
                        </div>

                        {/* Scrollable body */}
                        <div style={{ overflowY: 'auto', flex: 1, paddingRight: '4px' }}>

                            {/* ── Sensitivity ── */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '20px 0 12px', color: 'white' }}>
                                <Settings size={14} color="var(--accent-cyan)" />
                                <span style={{ fontWeight: 700, letterSpacing: '0.6px', fontSize: '0.78rem', textTransform: 'uppercase' }}>Sensitivity Tuning</span>
                            </div>
                            <p style={{ color: 'var(--text-dim)', fontSize: '12px', marginBottom: '14px', lineHeight: '1.6' }}>Per-channel threshold response. Higher = stricter.</p>
                            <SensitivitySlider label="Mouse Movement & Acceleration" value={sensitivity.mouse} onChange={(v) => handleSensitivityChange('mouse', v)} />
                            <SensitivitySlider label="Typing Rhythm & Key Dwell" value={sensitivity.typing} onChange={(v) => handleSensitivityChange('typing', v)} />
                            <SensitivitySlider label="Scroll Wheel Variance" value={sensitivity.scroll} onChange={(v) => handleSensitivityChange('scroll', v)} />
                            <SensitivitySlider label="Backspace Error Rate" value={sensitivity.backspace} onChange={(v) => handleSensitivityChange('backspace', v)} />

                            <div style={styles.settingsDivider} />

                            {/* ── Security ── */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: '14px', color: 'white' }}>
                                <Shield size={14} color="var(--accent-cyan)" />
                                <span style={{ fontWeight: 700, letterSpacing: '0.6px', fontSize: '0.78rem', textTransform: 'uppercase' }}>Security</span>
                            </div>
                            <label style={styles.settingRow}>
                                <span>System Lock on Anomaly</span>
                                <input type="checkbox" checked={lockEnabled} onChange={(e) => { const en = e.target.checked; setLockEnabled(en); if (en && currentOverallState === 'LOCK') setShowChallenge(true); window.electronAPI.sendCommand(JSON.stringify({ command: 'SET_LOCK_ENABLED', enabled: en })); }} />
                            </label>
                            <label style={styles.settingColumn}>
                                <span>Lock Threshold: {lockThreshold} / 8 metrics</span>
                                <input type="range" min={1} max={8} value={lockThreshold} onChange={(e) => { const v = parseInt(e.target.value, 10); setLockThreshold(v); window.electronAPI.sendCommand(JSON.stringify({ command: 'SET_LOCK_THRESHOLD', threshold: v })); }} style={{ width: '100%', cursor: 'pointer', accentColor: 'var(--accent-cyan)' }} />
                            </label>
                            <p style={{ color: 'var(--text-dim)', fontSize: '12px', lineHeight: '1.6', margin: '8px 0 14px' }}>Lock triggers when {lockThreshold}+ metrics vote anomalous simultaneously.</p>
                            <label style={styles.settingRow}>
                                <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                                    <span style={{ color: 'white', fontWeight: 600 }}>Cognitive Probe System</span>
                                    <span style={{ color: 'var(--text-dim)', fontSize: '11px' }}>Covert stimulus–response challenges every 30–90s</span>
                                </span>
                                <input type="checkbox" checked={probeEnabled} onChange={(e) => { const en = e.target.checked; setProbeEnabled(en); window.electronAPI.sendCommand(JSON.stringify({ command: 'SET_PROBE_ENABLED', enabled: en })); }} />
                            </label>

                            <div style={styles.settingsDivider} />

                            {/* ── Pause Lock ── */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: '14px', color: 'white' }}>
                                <span style={{ fontSize: '0.9rem' }}>⏸</span>
                                <span style={{ fontWeight: 700, letterSpacing: '0.6px', fontSize: '0.78rem', textTransform: 'uppercase' }}>Pause Lock</span>
                            </div>
                            {!lockPaused ? (
                                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                                    {[{label: '15 min', val: 15}, {label: '30 min', val: 30}, {label: '1 hour', val: 60}, {label: 'Until resumed', val: null}].map(({label, val}) => (
                                        <button key={label} className="btn-glow" style={{ flex: '1 1 auto', background: 'rgba(99,102,241,0.07)', borderColor: 'rgba(99,102,241,0.3)', color: '#a5b4fc', padding: '8px', fontSize: '0.78rem' }} onClick={() => { pauseLock(val); setShowSettings(false); }}>{label}</button>
                                    ))}
                                </div>
                            ) : (
                                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                                    <span style={{ fontFamily: 'var(--font-mono)', color: '#c7d2fe', fontSize: '1.1rem' }}>{pauseCountdown}</span>
                                    <button className="btn-glow" style={{ background: 'rgba(99,102,241,0.15)', borderColor: '#818cf8', color: '#c7d2fe', padding: '8px 16px', fontSize: '0.8rem' }} onClick={() => { resumeLock(); setShowSettings(false); }}>Resume Now</button>
                                </div>
                            )}

                            <div style={styles.settingsDivider} />

                            {/* ── ML Controls ── */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: '14px', color: 'white' }}>
                                <span style={{ fontSize: '0.9rem' }}>⚙</span>
                                <span style={{ fontWeight: 700, letterSpacing: '0.6px', fontSize: '0.78rem', textTransform: 'uppercase' }}>ML Controls</span>
                            </div>
                            <button className="btn-glow" style={{ width: '100%', backgroundColor: trainingMode ? 'rgba(0,255,255,0.1)' : 'rgba(255,0,255,0.1)', padding: '12px', fontWeight: 'bold', letterSpacing: '1px', marginBottom: '8px' }}
                                onClick={() => { if (!trainingMode) { setTrainingCount(0); window.electronAPI.sendCommand(JSON.stringify({ command: 'START_TRAINING' })); setShowEnrollment(true); } else { window.electronAPI.sendCommand(JSON.stringify({ command: 'STOP_TRAINING' })); } setShowSettings(false); }}>
                                {trainingMode ? 'STOP DATA INGESTION & COMPILE MODEL' : 'START GUIDED CALIBRATION SEQUENCE'}
                            </button>
                            {trainingMode && <div style={{ color: 'var(--text-dim)', fontSize: '13px', textAlign: 'center', marginBottom: '8px' }}>Sessions: <strong style={{ color: 'white' }}>{trainingCount}</strong> / {TARGET_TRAINING_SESSIONS}</div>}
                            <div style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
                                <button className="btn-glow" style={{ flex: 1, backgroundColor: 'rgba(255,255,255,0.04)', borderColor: 'rgba(255,255,255,0.15)', color: 'rgba(255,255,255,0.55)', padding: '9px', fontSize: '0.73rem' }}
                                    onClick={() => { window.electronAPI.sendCommand(JSON.stringify({ command: 'REPLAY_DESKTOP' })); setShowSettings(false); }}>
                                    LOAD RECENT TELEMETRY
                                </button>
                                <label className="btn-glow" style={{ flex: 1, backgroundColor: 'rgba(0,255,128,0.04)', borderColor: 'rgba(0,255,128,0.18)', color: 'rgba(0,255,128,0.7)', display: 'flex', justifyContent: 'center', alignItems: 'center', cursor: 'pointer', padding: '9px', fontSize: '0.73rem', textAlign: 'center', margin: 0 }}>
                                    UPLOAD CUSTOM JSON
                                    <input type="file" accept=".json" style={{ display: 'none' }} onChange={(e) => { const f = e.target.files[0]; if (f?.path) window.electronAPI.sendCommand(JSON.stringify({ command: 'IMPORT_TRAINING_DATA', path: f.path })); e.target.value = ''; }} />
                                </label>
                            </div>

                            <div style={styles.settingsDivider} />

                            {/* ── Session ── */}
                            <div style={{ display: 'flex', gap: 8 }}>
                                <button className="btn-glow" style={{ flex: 1, backgroundColor: 'rgba(251,191,36,0.07)', borderColor: 'rgba(251,191,36,0.3)', color: '#fde68a', padding: '10px', fontSize: '0.78rem' }}
                                    onClick={() => { window.electronAPI?.sendCommand(JSON.stringify({ command: 'TRIGGER_LOCK' })); setShowSettings(false); }}>
                                    <Lock size={13} style={{ marginRight: 6, verticalAlign: 'middle' }} />LOCK SCREEN
                                </button>
                                <button className="btn-glow" style={{ flex: 1, backgroundColor: 'rgba(239,68,68,0.08)', borderColor: 'rgba(239,68,68,0.3)', color: '#fca5a5', padding: '10px', fontSize: '0.78rem' }}
                                    onClick={() => { window.electronAPI?.sessionClear?.(); setShowSettings(false); onLogout(); }}>
                                    <X size={13} style={{ marginRight: 6, verticalAlign: 'middle' }} />SEVER LINK
                                </button>
                            </div>

                            <div style={styles.settingsDivider} />

                            {/* ── Danger ── */}
                            <button className="btn-glow" style={{ width: '100%', backgroundColor: 'rgba(255,0,0,0.04)', borderColor: 'rgba(255,0,0,0.2)', color: 'rgba(255,80,80,0.65)', padding: '8px', fontSize: '0.7rem', letterSpacing: '1px' }}
                                onClick={() => { if (window.confirm('Permanently delete all telemetry data and the trained model?')) { window.electronAPI.sendCommand(JSON.stringify({ command: 'CLEAR_TELEMETRY' })); setShowSettings(false); } }}>
                                ⚠ PURGE TELEMETRY DATA
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {showChallenge && (
                <UnlockChallenge
                    username={userId}
                    onPass={() => {
                        setShowChallenge(false);
                        setCurrentOverallState('AUTH_OK');
                        setAnomaly(false);
                    }}
                    onFail={() => {
                        setShowChallenge(false);
                    }}
                    onCancel={() => {
                        setShowChallenge(false);
                        window.electronAPI.sendCommand(JSON.stringify({ command: 'CANCEL_CHALLENGE' }));
                    }}
                />
            )}
        </div>
        </>
    );
};

const styles = {
    container: {
        padding: '1.5rem',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        background: 'radial-gradient(circle at top right, #11081f 0%, #050505 80%)',
    },
    nav: {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: '1rem',
    },
    navBrand: {
        fontSize: '1.2rem',
        fontWeight: '700',
    },
    pulseHeader: {
        width: '100%',
        position: 'relative',
        height: '240px',
        background: 'rgba(0,0,0,0.5)',
        border: '1px solid var(--border-light)',
        borderLeft: '4px solid var(--accent-magenta)',
        borderRadius: '4px',
        marginBottom: '1rem',
        overflow: 'hidden',
    },
    pulseLabel: {
        position: 'absolute',
        top: '8px',
        left: '12px',
        fontSize: '0.8rem',
        color: 'var(--text-dim)',
        textTransform: 'uppercase',
    },
    pulseTrack: {
        width: '100%',
        height: '100%',
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
    },
    alertPill: {
        position: 'absolute',
        top: '10px',
        right: '20px',
        background: 'rgba(255, 0, 255, 0.1)',
        border: '1px solid var(--accent-magenta)',
        color: 'var(--accent-magenta)',
        padding: '6px 12px',
        borderRadius: '20px',
        fontSize: '0.8rem',
        display: 'flex',
        alignItems: 'center',
    },
    grid: {
        flex: 1,
        display: 'grid',
        gridTemplateColumns: '1.2fr 1fr',
        gap: '1.5rem',
        minHeight: 0,
    },
    leftCol: {
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
    },
    rightCol: {
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
    },
    panel: {
        padding: '1.2rem',
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
    },
    panelHeader: {
        fontSize: '0.9rem',
        color: 'var(--text-dim)',
        marginBottom: '1rem',
        textTransform: 'uppercase',
        letterSpacing: '1px',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
    },
    legend: {
        fontSize: '0.75rem',
        display: 'flex',
        gap: '1rem',
    },
    logStream: {
        flex: 1,
        background: 'rgba(0,0,0,0.6)',
        padding: '1rem',
        borderRadius: '4px',
        overflowY: 'auto',
        fontSize: '0.85rem',
        minHeight: 0,
    },
    statusDisplay: {
        textAlign: 'center',
        marginTop: '1rem',
        fontSize: '0.9rem',
    },
    metricVoteGrid: {
        marginTop: '1rem',
        display: 'grid',
        gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
        gap: '10px',
    },
    metricVoteRow: {
        display: 'flex',
        alignItems: 'center',
        gap: '8px',
        color: 'var(--text-dim)',
        fontSize: '0.78rem',
    },
    metricVoteDot: {
        width: '8px',
        height: '8px',
        borderRadius: '50%',
        flexShrink: 0,
    },
    metricVoteLabel: {
        letterSpacing: '0.4px',
    },
    settingsOverlay: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        backgroundColor: 'rgba(0,0,0,0.85)',
        zIndex: 1000,
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        backdropFilter: 'blur(5px)',
    },
    settingsPanel: {
        width: '580px',
        maxHeight: '88vh',
        padding: '28px',
        border: '1px solid var(--accent-purple)',
        display: 'flex',
        flexDirection: 'column',
    },
    settingsDivider: {
        height: '1px',
        background: 'rgba(255,255,255,0.08)',
        margin: '22px 0 18px',
    },
    settingRow: {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        color: 'white',
        fontSize: '14px',
        marginBottom: '16px',
    },
    settingColumn: {
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        color: 'white',
        fontSize: '14px',
    },
    sessionBadge: {
        padding: '6px 10px',
        borderRadius: '4px',
        fontSize: '0.72rem',
        fontFamily: 'var(--font-mono)',
        color: 'var(--text-dim)',
        border: '1px solid var(--border-light)',
        background: 'rgba(255,255,255,0.03)',
        letterSpacing: '0.5px',
    },
    pausePicker: {
        position: 'absolute',
        top: 'calc(100% + 8px)',
        left: 0,
        background: '#0e0e1a',
        border: '1px solid rgba(129,140,248,0.35)',
        borderRadius: '8px',
        padding: '8px',
        zIndex: 2000,
        minWidth: '150px',
        boxShadow: '0 8px 32px rgba(0,0,0,0.6)',
    },
    pausePickerLabel: {
        color: 'rgba(165,180,252,0.6)',
        fontSize: '0.72rem',
        letterSpacing: '0.5px',
        textTransform: 'uppercase',
        padding: '4px 8px 8px',
    },
    pausePickerOption: {
        display: 'block',
        width: '100%',
        background: 'transparent',
        border: 'none',
        color: '#c7d2fe',
        padding: '8px 12px',
        textAlign: 'left',
        cursor: 'pointer',
        fontSize: '0.82rem',
        borderRadius: '4px',
        transition: 'background 0.15s',
    },

};

export default SentinelDashboard;

// Task 4B — ProbeIndicator is mounted as a sibling wrapper in App.jsx
// It is rendered inside the dashboard return via the fragment below;
// see also the <ProbeIndicator /> reference injected at bottom of the JSX tree.
