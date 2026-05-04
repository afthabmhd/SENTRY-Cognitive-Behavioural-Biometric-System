import { useState, useEffect, useRef } from 'react';

/**
 * ProbeIndicator — Task 4B
 *
 * A small, subtly styled floating element that appears at the displaced
 * screen position during a cognitive probe event. It auto-dismisses after
 * the probe window duration.
 *
 * Characteristics:
 * - Positioned in window-relative space (x, y from main.js)
 * - Visually noticeable but non-jarring (small amber pulse dot)
 * - Does NOT capture focus or interfere with the user's current action
 * - pointer-events: none so it never blocks mouse interactions
 */
export default function ProbeIndicator() {
    const [probe, setProbe] = useState(null); // { x, y, duration }
    const [visible, setVisible] = useState(false);
    const dismissRef = useRef(null);

    useEffect(() => {
        if (!window.electronAPI?.onProbeStart) return;

        const unsubStart = window.electronAPI.onProbeStart((data) => {
            setProbe(data);
            setVisible(true);
            if (dismissRef.current) clearTimeout(dismissRef.current);
            dismissRef.current = setTimeout(() => setVisible(false), data.duration + 200);
        });

        const unsubEnd = window.electronAPI.onProbeEnd?.(() => {
            if (dismissRef.current) clearTimeout(dismissRef.current);
            dismissRef.current = setTimeout(() => setVisible(false), 300);
        });

        return () => {
            unsubStart?.();
            unsubEnd?.();
            if (dismissRef.current) clearTimeout(dismissRef.current);
        };
    }, []);

    if (!visible || !probe) return null;

    return (
        <div
            style={{
                position: 'fixed',
                left: probe.x - 6,
                top: probe.y - 6,
                width: 12,
                height: 12,
                borderRadius: '50%',
                background: 'rgba(251, 191, 36, 0.9)',
                boxShadow: '0 0 8px 2px rgba(251, 191, 36, 0.6)',
                animation: 'reactionPulse 0.7s ease-in-out infinite',
                pointerEvents: 'none',  // never blocks mouse interactions
                zIndex: 9999,
                transition: 'opacity 0.2s ease',
                opacity: visible ? 1 : 0,
            }}
            aria-hidden="true"
        />
    );
}
