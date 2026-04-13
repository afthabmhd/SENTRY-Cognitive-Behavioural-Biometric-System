const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');

const isDev = process.env.NODE_ENV === 'development' || !app.isPackaged;

let mainWindow;
let lockWindow = null;
let pythonProcess = null;
let lockEnabled = false;
let lockWatchdog = null;

// ─────────────────────────────────────────────────────────────────────────────
// Part H  —  Lock Window
// ─────────────────────────────────────────────────────────────────────────────

function createLockWindow() {
    if (lockWindow) return; // already open
    const { width, height } = require('electron').screen.getPrimaryDisplay().workAreaSize;
    lockWindow = new BrowserWindow({
        width,
        height,
        fullscreen: true,
        frame: false,
        alwaysOnTop: true,
        skipTaskbar: true,
        kiosk: true,
        resizable: false,
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            preload: path.join(__dirname, 'preload.js'),
        },
        backgroundColor: '#0a0a0f',
    });

    if (isDev) {
        lockWindow.loadURL('http://localhost:5173/#/lock');
    } else {
        lockWindow.loadFile(path.join(__dirname, 'dist', 'index.html'), { hash: '/lock' });
    }

    lockWindow.on('closed', () => {
        lockWindow = null;
    });
}

function triggerLock() {
    console.log('[Electron] Triggering lock window.');
    if (mainWindow) mainWindow.hide();
    createLockWindow();
    startLockWatchdog();
}

function triggerUnlock() {
    console.log('[Electron] Unlocking — restoring main window.');
    stopLockWatchdog();
    if (lockWindow) {
        lockWindow.close();
        lockWindow = null;
    }
    if (mainWindow) {
        mainWindow.show();
        mainWindow.focus();
    }
}

function startLockWatchdog() {
    stopLockWatchdog();
    lockWatchdog = setInterval(() => {
        if (lockWindow && !lockWindow.isDestroyed()) {
            lockWindow.show();
            lockWindow.focus();
        }
    }, 2000);
}

