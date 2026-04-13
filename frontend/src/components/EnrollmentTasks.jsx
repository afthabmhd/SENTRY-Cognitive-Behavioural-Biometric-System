import React, { useState, useEffect, useRef } from 'react';
import { Target, Keyboard, ScrollText, CheckCircle2, LocateFixed, XCircle } from 'lucide-react';

const EnrollmentTasks = ({ onComplete, onCancel, sessionCount = 0, targetSessions = 50 }) => {
    // 0 = Intro, 1 = Reading (SWV), 2 = Typing (SE, KDV, ECR, DFT), 3 = Kinetics (MJA, HHE), 4 = Done
    const [taskPhase, setTaskPhase] = useState(0);

    return (
        <div style={styles.overlay}>
            <div className="glass-panel" style={styles.modalPanel}>

                <div style={styles.sessionCounter}>
                    Quality sessions captured: <span style={{ color: 'white', fontWeight: 700 }}>{sessionCount}</span> / {targetSessions}
                </div>

                {/* Cancel button — visible on all phases except completion */}
                {taskPhase < 4 && onCancel && (
                    <button
                        onClick={onCancel}
                        style={styles.cancelBtn}
                        title="Abort calibration"
                    >
                        <XCircle size={16} style={{ marginRight: 6, verticalAlign: 'middle' }} />
                        ABORT CALIBRATION
                    </button>
                )}

                {taskPhase === 0 && (
                    <IntroScreen onNext={() => setTaskPhase(1)} />
                )}

                {taskPhase === 1 && (
                    <ReadingTask onNext={() => setTaskPhase(2)} />
                )}

                {taskPhase === 2 && (
                    <TypingTask onNext={() => setTaskPhase(3)} />
                )}

                {taskPhase === 3 && (
                    <KineticsTask onNext={() => {
                        setTaskPhase(4);
                        setTimeout(() => onComplete(), 2000);
                    }} />
                )}

                {taskPhase === 4 && (
                    <CompletionScreen />
                )}

            </div>
        </div>
    );
};

export default EnrollmentTasks;

// ------------ TASK 0: INTRO ------------
const IntroScreen = ({ onNext }) => (
    <div style={styles.taskContainer}>
        <LocateFixed size={48} color="var(--accent-cyan)" style={{ marginBottom: '20px' }} />
        <h2 style={{ color: 'white', marginBottom: '10px' }}>Begin Calibration Diagnostics</h2>
        <p style={{ color: 'var(--text-dim)', textAlign: 'center', marginBottom: '30px', maxWidth: '400px', lineHeight: '1.6' }}>
            SENTRY requires a baseline profile of your cognitive biometrics. You will complete 3 short tasks to harvest specific metrics: Reading Rhythm, Typing Kinetics, and Target Acquisition.
        </p>
        <button className="cyber-btn" onClick={onNext} style={{ padding: '12px 30px', fontSize: '16px' }}>
            INITIALIZE TASKS
        </button>
    </div>
);

