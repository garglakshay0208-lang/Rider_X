import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, KeyRound, ShieldCheck } from 'lucide-react';
import { api } from '../api';
import {
  clearPendingMfaChallenge,
  loadPendingMfaChallenge,
  MfaChallengeResponse,
  useAuth,
} from '../context/AuthContext';
import { isValidTotpCode } from '../lib/validation';
import { PublicNavbar } from '../components/PublicNavbar';
import { PublicFooter } from '../components/PublicFooter';

export const TwoFactorChallengePage: React.FC = () => {
  const { setSession } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const initialChallenge =
    (location.state as { challenge?: MfaChallengeResponse } | null)?.challenge ||
    loadPendingMfaChallenge();

  const [challenge] = useState<MfaChallengeResponse | null>(initialChallenge);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (challenge?.mfa_setup_required) {
      navigate('/security/2fa', { state: { challenge }, replace: true });
    }
  }, [challenge, navigate]);

  const routeAfterAuth = (userRole: string) => {
    if (userRole === 'admin') navigate('/admin', { replace: true });
    else if (userRole === 'driver') navigate('/driver', { replace: true });
    else navigate('/dashboard', { replace: true });
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challenge?.mfa_challenge_token) {
      setError('Login verification session expired. Please sign in again.');
      return;
    }
    if (!isValidTotpCode(code)) {
      setError('Please enter the 6-digit code from your authenticator app.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await api.post('/auth/2fa/verify', {
        mfa_challenge_token: challenge.mfa_challenge_token,
        code: code.trim(),
      });
      setSession(res.data.token, res.data.user, res.data.refresh_token);
      routeAfterAuth(res.data.user.role);
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Invalid or already used authenticator code.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen rx-bg rx-adaptive flex flex-col">
      <PublicNavbar />

      <main className="flex-1 mx-auto max-w-md w-full px-4 py-12 flex items-center">
        <div className="glass-card rounded-xl p-6 sm:p-8 w-full space-y-5 shadow-sm">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold rx-accent-text">
              <ShieldCheck className="w-4 h-4" /> Step 2 of 2 — Two-Step Verification
            </div>
            <h1 className="text-2xl font-bold tracking-tight">Enter Authenticator Code</h1>
            <p className="text-xs opacity-75">
              {challenge?.email
                ? `Enter the 6-digit code from Google Authenticator or Microsoft Authenticator for ${challenge.email}.`
                : 'Sign in with your email and password first to start Two-Step Verification.'}
            </p>
          </div>

          {!challenge?.mfa_challenge_token ? (
            <Link to="/auth" className="rx-btn-primary block text-center rounded-md py-2.5 text-sm">
              Return to Sign In
            </Link>
          ) : (
            <form onSubmit={handleVerify} className="space-y-4">
              {error && (
                <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs font-medium text-rose-600">
                  {error}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold opacity-75 mb-1">
                  6-Digit Authenticator Code
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 opacity-50 absolute left-3 top-3" />
                  <input
                    required
                    inputMode="numeric"
                    maxLength={6}
                    autoFocus
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="123456"
                    className="input-field !pl-9 text-center font-mono text-lg tracking-widest"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="rx-btn-primary w-full rounded-md py-2.5 text-sm disabled:opacity-60"
              >
                {busy ? 'Verifying Code...' : 'Verify & Complete Sign In'}
              </button>

              <div
                className="pt-3 border-t flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                style={{ borderColor: 'var(--rx-border-subtle)' }}
              >
                <Link
                  to="/auth/recovery"
                  state={{ challenge }}
                  className="font-semibold rx-accent-text hover:underline"
                >
                  Use backup recovery code or lost device?
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    clearPendingMfaChallenge();
                    navigate('/auth');
                  }}
                  className="inline-flex items-center gap-1 opacity-75 hover:opacity-100"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      </main>

      <PublicFooter />
    </div>
  );
};