function stopLockWatchdog() {
    if (lockWatchdog) {
        clearInterval(lockWatchdog);
        lockWatchdog = null;
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Part G  —  Cognitive Probe Scheduler
// ─────────────────────────────────────────────────────────────────────────────

class ProbeScheduler {
    constructor(pythonSend, getMainWindow) {
        this._send = pythonSend;
        this._getWin = getMainWindow;
        this._enabled = false;
        this._timer = null;
        this._probeActive = false;
        this._probeId = 0;
        this._MIN_INTERVAL_MS = 30_000;  // 30 s
        this._MAX_INTERVAL_MS = 90_000;  // 90 s
        this._PROBE_DURATION_MS = 2_000; // 2 s window
    }

    enable(on) {
        this._enabled = on;
        if (on) {
            this._scheduleNext();
        } else {
            if (this._timer) { clearTimeout(this._timer); this._timer = null; }
        }
    }

    _scheduleNext() {
        if (!this._enabled) return;
        // Poisson-like: draw from exponential distribution
        const mean = (this._MIN_INTERVAL_MS + this._MAX_INTERVAL_MS) / 2;
        const delay = Math.max(this._MIN_INTERVAL_MS,
            Math.min(this._MAX_INTERVAL_MS, -mean * Math.log(Math.random())));
        this._timer = setTimeout(() => this._deliver(), delay);
    }

    _deliver() {
        this._scheduleNext();
        if (this._probeActive) return;
        if (lockWindow) return; // don't probe while locked
        const win = this._getWin();
        if (!win || !win.isFocused()) return;

        // Pick a displacement (20–60 px) in a random direction
        const angle = Math.random() * 2 * Math.PI;
        const disp = 20 + Math.floor(Math.random() * 40);
        const screen = require('electron').screen;
        const cursor = screen.getCursorScreenPoint();
        const dx = Math.round(Math.cos(angle) * disp);
        const dy = Math.round(Math.sin(angle) * disp);
        const origin = { x: cursor.x, y: cursor.y };
        const target = { x: cursor.x + dx, y: cursor.y + dy };

        this._probeActive = true;
        this._probeId++;

        const probe_id = `p${this._probeId}`;
        console.log(`[Probe] Delivering ${probe_id}: disp=${disp}px`);

        // Notify Python — begin capturing probe events
        this._send(JSON.stringify({
            command: 'PROBE_START',
            probe_id,
            origin,
            target,
            displacement: disp,
            direction: angle,
        }));

        // After window closes, notify Python to compute adaptation metrics
        setTimeout(() => {
            this._send(JSON.stringify({ command: 'PROBE_END', probe_id }));
            this._probeActive = false;
        }, this._PROBE_DURATION_MS);
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// App bootstrap
// ─────────────────────────────────────────────────────────────────────────────

app.whenReady().then(() => {
    mainWindow = new BrowserWindow({
        width: 1200,
        height: 800,
        minWidth: 1000,
        minHeight: 600,
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            preload: path.join(__dirname, 'preload.js')
        },
        backgroundColor: '#050505',
        autoHideMenuBar: true,
    });

    if (isDev) {
        mainWindow.loadURL('http://localhost:5173');
    } else {
        mainWindow.loadFile(path.join(__dirname, 'dist', 'index.html'));
    }

    // Start Python Backend Daemon & Node Auth Middleware
    const { spawn } = require('child_process');
    const pythonPath = path.join(__dirname, '..', 'venv', 'Scripts', 'python.exe');
    const scriptPath = path.join(__dirname, '..', 'main.py');
    const authScriptPath = path.join(__dirname, 'auth_server.js');

    let authProcess;

    // Helper to write to Python stdin
    const sendToPython = (str) => {
        if (pythonProcess && pythonProcess.stdin) {
            pythonProcess.stdin.write(str + '\n');
        }
    };

    const probeScheduler = new ProbeScheduler(sendToPython, () => mainWindow);

    try {
        // -u unbuffers stdout/stderr so we get real-time IPC
        pythonProcess = spawn(pythonPath, ['-u', scriptPath, '--user', '__INACTIVE__']);

        let stdoutBuffer = '';

        pythonProcess.stdout.on('data', (data) => {
            stdoutBuffer += data.toString();
            const lines = stdoutBuffer.split('\n');
            stdoutBuffer = lines.pop();

            lines.forEach(line => {
                const trimmed = line.trim();
                if (!trimmed.startsWith('{')) {
                    if (trimmed.length > 0) console.log(`[Python]: ${trimmed}`);
                    return;
                }
                try {
                    const parsed = JSON.parse(trimmed);

                    if (parsed.type === 'metrics' && mainWindow) {
                        mainWindow.webContents.send('telemetry-data', parsed.data);

                        // Part H: trigger lock window when state=LOCK and lock is enabled
                        if (parsed.data?.state === 'LOCK' && lockEnabled) {
                            triggerLock();
                        }
                    } else if (parsed.type === 'challenge_result') {
                        if (lockWindow) lockWindow.webContents.send('challenge-result', parsed.data);
                        if (mainWindow) mainWindow.webContents.send('challenge-result', parsed.data);
                    } else if (parsed.type === 'alert') {
                        if (mainWindow) mainWindow.webContents.send('sentinel-alert', parsed.data);
                    } else if (parsed.type === 'probe_result') {
                        if (mainWindow) mainWindow.webContents.send('probe-result', parsed.data);
                    }
                } catch (e) {
                    console.error(`[IPC Parse Error]: Could not parse JSON line: ${trimmed}`);
                }
            });
        });

        pythonProcess.stderr.on('data', (data) => console.error(`[Bio-Auth Err]: ${data.toString()}`));
    } catch (e) {
        console.error('Failed to spawn Python process.', e);
    }

    try {
        console.log('[Electron] Spawning isolated Auth Middleware...');
        authProcess = spawn('node', [authScriptPath]);
        authProcess.stdout.on('data', (data) => console.log(`[Auth]: ${data.toString().trim()}`));
        authProcess.stderr.on('data', (data) => console.error(`[Auth Err]: ${data.toString().trim()}`));
    } catch (e) {
        console.error('Failed to spawn Node Auth Middleware.', e);
    }

    // Clean up on exit
    app.on('before-quit', () => {
        probeScheduler.enable(false);
        stopLockWatchdog();
        if (pythonProcess) pythonProcess.kill();
        if (authProcess) authProcess.kill();
    });

    // ── IPC handlers ─────────────────────────────────────────────────────────

    ipcMain.on('backend-command', (_event, commandStr) => {
        try {
            const cmd = JSON.parse(commandStr);

            // SET_LOCK_ENABLED is intercepted here so main.js knows the lock state
            if (cmd.command === 'SET_LOCK_ENABLED') {
                lockEnabled = !!cmd.enabled;
            }

            // SET_PROBE_ENABLED toggles the probe scheduler without going to Python
            if (cmd.command === 'SET_PROBE_ENABLED') {
                probeScheduler.enable(!!cmd.enabled);
                return; // don't forward probe toggle to Python
            }

            // TRIGGER_LOCK is a frontend-only signal to open the lock window
            if (cmd.command === 'TRIGGER_LOCK') {
                triggerLock();
                return;
            }

            sendToPython(commandStr);
        } catch (_) {
            // Forward raw string on parse failure
            sendToPython(commandStr);
        }
    });

    // Lock window IPC
    ipcMain.on('unlock-success', () => {
        triggerUnlock();
    });

    ipcMain.on('unlock-failed', () => {
        // The lock screen resets itself; just make sure it stays visible
        if (lockWindow && !lockWindow.isDestroyed()) {
            lockWindow.webContents.send('reset-challenge');
        }
    });

    // Window focus tracking
    mainWindow.on('focus', () => sendToPython(JSON.stringify({ command: 'WINDOW_FOCUS', active: true })));
    mainWindow.on('blur',  () => sendToPython(JSON.stringify({ command: 'WINDOW_FOCUS', active: false })));

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) app.emit('ready');
    });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});
