import React, { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Mail } from 'lucide-react';
import { api } from '../api';
import { isValidEmail } from '../lib/validation';
import { PublicNavbar } from '../components/PublicNavbar';
import { PublicFooter } from '../components/PublicFooter';

export const ForgotPasswordPage: React.FC = () => {
  const [params] = useSearchParams();
  const [email, setEmail] = useState(params.get('email') || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [submittedMsg, setSubmittedMsg] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmittedMsg('');
    if (!isValidEmail(email)) {
      setError('Please enter a valid email address.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.post('/auth/forgot-password', { email: email.trim().toLowerCase() });
      setSubmittedMsg(res.data.message);
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Could not process password reset request.');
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
            <h1 className="text-2xl font-bold tracking-tight">Forgot Password</h1>
            <p className="text-xs sm:text-sm opacity-75 leading-relaxed">
              Enter your registered email address. If an active account matches, we will send a single-use password reset link valid for 20 minutes.
            </p>
          </div>

          {error && (
            <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs font-medium text-rose-600">
              {error}
            </div>
          )}

          {submittedMsg && (
            <div className="rounded-md border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-700 flex items-start gap-2 font-semibold">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{submittedMsg}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold opacity-75 mb-1">
                Registered Email Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 opacity-50 absolute left-3 top-3" />
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="input-field !pl-9"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="rx-btn-primary w-full rounded-md py-2.5 text-sm disabled:opacity-60"
            >
              {busy ? 'Sending Reset Link...' : 'Send Password Reset Link'}
            </button>
          </form>

          <div
            className="pt-3 border-t flex items-center justify-between text-xs"
            style={{ borderColor: 'var(--rx-border-subtle)' }}
          >
            <Link to="/auth" className="inline-flex items-center gap-1.5 font-semibold rx-accent-text hover:underline">
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Sign In
            </Link>
            <Link to="/reset-password" className="opacity-75 hover:opacity-100 hover:underline">
              Have a reset token?
            </Link>
          </div>
        </div>
      </main>

      <PublicFooter />
    </div>
  );
};
