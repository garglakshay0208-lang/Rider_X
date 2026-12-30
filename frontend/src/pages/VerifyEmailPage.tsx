import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Mail, RefreshCw, XCircle } from 'lucide-react';
import { api } from '../api';
import { useAuth } from '../context/AuthContext';
import { PublicNavbar } from '../components/PublicNavbar';
import { PublicFooter } from '../components/PublicFooter';

export const VerifyEmailPage: React.FC = () => {
  const [params] = useSearchParams();
  const { user, refreshMe } = useAuth();
  const token = params.get('token') || '';

  const [status, setStatus] = useState<'idle' | 'verifying' | 'verified' | 'error'>(
    token ? 'verifying' : 'idle',
  );
  const [message, setMessage] = useState('');
  const [resendEmail, setResendEmail] = useState(user?.email || '');
  const [resendMsg, setResendMsg] = useState('');
  const [resendBusy, setResendBusy] = useState(false);

  useEffect(() => {
    if (!token) return;
    setStatus('verifying');
    api
      .post('/auth/verify-email', { token })
      .then(async (res) => {
        setStatus('verified');
        setMessage(res.data.message || 'Email verified cleanly.');
        if (localStorage.getItem('riderx_token')) {
          await refreshMe().catch(() => {});
        }
      })
      .catch((err) => {
        setStatus('error');
        setMessage(err?.response?.data?.error || 'Verification link is invalid or expired.');
      });
  }, [token]);

  const handleResend = async (e: React.FormEvent) => {
    e.preventDefault();
    setResendBusy(true);
    setResendMsg('');
    try {
      const res = await api.post('/auth/resend-verification', resendEmail ? { email: resendEmail.trim() } : {});
      if (res.data?.already_verified) {
        setStatus('verified');
        setMessage(res.data.message);
      } else {
        setResendMsg(
          res.data?.email_configured
            ? res.data.message
            : 'Verification token generated, but email delivery provider is unconfigured on the backend.',
        );
      }
    } catch (err: any) {
      setResendMsg(err?.response?.data?.error || 'Could not resend verification email.');
    } finally {
      setResendBusy(false);
    }
  };

  return (
    <div className="min-h-screen rx-bg rx-adaptive flex flex-col">
      <PublicNavbar />

      <main className="flex-1 mx-auto max-w-md w-full px-4 py-12 flex items-center">
        <div className="glass-card rounded-xl p-6 sm:p-8 w-full space-y-5 shadow-sm">
          <h1 className="text-2xl font-bold tracking-tight">Email Verification</h1>

          {status === 'verifying' && (
            <div className="flex items-center gap-2 text-xs opacity-75 py-4">
              <RefreshCw className="w-4 h-4 animate-spin rx-accent-text" />
              <span>Verifying your email link...</span>
            </div>
          )}

          {status === 'verified' && (
            <div className="space-y-4">
              <div className="rounded-md border border-emerald-500/35 bg-emerald-500/10 p-4 text-xs text-emerald-700 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{message || 'Your email address is verified.'}</span>
              </div>
              <Link
                to={user ? '/security' : '/auth'}
                className="rx-btn-primary block text-center rounded-md py-2.5 text-sm"
              >
                {user ? 'Open Account Security' : 'Continue to Sign In'}
              </Link>
            </div>
          )}

          {status === 'error' && (
            <div className="rounded-md border border-rose-500/35 bg-rose-500/10 p-4 text-xs text-rose-600 flex items-start gap-2">
              <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{message}</span>
            </div>
          )}

          {status !== 'verified' && (
            <form onSubmit={handleResend} className="space-y-3 pt-2 border-t" style={{ borderColor: 'var(--rx-border-subtle)' }}>
              <div className="text-xs font-semibold">Need a fresh verification email?</div>
              {!user && (
                <div className="relative">
                  <Mail className="w-4 h-4 opacity-50 absolute left-3 top-3" />
                  <input
                    type="email"
                    required
                    value={resendEmail}
                    onChange={(e) => setResendEmail(e.target.value)}
                    placeholder="Enter your registered email"
                    className="input-field !pl-9"
                  />
                </div>
              )}
              {resendMsg && (
                <div className="rounded-md border border-sky-300 bg-sky-50 px-3 py-2 text-xs text-sky-800">
                  {resendMsg}
                </div>
              )}
              <button
                type="submit"
                disabled={resendBusy}
                className="rx-btn-primary w-full rounded-md py-2.5 text-xs disabled:opacity-60"
              >
                {resendBusy ? 'Sending...' : 'Resend Verification Email'}
              </button>
            </form>
          )}
        </div>
      </main>

      <PublicFooter />
    </div>
  );
};
