import { useState, useEffect } from 'react';
import { User, Shield, KeyRound, Plus, Trash2, X, Users } from 'lucide-react';

const AuthPage = ({ onLogin }) => {
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [authError, setAuthError] = useState('');

    // Modal state
    const [activeModal, setActiveModal] = useState(null); // 'register' | 'manage' | null

    // Register modal state
    const [newUsername, setNewUsername] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [registerError, setRegisterError] = useState('');
    const [registerSuccess, setRegisterSuccess] = useState('');

    // Manage modal state
    const [users, setUsers] = useState([]);
    const [confirmDelete, setConfirmDelete] = useState(null); // username pending deletion
    const [manageError, setManageError] = useState('');
    const [internalToken, setInternalToken] = useState('');     // Task 5C
    const [isFirstRun, setIsFirstRun] = useState(false);       // Task 5B

    // Password strength rules
    const passwordRules = [
        { label: 'At least 8 characters', test: (p) => p.length >= 8 },
        { label: 'One uppercase letter', test: (p) => /[A-Z]/.test(p) },
        { label: 'One lowercase letter', test: (p) => /[a-z]/.test(p) },
        { label: 'One number', test: (p) => /[0-9]/.test(p) },
        { label: 'One special character', test: (p) => /[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?`~]/.test(p) },
    ];

    const isPasswordValid = newPassword.length > 0 && passwordRules.every(r => r.test(newPassword));

    // Task 5C: fetch internal token from Electron preload on mount
    useEffect(() => {
        window.electronAPI?.getInternalToken?.().then((token) => {
            setInternalToken(token || '');
            // Task 5B: check if users list is empty — first-run flow
            fetch('http://localhost:3001/api/users', {
                headers: token ? { 'X-Internal-Token': token } : {}
            })
                .then(r => r.json())
                .then(data => {
                    if (Array.isArray(data) && data.length === 0) {
                        setIsFirstRun(true);
                        setActiveModal('register');
                    }
                })
                .catch(() => {});
        });
    }, []);

    const fetchUsers = async () => {
        try {
            const res = await fetch('http://localhost:3001/api/users', {
                headers: internalToken ? { 'X-Internal-Token': internalToken } : {}
            });
            const data = await res.json();
            setUsers(data);
        } catch (e) {
            console.error("Auth server offline", e);
        }
    };

    const handleLogin = async (e) => {
        e.preventDefault();
        setAuthError('');
        try {
            const res = await fetch('http://localhost:3001/api/login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username, password })
            });
            const data = await res.json();
            if (res.ok) {
                onLogin(data.username);
            } else {
                setAuthError(data.error || 'Login failed');
            }
        } catch (e) {
            setAuthError('Middleware Offline. Starting daemon...');
        }
    };

    const handleRegister = async (e) => {
        e.preventDefault();
        setRegisterError('');
        setRegisterSuccess('');

        if (!isPasswordValid) {
            setRegisterError('Password does not meet all requirements.');
            return;
        }

        try {
            const res = await fetch('http://localhost:3001/api/register', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username: newUsername, password: newPassword })
            });
            if (res.ok) {
                setRegisterSuccess(`Profile "${newUsername}" created successfully.`);
                setNewUsername('');
                setNewPassword('');
                setRegisterError('');
            } else {
                const data = await res.json();
                setRegisterError(data.error);
            }
        } catch (e) {
            setRegisterError("Error connecting to Auth middleware");
        }
    };

    const handleDelete = async (targetUsername) => {
        setManageError('');
        try {
            const res = await fetch(`http://localhost:3001/api/users/${encodeURIComponent(targetUsername)}`, {
                method: 'DELETE',
                headers: internalToken ? { 'X-Internal-Token': internalToken } : {}
            });
            if (res.ok) {
                setConfirmDelete(null);
                fetchUsers();
            } else {
                const data = await res.json();
                setManageError(data.error);
            }
        } catch (e) {
            setManageError("Error connecting to Auth middleware");
        }
    };

    const openModal = (modal) => {
        setActiveModal(modal);
        setRegisterError('');
        setRegisterSuccess('');
        setManageError('');
        setNewUsername('');
        setNewPassword('');
        setConfirmDelete(null);
        if (modal === 'manage') fetchUsers();
    };

    const closeModal = () => {
        setActiveModal(null);
        setConfirmDelete(null);
    };

    return (
        <div style={styles.container}>
            <div style={styles.backgroundBlur}></div>

            {/* Login Card */}
            <div className="glass-panel" style={styles.authCard}>
                <div style={styles.header}>
                    <Shield size={38} color="var(--accent-cyan)" style={styles.logo} />
                    <h1 style={styles.title}>SENTRY</h1>
                    <span style={styles.subtitle}>Biometric Guard</span>
                </div>

                <form onSubmit={handleLogin} style={styles.form}>
                    <div style={styles.inputGroup}>
                        <User size={18} style={styles.icon} />
                        <input
                            type="text"
                            placeholder="Username"
                            value={username}
                            onChange={(e) => setUsername(e.target.value)}
                            style={styles.input}
                            autoFocus
                        />
                    </div>

                    <div style={styles.inputGroup}>
                        <KeyRound size={18} style={styles.icon} />
                        <input
                            type="password"
                            placeholder="Passphrase"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            style={styles.input}
                        />
                    </div>

                    {authError && <div style={{ color: 'var(--accent-magenta)', fontSize: '12px', textAlign: 'center' }}>{authError}</div>}

                    <button type="submit" className="btn-glow glow-cyan" style={styles.loginBtn}>
                        [ INITIALIZE SECURE LINK ]
                    </button>
                </form>

                {/* Admin Action Buttons */}
                <div style={styles.actionRow}>
                    <button
                        className="btn-glow"
                        style={styles.actionBtn}
                        onClick={() => openModal('register')}
                    >
                        <Plus size={14} style={{ marginRight: 6, verticalAlign: 'middle' }} />
                        Register Profile
                    </button>
                    <button
                        className="btn-glow"
                        style={styles.actionBtn}
                        onClick={() => openModal('manage')}
                    >
                        <Users size={14} style={{ marginRight: 6, verticalAlign: 'middle' }} />
                        Manage Profiles
                    </button>
                </div>
            </div>

            {/* ===== REGISTER PROFILE MODAL ===== */}
            {activeModal === 'register' && (
                <div style={styles.modalOverlay} onClick={closeModal}>
                    <div className="glass-panel" style={styles.modalCard} onClick={e => e.stopPropagation()}>
                        <div style={styles.modalHeader}>
                            <h2 style={styles.modalTitle}>
                                <Plus size={20} style={{ marginRight: 8, color: 'var(--accent-cyan)' }} />
                                {isFirstRun ? 'Create Your First Account' : 'Register New Profile'}
                            </h2>
                            {!isFirstRun && <button onClick={closeModal} style={styles.closeBtn}>×</button>}
                        </div>

                        {isFirstRun && (
                            <div style={{ padding: '10px 14px', marginBottom: 8, background: 'rgba(99,102,241,0.10)', border: '1px solid rgba(99,102,241,0.3)', borderRadius: 6, fontSize: 13, color: '#a5b4fc' }}>
                                No accounts found. Create your first account to get started. This account will be the administrator.
                            </div>
                        )}

                        <form onSubmit={handleRegister} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                            <div style={styles.inputGroup}>
                                <User size={16} style={styles.icon} />
                                <input
                                    style={styles.input}
                                    placeholder="Username"
                                    value={newUsername}
                                    onChange={e => setNewUsername(e.target.value)}
                                    required
                                    autoFocus
                                />
                            </div>

                            <div style={styles.inputGroup}>
                                <KeyRound size={16} style={styles.icon} />
                                <input
                                    style={styles.input}
                                    type="password"
                                    placeholder="Password"
                                    value={newPassword}
                                    onChange={e => setNewPassword(e.target.value)}
                                    required
                                />
                            </div>

                            {/* Password Strength Checklist */}
                            {newPassword.length > 0 && (
                                <div style={styles.passwordRules}>
                                    {passwordRules.map((rule, i) => {
                                        const passed = rule.test(newPassword);
                                        return (
                                            <div key={i} style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '6px',
                                                fontSize: '0.72rem',
                                                fontFamily: 'var(--font-mono)',
                                                color: passed ? '#00ffa2' : 'rgba(255, 80, 80, 0.6)',
                                                transition: 'color 0.3s ease',
                                            }}>
                                                <span>{passed ? '✔' : '✘'}</span>
                                                <span>{rule.label}</span>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}

                            {registerError && (
                                <div style={{ color: 'var(--accent-magenta)', fontSize: '11px', textAlign: 'center' }}>
                                    {registerError}
                                </div>
                            )}

                            {registerSuccess && (
                                <div style={{ color: '#00ffa2', fontSize: '11px', textAlign: 'center' }}>
                                    {registerSuccess}
                                </div>
                            )}

                            <button
                                type="submit"
                                className="btn-glow glow-cyan"
                                style={{
                                    padding: '12px',
                                    fontSize: '0.9rem',
                                    letterSpacing: '1px',
                                    opacity: isPasswordValid ? 1 : 0.35,
                                    pointerEvents: isPasswordValid ? 'auto' : 'none',
                                }}
                                disabled={!isPasswordValid}
                            >
                                [ CREATE PROFILE ]
                            </button>
                        </form>
                    </div>
                </div>
            )}

            {/* ===== MANAGE PROFILES MODAL ===== */}
            {activeModal === 'manage' && (
                <div style={styles.modalOverlay} onClick={closeModal}>
                    <div className="glass-panel" style={styles.modalCard} onClick={e => e.stopPropagation()}>
                        <div style={styles.modalHeader}>
                            <h2 style={styles.modalTitle}>
                                <Users size={20} style={{ marginRight: 8, color: 'var(--accent-magenta)' }} />
                                Authorized Profiles
                            </h2>
                            <button onClick={closeModal} style={styles.closeBtn}>×</button>
                        </div>

                        {manageError && (
                            <div style={{ color: 'var(--accent-magenta)', fontSize: '11px', textAlign: 'center', marginBottom: '10px' }}>
                                {manageError}
                            </div>
                        )}

                        <div style={styles.userListContainer}>
                            {users.length === 0 ? (
                                <div style={{ color: 'var(--text-dim)', textAlign: 'center', padding: '2rem', fontSize: '0.85rem' }}>
                                    No profiles found.
                                </div>
                            ) : (
                                users.map(u => (
                                    <div key={u.username} style={styles.userRow}>
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                                            <span style={{ color: 'var(--text-main)', fontSize: '0.9rem' }}>{u.username}</span>
                                            <span style={{ color: 'var(--text-dim)', fontSize: '0.65rem' }}>
                                                Registered: {new Date(u.created_at).toLocaleDateString()}
                                            </span>
                                        </div>

                                        {confirmDelete === u.username ? (
                                            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                                                <span style={{ fontSize: '0.7rem', color: 'var(--accent-magenta)' }}>Confirm?</span>
                                                <button
                                                    onClick={() => handleDelete(u.username)}
                                                    style={{ ...styles.deleteConfirmBtn, color: '#ff4444', borderColor: '#ff4444' }}
                                                >
                                                    YES
                                                </button>
                                                <button
                                                    onClick={() => setConfirmDelete(null)}
                                                    style={{ ...styles.deleteConfirmBtn, color: 'var(--text-dim)', borderColor: 'var(--border-light)' }}
                                                >
                                                    NO
                                                </button>
                                            </div>
                                        ) : (
                                            <button
                                                onClick={() => setConfirmDelete(u.username)}
                                                style={styles.trashBtn}
                                                title="Delete profile"
                                            >
                                                <Trash2 size={14} />
                                            </button>
                                        )}
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

const styles = {
    container: {
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
        background: 'radial-gradient(circle at center, #1a0b2e 0%, #050505 100%)',
    },
    backgroundBlur: {
        position: 'absolute',
        top: 0, left: 0, right: 0, bottom: 0,
        // Task 5A — replaced Unsplash CDN with local CSS pattern (works offline)
        background: `
            radial-gradient(ellipse at 20% 50%, rgba(99,102,241,0.18) 0%, transparent 60%),
            radial-gradient(ellipse at 80% 20%, rgba(0,255,255,0.10) 0%, transparent 50%),
            radial-gradient(ellipse at 60% 80%, rgba(139,92,246,0.12) 0%, transparent 55%)
        `,
        zIndex: 0

    },
    authCard: {
        padding: '2.5rem',
        width: '400px',
        zIndex: 1,
        position: 'relative',
        boxShadow: '0 20px 50px rgba(0,0,0,0.5)',
    },
    header: {
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        marginBottom: '2rem'
    },
    logo: {
        marginBottom: '1rem',
        filter: 'drop-shadow(0 0 8px rgba(0, 255, 255, 0.6))'
    },
    title: {
        fontSize: '1.5rem',
        fontWeight: '700',
        letterSpacing: '2px',
        margin: 0
    },
    subtitle: {
        color: 'var(--text-dim)',
        fontSize: '0.9rem',
        fontWeight: '400',
        display: 'block',
        textAlign: 'center',
        marginTop: '8px',
        letterSpacing: '5px',
        textTransform: 'uppercase'
    },
    form: {
        display: 'flex',
        flexDirection: 'column',
        gap: '1.5rem'
    },
    inputGroup: {
        position: 'relative',
        display: 'flex',
        alignItems: 'center'
    },
    icon: {
        position: 'absolute',
        left: '12px',
        color: 'var(--accent-cyan)',
        opacity: 0.7
    },
    input: {
        width: '100%',
        background: 'rgba(0, 0, 0, 0.4)',
        border: '1px solid var(--border-light)',
        color: 'var(--text-main)',
        padding: '12px 12px 12px 40px',
        fontFamily: 'var(--font-mono)',
        fontSize: '0.9rem',
        outline: 'none',
        transition: 'border-color 0.3s ease',
    },
    loginBtn: {
        marginTop: '1rem',
        padding: '14px',
        fontSize: '1rem',
        letterSpacing: '1px'
    },
    actionRow: {
        marginTop: '2rem',
        display: 'flex',
        gap: '10px',
        borderTop: '1px solid var(--border-light)',
        paddingTop: '1.2rem',
    },
    actionBtn: {
        flex: 1,
        fontSize: '0.75rem',
        padding: '10px 8px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: 'var(--text-dim)',
    },
    // Modal styles
    modalOverlay: {
        position: 'fixed',
        top: 0, left: 0, right: 0, bottom: 0,
        backgroundColor: 'rgba(0, 0, 0, 0.85)',
        zIndex: 1000,
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        backdropFilter: 'blur(8px)',
    },
    modalCard: {
        width: '440px',
        maxHeight: '80vh',
        padding: '2rem',
        border: '1px solid rgba(255, 255, 255, 0.15)',
        boxShadow: '0 30px 80px rgba(0,0,0,0.7)',
        overflowY: 'auto',
    },
    modalHeader: {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: '1.5rem',
    },
    modalTitle: {
        margin: 0,
        fontSize: '1rem',
        fontWeight: '700',
        letterSpacing: '1px',
        display: 'flex',
        alignItems: 'center',
    },
    closeBtn: {
        background: 'transparent',
        border: 'none',
        color: 'var(--text-dim)',
        fontSize: '1.5rem',
        cursor: 'pointer',
        transition: 'color 0.2s',
        lineHeight: 1,
    },
    passwordRules: {
        display: 'flex',
        flexDirection: 'column',
        gap: '3px',
        padding: '8px 10px',
        background: 'rgba(0, 0, 0, 0.3)',
        border: '1px solid rgba(255, 255, 255, 0.06)',
        borderRadius: '4px',
    },
    // Manage modal
    userListContainer: {
        display: 'flex',
        flexDirection: 'column',
        gap: '2px',
    },
    userRow: {
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        padding: '10px 12px',
        background: 'rgba(255, 255, 255, 0.03)',
        borderRadius: '4px',
        border: '1px solid rgba(255, 255, 255, 0.05)',
        transition: 'background 0.2s',
    },
    trashBtn: {
        background: 'transparent',
        border: '1px solid rgba(255, 80, 80, 0.3)',
        color: 'rgba(255, 80, 80, 0.6)',
        padding: '6px 8px',
        borderRadius: '4px',
        cursor: 'pointer',
        transition: 'all 0.2s',
        display: 'flex',
        alignItems: 'center',
    },
    deleteConfirmBtn: {
        background: 'transparent',
        border: '1px solid',
        padding: '3px 10px',
        borderRadius: '3px',
        cursor: 'pointer',
        fontSize: '0.7rem',
        fontFamily: 'var(--font-mono)',
        fontWeight: 'bold',
    },
};

export default AuthPage;
