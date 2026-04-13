import { useEffect, useRef, useState } from 'react';
import { ScatterChart, Scatter, XAxis, YAxis, CartesianGrid, ResponsiveContainer, Radar, RadarChart, PolarGrid, PolarAngleAxis, AreaChart, Area } from 'recharts';
import { AlertTriangle, Lock, Settings, Shield, X } from 'lucide-react';
import EnrollmentTasks from './EnrollmentTasks';
import UnlockChallenge from './UnlockChallenge';

const METRIC_NAMES = ['SE', 'KDV', 'DFT', 'HHE', 'PAR', 'MJA', 'SWV', 'ECR'];
const TARGET_TRAINING_SESSIONS = 50;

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
    const [lockEnabled, setLockEnabled] = useState(false);
    const [lockThreshold, setLockThreshold] = useState(3);
    const [metricVotes, setMetricVotes] = useState({});
    const [showChallenge, setShowChallenge] = useState(false);
    const [lastSessionSeq, setLastSessionSeq] = useState(0);
    const [lastEventCounts, setLastEventCounts] = useState({ mouse: 0, key: 0 });
    const [probeEnabled, setProbeEnabled] = useState(false);
    const lockEnabledRef = useRef(lockEnabled);

    useEffect(() => {
        lockEnabledRef.current = lockEnabled;
    }, [lockEnabled]);

    const handleSensitivityChange = (key, value) => {
        const newValue = parseFloat(value);
        setSensitivity((previous) => {
            const next = { ...previous, [key]: newValue };
            window.electronAPI?.sendCommand(JSON.stringify({ command: 'SET_SENSITIVITY', config: next }));
            return next;
        });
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
            } = data;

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
            if (state === 'LOCK' && lockEnabledRef.current) {
                setShowChallenge(true);
            }

            const logMsg = state === 'TRAINING'
                ? 'Quality session sampled for enrollment.'
                : state === 'UNENROLLED'
                    ? 'Awaiting calibration.'
                    : heartbeat
                        ? `Heartbeat #${session_seq}: idle slice (mouse ${mouse_events}, key ${key_events})`
                        : `Telemetry #${session_seq}: Z ${z_score.toFixed(2)} | Votes ${vote_count}/${vote_active || 0} | events m${mouse_events}/k${key_events}`;
            setLogs((previous) => [`[${new Date().toLocaleTimeString()}] ${logMsg}`, ...previous].slice(0, 50));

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
            setLogs((previous) => [`[!] ${data.message}`, ...previous].slice(0, 50));
            if (data.message.includes('DETECTED')) {
                setAnomaly(true);
            }
        });

        const unsubscribeProbe = window.electronAPI.onProbeResult?.(
            (result) => setLogs((previous) =>
                [`[Probe] ARM=${result.ARM?.toFixed(2)} MRC=${result.MRC?.toFixed(2)} HRR=${result.HRR?.toFixed(2)} SOR=${result.SOR?.toFixed(2)}`, ...previous].slice(0, 50)
            )
        );

        return () => {
            unsubscribeTelemetry?.();
            unsubscribeAlert?.();
            unsubscribeProbe?.();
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
        <div style={styles.container}>
            <nav style={styles.nav}>
                <div style={styles.navBrand}>SENTRY <span style={{ color: 'var(--text-dim)', fontSize: '0.9rem', marginLeft: '8px' }}>Biometric Guard</span></div>

                <div style={{ display: 'flex', gap: '15px', alignItems: 'center' }}>
                    <div style={{ display: 'flex', gap: '15px' }}>
                        <button
                            className="btn-glow"
                            style={{ backgroundColor: 'transparent', borderColor: 'var(--border-light)', padding: '8px 15px', fontSize: '0.8rem' }}
                            onClick={() => setShowSettings((value) => !value)}
                        >
                            <Settings size={14} style={{ marginRight: '8px', verticalAlign: 'middle' }} />
                            SENSITIVITY TUNING
                        </button>
                        <button
                            className="btn-glow"
                            title="Trigger fullscreen lock (same as anomaly lock)"
                            style={{ backgroundColor: 'rgba(251, 191, 36, 0.08)', borderColor: 'rgba(251, 191, 36, 0.35)', color: '#fde68a', padding: '8px 15px', fontSize: '0.8rem' }}
                            onClick={() => window.electronAPI?.sendCommand(JSON.stringify({ command: 'TRIGGER_LOCK' }))}
                        >
                            <Lock size={14} style={{ marginRight: '8px', verticalAlign: 'middle' }} />
                            LOCK SCREEN
                        </button>
                        <button
                            className="btn-glow"
                            style={{ backgroundColor: 'rgba(255, 0, 0, 0.1)', borderColor: 'rgba(255, 0, 0, 0.3)', color: 'white', padding: '8px 15px', fontSize: '0.8rem' }}
                            onClick={onLogout}
                        >
                            <X size={14} style={{ marginRight: '8px', verticalAlign: 'middle' }} />
                            SEVER LINK
                        </button>
                    </div>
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
                    <div className="glass-panel" style={styles.panel}>
                        <div style={styles.panelHeader}>Biometric Core: Cognitive Radar</div>
                        <div style={{ width: '100%', height: '220px' }}>
                            <ResponsiveContainer>
                                <RadarChart cx="50%" cy="50%" outerRadius="70%" data={radarData}>
                                    <PolarGrid stroke="var(--border-light)" />
                                    <PolarAngleAxis dataKey="subject" tick={{ fill: 'var(--text-dim)', fontSize: 10 }} />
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

                        <div style={styles.metricVoteGrid}>
                            {METRIC_NAMES.map((name) => {
                                const dotColor = metricVotes[name] === undefined ? '#555' : metricVotes[name] ? '#ef4444' : '#22c55e';
                                return (
                                    <div key={name} style={styles.metricVoteRow}>
                                        <span style={{ ...styles.metricVoteDot, background: dotColor }} />
                                        <span style={styles.metricVoteLabel}>{name}</span>
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    <div className="glass-panel" style={{ ...styles.panel, marginTop: '1rem', flexShrink: 0 }}>
                        <div style={styles.panelHeader}>ML Control Hub</div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', flex: 1, justifyContent: 'center' }}>
                            <button
                                className="btn-glow"
                                style={{
                                    backgroundColor: trainingMode ? 'rgba(0,255,255,0.1)' : 'rgba(255,0,255,0.1)',
                                    padding: '14px',
                                    fontWeight: 'bold',
                                    letterSpacing: '1px',
                                }}
                                onClick={() => {
                                    if (!trainingMode) {
                                        setTrainingCount(0);
                                        window.electronAPI.sendCommand(JSON.stringify({ command: 'START_TRAINING' }));
                                        setShowEnrollment(true);
                                    } else {
                                        window.electronAPI.sendCommand(JSON.stringify({ command: 'STOP_TRAINING' }));
                                    }
                                }}
                            >
                                {trainingMode ? 'STOP DATA INGESTION & COMPILE MODEL' : 'START GUIDED CALIBRATION SEQUENCE'}
                            </button>

                            {trainingMode && (
                                <div style={{ color: trainingReady ? 'var(--accent-cyan)' : 'var(--text-dim)', fontSize: '14px', textAlign: 'center' }}>
                                    Quality Sessions Collected: <span style={{ fontWeight: 'bold', color: 'white' }}>{trainingCount}</span> / {TARGET_TRAINING_SESSIONS}
                                </div>
                            )}

                            <div style={{ display: 'flex', gap: '10px' }}>
                                <button
                                    className="btn-glow"
                                    style={{
                                        flex: 1,
                                        backgroundColor: 'rgba(255, 255, 255, 0.05)',
                                        borderColor: 'rgba(255, 255, 255, 0.2)',
                                        color: 'rgba(255, 255, 255, 0.6)',
                                        padding: '10px',
                                        fontSize: '0.75rem',
                                    }}
                                    onClick={() => window.electronAPI.sendCommand(JSON.stringify({ command: 'REPLAY_DESKTOP' }))}
                                >
                                    LOAD RECENT TELEMETRY
                                </button>

                                <label
                                    className="btn-glow"
                                    style={{
                                        flex: 1,
                                        backgroundColor: 'rgba(0, 255, 128, 0.05)',
                                        borderColor: 'rgba(0, 255, 128, 0.2)',
                                        color: 'rgba(0, 255, 128, 0.8)',
                                        display: 'flex',
                                        justifyContent: 'center',
                                        alignItems: 'center',
                                        cursor: 'pointer',
                                        padding: '10px',
                                        fontSize: '0.75rem',
                                        textAlign: 'center',
                                        margin: 0,
                                    }}
                                >
                                    UPLOAD CUSTOM JSON
                                    <input
                                        type="file"
                                        accept=".json"
                                        style={{ display: 'none' }}
                                        onChange={(event) => {
                                            const file = event.target.files[0];
                                            if (file?.path) {
                                                window.electronAPI.sendCommand(JSON.stringify({ command: 'IMPORT_TRAINING_DATA', path: file.path }));
                                            }
                                            event.target.value = '';
                                        }}
                                    />
                                </label>
                            </div>

                            <button
                                className="btn-glow"
                                style={{
                                    backgroundColor: 'rgba(255, 0, 0, 0.05)',
                                    borderColor: 'rgba(255, 0, 0, 0.25)',
                                    color: 'rgba(255, 80, 80, 0.7)',
                                    padding: '8px',
                                    fontSize: '0.7rem',
                                    letterSpacing: '1px',
                                }}
                                onClick={() => {
                                    if (window.confirm('This will permanently delete all telemetry data and the trained model for this user. Continue?')) {
                                        window.electronAPI.sendCommand(JSON.stringify({ command: 'CLEAR_TELEMETRY' }));
                                    }
                                }}
                            >
                                ⚠ PURGE TELEMETRY DATA
                            </button>

                            <div style={styles.securityInlinePanel}>
                                <div style={styles.securityInlineTitle}>Security Settings</div>
                                <label style={styles.settingRow}>
                                    <span>System Lock on Anomaly</span>
                                    <input
                                        type="checkbox"
                                        checked={lockEnabled}
                                        onChange={(event) => {
                                            const enabled = event.target.checked;
                                            setLockEnabled(enabled);
                                            if (enabled && currentOverallState === 'LOCK') {
                                                setShowChallenge(true);
                                            }
                                            window.electronAPI.sendCommand(JSON.stringify({ command: 'SET_LOCK_ENABLED', enabled }));
                                        }}
                                    />
                                </label>
                                <label style={styles.settingColumn}>
                                    <span>Lock Threshold: {lockThreshold} / 8 metrics</span>
                                    <input
                                        type="range"
                                        min={1}
                                        max={8}
                                        value={lockThreshold}
                                        onChange={(event) => {
                                            const value = parseInt(event.target.value, 10);
                                            setLockThreshold(value);
                                            window.electronAPI.sendCommand(JSON.stringify({ command: 'SET_LOCK_THRESHOLD', threshold: value }));
                                        }}
                                        style={{ width: '100%', cursor: 'pointer', accentColor: 'var(--accent-cyan)' }}
                                    />
                                </label>
                                <p style={{ color: 'var(--text-dim)', fontSize: '12px', lineHeight: '1.5', margin: 0 }}>
                                    Lock triggers when {lockThreshold} or more active cognitive metrics vote anomalous.
                                </p>
                                <label style={styles.settingRow}>
                                    <span>Cognitive Probe System</span>
                                    <input
                                        type="checkbox"
                                        checked={probeEnabled}
                                        onChange={(event) => {
                                            const enabled = event.target.checked;
                                            setProbeEnabled(enabled);
                                            window.electronAPI.sendCommand(JSON.stringify({ command: 'SET_PROBE_ENABLED', enabled }));
                                        }}
                                    />
                                </label>
                                {currentOverallState === 'LOCK' && lockEnabled && !showChallenge && (
                                    <button
                                        className="btn-glow"
                                        style={{
                                            marginTop: '8px',
                                            backgroundColor: 'rgba(239, 68, 68, 0.12)',
                                            borderColor: 'rgba(239, 68, 68, 0.45)',
                                            color: '#fca5a5',
                                            padding: '10px',
                                            fontSize: '0.75rem',
                                            letterSpacing: '0.8px',
                                        }}
                                        onClick={() => setShowChallenge(true)}
                                    >
                                        OPEN UNLOCK CHALLENGE
                                    </button>
                                )}
                            </div>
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
                <div style={styles.settingsOverlay}>
                    <div className="glass-panel" style={styles.settingsPanel}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
                            <h3 style={{ margin: 0, color: 'white', display: 'flex', alignItems: 'center' }}>
                                <Settings size={20} style={{ marginRight: '10px', color: 'var(--accent-cyan)' }} />
                                Active Monitoring Sensitivities
                            </h3>
                            <button onClick={() => setShowSettings(false)} style={{ background: 'transparent', border: 'none', color: 'white', fontSize: '24px', cursor: 'pointer' }}>×</button>
                        </div>

                        <p style={{ color: 'var(--text-dim)', fontSize: '13px', marginBottom: '25px', lineHeight: '1.6' }}>
                            These sliders dynamically alter the model threshold response for each biometric channel. Higher values make the system stricter. Lower values make it more forgiving.
                        </p>

                        <SensitivitySlider label="Mouse Movement & Acceleration" value={sensitivity.mouse} onChange={(value) => handleSensitivityChange('mouse', value)} />
                        <SensitivitySlider label="Typing Rhythm & Key Dwell" value={sensitivity.typing} onChange={(value) => handleSensitivityChange('typing', value)} />
                        <SensitivitySlider label="Scroll Wheel Variance" value={sensitivity.scroll} onChange={(value) => handleSensitivityChange('scroll', value)} />
                        <SensitivitySlider label="Backspace Error Rate" value={sensitivity.backspace} onChange={(value) => handleSensitivityChange('backspace', value)} />

                        <div style={styles.settingsDivider} />
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '16px', color: 'white' }}>
                            <Shield size={18} color="var(--accent-cyan)" />
                            <span style={{ fontWeight: 700, letterSpacing: '0.6px' }}>Security Settings</span>
                        </div>

                        <label style={styles.settingRow}>
                            <span>System Lock on Anomaly</span>
                            <input
                                type="checkbox"
                                checked={lockEnabled}
                                onChange={(event) => {
                                    const enabled = event.target.checked;
                                    setLockEnabled(enabled);
                                    if (enabled && currentOverallState === 'LOCK') {
                                        setShowChallenge(true);
                                    }
                                    window.electronAPI.sendCommand(JSON.stringify({ command: 'SET_LOCK_ENABLED', enabled }));
                                }}
                            />
                        </label>

                        <label style={styles.settingColumn}>
                            <span>Lock Threshold: {lockThreshold} / 8 metrics</span>
                            <input
                                type="range"
                                min={1}
                                max={8}
                                value={lockThreshold}
                                onChange={(event) => {
                                    const value = parseInt(event.target.value, 10);
                                    setLockThreshold(value);
                                    window.electronAPI.sendCommand(JSON.stringify({ command: 'SET_LOCK_THRESHOLD', threshold: value }));
                                }}
                                style={{ width: '100%', cursor: 'pointer', accentColor: 'var(--accent-cyan)' }}
                            />
                        </label>
                        <p style={{ color: 'var(--text-dim)', fontSize: '13px', lineHeight: '1.6', marginTop: '10px' }}>
                            Lock triggers when {lockThreshold} or more cognitive metrics flag anomalies simultaneously.
                        </p>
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
        width: '500px',
        padding: '30px',
        border: '1px solid var(--accent-purple)',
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
    securityInlinePanel: {
        marginTop: '8px',
        padding: '12px',
        borderRadius: '8px',
        border: '1px solid rgba(255,255,255,0.12)',
        background: 'rgba(255,255,255,0.03)',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
    },
    securityInlineTitle: {
        color: 'white',
        fontWeight: 700,
        fontSize: '0.84rem',
        letterSpacing: '0.7px',
        textTransform: 'uppercase',
    },
};

export default SentinelDashboard;
