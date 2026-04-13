import { useEffect, useMemo, useRef, useState } from 'react';
import { LoaderCircle, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react';

const TYPING_PASSAGES = [
    'The quick brown fox jumps over the lazy dog near the riverbank on a cold winter morning.',
    'Continuous authentication systems rely on behavioral signals that are difficult to consciously replicate.',
    'Security without inconvenience is the ultimate goal of passive biometric verification systems.',
    'Neural patterns in human movement contain unique signatures that persist across years of daily activity.',
    'Cognitive load affects fine motor control in measurable and person-specific ways during typing tasks.',
    'Passive biometrics remain effective only when the system observes natural behavior over meaningful interaction windows.'
];

const SCROLL_TEXT = `Behavioral authentication evaluates a stream of normal interaction instead of a single credential moment. Over time, the rhythm of cursor movement, hesitation, correction, and scroll pacing forms a distinctive pattern. Effective recovery challenges therefore avoid trick questions and instead ask for ordinary actions that reveal whether the current operator still matches the trained behavioral baseline.

Typing generates dwell and flight timing. Target acquisition exposes path planning and motor control. Reading and scrolling reveal pacing under light cognitive load. These signals are useful precisely because they are difficult to imitate deliberately while remaining natural. This verification sequence captures those signals and scores them against the enrolled model.

Proceed steadily. Use your normal pace. The system will either restore access or continue to workstation lock based on the resulting biometric evidence.`;

function randomPassage() {
    return TYPING_PASSAGES[Math.floor(Math.random() * TYPING_PASSAGES.length)];
}

function getRandomTarget(panel, margin = 60, size = 40) {
    if (!panel) {
        return { x: 80, y: 80 };
    }

    const maxX = Math.max(margin, panel.clientWidth - margin - size);
    const maxY = Math.max(margin, panel.clientHeight - margin - size);

    return {
        x: Math.floor(Math.random() * (maxX - margin + 1)) + margin,
        y: Math.floor(Math.random() * (maxY - margin + 1)) + margin,
    };
}

const UnlockChallenge = ({ onPass, onFail, onCancel, username }) => {
    const [stage, setStage] = useState(0);
    const [typingInput, setTypingInput] = useState('');
    const [targetsClicked, setTargetsClicked] = useState(0);
    const [scrollReady, setScrollReady] = useState(false);
    const [result, setResult] = useState(null);
    const [countdown, setCountdown] = useState(3);
    const [targetPosition, setTargetPosition] = useState({ x: 80, y: 80 });
    const panelRef = useRef(null);
    const scoringRequestedRef = useRef(false);
    const passage = useMemo(() => randomPassage(), []);

    useEffect(() => {
        if (stage === 2) {
            setTargetPosition(getRandomTarget(panelRef.current));
        }
    }, [stage]);

    useEffect(() => {
        if (stage !== 4 || scoringRequestedRef.current || !window.electronAPI?.onChallengeResult) {
            return;
        }

        scoringRequestedRef.current = true;
        const unsubscribe = window.electronAPI.onChallengeResult((challengeResult) => {
            setResult(challengeResult);
            setStage(5);
        });
        window.electronAPI.sendCommand(JSON.stringify({ command: 'SCORE_CHALLENGE' }));

        return () => {
            unsubscribe?.();
        };
    }, [stage]);

    useEffect(() => {
        if (!result || result.passed || stage !== 5) {
            return;
        }

        if (countdown <= 0) {
            onFail?.();
            return;
        }

        const timer = window.setTimeout(() => setCountdown((value) => value - 1), 1000);
        return () => window.clearTimeout(timer);
    }, [countdown, onFail, result, stage]);

    const handleBegin = () => {
        window.electronAPI?.sendCommand(JSON.stringify({ command: 'START_CHALLENGE' }));
        setStage(1);
    };

    const handleTargetClick = () => {
        setTargetsClicked((current) => {
            const next = current + 1;
            if (next >= 6) {
                setStage(3);
            } else {
                setTargetPosition(getRandomTarget(panelRef.current));
            }
            return next;
        });
    };

    const handleScroll = (event) => {
        const element = event.currentTarget;
        const distanceFromBottom = element.scrollHeight - element.scrollTop - element.clientHeight;
        setScrollReady(distanceFromBottom <= 20);
    };

    return (
        <div style={styles.overlay}>
            <div className="glass-panel" style={styles.modal}>
                <div style={styles.header}>
                    <div>
                        <div style={styles.kicker}>Identity Verification Required</div>
                        <h2 style={styles.title}>Unlock Challenge</h2>
                        <div style={styles.subtitle}>Active profile: {username}</div>
                    </div>
                    {stage < 5 && (
                        <button type="button" className="btn-glow" style={styles.cancelButton} onClick={onCancel}>
                            Cancel
                        </button>
                    )}
                </div>

                {stage === 0 && (
                    <div style={styles.centerStage}>
                        <ShieldAlert size={44} color="var(--accent-magenta)" />
                        <p style={styles.message}>Identity verification required. Complete the following tasks to restore access.</p>
                        <button type="button" className="btn-glow" style={styles.primaryButton} onClick={handleBegin}>
                            Begin Challenge
                        </button>
                    </div>
                )}

                {stage === 1 && (
                    <div style={styles.stageContent}>
                        <div style={styles.stageLabel}>Stage 1 of 3</div>
                        <h3 style={styles.stageTitle}>Typing Passage</h3>
                        <p style={styles.helpText}>Type naturally. The task only requires enough keystroke activity to sample your rhythm.</p>
                        <div style={styles.passageBox}>{passage}</div>
                        <textarea
                            value={typingInput}
                            onChange={(event) => setTypingInput(event.target.value)}
                            style={styles.textarea}
                            placeholder="Type the passage here"
                            autoFocus
                        />
                        <div style={styles.footerRow}>
                            <span style={styles.metaText}>{typingInput.length} / 20 characters minimum</span>
                            <button
                                type="button"
                                className="btn-glow"
                                style={styles.primaryButton}
                                disabled={typingInput.length < 20}
                                onClick={() => setStage(2)}
                            >
                                Next
                            </button>
                        </div>
                    </div>
                )}

                {stage === 2 && (
                    <div style={styles.stageContent}>
                        <div style={styles.stageLabel}>Stage 2 of 3</div>
                        <h3 style={styles.stageTitle}>Mouse Target Sequence</h3>
                        <p style={styles.helpText}>Acquire each target in order. Six targets are required.</p>
                        <div ref={panelRef} style={styles.targetPanel}>
                            {targetsClicked < 6 && (
                                <button
                                    type="button"
                                    aria-label="Target"
                                    onClick={handleTargetClick}
                                    style={{
                                        ...styles.target,
                                        left: `${targetPosition.x}px`,
                                        top: `${targetPosition.y}px`,
                                    }}
                                />
                            )}
                        </div>
                        <div style={styles.metaText}>Targets completed: {targetsClicked} / 6</div>
                    </div>
                )}

                {stage === 3 && (
                    <div style={styles.stageContent}>
                        <div style={styles.stageLabel}>Stage 3 of 3</div>
                        <h3 style={styles.stageTitle}>Scroll and Read</h3>
                        <p style={styles.helpText}>Read through the passage and scroll to the end before continuing.</p>
                        <div style={styles.scrollBox} onScroll={handleScroll}>
                            {SCROLL_TEXT.split('\n\n').map((paragraph) => (
                                <p key={paragraph} style={styles.paragraph}>{paragraph}</p>
                            ))}
                        </div>
                        <div style={styles.footerRow}>
                            <span style={styles.metaText}>{scrollReady ? 'Scroll requirement satisfied.' : 'Scroll to the bottom to continue.'}</span>
                            <button
                                type="button"
                                className="btn-glow"
                                style={styles.primaryButton}
                                disabled={!scrollReady}
                                onClick={() => setStage(4)}
                            >
                                I've read this
                            </button>
                        </div>
                    </div>
                )}

                {stage === 4 && (
                    <div style={styles.centerStage}>
                        <LoaderCircle size={44} color="var(--accent-cyan)" style={styles.spinner} />
                        <p style={styles.message}>Analyzing biometric response...</p>
                    </div>
                )}

                {stage === 5 && result?.passed && (
                    <div style={styles.centerStage}>
                        <ShieldCheck size={44} color="#22c55e" />
                        <p style={styles.message}>Identity confirmed. Access restored.</p>
                        <div style={styles.metaText}>Anomaly votes: {result.vote_count} / {result.threshold}</div>
                        <button type="button" className="btn-glow" style={styles.primaryButton} onClick={() => onPass?.(result)}>
                            Continue
                        </button>
                    </div>
                )}

                {stage === 5 && result && !result.passed && (
                    <div style={styles.centerStage}>
                        <XCircle size={44} color="#ef4444" />
                        <p style={styles.message}>Verification failed. System will lock.</p>
                        <div style={styles.metaText}>{result.vote_count} of {result.threshold} metric threshold exceeded</div>
                        <div style={styles.metaText}>Locking in {countdown}...</div>
                    </div>
                )}
            </div>
        </div>
    );
};

const styles = {
    overlay: {
        position: 'fixed',
        inset: 0,
        background: 'rgba(0, 0, 0, 0.92)',
        zIndex: 9999,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px',
    },
    modal: {
        width: 'min(920px, 100%)',
        minHeight: 'min(680px, 100%)',
        padding: '28px',
        display: 'flex',
        flexDirection: 'column',
        gap: '18px',
        background: 'linear-gradient(180deg, rgba(9, 12, 18, 0.96) 0%, rgba(5, 5, 5, 0.98) 100%)',
    },
    header: {
        display: 'flex',
        justifyContent: 'space-between',
        gap: '16px',
        alignItems: 'flex-start',
    },
    kicker: {
        color: 'var(--text-dim)',
        fontSize: '0.82rem',
        textTransform: 'uppercase',
        letterSpacing: '1.4px',
        marginBottom: '6px',
    },
    title: {
        margin: 0,
        color: 'white',
        fontSize: '1.8rem',
    },
    subtitle: {
        color: 'var(--text-dim)',
        marginTop: '6px',
    },
    cancelButton: {
        minWidth: '120px',
    },
    centerStage: {
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '18px',
        textAlign: 'center',
        padding: '28px 20px',
    },
    stageContent: {
        display: 'flex',
        flexDirection: 'column',
        gap: '16px',
        flex: 1,
    },
    stageLabel: {
        color: 'var(--accent-cyan)',
        fontSize: '0.82rem',
        textTransform: 'uppercase',
        letterSpacing: '1.4px',
    },
    stageTitle: {
        margin: 0,
        color: 'white',
        fontSize: '1.35rem',
    },
    helpText: {
        color: 'var(--text-dim)',
        lineHeight: 1.6,
    },
    message: {
        color: 'white',
        fontSize: '1.05rem',
        lineHeight: 1.7,
        maxWidth: '620px',
    },
    passageBox: {
        border: '1px solid rgba(255,255,255,0.12)',
        borderRadius: '8px',
        padding: '18px',
        background: 'rgba(255,255,255,0.04)',
        lineHeight: 1.7,
    },
    textarea: {
        width: '100%',
        minHeight: '180px',
        borderRadius: '8px',
        border: '1px solid rgba(255,255,255,0.14)',
        background: 'rgba(0, 0, 0, 0.45)',
        color: 'white',
        padding: '16px',
        fontFamily: 'var(--font-mono)',
        fontSize: '0.95rem',
        resize: 'vertical',
    },
    footerRow: {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: '16px',
        flexWrap: 'wrap',
    },
    metaText: {
        color: 'var(--text-dim)',
        fontSize: '0.92rem',
    },
    primaryButton: {
        minWidth: '160px',
        padding: '12px 18px',
    },
    targetPanel: {
        position: 'relative',
        minHeight: '320px',
        borderRadius: '12px',
        border: '1px solid rgba(255,255,255,0.12)',
        background: 'linear-gradient(180deg, rgba(6, 10, 18, 0.92) 0%, rgba(2, 4, 8, 0.98) 100%)',
        overflow: 'hidden',
    },
    target: {
        position: 'absolute',
        width: '40px',
        height: '40px',
        borderRadius: '50%',
        border: '1px solid rgba(34, 197, 94, 0.7)',
        background: 'radial-gradient(circle at 30% 30%, #86efac 0%, #22c55e 60%, #15803d 100%)',
        boxShadow: '0 0 18px rgba(34, 197, 94, 0.35)',
        cursor: 'pointer',
    },
    scrollBox: {
        height: '220px',
        overflowY: 'auto',
        borderRadius: '8px',
        border: '1px solid rgba(255,255,255,0.12)',
        background: 'rgba(0,0,0,0.38)',
        padding: '18px',
    },
    paragraph: {
        marginBottom: '16px',
        lineHeight: 1.7,
        color: 'var(--text-main)',
    },
    spinner: {
        animation: 'spin 1.2s linear infinite',
    },
};

export default UnlockChallenge;