const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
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
    triggerUnlockSuccess: () => ipcRenderer.send('unlock-success'),
    triggerUnlockFailed:  () => ipcRenderer.send('unlock-failed'),
    sendCommand: (commandStr) => ipcRenderer.send('backend-command', commandStr)
});
