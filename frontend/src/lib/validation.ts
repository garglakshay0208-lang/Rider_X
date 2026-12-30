export function isValidEmail(email: string): boolean {
  const s = email.trim();
  if (!s || s.length > 160) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);
}

export function normalizePhone10(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits.slice(0, 10);
}

export function isValidIndianPhone(raw: string): boolean {
  const clean = normalizePhone10(raw);
  return /^[6-9]\d{9}$/.test(clean);
}

export function evaluatePasswordStrength(pw: string): {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
  valid: boolean;
} {
  if (!pw || pw.length < 6) {
    return { score: 0, label: 'Too short (min 6 chars)', valid: false };
  }
  let score = 1;
  if (pw.length >= 8) score++;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++;
  if (/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw)) score++;
  const capped = Math.min(4, score) as 0 | 1 | 2 | 3 | 4;
  const labels: Record<number, string> = {
    1: 'Weak',
    2: 'Moderate',
    3: 'Strong',
    4: 'Very Strong',
  };
  return { score: capped, label: labels[capped] || 'Moderate', valid: true };
}

export function isValidUpiId(upi: string): boolean {
  return /^[a-zA-Z0-9.\-_]{2,}@[a-zA-Z]{2,}$/.test(upi.trim());
}

export function isValidTotpCode(code: string): boolean {
  return /^\d{6}$/.test(code.trim());
}

export function isValidRecoveryCode(code: string): boolean {
  return /^[A-Za-z0-9]{5}-[A-Za-z0-9]{5}$/.test(code.trim());
}
