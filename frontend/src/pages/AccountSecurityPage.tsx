import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  Copy,
  KeyRound,
  Lock,
  Mail,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { api, formatDateTime } from '../api';
import { useAuth } from '../context/AuthContext';
import { isValidTotpCode } from '../lib/validation';

interface SecurityOverview {
  email: string;
  email_verified: boolean;
  email_verified_at: string;
  role: string;
  two_factor_enabled: boolean;
  two_factor_required_by_policy: boolean;
  can_disable_2fa: boolean;
  driver_2fa_policy: 'recommended' | 'required';
  backup_codes_remaining: number;
  mfa_enrolled_at: string;
  active_refresh_sessions: number;
  email_configured: boolean;
  email_provider: string;
  recent_events: {
    id: number;
    event_type: string;
    success: boolean;
    ip_address?: string;
    created_at: string;
  }[];
}

export const AccountSecurityPage: React.FC = () => {
  const { setSession, refreshMe } = useAuth();
  const [sec, setSec] = useState<SecurityOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Rotate recovery codes state
  const [regenPw, setRegenPw] = useState('');
  const [regenCode, setRegenCode] = useState('');
  const [newRecoveryCodes, setNewRecoveryCodes] = useState<string[]>([]);

  // Disable 2FA state
  const [disablePw, setDisablePw] = useState('');
  const [disableCode, setDisableCode] = useState('');

  const load = async () => {
    try {
      const res = await api.get<SecurityOverview>('/auth/security');
      setSec(res.data);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.response?.data?.error || 'Could not load security settings.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleResendEmail = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.post('/auth/resend-verification', {});
      if (res.data?.already_verified) {
        setFeedback({ type: 'ok', text: res.data.message });
      } else if (!res.data?.email_configured) {
        setFeedback({
          type: 'err',
          text: 'Verification token generated, but backend email delivery provider is unconfigured.',
        });
      } else {
        setFeedback({ type: 'ok', text: 'Verification link sent to your email address.' });
      }
      await load();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.response?.data?.error || 'Could not resend verification email.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRegenerateCodes = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidTotpCode(regenCode)) {
      setFeedback({ type: 'err', text: 'Enter a valid 6-digit authenticator code to regenerate backup codes.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.post('/auth/2fa/recovery-codes/regenerate', {
        password: regenPw,
        code: regenCode.trim(),
      });
      setNewRecoveryCodes(res.data.recovery_codes || []);
      setRegenPw('');
      setRegenCode('');
      setFeedback({ type: 'ok', text: res.data.message || 'New backup recovery codes issued.' });
      await load();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.response?.data?.error || 'Could not regenerate backup codes.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDisable2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.post('/auth/2fa/disable', {
        password: disablePw,
        code: disableCode.trim(),
      });
      if (res.data.token && res.data.user) {
        setSession(res.data.token, res.data.user, res.data.refresh_token);
      } else {
        await refreshMe();
      }
      setDisablePw('');
      setDisableCode('');
      setNewRecoveryCodes([]);
      setFeedback({ type: 'ok', text: res.data.message || 'Two-Step Verification disabled.' });
      await load();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.response?.data?.error || 'Could not disable 2FA.' });
    } finally {
      setBusy(false);
    }
  };

  if (loading || !sec) {
    return (
      <div className="glass-card rounded-xl p-8 text-center text-sm opacity-75">
        Loading account security details...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <ShieldCheck className="w-6 h-6 rx-accent-text" />
            Account Security &amp; Two-Step Authentication
          </h1>
          <p className="text-xs sm:text-sm opacity-75 mt-1">
            Manage email verification, authenticator app 2FA, backup recovery codes, and session protection.
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          className="btn-secondary inline-flex items-center gap-1.5 text-xs self-start"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh Status
        </button>
      </div>

      {feedback && (
        <div
          className={`rounded-lg border px-4 py-3 text-xs font-medium ${
            feedback.type === 'ok'
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700'
              : 'border-rose-500/35 bg-rose-500/10 text-rose-600'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Email Verification Card */}
        <div className="glass-card rounded-xl p-6 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <h2 className="text-base font-bold flex items-center gap-2">
                <Mail className="w-4 h-4 rx-accent-text" /> Email Verification
              </h2>
              <div className="text-xs opacity-75">{sec.email}</div>
            </div>
            {sec.email_verified ? (
              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                <CheckCircle2 className="w-3.5 h-3.5" /> Verified
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800">
                <XCircle className="w-3.5 h-3.5" /> Unverified
              </span>
            )}
          </div>

          <p className="text-xs opacity-75 leading-relaxed">
            {sec.email_verified
              ? `Verified on ${formatDateTime(sec.email_verified_at)}. Your verified email enables password recovery links and lost-device verification.`
              : 'Verify your email address to protect password recovery and lost-authenticator verification.'}
          </p>

          <div className="text-[11px] opacity-70">
            Email Delivery Provider:{' '}
            <strong>{sec.email_configured ? sec.email_provider : 'Not Configured on Server'}</strong>
          </div>

          {!sec.email_verified && (
            <button
              type="button"
              disabled={busy}
              onClick={handleResendEmail}
              className="rx-btn-primary rounded-md px-4 py-2 text-xs disabled:opacity-60"
            >
              {busy ? 'Sending...' : 'Resend Verification Email'}
            </button>
          )}
        </div>

        {/* Two-Step Verification Card */}
        <div className="glass-card rounded-xl p-6 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <h2 className="text-base font-bold flex items-center gap-2">
                <KeyRound className="w-4 h-4 rx-accent-text" /> Two-Step Verification (TOTP)
              </h2>
              <div className="text-xs opacity-75">
                Role: <strong className="capitalize">{sec.role}</strong> • Policy:{' '}
                <strong>
                  {sec.two_factor_required_by_policy
                    ? 'Mandatory'
                    : sec.role === 'driver'
                    ? 'Recommended'
                    : 'Optional'}
                </strong>
              </div>
            </div>
            {sec.two_factor_enabled ? (
              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                <CheckCircle2 className="w-3.5 h-3.5" /> Enabled
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800">
                <ShieldAlert className="w-3.5 h-3.5" /> Disabled
              </span>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-md border p-3" style={{ borderColor: 'var(--rx-border-subtle)' }}>
              <div className="opacity-65">Backup Codes Left</div>
              <div className="font-mono font-bold text-base mt-0.5">{sec.backup_codes_remaining}</div>
            </div>
            <div className="rounded-md border p-3" style={{ borderColor: 'var(--rx-border-subtle)' }}>
              <div className="opacity-65">Active Sessions</div>
              <div className="font-mono font-bold text-base mt-0.5">{sec.active_refresh_sessions}</div>
            </div>
          </div>

          {!sec.two_factor_enabled ? (
            <Link to="/security/2fa" className="rx-btn-primary inline-block rounded-md px-5 py-2.5 text-xs">
              Set Up Authenticator App (2FA)
            </Link>
          ) : (
            <div className="text-xs opacity-75">
              Enrolled: <strong>{formatDateTime(sec.mfa_enrolled_at)}</strong>
            </div>
          )}
        </div>
      </div>

      {/* Recovery Code Rotation & Disable 2FA (when enabled) */}
      {sec.two_factor_enabled && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form onSubmit={handleRegenerateCodes} className="glass-card rounded-xl p-6 space-y-3">
            <h2 className="text-base font-bold">Regenerate Backup Recovery Codes</h2>
            <p className="text-xs opacity-75">
              Re-authenticate with your password and current authenticator code to replace existing backup codes.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="relative">
                <Lock className="w-4 h-4 opacity-50 absolute left-3 top-3" />
                <input
                  type="password"
                  required
                  value={regenPw}
                  onChange={(e) => setRegenPw(e.target.value)}
                  placeholder="Current password"
                  className="input-field !pl-9 text-xs"
                />
              </div>
              <input
                required
                inputMode="numeric"
                maxLength={6}
                value={regenCode}
                onChange={(e) => setRegenCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="6-digit 2FA code"
                className="input-field font-mono text-xs text-center"
              />
            </div>
            <button type="submit" disabled={busy} className="rx-btn-primary rounded-md px-4 py-2 text-xs">
              Generate 8 Fresh Backup Codes
            </button>

            {newRecoveryCodes.length > 0 && (
              <div className="pt-3 border-t space-y-2" style={{ borderColor: 'var(--rx-border-subtle)' }}>
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span>New Backup Recovery Codes (Single Use):</span>
                  <button
                    type="button"
                    onClick={() => navigator.clipboard?.writeText(newRecoveryCodes.join('\n'))}
                    className="rx-accent-text inline-flex items-center gap-1 hover:underline"
                  >
                    <Copy className="w-3.5 h-3.5" /> Copy All
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5 font-mono text-xs">
                  {newRecoveryCodes.map((c) => (
                    <div key={c} className="rounded border px-2 py-1 text-center" style={{ borderColor: 'var(--rx-border-subtle)' }}>
                      {c}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </form>

          <form onSubmit={handleDisable2fa} className="glass-card rounded-xl p-6 space-y-3">
            <h2 className="text-base font-bold">Disable Two-Step Verification</h2>
            {!sec.can_disable_2fa ? (
              <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-md p-3">
                Two-Step Verification is mandatory for <strong>{sec.role}</strong> accounts under current platform policy and cannot be turned off.
              </p>
            ) : (
              <>
                <p className="text-xs opacity-75">
                  Disabling 2FA requires password + authenticator confirmation and automatically revokes all other active sessions.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="password"
                    required
                    value={disablePw}
                    onChange={(e) => setDisablePw(e.target.value)}
                    placeholder="Current password"
                    className="input-field text-xs"
                  />
                  <input
                    required
                    value={disableCode}
                    onChange={(e) => setDisableCode(e.target.value)}
                    placeholder="6-digit code or backup code"
                    className="input-field font-mono text-xs text-center"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-md border border-rose-300 bg-rose-50 px-4 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                >
                  Disable 2FA &amp; Revoke Sessions
                </button>
              </>
            )}
          </form>
        </div>
      )}

      {/* Security Activity Audit Log */}
      <div className="glass-card rounded-xl p-6 space-y-3">
        <h2 className="text-base font-bold">Recent Authentication &amp; Security Events</h2>
        {sec.recent_events.length === 0 ? (
          <p className="text-xs opacity-65">No recorded security events yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b opacity-65" style={{ borderColor: 'var(--rx-border-subtle)' }}>
                  <th className="py-2 pr-4">Event</th>
                  <th className="py-2 pr-4">Outcome</th>
                  <th className="py-2 pr-4">IP</th>
                  <th className="py-2">Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {sec.recent_events.map((ev) => (
                  <tr key={ev.id} className="border-b" style={{ borderColor: 'var(--rx-border-subtle)' }}>
                    <td className="py-2 pr-4 font-mono font-semibold">{ev.event_type}</td>
                    <td className="py-2 pr-4">
                      <span className={ev.success ? 'text-emerald-700 font-semibold' : 'text-rose-600 font-semibold'}>
                        {ev.success ? 'Success' : 'Blocked / Failed'}
                      </span>
                    </td>
                    <td className="py-2 pr-4 font-mono opacity-75">{ev.ip_address || '—'}</td>
                    <td className="py-2 opacity-75">{formatDateTime(ev.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
