const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
    // ── Existing telemetry channels ───────────────────────────────────────────
    onTelemetryData: (callback) => {
        const handler = (_event, value) => callback(value);
        ipcRenderer.on('telemetry-data', handler);
        return () => ipcRenderer.removeListener('telemetry-data', handler);
    },
    onSentinelAlert: (callback) => {
        const handler = (_event, value) => callback(value);
        ipcRenderer.on('sentinel-alert', handler);
        return () => ipcRenderer.removeListener('sentinel-alert', handler);
    },
    onChallengeResult: (callback) => {
        const handler = (_event, value) => callback(value);
        ipcRenderer.on('challenge-result', handler);
        return () => ipcRenderer.removeListener('challenge-result', handler);
    },
    onResetChallenge: (callback) => {
        const handler = (_event) => callback();
        ipcRenderer.on('reset-challenge', handler);
        return () => ipcRenderer.removeListener('reset-challenge', handler);
    },
    onProbeResult: (callback) => {
        const handler = (_event, value) => callback(value);
        ipcRenderer.on('probe-result', handler);
        return () => ipcRenderer.removeListener('probe-result', handler);
    },

    // ── Task 4A — Probe stimulus events ──────────────────────────────────────
    onProbeStart: (callback) => {
        const handler = (_event, value) => callback(value);
        ipcRenderer.on('probe-start', handler);
        return () => ipcRenderer.removeListener('probe-start', handler);
    },
    onProbeEnd: (callback) => {
        const handler = (_event) => callback();
        ipcRenderer.on('probe-end', handler);
        return () => ipcRenderer.removeListener('probe-end', handler);
    },

    // ── Task 5C — Internal auth token ─────────────────────────────────────────
    getInternalToken: () => ipcRenderer.invoke('get-internal-token'),

    // ── Task 5D — Session persistence ────────────────────────────────────────
    sessionRead:  ()           => ipcRenderer.invoke('session-read'),
    sessionWrite: (username)   => ipcRenderer.invoke('session-write', username),
    sessionClear: ()           => ipcRenderer.invoke('session-clear'),

    // ── Task 5E — Backend status ──────────────────────────────────────────────
    onBackendStatus: (callback) => {
        const handler = (_event, value) => callback(value);
        ipcRenderer.on('backend-status', handler);
        return () => ipcRenderer.removeListener('backend-status', handler);
    },

    // ── Task 5F — Forensic log persistence ───────────────────────────────────
    logRead:   ()        => ipcRenderer.invoke('log-read'),
    logAppend: (entries) => ipcRenderer.invoke('log-append', entries),

    // ── Commands ──────────────────────────────────────────────────────────────
    triggerUnlockSuccess: () => ipcRenderer.send('unlock-success'),
    triggerUnlockFailed:  () => ipcRenderer.send('unlock-failed'),
    sendCommand: (commandStr) => ipcRenderer.send('backend-command', commandStr),
});
