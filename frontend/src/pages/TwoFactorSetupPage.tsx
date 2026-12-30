import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import QRCode from 'qrcode';
import { ArrowLeft, CheckCircle2, Copy, Download, KeyRound, ShieldCheck } from 'lucide-react';
import { api } from '../api';
import {
  loadPendingMfaChallenge,
  MfaChallengeResponse,
  useAuth,
} from '../context/AuthContext';
import { isValidTotpCode } from '../lib/validation';
import { PublicNavbar } from '../components/PublicNavbar';

export const TwoFactorSetupPage: React.FC = () => {
  const { user, setSession, refreshMe } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [challenge] = useState<MfaChallengeResponse | null>(
    (location.state as { challenge?: MfaChallengeResponse } | null)?.challenge ||
      loadPendingMfaChallenge(),
  );

  const [secretBase32, setSecretBase32] = useState('');
  const [otpauthUri, setOtpauthUri] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [confirmCode, setConfirmCode] = useState('');

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [doneMsg, setDoneMsg] = useState('');
  const [copied, setCopied] = useState('');

  useEffect(() => {
    if (!user && !challenge?.mfa_challenge_token) {
      navigate('/auth', { replace: true });
      return;
    }
    setLoading(true);
    api
      .post('/auth/2fa/enroll', challenge?.mfa_challenge_token ? { mfa_challenge_token: challenge.mfa_challenge_token } : {})
      .then((res) => {
        setSecretBase32(res.data.secret_base32 || '');
        setOtpauthUri(res.data.otpauth_uri || '');
        setRecoveryCodes(res.data.recovery_codes || []);
      })
      .catch((err) => {
        setError(err?.response?.data?.error || 'Could not initialize 2FA setup.');
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!otpauthUri) return;
    QRCode.toDataURL(otpauthUri, {
      width: 200,
      margin: 1,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [otpauthUri]);

  const copyText = (val: string, label: string) => {
    navigator.clipboard?.writeText(val).catch(() => {});
    setCopied(label);
    setTimeout(() => setCopied(''), 2000);
  };

  const downloadRecoveryTxt = () => {
    const content = [
      'Rider X — Two-Step Verification Backup Recovery Codes',
      `Account: ${challenge?.email || user?.email || ''}`,
      'Store these offline in a safe place. Each code works only once.',
      '',
      ...recoveryCodes,
    ].join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'riderx-2fa-recovery-codes.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleEnable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidTotpCode(confirmCode)) {
      setError('Enter the 6-digit code shown inside Google Authenticator or Microsoft Authenticator.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const payload: Record<string, string> = { code: confirmCode.trim() };
      if (challenge?.mfa_challenge_token) {
        payload.mfa_challenge_token = challenge.mfa_challenge_token;
      }
      const res = await api.post('/auth/2fa/enable', payload);
      if (res.data.token && res.data.user) {
        setSession(res.data.token, res.data.user, res.data.refresh_token);
        const role = res.data.user.role;
        navigate(role === 'admin' ? '/admin' : role === 'driver' ? '/driver' : '/security', { replace: true });
        return;
      }
      await refreshMe();
      setDoneMsg('Two-Step Verification is now enabled on your account.');
    } catch (err: any) {
      setError(err?.response?.data?.error || 'Code did not match. Wait for the next 30-second code and retry.');
    } finally {
      setBusy(false);
    }
  };

  const content = (
    <div className="mx-auto max-w-3xl w-full px-4 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <ShieldCheck className="w-6 h-6 rx-accent-text" />
            Set Up Two-Step Verification (TOTP)
          </h1>
          <p className="text-xs sm:text-sm opacity-75 mt-1">
            Compatible with Google Authenticator and Microsoft Authenticator.
          </p>
        </div>
        {user && (
          <Link
            to="/security"
            className="btn-secondary inline-flex items-center gap-1.5 text-xs"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Security
          </Link>
        )}
      </div>

      {loading ? (
        <div className="glass-card rounded-xl p-8 text-center text-sm opacity-75">
          Generating unique encrypted TOTP secret and single-use backup codes...
        </div>
      ) : doneMsg ? (
        <div className="glass-card rounded-xl p-6 space-y-4">
          <div className="rounded-md border border-emerald-500/35 bg-emerald-500/10 p-4 text-sm text-emerald-700 flex items-center gap-2 font-semibold">
            <CheckCircle2 className="w-5 h-5 shrink-0" />
            <span>{doneMsg}</span>
          </div>
          <Link to="/security" className="rx-btn-primary inline-block rounded-md px-5 py-2.5 text-xs">
            Return to Account Security
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="glass-card rounded-xl p-6 space-y-4">
            <div className="text-sm font-bold">1. Scan QR Code in Authenticator App</div>
            {qrDataUrl && (
              <div className="flex justify-center rounded-lg border border-slate-200 bg-white p-4">
                <img src={qrDataUrl} alt="TOTP Authenticator QR Code" className="w-44 h-44" />
              </div>
            )}
            <div className="space-y-1.5">
              <div className="text-xs font-semibold opacity-75">Manual Setup Key (Base32):</div>
              <div className="rounded-md border px-3 py-2 font-mono text-xs break-all select-all flex items-center justify-between gap-2" style={{ borderColor: 'var(--rx-border-subtle)' }}>
                <span>{secretBase32}</span>
                <button
                  type="button"
                  onClick={() => copyText(secretBase32, 'secret')}
                  className="shrink-0 text-xs font-sans font-semibold rx-accent-text hover:underline inline-flex items-center gap-1"
                >
                  <Copy className="w-3.5 h-3.5" /> {copied === 'secret' ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>
          </div>

          <div className="glass-card rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div className="text-sm font-bold">2. Save 8 Single-Use Backup Codes</div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => copyText(recoveryCodes.join('\n'), 'codes')}
                  className="text-xs font-semibold rx-accent-text hover:underline inline-flex items-center gap-1"
                >
                  <Copy className="w-3.5 h-3.5" /> {copied === 'codes' ? 'Copied' : 'Copy'}
                </button>
                <button
                  type="button"
                  onClick={downloadRecoveryTxt}
                  className="text-xs font-semibold rx-accent-text hover:underline inline-flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" /> Save .txt
                </button>
              </div>
            </div>
            <p className="text-xs opacity-75">
              Each backup code can be used once if you lose your phone. They are stored hashed on the server and cannot be viewed again.
            </p>
            <div className="grid grid-cols-2 gap-2 font-mono text-xs">
              {recoveryCodes.map((c) => (
                <div
                  key={c}
                  className="rounded border px-3 py-1.5 text-center select-all"
                  style={{ borderColor: 'var(--rx-border-subtle)' }}
                >
                  {c}
                </div>
              ))}
            </div>

            <form onSubmit={handleEnable} className="space-y-3 pt-3 border-t" style={{ borderColor: 'var(--rx-border-subtle)' }}>
              <div className="text-sm font-bold">3. Enter 6-Digit Code to Activate</div>
              {error && (
                <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-600">
                  {error}
                </div>
              )}
              <div className="relative">
                <KeyRound className="w-4 h-4 opacity-50 absolute left-3 top-3" />
                <input
                  required
                  inputMode="numeric"
                  maxLength={6}
                  value={confirmCode}
                  onChange={(e) => setConfirmCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="Enter 6-digit code"
                  className="input-field !pl-9 text-center font-mono text-base tracking-widest"
                />
              </div>
              <button
                type="submit"
                disabled={busy || !secretBase32}
                className="rx-btn-primary w-full rounded-md py-2.5 text-sm disabled:opacity-60"
              >
                {busy ? 'Activating 2FA...' : 'Verify Code & Enable 2FA'}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );

  if (user) {
    return content;
  }

  return (
    <div className="min-h-screen rx-bg rx-adaptive flex flex-col">
      <PublicNavbar />
      <main className="flex-1 flex items-center">{content}</main>
    </div>
  );
};
