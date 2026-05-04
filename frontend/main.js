const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs   = require('fs');
const { randomUUID } = require('crypto');

const isDev = process.env.NODE_ENV === 'development' || !app.isPackaged;

let mainWindow;
let lockWindow      = null;
let pythonProcess   = null;
let lockEnabled     = true;
let lockWatchdog    = null;
let lastActiveUser  = '__INACTIVE__';       // track for respawn re-send
let respawnCount    = 0;
let respawnWindowStart = 0;
let lastTelemetryAt = 0;                    // Task 5E watchdog
let backendOnline   = false;

// Task 5C — shared secret token (generated fresh each launch)
const internalToken = randomUUID();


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

        // Task 4A — also notify renderer so ProbeIndicator can render the stimulus
        win = this._getWin();
        if (win && !win.isDestroyed()) {
            // Convert screen-space target coords to window-relative coords
            const winBounds = win.getBounds();
            const winRelX = target.x - winBounds.x;
            const winRelY = target.y - winBounds.y;
            win.webContents.send('probe-start', {
                x: winRelX,
                y: winRelY,
                duration: this._PROBE_DURATION_MS,
            });
        }

        // After window closes, notify Python to compute adaptation metrics
        setTimeout(() => {
            this._send(JSON.stringify({ command: 'PROBE_END', probe_id }));
            this._probeActive = false;
            const w = this._getWin();
            if (w && !w.isDestroyed()) w.webContents.send('probe-end', {});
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

    // Task 2D — pass writable user-data dir to Python so .pkl and data files
    // land in a writable location in packaged builds.
    const bioauthDataDir = app.getPath('userData');
    const scriptPath     = path.join(__dirname, '..', 'main.py');
    const authScriptPath = path.join(__dirname, 'auth_server.js');

    // Task 3B — robust Python executable resolution
    function resolvePythonPath() {
        const candidates = [
            path.join(__dirname, '..', 'venv', 'Scripts', 'python.exe'), // Windows venv
            path.join(__dirname, '..', 'venv', 'bin', 'python3'),         // Unix venv
            'python3',
            'python',
        ];
        for (const candidate of candidates) {
            try {
                // For absolute paths check existence; for bare names trust PATH
                if (path.isAbsolute(candidate)) {
                    if (fs.existsSync(candidate)) { return candidate; }
                } else {
                    return candidate; // will fail at spawn if not on PATH
                }
            } catch (_) { /* skip */ }
        }
        return null;
    }

    const pythonPath = resolvePythonPath();
    console.log(`[Electron] Resolved Python: ${pythonPath}`);

    if (!pythonPath) {
        dialog.showErrorBox(
            'Bio-Auth — Python Not Found',
            'Could not locate a Python executable.\n\nEnsure the virtual environment is set up at venv/ relative to main.py, or that python3 is on your PATH.'
        );
    }

    let authProcess;

    // Helper to write to Python stdin
    const sendToPython = (str) => {
        if (pythonProcess && pythonProcess.stdin) {
            pythonProcess.stdin.write(str + '\n');
        }
    };

    // Task 3C — spawn (and re-spawn) Python process
    function spawnPython(userArg = '__INACTIVE__') {
        if (!pythonPath) return;
        lastActiveUser = userArg;
        pythonProcess = spawn(
            pythonPath,
            ['-u', scriptPath, '--user', userArg],
            { env: { ...process.env, BIOAUTH_DATA_DIR: bioauthDataDir, BIOAUTH_INTERNAL_TOKEN: internalToken } }
        );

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
                        // Task 5E — update telemetry heartbeat
                        lastTelemetryAt = Date.now();
                        if (!backendOnline) {
                            backendOnline = true;
                            mainWindow.webContents.send('backend-status', { status: 'online' });
                        }
                        mainWindow.webContents.send('telemetry-data', parsed.data);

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

        // Task 3C — respawn on unexpected exit (cap: 3 within 60s)
        pythonProcess.on('exit', (code, signal) => {
            if (code === 0 || signal === 'SIGTERM') return; // intentional exit
            const now = Date.now();
            if (now - respawnWindowStart > 60000) { respawnCount = 0; respawnWindowStart = now; }
            respawnCount++;
            if (respawnCount > 3) {
                console.error('[Electron] Python crashed 3 times in 60s — not respawning.');
                if (mainWindow) mainWindow.webContents.send('sentinel-alert', { message: 'SYSTEM: Backend crashed repeatedly. Restart the application.' });
                return;
            }
            console.warn(`[Electron] Python exited unexpectedly (code ${code}). Respawning in 1.5s (attempt ${respawnCount}/3)...`);
            if (mainWindow) mainWindow.webContents.send('sentinel-alert', { message: `SYSTEM: Backend reconnecting (attempt ${respawnCount}/3)...` });
            setTimeout(() => {
                spawnPython(lastActiveUser);
                // Re-send last known user and lock state
                setTimeout(() => {
                    sendToPython(JSON.stringify({ command: 'SET_USER', user: lastActiveUser }));
                    sendToPython(JSON.stringify({ command: 'SET_LOCK_ENABLED', enabled: lockEnabled }));
                }, 500);
            }, 1500);
        });
    }

    const probeScheduler = new ProbeScheduler(sendToPython, () => mainWindow);

    try {
        spawnPython('__INACTIVE__');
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

    // Task 5E — telemetry watchdog: send offline/online status to renderer
    const telemetryWatchdog = setInterval(() => {
        if (!mainWindow) return;
        const stale = Date.now() - lastTelemetryAt > 15000 && lastTelemetryAt > 0;
        if (stale && backendOnline) {
            backendOnline = false;
            mainWindow.webContents.send('backend-status', { status: 'offline' });
        }
    }, 10000);

    // Task 5D — session persistence helpers
    const sessionFile = path.join(app.getPath('userData'), 'session.json');
    ipcMain.handle('session-read', () => {
        try {
            if (!fs.existsSync(sessionFile)) return null;
            const data = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
            if (data.expiry && Date.now() > data.expiry) {
                fs.unlinkSync(sessionFile);
                return null;
            }
            return data;
        } catch (_) { return null; }
    });
    ipcMain.handle('session-write', (_e, username) => {
        const data = { username, expiry: Date.now() + 24 * 60 * 60 * 1000 };
        fs.writeFileSync(sessionFile, JSON.stringify(data));
        lastActiveUser = username;
    });
    ipcMain.handle('session-clear', () => {
        try { fs.unlinkSync(sessionFile); } catch (_) {}
    });

    // Task 5F — forensic log persistence helpers (max 500 entries)
    const logFile = path.join(app.getPath('userData'), 'sentry_events.json');
    ipcMain.handle('log-read', () => {
        try {
            if (!fs.existsSync(logFile)) return [];
            return JSON.parse(fs.readFileSync(logFile, 'utf8'));
        } catch (_) { return []; }
    });
    ipcMain.handle('log-append', (_e, entries) => {
        try {
            let existing = [];
            if (fs.existsSync(logFile)) existing = JSON.parse(fs.readFileSync(logFile, 'utf8'));
            const merged = [...existing, ...entries].slice(-500);
            fs.writeFileSync(logFile, JSON.stringify(merged));
        } catch (_) {}
    });

    // Task 5C — expose internal token to renderer
    ipcMain.handle('get-internal-token', () => internalToken);

    // Clean up on exit
    app.on('before-quit', () => {
        clearInterval(telemetryWatchdog);
        probeScheduler.enable(false);
        stopLockWatchdog();
        if (pythonProcess) pythonProcess.kill('SIGTERM');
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

            // SET_PROBE_ENABLED toggles the probe scheduler and notifies Python (Task 3D)
            if (cmd.command === 'SET_PROBE_ENABLED') {
                probeScheduler.enable(!!cmd.enabled);
                sendToPython(commandStr); // Python needs to know to gate the adapt sub-model
                return;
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

    // Harden against dismissal while locked — block main window close
    mainWindow.on('close', (event) => {
        if (lockWindow && !lockWindow.isDestroyed()) {
            event.preventDefault();
            lockWindow.show();
            lockWindow.focus();
        }
    });

    // Window focus tracking
    mainWindow.on('focus', () => sendToPython(JSON.stringify({ command: 'WINDOW_FOCUS', active: true })));
    mainWindow.on('blur',  () => sendToPython(JSON.stringify({ command: 'WINDOW_FOCUS', active: false })));

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) app.emit('ready');
    });
});

// Block app-level quit while lock window is active
app.on('before-quit', (event) => {
    if (lockWindow && !lockWindow.isDestroyed()) {
        event.preventDefault();
        lockWindow.show();
        lockWindow.focus();
    }
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});
