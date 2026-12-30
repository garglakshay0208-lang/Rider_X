import React, { useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, KeyRound, Lock, Phone, ShieldAlert } from 'lucide-react';
import { api } from '../api';
import { loadPendingMfaChallenge, MfaChallengeResponse, useAuth } from '../context/AuthContext';
import { isValidRecoveryCode, normalizePhone10 } from '../lib/validation';
import { PublicNavbar } from '../components/PublicNavbar';
import { PublicFooter } from '../components/PublicFooter';

export const RecoveryCodePage: React.FC = () => {
  const { setSession } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [params] = useSearchParams();
  const tokenFromUrl = params.get('token') || '';

  const [challenge] = useState<MfaChallengeResponse | null>(
    (location.state as { challenge?: MfaChallengeResponse } | null)?.challenge ||
      loadPendingMfaChallenge(),
  );

  const [tab, setTab] = useState<'backup' | 'lost_device'>(tokenFromUrl ? 'lost_device' : 'backup');
  const [recoveryCode, setRecoveryCode] = useState('');

  // Lost device identity proof state
  const [phone, setPhone] = useState('');
  const [bootstrapSecret, setBootstrapSecret] = useState('');
  const [completeToken, setCompleteToken] = useState(tokenFromUrl);
  const [completePassword, setCompletePassword] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  const routeAfterAuth = (userRole: string) => {
    if (userRole === 'admin') navigate('/admin', { replace: true });
    else if (userRole === 'driver') navigate('/driver', { replace: true });
    else navigate('/dashboard', { replace: true });
  };

  const handleBackupCodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challenge?.mfa_challenge_token) {
      setError('Sign in with your email and password first.');
      return;
    }
    if (!isValidRecoveryCode(recoveryCode)) {
      setError('Enter a valid backup recovery code (format: XXXXX-XXXXX).');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await api.post('/auth/2fa/verify', {
        mfa_challenge_token: challenge.mfa_challenge_token,
        recovery_code: recoveryCode.trim().toUpperCase(),
      });
      setSession(res.data.token, res.data.user, res.data.refresh_token);
      routeAfterAuth(res.data.user.role);
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Invalid or already used recovery code.');
    } finally {
      setBusy(false);
    }
  };

  const handleLostDeviceRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challenge?.mfa_challenge_token) {
      setError('First complete Step 1 login (email & password) on the Sign In page.');
      return;
    }
    const cleanPhone = normalizePhone10(phone);
    if (cleanPhone.length !== 10) {
      setError('Enter your registered 10-digit mobile number.');
      return;
    }
    setBusy(true);
    setError('');
    setInfoMsg('');
    try {
      const res = await api.post('/auth/2fa/recovery/request', {
        mfa_challenge_token: challenge.mfa_challenge_token,
        phone: cleanPhone,
        email: challenge.email || '',
        bootstrap_secret: bootstrapSecret.trim() || undefined,
      });
      setInfoMsg(res.data.message);
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Identity verification failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleLostDeviceComplete = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    setInfoMsg('');
    try {
      const res = await api.post('/auth/2fa/recovery/complete', {
        token: completeToken.trim(),
        phone: normalizePhone10(phone),
        password: completePassword,
      });
      setInfoMsg(res.data.message);
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Could not complete lost-device recovery.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen rx-bg rx-adaptive flex flex-col">
      <PublicNavbar />

      <main className="flex-1 mx-auto max-w-lg w-full px-4 py-12 flex items-center">
        <div className="glass-card rounded-xl p-6 sm:p-8 w-full space-y-5 shadow-sm">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold rx-accent-text">
              <ShieldAlert className="w-4 h-4" /> Two-Step Account Recovery
            </div>
            <h1 className="text-2xl font-bold tracking-tight">Backup Code &amp; Device Recovery</h1>
            <p className="text-xs opacity-75">
              Use one of your single-use <code>XXXXX-XXXXX</code> backup codes or verify additional identity details if your phone was lost.
            </p>
          </div>

          <div className="grid grid-cols-2 rounded-md border p-1" style={{ borderColor: 'var(--rx-border-subtle)' }}>
            <button
              type="button"
              onClick={() => {
                setTab('backup');
                setError('');
                setInfoMsg('');
              }}
              className={`rounded py-2 text-xs font-semibold ${
                tab === 'backup' ? 'rx-accent-pill' : 'opacity-70 hover:opacity-100'
              }`}
            >
              Backup Recovery Code
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('lost_device');
                setError('');
                setInfoMsg('');
              }}
              className={`rounded py-2 text-xs font-semibold ${
                tab === 'lost_device' ? 'rx-accent-pill' : 'opacity-70 hover:opacity-100'
              }`}
            >
              Lost Authenticator Device
            </button>
          </div>

          {error && (
            <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs font-medium text-rose-600">
              {error}
            </div>
          )}

          {infoMsg && (
            <div className="rounded-md border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-700 flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{infoMsg}</span>
            </div>
          )}

          {tab === 'backup' ? (
            !challenge?.mfa_challenge_token ? (
              <div className="space-y-3 text-xs">
                <p className="opacity-75">Sign in with your email and password first before entering a backup recovery code.</p>
                <Link to="/auth" className="rx-btn-primary block text-center rounded-md py-2.5 text-xs">
                  Go to Sign In
                </Link>
              </div>
            ) : (
              <form onSubmit={handleBackupCodeSubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold opacity-75 mb-1">
                    Single-Use Recovery Code
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 opacity-50 absolute left-3 top-3" />
                    <input
                      required
                      value={recoveryCode}
                      onChange={(e) => setRecoveryCode(e.target.value.toUpperCase())}
                      placeholder="XXXXX-XXXXX"
                      className="input-field !pl-9 text-center font-mono text-base tracking-widest"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="rx-btn-primary w-full rounded-md py-2.5 text-sm disabled:opacity-60"
                >
                  {busy ? 'Verifying Code...' : 'Sign In with Recovery Code'}
                </button>
              </form>
            )
          ) : tokenFromUrl || completeToken ? (
            <form onSubmit={handleLostDeviceComplete} className="space-y-4">
              <div className="text-xs opacity-75">
                Confirm your identity with both your registered 10-digit mobile number and current account password to reset your lost authenticator.
              </div>
              {!tokenFromUrl && (
                <div>
                  <label className="block text-xs font-semibold opacity-75 mb-1">Recovery Token</label>
                  <input
                    required
                    value={completeToken}
                    onChange={(e) => setCompleteToken(e.target.value)}
                    placeholder="rxrec_..."
                    className="input-field font-mono text-xs"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold opacity-75 mb-1">Registered 10-Digit Phone</label>
                <div className="relative">
                  <Phone className="w-4 h-4 opacity-50 absolute left-3 top-3" />
                  <input
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="98XXXXXXXX"
                    className="input-field !pl-9"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold opacity-75 mb-1">Current Password</label>
                <div className="relative">
                  <Lock className="w-4 h-4 opacity-50 absolute left-3 top-3" />
                  <input
                    required
                    type="password"
                    value={completePassword}
                    onChange={(e) => setCompletePassword(e.target.value)}
                    placeholder="Your account password"
                    className="input-field !pl-9"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="rx-btn-primary w-full rounded-md py-2.5 text-sm disabled:opacity-60"
              >
                {busy ? 'Completing Recovery...' : 'Clear Lost 2FA Device & Revoke Sessions'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleLostDeviceRequest} className="space-y-4">
              <div className="text-xs opacity-75 leading-relaxed">
                Additional identity proof is required: password verification (Step 1), registered mobile number check, and verified email confirmation (or Super Admin review for Administrator / unverified accounts).
              </div>
              <div>
                <label className="block text-xs font-semibold opacity-75 mb-1">
                  Registered 10-Digit Mobile Number
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 opacity-50 absolute left-3 top-3" />
                  <input
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="Enter mobile number on file"
                    className="input-field !pl-9"
                  />
                </div>
              </div>
              {challenge?.admin_role === 'SUPER_ADMIN' && (
                <div>
                  <label className="block text-xs font-semibold opacity-75 mb-1">
                    Platform Bootstrap Secret (Super Admin Protected Recovery)
                  </label>
                  <input
                    type="password"
                    value={bootstrapSecret}
                    onChange={(e) => setBootstrapSecret(e.target.value)}
                    placeholder="Required for Super Admin device recovery"
                    className="input-field"
                  />
                </div>
              )}
              <button
                type="submit"
                disabled={busy || !challenge?.mfa_challenge_token}
                className="rx-btn-primary w-full rounded-md py-2.5 text-sm disabled:opacity-60"
              >
                {busy ? 'Submitting Verification...' : 'Verify Identity & Request Recovery'}
              </button>
            </form>
          )}

          <div className="pt-3 border-t flex items-center justify-between text-xs" style={{ borderColor: 'var(--rx-border-subtle)' }}>
            <Link to="/auth/2fa" className="inline-flex items-center gap-1 font-semibold rx-accent-text hover:underline">
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Authenticator Code
            </Link>
            <Link to="/auth" className="opacity-75 hover:opacity-100">
              Sign In Page
            </Link>
          </div>
        </div>
      </main>

      <PublicFooter />
    </div>
  );
};
