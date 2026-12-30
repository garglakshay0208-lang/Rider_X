import { describe, expect, it } from 'vitest';
import {
  evaluatePasswordStrength,
  isValidEmail,
  isValidRecoveryCode,
  isValidTotpCode,
  normalizePhone10,
} from '../lib/validation';

describe('Auth, Email Verification & 2FA Validation Helpers', () => {
  it('validates 6-digit TOTP authenticator codes strictly', () => {
    expect(isValidTotpCode('123456')).toBe(true);
    expect(isValidTotpCode(' 042819 ')).toBe(true);
    expect(isValidTotpCode('12345')).toBe(false);
    expect(isValidTotpCode('12345a')).toBe(false);
    expect(isValidTotpCode('1234567')).toBe(false);
  });

  it('validates XXXXX-XXXXX single-use backup recovery code format', () => {
    expect(isValidRecoveryCode('A1B2C-D3E4F')).toBe(true);
    expect(isValidRecoveryCode('a1b2c-d3e4f')).toBe(true);
    expect(isValidRecoveryCode('A1B2-D3E4F')).toBe(false);
    expect(isValidRecoveryCode('A1B2C_D3E4F')).toBe(false);
  });

  it('scores password strength consistently for registration and password reset', () => {
    expect(evaluatePasswordStrength('abc').valid).toBe(false);
    expect(evaluatePasswordStrength('abcdef').score).toBe(1);
    expect(evaluatePasswordStrength('RiderX!2026').score).toBe(4);
  });

  it('normalizes phone and validates email formats accurately', () => {
    expect(isValidEmail('security.test@riderx.in')).toBe(true);
    expect(isValidEmail('bad-email')).toBe(false);
    expect(normalizePhone10('+91 98765-43210')).toBe('9876543210');
  });
});
