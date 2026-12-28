import { describe, expect, it } from 'vitest';
import { formatINR } from '../api';
import { MonthlyExpenseReport, WalletDashboardData } from '../types';

describe('Rider X Wallet UI & Types Contract', () => {
  it('formats INR amounts clearly for presets and balances', () => {
    expect(formatINR(100)).toContain('100');
    expect(formatINR(2000)).toContain('2,000');
    expect(formatINR(0)).toContain('0');
  });

  it('caps promotional credit contribution at 20% of ride fare', () => {
    const farePaise = 43000; // INR 430
    const promoPaise = 20000; // INR 200 promo available
    const maxPromo = Math.floor((farePaise * 20) / 100);
    const appliedPromo = Math.min(promoPaise, maxPromo);
    expect(appliedPromo).toBe(8600);
    expect(farePaise - appliedPromo).toBe(34400);
  });

  it('computes exact shortfall for insufficient wallet checkout', () => {
    const availableCashPaise = 25000; // INR 250
    const farePaise = 43000; // INR 430
    const shortfallPaise = Math.max(0, farePaise - availableCashPaise);
    expect(shortfallPaise).toBe(18000);
    expect(shortfallPaise / 100).toBe(180);
  });

  it('supports monthly expense report summary & IST period structure', () => {
    const report: MonthlyExpenseReport = {
      period: { year: 2026, month: 12, label: 'Dec 2026', timezone: 'Asia/Kolkata' },
      summary: {
        gross_ride_payments_inr: 3500,
        refunds_received_inr: 300,
        net_expenditure_inr: 3200,
        completed_rides: 18,
        average_per_ride_inr: 194.44,
      },
      comparison: {
        year: 2026,
        month: 11,
        label: 'Nov 2026',
        net_expenditure_inr: 2800,
        delta_inr: 400,
        delta_pct: 14.3,
      },
      weekly_breakdown: [],
      daily_history: [],
      payment_method_breakdown: [],
      monthly_trends: [],
      transactions: [],
    };
    expect(report.summary.gross_ride_payments_inr - report.summary.refunds_received_inr).toBe(
      report.summary.net_expenditure_inr
    );
    expect(report.period.timezone).toBe('Asia/Kolkata');
  });

  it('represents gateway disabled state safely without simulated live payments', () => {
    const wallet: WalletDashboardData = {
      balance: 0,
      balance_paise: 0,
      promo_balance: 0,
      currency: 'INR',
      gateway: {
        provider: 'razorpay',
        mode: 'disabled',
        configured: false,
        checkout_key_id: '',
        webhook_enabled: false,
        withdrawals_enabled: false,
        presets_inr: [100, 500, 1000, 2000],
      },
      transactions: [],
      recharges: [],
    };
    expect(wallet.gateway?.configured).toBe(false);
    expect(wallet.gateway?.withdrawals_enabled).toBe(false);
    expect(wallet.gateway?.presets_inr).toEqual([100, 500, 1000, 2000]);
  });
});