// ------------ TASK 1: READING ------------
const ReadingTask = ({ onNext }) => {
    const scrollRef = useRef(null);
    const [progress, setProgress] = useState(0);

    const handleScroll = (e) => {
        const element = e.target;
        const currentScroll = element.scrollTop;
        const maxScroll = element.scrollHeight - element.clientHeight;
        const ratio = currentScroll / maxScroll;
        setProgress(Math.min(100, Math.floor(ratio * 100)));
    };

    return (
        <div style={styles.taskContainer}>
            <div style={styles.taskHeader}>
                <ScrollText size={24} color="var(--accent-magenta)" />
                <h3 style={{ color: 'white', margin: 0 }}>Task 01: Reading Rhythm (SWV)</h3>
            </div>
            <p style={{ color: 'var(--text-dim)', fontSize: '14px', marginBottom: '20px' }}>
                Please read the text below at your natural pace and scroll down.
            </p>

            <div
                ref={scrollRef}
                onScroll={handleScroll}
                style={styles.scrollBox}
            >
                <h4 style={{ color: 'var(--accent-cyan)', marginBottom: '15px' }}>The Philosophy of Zero-Trust</h4>
                <p style={{ marginBottom: '15px' }}>In the era of expanding digital perimeters, the traditional notion of a trusted internal network has become obsolete. The Zero-Trust model operates on the principle of "never trust, always verify." This paradigm shift asserts that threats exist both inside and outside the network boundaries, assuming that a breach is not a matter of 'if', but 'when', and therefore requires constant perimeter evaluation.</p>
                <p style={{ marginBottom: '15px' }}>Unlike perimeter-based security, which resembles a castle surrounded by a moat, Zero-Trust is granular. It enforces strict identity verification and least-privilege access for every user and device, regardless of their location or the history of their previous authorizations. This ensures that a compromised session cannot pivot across systems.</p>
                <p style={{ marginBottom: '15px' }}>Continuous authentication is a critical pillar of this architecture. It moves beyond static, point-in-time checks like passwords, 2FA codes, or single-use biometric scans like FaceID. Instead, it dynamically assesses risk by analyzing ongoing behaviors and high-dimensional cognitive biometrics as the user interacts.</p>
                <p style={{ marginBottom: '15px' }}>By monitoring metrics such as typing rhythm, micro-kinetic mouse movements, and application usage patterns, systems like SENTRY can detect anomalies in real-time. If an active session diverges from the established baseline, the system instantly revokes access, neutralizing the threat before damage occurs. Reading at a consistent pace ensures that the Scroll Wheel Variance (SWV) metric is accurately calibrated, providing a crucial datapoint for passive verification.</p>
                <p style={{ marginBottom: '15px' }}>The algorithms operating beneath SENTRY leverage complex Kernel Density Estimations and multi-dimensional Mahalanobis Distances. To mathematically secure these bounds, significant data is required to define 'normal'. By extending this text, the model is granted the necessary time to accurately map your reading and scrolling idiosyncrasies into its isolation forests.</p>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '15px', width: '100%', marginTop: '20px' }}>
                <div style={styles.progressBar}>
                    <div style={{ ...styles.progressFill, width: `${progress}%` }}></div>
                </div>
                <button
                    className="cyber-btn"
                    onClick={onNext}
                    disabled={progress < 95}
                    style={{ opacity: progress < 95 ? 0.5 : 1 }}
                >
                    {progress < 95 ? `${progress}%` : "NEXT TASK"}
                </button>
            </div>
        </div>
    );
};

// ------------ TASK 2: TYPING (with character-level diff) ------------
const TypingTask = ({ onNext }) => {
    const targetText = "The quick brown fox jumps over the lazy dog. Sentry continuously maps my cognitive rhythm. By analyzing the nuanced variations in my keystrokes, such as the flight time between digrams and the variance in how long I press each key, it creates a high-dimensional mathematical model of my identity. This typing task is intentionally elongated to ensure the system captures enough micro-sessions to form a robust Isolation Forest boundary. Anomaly detection relies heavily on abundant training data, thus forcing me to type a few extra sentences is a mathematically necessary inconvenience.";
    const [typedText, setTypedText] = useState("");
    const [isComplete, setIsComplete] = useState(false);

    useEffect(() => {
        if (typedText === targetText) {
            setIsComplete(true);
        } else {
            setIsComplete(false);
        }
    }, [typedText]);

    // Build character-level diff display
    const renderDiff = () => {
        const chars = [];
        for (let i = 0; i < targetText.length; i++) {
            if (i < typedText.length) {
                const isCorrect = typedText[i] === targetText[i];
                chars.push(
                    <span key={i} style={{
                        color: isCorrect ? '#00ffa2' : '#ff4444',
                        backgroundColor: isCorrect ? 'transparent' : 'rgba(255, 68, 68, 0.15)',
                        borderBottom: isCorrect ? 'none' : '2px solid #ff4444',
                    }}>
                        {targetText[i]}
                    </span>
                );
            } else if (i === typedText.length) {
                // Cursor position indicator
                chars.push(
                    <span key={i} style={{
                        color: 'white',
                        backgroundColor: 'rgba(0, 255, 255, 0.3)',
                        borderBottom: '2px solid var(--accent-cyan)',
                    }}>
                        {targetText[i]}
                    </span>
                );
            } else {
                // Not yet typed
                chars.push(
                    <span key={i} style={{ color: 'rgba(255, 255, 255, 0.3)' }}>
                        {targetText[i]}
                    </span>
                );
            }
        }
        return chars;
    };

    // Count errors for status display
    const errorCount = (() => {
        let count = 0;
        for (let i = 0; i < typedText.length; i++) {
            if (i < targetText.length && typedText[i] !== targetText[i]) count++;
        }
        // Also count extra characters beyond target length
        if (typedText.length > targetText.length) count += (typedText.length - targetText.length);
        return count;
    })();

    return (
        <div style={styles.taskContainer}>
            <div style={styles.taskHeader}>
                <Keyboard size={24} color="var(--accent-cyan)" />
                <h3 style={{ color: 'white', margin: 0 }}>Task 02: Keystroke Dynamics</h3>
            </div>
            <p style={{ color: 'var(--text-dim)', fontSize: '14px', marginBottom: '10px' }}>
                Type the paragraph exactly as shown. Mistakes are highlighted in <span style={{ color: '#ff4444' }}>red</span>.
            </p>

            {/* Status bar */}
            <div style={{
                display: 'flex', justifyContent: 'space-between', width: '100%',
                fontSize: '0.72rem', marginBottom: '8px', color: 'var(--text-dim)'
            }}>
                <span>Progress: {typedText.length} / {targetText.length}</span>
                <span style={{ color: errorCount > 0 ? '#ff4444' : '#00ffa2' }}>
                    {errorCount > 0 ? `${errorCount} error${errorCount > 1 ? 's' : ''} — fix to continue` : '✔ No errors'}
                </span>
            </div>

            {/* Live diff display */}
            <div style={{ ...styles.promptBox, userSelect: 'none', lineHeight: '1.8', fontSize: '14px', letterSpacing: '0.3px' }}>
                {renderDiff()}
            </div>

            <textarea
                value={typedText}
                onChange={(e) => setTypedText(e.target.value)}
                style={styles.typingArea}
                placeholder="Start typing here..."
                autoFocus
                spellCheck="false"
            />

            <button
                className="cyber-btn"
                onClick={onNext}
                disabled={!isComplete}
                style={{ width: '100%', marginTop: '20px', opacity: !isComplete ? 0.5 : 1 }}
            >
                {isComplete ? "VERIFIED — NEXT TASK" : "MATCH TEXT TO CONTINUE"}
            </button>
        </div>
    );
};

