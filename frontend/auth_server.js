const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcrypt');
const cors = require('cors');
const path = require('path');

const app = express();
const PORT = 3001;

// Middleware
app.use(cors());
// Parse incoming JSON requests explicitly
app.use(express.json());

// Initialize SQLite Database (Standalone for Auth)
const dbPath = path.join(__dirname, 'users.db');
const db = new sqlite3.Database(dbPath, (err) => {
    if (err) {
        console.error('[Auth Server] DB Error:', err.message);
    } else {
        console.log('[Auth Server] Connected to users.db SQLite database.');
        db.run(`
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT UNIQUE NOT NULL,
                password TEXT NOT NULL,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        `);
    }
});

// Task 5B — no seed user; first-run registration is handled by the React frontend
// (When GET /api/users returns [], AuthPage auto-opens the register modal)


// --- ROUTES ---

app.post('/api/register', (req, res) => {
    const { username, password } = req.body;

    if (!username || !password) {
        return res.status(400).json({ error: 'Username and password required' });
    }

    // --- Password Strength Validation ---
    const passwordErrors = [];
    if (password.length < 8) passwordErrors.push('at least 8 characters');
    if (!/[A-Z]/.test(password)) passwordErrors.push('one uppercase letter');
    if (!/[a-z]/.test(password)) passwordErrors.push('one lowercase letter');
    if (!/[0-9]/.test(password)) passwordErrors.push('one number');
    if (!/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?`~]/.test(password)) passwordErrors.push('one special character');

    if (passwordErrors.length > 0) {
        return res.status(400).json({ error: `Password must contain: ${passwordErrors.join(', ')}` });
    }

    bcrypt.hash(password, 10, (err, hash) => {
        if (err) return res.status(500).json({ error: 'Hashing error' });

        db.run('INSERT INTO users (username, password) VALUES (?, ?)', [username, hash], function (err) {
            if (err) {
                if (err.message.includes('UNIQUE constraint failed')) {
                    return res.status(409).json({ error: 'Username already exists' });
                }
                return res.status(500).json({ error: 'Database error' });
            }
            res.status(201).json({ message: 'User registered successfully', userId: this.lastID, username });
        });
    });
});

app.post('/api/login', (req, res) => {
    const { username, password } = req.body;

    if (!username || !password) {
        return res.status(400).json({ error: 'Username and password required' });
    }

    db.get('SELECT * FROM users WHERE username = ?', [username], (err, row) => {
        if (err) return res.status(500).json({ error: 'Database error' });

        if (!row) return res.status(401).json({ error: 'Invalid credentials' });

        bcrypt.compare(password, row.password, (err, result) => {
            if (err) return res.status(500).json({ error: 'Comparison error' });

            if (result) {
                // Successful Auth. The React app will now take this username and pass it to SENTRY via IPC
                res.status(200).json({ message: 'Login successful', username: row.username });
            } else {
                res.status(401).json({ error: 'Invalid credentials' });
            }
        });
    });
});

// Task 5C — internal token middleware for sensitive endpoints
const INTERNAL_TOKEN = process.env.BIOAUTH_INTERNAL_TOKEN || '';

function requireInternalToken(req, res, next) {
    if (!INTERNAL_TOKEN) return next(); // dev mode fallback: no token required
    const provided = req.headers['x-internal-token'];
    if (provided !== INTERNAL_TOKEN) {
        return res.status(401).json({ error: 'Unauthorized' });
    }
    return next();
}

app.get('/api/users', requireInternalToken, (req, res) => {
    // For the Admin drawer to list identities
    db.all('SELECT username, created_at FROM users', [], (err, rows) => {
        if (err) return res.status(500).json({ error: 'Database error' });
        res.status(200).json(rows);
    });
});

app.delete('/api/users/:username', requireInternalToken, (req, res) => {
    const { username } = req.params;

    // Prevent deleting the last user (lockout protection)
    db.get("SELECT COUNT(*) as count FROM users", (err, row) => {
        if (err) return res.status(500).json({ error: 'Database error' });
        if (row.count <= 1) {
            return res.status(400).json({ error: 'Cannot delete the last remaining user' });
        }

        db.run('DELETE FROM users WHERE username = ?', [username], function (err) {
            if (err) return res.status(500).json({ error: 'Database error' });
            if (this.changes === 0) return res.status(404).json({ error: 'User not found' });
            res.status(200).json({ message: `User '${username}' deleted` });
        });
    });
});

app.listen(PORT, () => {
    console.log(`[Auth Server] Running on http://localhost:${PORT}`);
});
