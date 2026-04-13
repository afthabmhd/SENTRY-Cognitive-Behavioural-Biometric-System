import { useState, useEffect } from 'react';
import { Radar, RadarChart, PolarGrid, PolarAngleAxis, ResponsiveContainer } from 'recharts';
import { Activity } from 'lucide-react';

const emptyData = [
    { subject: 'Memory', A: 10 },
    { subject: 'Speed', A: 10 },
    { subject: 'Logic', A: 10 },
    { subject: 'Focus', A: 10 },
    { subject: 'Rhythm', A: 10 },
    { subject: 'Awareness', A: 10 },
];

const CalibrationPage = ({ userId, onComplete }) => {
    const [progress, setProgress] = useState(0);
    const [chartData, setChartData] = useState(emptyData);
    const [promptIdx, setPromptIdx] = useState(0);
    const [targetPos, setTargetPos] = useState({ x: 0, y: 0 });

    const prompts = ['typing', 'clicking'];

    useEffect(() => {
        if (prompts[promptIdx] === 'clicking') {
            const moveInterval = setInterval(() => {
                setTargetPos({
                    x: Math.random() * 200 - 100, // wider bound: -100px to +100px
                    y: Math.random() * 80 - 40   // -40px to +40px
                });
            }, 650); // Updates position slightly often
            return () => clearInterval(moveInterval);
        }
    }, [promptIdx]);

    const handleInteraction = (amount) => {
        setProgress(p => {
            const next = p + (amount / 2); // Half progress per interaction to support 30s
            if (next >= 100) {
                setTimeout(onComplete, 800);
                return 100;
            }
            return next;
        });
    };

    // Passive Ghost radar evolution & mock data jitter (Slower cycle)
    useEffect(() => {
        const interval = setInterval(() => {
            // Very slowly auto-progress to guarantee completion if stuck, but mostly rely on interaction
            setProgress(p => {
                const next = p + 0.3; // Slower passive progression for 30s
                if (next >= 100) {
                    clearInterval(interval);
                    setTimeout(onComplete, 1000);
                    return 100;
                }
                return next;
            });

            // Grow ghost radar visualization dynamically
            setChartData(prev => prev.map(item => ({
                ...item,
                A: Math.min(100, item.A + (Math.random() * 1.5))
            })));

        }, 800); // Slowed down from 150ms to 800ms

        return () => clearInterval(interval);
    }, [onComplete]);

    return (
        <div style={styles.container}>
            {/* Top Header */}
            <header style={styles.header}>
                <div style={styles.headerTitle}>
                    <span className="glow-cyan" style={{ marginRight: '8px' }}>●</span>
                    Calibration Mode Active
                </div>
                <div style={{ color: 'var(--text-dim)' }}>ID: {userId}</div>
            </header>

            {/* Main Grid */}
            <div style={styles.mainGrid}>

                {/* Left: Prompt Panel */}
                <div className="glass-panel" style={styles.promptPanel}>
                    <h2 style={styles.panelTitle}>Active Task</h2>
                    <div style={styles.promptBox}>
                        {prompts[promptIdx] === 'typing' && (
                            <div style={{ width: '100%' }}>
                                <p style={{ color: 'var(--accent-cyan)', marginBottom: '8px', fontSize: '0.8rem' }}>{">"} Type: "The quick brown fox"</p>
                                <input
                                    type="text"
                                    autoFocus
                                    placeholder="..."
                                    style={styles.interactiveInput}
                                    onChange={(e) => {
                                        if (e.target.value.length > 5) handleInteraction(2);
                                        if (e.target.value.toLowerCase() === "the quick brown fox") {
                                            e.target.value = "";
                                            setPromptIdx(1); // Switch to click
                                        }
                                    }}
                                />
                            </div>
                        )}
                        {prompts[promptIdx] === 'clicking' && (
                            <div style={{ width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', position: 'relative', height: '100px' }}>
                                <p style={{ color: 'var(--accent-cyan)', marginBottom: '16px', fontSize: '0.8rem' }}>{">"} Strike the target</p>
                                <button
                                    style={{
                                        ...styles.interactiveTarget,
                                        position: 'absolute',
                                        transition: 'all 0.5s ease',
                                        transform: `translate(${targetPos.x}px, ${targetPos.y}px)`
                                    }}
                                    onClick={() => {
                                        handleInteraction(5);
                                        setPromptIdx(0); // Switch back to typing
                                    }}
                                >
                                    TARGET
                                </button>
                            </div>
                        )}
                    </div>
                    <div style={styles.metricsList}>
                        <div style={styles.metricRow}>
                            <span>Samples Captured:</span>
                            <span>{Math.floor(progress * 133.7)}</span>
                        </div>
                        <div style={styles.metricRow}>
                            <span>Entropy Rate:</span>
                            <span>{(1.2 + Math.random()).toFixed(2)} b/s</span>
                        </div>
                        <div style={styles.metricRow}>
                            <span>Noise Floor:</span>
                            <span style={{ color: 'var(--accent-magenta)' }}>Low</span>
                        </div>
                    </div>
                </div>

                {/* Center: Progress Ring */}
                <div style={styles.centerStage}>
                    <div style={styles.progressRingWrapper}>
                        <div style={styles.progressRingCircle(progress)}></div>
                        <div style={styles.progressText}>
                            <div style={styles.dataHarvest}>Data Harvest</div>
                            <div style={styles.percentage} className="glow-cyan">{Math.floor(progress)}%</div>
                        </div>
                    </div>
                </div>

                {/* Right: Ghost Radar */}
                <div className="glass-panel" style={styles.radarPanel}>
                    <h2 style={styles.panelTitle}>Cognitive Persona Mapping</h2>
                    <div style={{ width: '100%', height: '250px' }}>
                        <ResponsiveContainer>
                            <RadarChart cx="50%" cy="50%" outerRadius="70%" data={chartData}>
                                <PolarGrid stroke="var(--border-light)" />
                                <PolarAngleAxis dataKey="subject" tick={{ fill: 'var(--text-dim)', fontSize: 10 }} />
                                <Radar name="User" dataKey="A" stroke="rgba(100,110,120,0.8)" fill="rgba(60,70,80,0.4)" fillOpacity={0.6} />
                            </RadarChart>
                        </ResponsiveContainer>
                    </div>
                    <p style={styles.radarDesc}>Profiling Memory, Logic, and Speed...</p>
                </div>
            </div>

            {/* Bottom: Signal Waveform */}
            <div style={styles.footer}>
                <div style={styles.signalHeader}>
                    <Activity size={14} color="var(--accent-magenta)" />
                    <span style={{ marginLeft: 8, fontSize: '0.8rem' }}>Live Signal Strength</span>
                </div>
                {/* Mocking a waveform with CSS */}
                <div style={styles.waveformContainer}>
                    {[...Array(40)].map((_, i) => (
                        <div key={i} style={{
                            width: '4px',
                            height: `${Math.random() * 100}%`,
                            background: 'var(--accent-cyan)',
                            opacity: 0.5 + (Math.random() * 0.5),
                            borderRadius: '2px',
                            transition: 'height 0.2s'
                        }} />
                    ))}
                </div>
            </div>
        </div>
    );
};

const styles = {
    container: {
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        padding: '2rem',
    },
    header: {
        display: 'flex',
        justifyContent: 'space-between',
        paddingBottom: '1rem',
        borderBottom: '1px groove var(--border-light)'
    },
    headerTitle: {
        fontSize: '1.2rem',
        textTransform: 'uppercase',
        letterSpacing: '2px'
    },
    mainGrid: {
        flex: 1,
        display: 'grid',
        gridTemplateColumns: '1fr 1.5fr 1fr',
        gap: '2rem',
        padding: '2rem 0',
        alignItems: 'center'
    },
    promptPanel: {
        height: '100%',
        padding: '1.5rem',
        display: 'flex',
        flexDirection: 'column'
    },
    panelTitle: {
        fontSize: '0.9rem',
        color: 'var(--text-dim)',
        textTransform: 'uppercase',
        letterSpacing: '1px',
        marginBottom: '1rem'
    },
    promptBox: {
        background: 'rgba(0,0,0,0.5)',
        border: '1px solid rgba(0, 255, 255, 0.2)',
        padding: '1rem',
        borderRadius: '4px',
        flex: 1,
        display: 'flex',
        alignItems: 'center',
        marginBottom: '1.5rem'
    },
    metricsList: {
        display: 'flex',
        flexDirection: 'column',
        gap: '0.8rem',
        fontSize: '0.8rem'
    },
    metricRow: {
        display: 'flex',
        justifyContent: 'space-between',
        borderBottom: '1px dashed var(--border-light)',
        paddingBottom: '4px'
    },
    centerStage: {
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
    },
    progressRingWrapper: {
        width: '300px',
        height: '300px',
        borderRadius: '50%',
        position: 'relative',
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        background: 'rgba(255,255,255,0.02)',
        boxShadow: 'inset 0 0 50px rgba(0,0,0,0.8)'
    },
    progressRingCircle: (pct) => ({
        position: 'absolute',
        top: 0, left: 0, right: 0, bottom: 0,
        borderRadius: '50%',
        border: '2px solid rgba(0,255,255,0.1)',
        borderTopColor: 'var(--accent-cyan)',
        transform: `rotate(${pct * 3.6}deg)`,
        boxShadow: '0 0 15px rgba(0, 255, 255, 0.4)',
        transition: 'transform 0.2s linear'
    }),
    progressText: {
        textAlign: 'center',
        zIndex: 2
    },
    dataHarvest: {
        fontSize: '0.9rem',
        color: 'var(--text-dim)',
        letterSpacing: '2px',
        textTransform: 'uppercase'
    },
    percentage: {
        fontSize: '3.5rem',
        fontWeight: '700',
        marginTop: '0.5rem'
    },
    radarPanel: {
        height: '100%',
        padding: '1.5rem',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center'
    },
    radarDesc: {
        fontSize: '0.8rem',
        color: 'var(--text-dim)',
        textAlign: 'center',
        marginTop: '1rem'
    },
    footer: {
        height: '80px',
        background: 'rgba(0,0,0,0.3)',
        border: '1px solid var(--border-light)',
        borderRadius: '8px',
        padding: '0.5rem 1rem',
        display: 'flex',
        flexDirection: 'column'
    },
    signalHeader: {
        display: 'flex',
        alignItems: 'center',
        marginBottom: '8px'
    },
    waveformContainer: {
        flex: 1,
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'space-between',
        gap: '2px'
    },
    interactiveInput: {
        width: '100%',
        background: 'rgba(0,0,0,0.8)',
        border: '1px solid var(--accent-magenta)',
        color: 'var(--text-main)',
        padding: '0.8rem',
        fontFamily: 'var(--font-mono)',
        fontSize: '0.9rem',
        outline: 'none',
        borderRadius: '4px',
        boxShadow: 'inset 0 0 10px rgba(255,0,255,0.2)'
    },
    interactiveTarget: {
        background: 'rgba(0,255,255,0.1)',
        border: '1px solid var(--accent-cyan)',
        color: 'var(--accent-cyan)',
        padding: '10px 20px',
        cursor: 'crosshair',
        borderRadius: '50%',
        fontWeight: 'bold',
        transition: 'background 0.1s, box-shadow 0.1s',
        boxShadow: '0 0 10px rgba(0,255,255,0.3)'
    }
};

export default CalibrationPage;
