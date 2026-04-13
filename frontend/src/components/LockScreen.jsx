import { useState, useEffect, useRef, useCallback } from 'react';

const PUZZLE_CORPUS = [
    { q: "14 + 27 \u2212 8 = ?",  answer: 33, distractors: [31, 35, 29] },
    { q: "6 \u00d7 4 + 11 = ?",   answer: 35, distractors: [33, 37, 31] },
    { q: "52 \u2212 17 + 9 = ?",  answer: 44, distractors: [42, 46, 38] },
    { q: "8 \u00d7 7 \u2212 19 = ?",   answer: 37, distractors: [35, 39, 33] },
    { q: "33 + 45 \u2212 16 = ?", answer: 62, distractors: [60, 64, 58] },
    { q: "9 \u00d7 6 \u2212 23 = ?",   answer: 31, distractors: [29, 33, 27] },
    { q: "71 \u2212 28 + 14 = ?", answer: 57, distractors: [55, 59, 53] },
    { q: "7 \u00d7 8 + 6 = ?",    answer: 62, distractors: [60, 64, 58] },
    { q: "45 + 38 \u2212 21 = ?", answer: 62, distractors: [60, 64, 56] },
    { q: "12 \u00d7 4 \u2212 17 = ?",  answer: 31, distractors: [29, 33, 27] },
    { q: "84 \u2212 36 + 19 = ?", answer: 67, distractors: [65, 69, 63] },
    { q: "11 \u00d7 5 \u2212 14 = ?",  answer: 41, distractors: [39, 43, 37] },
];

function pickQuestions(n = 3) {
    const shuffled = [...PUZZLE_CORPUS].sort(() => Math.random() - 0.5);
    return shuffled.slice(0, n).map(q => ({
        ...q,
        options: [...q.distractors, q.answer].sort(() => Math.random() - 0.5)
    }));
}

function generateTargetPositions(count, screenW, screenH, minDist = 200, padding = 80) {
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

export default function LockScreen() {
    const [stage, setStage] = useState('LOCKED');
    const [targetIndex, setTargetIndex] = useState(0);
    const [targets, setTargets] = useState([]);
    const [questions, setQuestions] = useState([]);
    const [questionIndex, setQuestionIndex] = useState(0);
    const [questionTimer, setQuestionTimer] = useState(12);
    const [failResult, setFailResult] = useState(null);
    const [countdown, setCountdown] = useState(5);
    const [wrongAnswer, setWrongAnswer] = useState(false);
    const screenW = window.screen.width;
    const screenH = window.screen.height;
    const timerRef = useRef(null);

    // Reset challenge when Electron signals
    useEffect(() => {
        if (!window.electronAPI?.onResetChallenge) return;
        const unsub = window.electronAPI.onResetChallenge(() => {
            setStage('LOCKED');
            setTargetIndex(0);
        });
        return () => unsub?.();
    }, []);

    // Challenge result handler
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

    // Per-question countdown timer
    useEffect(() => {
        if (stage !== 'PUZZLE_TASK') return;
        setQuestionTimer(12);
        timerRef.current = setInterval(() => {
            setQuestionTimer(t => {
                if (t <= 1) { advanceQuestion(); return 12; }
                return t - 1;
            });
        }, 1000);
        return () => clearInterval(timerRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [stage, questionIndex]);

    // Failed countdown — auto-reset to LOCKED
    useEffect(() => {
        if (stage !== 'FAILED') return;
        const t = setInterval(() => {
            setCountdown(c => {
                if (c <= 1) {
                    window.electronAPI?.sendCommand(JSON.stringify({ command: 'CANCEL_CHALLENGE' }));
                    window.electronAPI?.triggerUnlockFailed?.();
                    setStage('LOCKED');
                    setTargetIndex(0);
                    setFailResult(null);
                    setWrongAnswer(false);
                    return 5;
                }
                return c - 1;
            });
        }, 1000);
        return () => clearInterval(t);
    }, [stage]);

    const beginVerification = useCallback(() => {
        const pos = generateTargetPositions(6, screenW, screenH);
        setTargets(pos);
        setTargetIndex(0);
        setQuestions(pickQuestions(3));
        setQuestionIndex(0);
        window.electronAPI?.sendCommand(JSON.stringify({ command: 'START_CHALLENGE' }));
        setStage('MOUSE_TASK');
    }, [screenW, screenH]);

    const handleTargetClick = useCallback(() => {
        setTargetIndex(i => {
            const next = i + 1;
            if (next >= 6) {
                setTimeout(() => setStage('PUZZLE_TASK'), 400);
            }
            return next;
        });
    }, []);

    const advanceQuestion = useCallback((selectedAnswer) => {
        clearInterval(timerRef.current);
        const currentQ = questions[questionIndex];
        // If a specific answer was provided, check correctness
        if (selectedAnswer !== undefined && selectedAnswer !== null && currentQ && selectedAnswer !== currentQ.answer) {
            // Wrong answer — go straight to scoring (will count as failed session)
            setWrongAnswer(true);
            setStage('SCORING');
            window.electronAPI?.sendCommand(JSON.stringify({ command: 'SCORE_CHALLENGE' }));
            return;
        }
        setQuestionIndex(qi => {
            if (qi >= 2) {
                setStage('SCORING');
                window.electronAPI?.sendCommand(JSON.stringify({ command: 'SCORE_CHALLENGE' }));
                return qi;
            }
            return qi + 1;
        });
    }, [questions, questionIndex]);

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
                <span style={styles.hudCount}>{targetIndex + 1} / 6</span>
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

    if (stage === 'PUZZLE_TASK') {
        const q = questions[questionIndex];
        return (
            <div style={styles.root}>
                <div style={styles.noise} />
                <div style={styles.hud}>
                    <span style={styles.hudLabel}>Task 2 of 2 — Answer the questions</span>
                    <span style={styles.hudTimer}>{questionTimer}s</span>
                </div>
                <div style={styles.center}>
                    <p style={styles.qProgress}>Question {questionIndex + 1} of 3</p>
                    <h2 style={styles.question}>{q?.q}</h2>
                    <div style={styles.options}>
                        {q?.options.map((opt, i) => (
                            <button
                                key={i}
                                style={styles.optionBtn}
                                onClick={() => advanceQuestion(opt)}
                            >
                                {opt}
                            </button>
                        ))}
                    </div>
                </div>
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
                    {wrongAnswer ? 'Incorrect answer detected.' : 'Identity could not be confirmed.'}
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

// --- Sub-components ---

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
            <div style={{
                width: 12,
                height: 12,
                borderRadius: '50%',
                background: '#22c55e',
            }} />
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

// --- Styles ---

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
    qProgress: { color: '#64748b', fontSize: 13, letterSpacing: '0.08em', textTransform: 'uppercase', margin: '0 0 24px' },
    question: { fontSize: 42, fontWeight: 200, letterSpacing: '0.02em', margin: '0 0 48px', color: '#f1f5f9' },
    options: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, width: 400 },
    optionBtn: {
        padding: '20px 0',
        background: 'rgba(255,255,255,0.04)',
        border: '1px solid rgba(255,255,255,0.1)',
        borderRadius: 8,
        color: '#e2e8f0',
        fontSize: 24, fontWeight: 300,
        cursor: 'pointer',
        transition: 'all 0.15s',
    },
    voteDetail: { color: '#64748b', fontSize: 13, margin: '8px 0 0' },
    countdownText: { color: '#475569', fontSize: 14, marginTop: 32 },
};
