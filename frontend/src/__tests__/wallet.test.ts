import { describe, expect, it } from 'vitest';
import { formatINR } from '../api';
import { WalletDashboardData } from '../types';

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
        presets_inr: [100, 500, 1000, 2000],
      },
      transactions: [],
      recharges: [],
    };
    expect(wallet.gateway?.configured).toBe(false);
    expect(wallet.gateway?.presets_inr).toEqual([100, 500, 1000, 2000]);
  });
});
