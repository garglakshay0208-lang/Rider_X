import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Eye, EyeOff, KeyRound, Lock, XCircle } from 'lucide-react';
import { api } from '../api';
import { evaluatePasswordStrength } from '../lib/validation';
import { PublicNavbar } from '../components/PublicNavbar';
import { PublicFooter } from '../components/PublicFooter';

const STRENGTH_BARS: Record<number, string> = {
  0: 'bg-rose-500',
  1: 'bg-rose-500',
  2: 'bg-amber-400',
  3: 'bg-sky-500',
  4: 'bg-emerald-500',
};

export const ResetPasswordPage: React.FC = () => {
  const [params] = useSearchParams();
  const [token, setToken] = useState(params.get('token') || '');
  const [validating, setValidating] = useState(Boolean(params.get('token')));
  const [tokenValid, setTokenValid] = useState<boolean | null>(null);
  const [tokenError, setTokenError] = useState('');

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [doneMsg, setDoneMsg] = useState('');

  useEffect(() => {
    const initial = params.get('token');
    if (!initial) {
      setValidating(false);
      return;
    }
    setValidating(true);
    api
      .get('/auth/reset-password/validate', { params: { token: initial } })
      .then((res) => {
        setTokenValid(Boolean(res.data?.valid));
        setTokenError('');
      })
      .catch((err) => {
        setTokenValid(false);
        setTokenError(err?.response?.data?.error || 'Reset link is invalid or expired.');
      })
      .finally(() => setValidating(false));
  }, [params]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (token.trim().length < 16) {
      setError('A valid password reset token is required.');
      return;
    }
    if (newPassword.length < 6) {
      setError('Password must be at least 6 characters (8+ recommended).');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Password and confirmation do not match.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.post('/auth/reset-password', {
        token: token.trim(),
        new_password: newPassword,
        confirm_password: confirmPassword,
      });
      setDoneMsg(res.data.message || 'Password updated. All previous sessions were signed out.');
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Could not reset password.');
    } finally {
      setBusy(false);
    }
  };

  const pwEval = evaluatePasswordStrength(newPassword);

  return (
    <div className="min-h-screen rx-bg rx-adaptive flex flex-col">
      <PublicNavbar />

      <main className="flex-1 mx-auto max-w-md w-full px-4 py-12 flex items-center">
        <div className="glass-card rounded-xl p-6 sm:p-8 w-full space-y-5 shadow-sm">
          <div className="space-y-1.5">
            <h1 className="text-2xl font-bold tracking-tight">Reset Password</h1>
            <p className="text-xs sm:text-sm opacity-75">
              Choose a strong new password. All existing login sessions will be revoked cleanly.
            </p>
          </div>

          {validating ? (
            <div className="py-6 text-center text-xs opacity-75">Checking reset link...</div>
          ) : doneMsg ? (
            <div className="space-y-4">
              <div className="rounded-md border border-emerald-500/35 bg-emerald-500/10 p-4 text-xs text-emerald-700 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{doneMsg}</span>
              </div>
              <Link to="/auth" className="rx-btn-primary block text-center rounded-md py-2.5 text-sm">
                Sign In with New Password
              </Link>
            </div>
          ) : tokenValid === false ? (
            <div className="space-y-4">
              <div className="rounded-md border border-rose-500/35 bg-rose-500/10 p-4 text-xs text-rose-600 flex items-start gap-2">
                <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{tokenError}</span>
              </div>
              <Link to="/forgot-password" className="rx-btn-primary block text-center rounded-md py-2.5 text-sm">
                Request a New Reset Link
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {error && (
                <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs font-medium text-rose-600">
                  {error}
                </div>
              )}

              {!params.get('token') && (
                <div>
                  <label className="block text-xs font-semibold opacity-75 mb-1">Reset Token</label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 opacity-50 absolute left-3 top-3" />
                    <input
                      required
                      value={token}
                      onChange={(e) => setToken(e.target.value)}
                      placeholder="Paste token from reset email (rxrst_...)"
                      className="input-field !pl-9 font-mono text-xs"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold opacity-75 mb-1">New Password</label>
                <div className="relative">
                  <Lock className="w-4 h-4 opacity-50 absolute left-3 top-3" />
                  <input
                    type={showPw ? 'text' : 'password'}
                    required
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Enter new password"
                    className="input-field !pl-9 !pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw((s) => !s)}
                    className="absolute right-3 top-2.5 opacity-60 hover:opacity-100"
                  >
                    {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {newPassword.length > 0 && (
                  <div className="mt-2 space-y-1">
                    <div className="grid grid-cols-4 gap-1">
                      {[1, 2, 3, 4].map((n) => (
                        <div
                          key={n}
                          className={`h-1 rounded-full ${
                            n <= pwEval.score ? STRENGTH_BARS[pwEval.score] : 'bg-slate-300'
                          }`}
                        />
                      ))}
                    </div>
                    <div className="text-[11px] opacity-75">
                      Strength: <strong>{pwEval.label}</strong>
                    </div>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold opacity-75 mb-1">Confirm New Password</label>
                <div className="relative">
                  <Lock className="w-4 h-4 opacity-50 absolute left-3 top-3" />
                  <input
                    type={showPw ? 'text' : 'password'}
                    required
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    className="input-field !pl-9"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="rx-btn-primary w-full rounded-md py-2.5 text-sm disabled:opacity-60"
              >
                {busy ? 'Updating Password...' : 'Save New Password'}
              </button>
            </form>
          )}
        </div>
      </main>

      <PublicFooter />
    </div>
  );
};
