import { useState, useEffect, useRef, useCallback } from 'react';

// ─────────────────────────────────────────────────────────────────────────────
//  Helpers
// ─────────────────────────────────────────────────────────────────────────────

function generateTargetPositions(count, screenW, screenH, minDist = 200, padding = 90) {
    const positions = [];
    let attempts = 0;
    while (positions.length < count && attempts < 1000) {
        attempts++;
        const x = padding + Math.random() * (screenW - padding * 2);
        const y = padding + Math.random() * (screenH - padding * 2);
        const tooClose = positions.some(p => Math.hypot(p.x - x, p.y - y) < minDist);
        if (!tooClose) positions.push({ x, y });
    }
    return positions;
}

// Reaction tap positions — 3 taps, each displayed one at a time, timeout = 4s per tap
const REACTION_TAPS = 3;
const REACTION_TIMEOUT_MS = 4000;

// ─────────────────────────────────────────────────────────────────────────────
//  Main component
// ─────────────────────────────────────────────────────────────────────────────

export default function LockScreen() {
    const [stage, setStage] = useState('LOCKED');
    // MOUSE_TASK state
    const [targetIndex, setTargetIndex] = useState(0);
    const [targets, setTargets] = useState([]);
    // REACTION_TASK state
    const [reactionTargets, setReactionTargets] = useState([]);
    const [reactionIndex, setReactionIndex] = useState(0);
    const [reactionTimeLeft, setReactionTimeLeft] = useState(REACTION_TIMEOUT_MS);
    const [reactionFailedFlag, setReactionFailedFlag] = useState(false); // flag only — does NOT skip remaining taps
    // Shared
    const [failResult, setFailResult] = useState(null);
    const [countdown, setCountdown] = useState(5);

    const screenW = window.screen.width;
    const screenH = window.screen.height;
    const reactionTimerRef = useRef(null);

    // ── Reset when Electron signals ──────────────────────────────────────────
    useEffect(() => {
        if (!window.electronAPI?.onResetChallenge) return;
        const unsub = window.electronAPI.onResetChallenge(() => {
            setStage('LOCKED');
            setTargetIndex(0);
            setReactionIndex(0);
            setReactionFailedFlag(false);
        });
        return () => unsub?.();
    }, []);

    // ── Challenge result from Python ─────────────────────────────────────────
    useEffect(() => {
        if (!window.electronAPI?.onChallengeResult) return;
        const unsub = window.electronAPI.onChallengeResult((result) => {
            if (result.passed) {
                window.electronAPI.triggerUnlockSuccess?.();
            } else {
                setFailResult(result);
                setStage('FAILED');
                setCountdown(5);
            }
        });
        return () => unsub?.();
    }, []);

    // ── Reaction task per-tap countdown ─────────────────────────────────────
    useEffect(() => {
        if (stage !== 'REACTION_TASK') return;
        setReactionTimeLeft(REACTION_TIMEOUT_MS);
        reactionTimerRef.current = setInterval(() => {
            setReactionTimeLeft(t => {
                if (t <= 50) {
                    // Timed out — mark as failed but advance to next tap (do NOT score yet)
                    clearInterval(reactionTimerRef.current);
                    setReactionFailedFlag(true);
                    advanceReaction(true); // timeout = true
                    return REACTION_TIMEOUT_MS;
                }
                return t - 50;
            });
        }, 50);
        return () => clearInterval(reactionTimerRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [stage, reactionIndex]);

    // ── FAILED countdown — auto-reset to LOCKED ──────────────────────────────
    useEffect(() => {
        if (stage !== 'FAILED') return;
        const t = setInterval(() => {
            setCountdown(c => {
                if (c <= 1) {
                    window.electronAPI?.sendCommand(JSON.stringify({ command: 'CANCEL_CHALLENGE' }));
                    window.electronAPI?.triggerUnlockFailed?.();
                    setStage('LOCKED');
                    setTargetIndex(0);
                    setReactionIndex(0);
                    setReactionFailedFlag(false);
                    setFailResult(null);
                    return 5;
                }
                return c - 1;
            });
        }, 1000);
        return () => clearInterval(t);
    }, [stage]);

    // ── Begin challenge ──────────────────────────────────────────────────────
    const beginVerification = useCallback(() => {
        const mousePos = generateTargetPositions(6, screenW, screenH);
        const reactionPos = generateTargetPositions(REACTION_TAPS, screenW, screenH, 250);
        setTargets(mousePos);
        setTargetIndex(0);
        setReactionTargets(reactionPos);
        setReactionIndex(0);
        setReactionFailedFlag(false);
        window.electronAPI?.sendCommand(JSON.stringify({ command: 'START_CHALLENGE' }));
        setStage('MOUSE_TASK');
    }, [screenW, screenH]);

    // ── MOUSE_TASK: click advances target, last click → REACTION_TASK ────────
    const handleTargetClick = useCallback(() => {
        setTargetIndex(i => {
            const next = i + 1;
            if (next >= 6) {
                setTimeout(() => setStage('REACTION_TASK'), 300);
            }
            return next;
        });
    }, []);

    // ── REACTION_TASK: advance tap (timeout or click) ─────────────────────────
    // Called with timedOut=true when the timer expires, timedOut=false on click
    const advanceReaction = useCallback((timedOut = false) => {
        clearInterval(reactionTimerRef.current);
        if (timedOut) {
            setReactionFailedFlag(true); // record miss, but keep going
        }
        setReactionIndex(ri => {
            const next = ri + 1;
            if (next >= REACTION_TAPS) {
                // All taps done — fire scoring regardless of misses
                setTimeout(() => {
                    setStage('SCORING');
                    window.electronAPI?.sendCommand(JSON.stringify({ command: 'SCORE_CHALLENGE' }));
                }, 200);
            }
            return next;
        });
    }, []);

    const handleReactionClick = useCallback(() => {
        advanceReaction(false);
    }, [advanceReaction]);

    // ─────────────────────────────────────────────────────────────────────────
    //  Render
    // ─────────────────────────────────────────────────────────────────────────

    if (stage === 'LOCKED') return (
        <div style={styles.root}>
            <div style={styles.noise} />
            <div style={styles.center}>
                <LockIcon />
                <h1 style={styles.heading}>Session Locked</h1>
                <p style={styles.sub}>
                    An anomaly was detected in your cognitive signature.<br />
                    Complete the verification tasks to restore access.
                </p>
                <button style={styles.btn} onClick={beginVerification}>
                    Begin Verification
                </button>
            </div>
        </div>
    );

    if (stage === 'MOUSE_TASK') return (
        <div style={styles.root}>
            <div style={styles.noise} />
            <div style={styles.hud}>
                <span style={styles.hudLabel}>Task 1 of 2 — Click all targets</span>
                <span style={styles.hudCount}>{Math.min(targetIndex + 1, 6)} / 6</span>
            </div>
            {targets[targetIndex] && targetIndex < 6 && (
                <Target
                    key={targetIndex}
                    x={targets[targetIndex].x}
                    y={targets[targetIndex].y}
                    onClick={handleTargetClick}
                />
            )}
        </div>
    );

    if (stage === 'REACTION_TASK') {
        const tap = reactionTargets[reactionIndex];
        const timerPct = (reactionTimeLeft / REACTION_TIMEOUT_MS) * 100;
        return (
            <div style={styles.root}>
                <div style={styles.noise} />
                <div style={styles.hud}>
                    <span style={styles.hudLabel}>Task 2 of 2 — React &amp; tap</span>
                    <span style={styles.hudCount}>{Math.min(reactionIndex + 1, REACTION_TAPS)} / {REACTION_TAPS}</span>
                </div>

                {/* Timer bar */}
                <div style={styles.timerBarTrack}>
                    <div style={{
                        ...styles.timerBarFill,
                        width: `${timerPct}%`,
                        background: timerPct > 50 ? '#22c55e' : timerPct > 20 ? '#f59e0b' : '#ef4444',
                    }} />
                </div>

                <div style={styles.reactionHint}>
                    <span style={{ color: '#64748b', fontSize: 13, letterSpacing: '0.08em', textTransform: 'uppercase' }}>
                        Click the target as quickly as you can
                    </span>
                </div>

                {tap && reactionIndex < REACTION_TAPS && (
                    <ReactionTarget
                        key={`r-${reactionIndex}`}
                        x={tap.x}
                        y={tap.y}
                        onClick={handleReactionClick}
                    />
                )}
            </div>
        );
    }

    if (stage === 'SCORING') return (
        <div style={styles.root}>
            <div style={styles.noise} />
            <div style={styles.center}>
                <Spinner />
                <p style={styles.sub}>Analyzing biometric signature...</p>
            </div>
        </div>
    );

    if (stage === 'FAILED') return (
        <div style={styles.root}>
            <div style={styles.noise} />
            <div style={styles.center}>
                <FailIcon />
                <h1 style={{ ...styles.heading, color: '#ef4444' }}>Verification Failed</h1>
                <p style={styles.sub}>
                    {reactionFailedFlag ? 'Reaction pattern did not match your baseline.' : 'Identity could not be confirmed.'}
                </p>
                {failResult && (
                    <p style={styles.voteDetail}>
                        {failResult.vote_count} of {failResult.vote_active ?? failResult.threshold} active metrics flagged anomalies
                        &nbsp;(threshold: {failResult.threshold})
                    </p>
                )}
                <p style={styles.countdownText}>Retrying in {countdown}...</p>
            </div>
        </div>
    );

    return null;
}

// ─────────────────────────────────────────────────────────────────────────────
//  Sub-components
// ─────────────────────────────────────────────────────────────────────────────

function Target({ x, y, onClick }) {
    return (
        <div
            onClick={onClick}
            style={{
                position: 'fixed',
                left: x - 26,
                top: y - 26,
                width: 52,
                height: 52,
                borderRadius: '50%',
                background: 'rgba(34,197,94,0.15)',
                border: '2px solid #22c55e',
                cursor: 'crosshair',
                animation: 'pulse 1.2s ease-in-out infinite',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
            }}
        >
            <div style={{ width: 12, height: 12, borderRadius: '50%', background: '#22c55e' }} />
        </div>
    );
}

// Reaction target — larger, more urgent visual than the mouse task target
function ReactionTarget({ x, y, onClick }) {
    return (
        <div
            onClick={onClick}
            style={{
                position: 'fixed',
                left: x - 34,
                top: y - 34,
                width: 68,
                height: 68,
                borderRadius: '50%',
                background: 'rgba(251,191,36,0.12)',
                border: '2.5px solid #fbbf24',
                boxShadow: '0 0 20px rgba(251,191,36,0.35)',
                cursor: 'crosshair',
                animation: 'reactionPulse 0.7s ease-in-out infinite',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
            }}
        >
            <div style={{ width: 16, height: 16, borderRadius: '50%', background: '#fbbf24' }} />
        </div>
    );
}

function LockIcon() {
    return (
        <svg width="64" height="64" viewBox="0 0 64 64" fill="none" style={{ marginBottom: 24 }}>
            <rect x="12" y="28" width="40" height="28" rx="6" fill="none" stroke="#e2e8f0" strokeWidth="2.5" />
            <path d="M20 28V20a12 12 0 0124 0v8" fill="none" stroke="#e2e8f0" strokeWidth="2.5" strokeLinecap="round" />
            <circle cx="32" cy="42" r="4" fill="#e2e8f0" />
            <line x1="32" y1="46" x2="32" y2="51" stroke="#e2e8f0" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
    );
}

function FailIcon() {
    return (
        <svg width="64" height="64" viewBox="0 0 64 64" fill="none" style={{ marginBottom: 24 }}>
            <circle cx="32" cy="32" r="28" stroke="#ef4444" strokeWidth="2.5" />
            <line x1="20" y1="20" x2="44" y2="44" stroke="#ef4444" strokeWidth="2.5" strokeLinecap="round" />
            <line x1="44" y1="20" x2="20" y2="44" stroke="#ef4444" strokeWidth="2.5" strokeLinecap="round" />
        </svg>
    );
}

function Spinner() {
    return (
        <div style={{
            width: 48, height: 48,
            border: '3px solid rgba(255,255,255,0.1)',
            borderTop: '3px solid #e2e8f0',
            borderRadius: '50%',
            animation: 'spin 0.9s linear infinite',
            marginBottom: 24,
        }} />
    );
}

// ─────────────────────────────────────────────────────────────────────────────
//  Styles
// ─────────────────────────────────────────────────────────────────────────────

const styles = {
    root: {
        position: 'fixed', inset: 0,
        background: '#0a0a0f',
        color: '#e2e8f0',
        fontFamily: '"Segoe UI", system-ui, sans-serif',
        userSelect: 'none',
        overflow: 'hidden',
    },
    noise: {
        position: 'fixed', inset: 0,
        backgroundImage: 'url("data:image/svg+xml,%3Csvg viewBox=\'0 0 256 256\' xmlns=\'http://www.w3.org/2000/svg\'%3E%3Cfilter id=\'n\'%3E%3CfeTurbulence type=\'fractalNoise\' baseFrequency=\'0.9\' numOctaves=\'4\' stitchTiles=\'stitch\'/%3E%3C/filter%3E%3Crect width=\'100%25\' height=\'100%25\' filter=\'url(%23n)\' opacity=\'0.04\'/%3E%3C/svg%3E")',
        pointerEvents: 'none',
        opacity: 0.4,
    },
    center: {
        position: 'fixed', inset: 0,
        display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center',
        textAlign: 'center', padding: '0 48px',
    },
    heading: {
        fontSize: 36, fontWeight: 300,
        letterSpacing: '0.04em', margin: '0 0 16px',
        color: '#e2e8f0',
    },
    sub: {
        fontSize: 16, color: '#94a3b8',
        lineHeight: 1.7, margin: '0 0 40px',
        maxWidth: 480,
    },
    btn: {
        padding: '14px 48px',
        background: 'transparent',
        border: '1px solid rgba(226,232,240,0.3)',
        borderRadius: 6,
        color: '#e2e8f0',
        fontSize: 15,
        letterSpacing: '0.06em',
        cursor: 'pointer',
        transition: 'all 0.2s',
    },
    hud: {
        position: 'fixed', top: 32, left: 0, right: 0,
        display: 'flex', justifyContent: 'space-between',
        padding: '0 48px',
        color: '#64748b', fontSize: 13,
        letterSpacing: '0.08em',
        textTransform: 'uppercase',
    },
    hudLabel: { color: '#64748b' },
    hudCount: { color: '#22c55e', fontWeight: 500 },
    hudTimer: { color: '#f59e0b', fontWeight: 500, fontSize: 15 },
    timerBarTrack: {
        position: 'fixed',
        top: 64,
        left: 48,
        right: 48,
        height: 3,
        background: 'rgba(255,255,255,0.08)',
        borderRadius: 2,
        overflow: 'hidden',
    },
    timerBarFill: {
        height: '100%',
        borderRadius: 2,
        transition: 'width 0.05s linear, background 0.3s ease',
    },
    reactionHint: {
        position: 'fixed',
        bottom: 40,
        left: 0,
        right: 0,
        display: 'flex',
        justifyContent: 'center',
    },
    voteDetail: { color: '#64748b', fontSize: 13, margin: '8px 0 0' },
    countdownText: { color: '#475569', fontSize: 14, marginTop: 32 },
};
