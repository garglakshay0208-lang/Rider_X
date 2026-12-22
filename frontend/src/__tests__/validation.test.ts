import { describe, expect, it } from 'vitest';
import {
  evaluatePasswordStrength,
  isValidEmail,
  isValidIndianPhone,
  isValidUpiId,
  normalizePhone10,
} from '../lib/validation';

describe('frontend input validation helpers', () => {
  it('validates email addresses strictly', () => {
    expect(isValidEmail('rider@riderx.ai')).toBe(true);
    expect(isValidEmail('invalid-email')).toBe(false);
    expect(isValidEmail('')).toBe(false);
  });

  it('normalizes and validates 10-digit Indian phone numbers', () => {
    expect(normalizePhone10('+91 98110-01001')).toBe('9811001001');
    expect(isValidIndianPhone('+919811001001')).toBe(true);
    expect(isValidIndianPhone('123456')).toBe(false);
  });

  it('scores password strength accurately', () => {
    expect(evaluatePasswordStrength('abc').valid).toBe(false);
    expect(evaluatePasswordStrength('abcdef').score).toBe(1);
    expect(evaluatePasswordStrength('RiderX!2026').score).toBeGreaterThanOrEqual(3);
  });

  it('validates UPI IDs', () => {
    expect(isValidUpiId('arjun.k@okicici')).toBe(true);
    expect(isValidUpiId('not_a_upi')).toBe(false);
  });
});