// ------------ TASK 3: KINETICS ------------
const KineticsTask = ({ onNext }) => {
    const [progress, setProgress] = useState(0);
    const [isHovering, setIsHovering] = useState(false);

    // Simulate a slow burn progress bar that only fills if they hold their mouse carefully within the moving tracking box
    useEffect(() => {
        let interval;
        if (isHovering && progress < 100) {
            interval = setInterval(() => {
                setProgress(prev => {
                    const next = prev + 0.5;
                    if (next >= 100) {
                        clearInterval(interval);
                        setTimeout(() => onNext(), 500);
                        return 100;
                    }
                    return next;
                });
            }, 100);
        } else if (!isHovering && progress < 100 && progress > 0) {
            // Penalize dropping the track by degrading progress
            interval = setInterval(() => {
                setProgress(prev => Math.max(0, prev - 1));
            }, 50);
        }
        return () => clearInterval(interval);
    }, [isHovering, progress, onNext]);

    return (
        <div style={styles.taskContainer}>
            <div style={styles.taskHeader}>
                <Target size={24} color="#FFD700" />
                <h3 style={{ color: 'white', margin: 0 }}>Task 03: Mouse Tracking Kinetics</h3>
            </div>
            <p style={{ color: 'var(--text-dim)', fontSize: '14px', marginBottom: '10px', textAlign: 'center' }}>
                Move your mouse pointer slowly and deliberately into the golden box below and keep it hovering inside without moving erratically. If you drop out, the connection is lost.
            </p>

            <div style={{ color: 'var(--accent-cyan)', marginBottom: '10px', fontSize: '12px' }}>
                STABILITY LINK PROGRESS: {Math.floor(progress)}%
            </div>

            <div style={styles.gameArea}>
                {/* Visual Representation of the tracking "path" */}
                <div style={{
                    position: 'absolute',
                    top: '50%',
                    left: '50%',
                    transform: 'translate(-50%, -50%)',
                    width: '80%',
                    height: '200px',
                    border: '2px dashed rgba(255, 215, 0, 0.3)',
                    borderRadius: '8px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                }}>
                    <div
                        onMouseEnter={() => setIsHovering(true)}
                        onMouseLeave={() => setIsHovering(false)}
                        style={{
                            width: '140px',
                            height: '140px',
                            backgroundColor: isHovering ? 'rgba(255, 215, 0, 0.2)' : 'transparent',
                            border: `2px solid ${isHovering ? '#FFD700' : 'rgba(255,255,255,0.2)'}`,
                            boxShadow: isHovering ? '0 0 20px rgba(255, 215, 0, 0.5)' : 'none',
                            transition: 'all 0.3s ease',
                            cursor: 'crosshair',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center'
                        }}
                    >
                        <Target size={24} color={isHovering ? '#FFD700' : 'rgba(255,255,255,0.2)'} />
                    </div>
                </div>
            </div>
        </div>
    );
};

// ------------ TASK 4: DONE ------------
const CompletionScreen = () => (
    <div style={styles.taskContainer}>
        <CheckCircle2 size={64} color="var(--accent-cyan)" style={{ marginBottom: '20px' }} />
        <h2 style={{ color: 'white', marginBottom: '10px' }}>Harvest Complete</h2>
        <p style={{ color: 'var(--text-dim)', textAlign: 'center' }}>
            Metrics acquired. Compiling Isolation Forest boundary mappings...
        </p>
    </div>
);


const styles = {
    overlay: {
        position: 'absolute',
        top: 0,
        left: 0,
        width: '100%',
        height: '100%',
        backgroundColor: 'rgba(5, 5, 5, 0.85)',
        backdropFilter: 'blur(10px)',
        zIndex: 1000,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center'
    },
    modalPanel: {
        width: '600px',
        maxHeight: '80vh',
        backgroundColor: 'rgba(12, 12, 16, 0.95)',
        border: '1px solid var(--panel-border)',
        borderRadius: '8px',
        padding: '30px',
        display: 'flex',
        flexDirection: 'column',
        position: 'relative',
    },
    sessionCounter: {
        position: 'absolute',
        top: '12px',
        left: '16px',
        color: 'var(--text-dim)',
        fontSize: '0.76rem',
        letterSpacing: '0.4px'
    },
    cancelBtn: {
        position: 'absolute',
        top: '12px',
        right: '12px',
        background: 'transparent',
        border: '1px solid rgba(255, 80, 80, 0.3)',
        color: 'rgba(255, 80, 80, 0.7)',
        padding: '5px 12px',
        fontSize: '0.68rem',
        fontFamily: 'var(--font-mono)',
        cursor: 'pointer',
        borderRadius: '3px',
        transition: 'all 0.2s',
        zIndex: 10,
        display: 'flex',
        alignItems: 'center',
    },
    taskContainer: {
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        width: '100%',
        height: '100%',
    },
    taskHeader: {
        display: 'flex',
        alignItems: 'center',
        gap: '15px',
        marginBottom: '10px',
        width: '100%',
        borderBottom: '1px solid rgba(255,255,255,0.1)',
        paddingBottom: '15px',
    },
    scrollBox: {
        width: '100%',
        height: '300px',
        overflowY: 'auto',
        backgroundColor: 'rgba(0,0,0,0.4)',
        border: '1px solid rgba(255,255,255,0.1)',
        padding: '20px',
        color: '#ccc',
        lineHeight: '1.6',
        borderRadius: '4px',
        fontSize: '14px',
    },
    progressBar: {
        flex: 1,
        height: '8px',
        backgroundColor: 'rgba(255,255,255,0.1)',
        borderRadius: '4px',
        overflow: 'hidden'
    },
    progressFill: {
        height: '100%',
        backgroundColor: 'var(--accent-magenta)',
        transition: 'width 0.2s ease',
    },
    promptBox: {
        width: '100%',
        padding: '20px',
        backgroundColor: 'rgba(0, 50, 50, 0.2)',
        border: '1px solid var(--accent-cyan)',
        color: 'white',
        borderRadius: '4px',
        marginBottom: '20px',
        lineHeight: '1.5',
    },
    typingArea: {
        width: '100%',
        height: '150px',
        backgroundColor: 'black',
        border: '1px solid rgba(255,255,255,0.2)',
        color: 'var(--text-cyan)',
        padding: '20px',
        borderRadius: '4px',
        fontSize: '16px',
        resize: 'none',
        outline: 'none',
        lineHeight: '1.5',
    },
    gameArea: {
        width: '100%',
        height: '350px',
        backgroundColor: '#050505',
        border: '1px solid rgba(255,255,255,0.1)',
        position: 'relative',
        borderRadius: '4px',
        overflow: 'hidden',
        cursor: 'crosshair',
    },
    targetCircle: {
        position: 'absolute',
        width: '40px',
        height: '40px',
        backgroundColor: '#FFD700',
        borderRadius: '50%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        transform: 'translate(-50%, -50%)',
        boxShadow: '0 0 15px rgba(255, 215, 0, 0.5)',
        transition: 'none', // Force abrupt jumps
    }
};
