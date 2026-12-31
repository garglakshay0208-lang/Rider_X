import crypto from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { formatINR } from '../api';
import { WalletDashboardData } from '../types';

const blobStoreData = new Map<string, unknown>();

vi.mock('@netlify/blobs', () => ({
  getStore: () => ({
    get: async (key: string) => {
      const val = blobStoreData.get(key);
      return val ? structuredClone(val) : null;
    },
    setJSON: async (key: string, value: unknown) => {
      blobStoreData.set(key, structuredClone(value));
    },
  }),
}));

async function invokeApi(
  handler: (req: Request, context: any) => Promise<Response>,
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  const req = new Request(`https://riderx-smart-mobility.netlify.app/api${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const res = await handler(req, {});
  const data = await res.json();
  return { status: res.status, data };
}

function legacyHash(pwd: string): string {
  const salt = 'test_salt';
  const digest = crypto.createHash('sha256').update(`${salt}:${pwd}`).digest('hex');
  return `${salt}:${digest}`;
}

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

describe('Rider X Wallet Default ₹0 & Persistent Balance Across Sign-In/Logout', () => {
  beforeEach(() => {
    blobStoreData.clear();
  });

  it('starts every newly registered passenger wallet at ₹0 and preserves updated balance across logout/login', async () => {
    const { default: handler } = await import('../../../netlify/functions/api.mts');

    // 1. Register new passenger -> wallet balance MUST start strictly at ₹0 (not ₹2,500)
    const reg = await invokeApi(handler, '/auth/register', {
      method: 'POST',
      body: {
        full_name: 'First Time User',
        email: 'firsttime@riderx.test',
        phone: '9876543210',
        password: 'Password!2026',
        role: 'passenger',
      },
    });
    expect(reg.status).toBe(201);
    expect(reg.data.user.wallet_balance).toBe(0);

    let token = reg.data.token as string;
    const rt = reg.data.refresh_token as string;

    const w0 = await invokeApi(handler, '/passenger/wallet', { token });
    expect(w0.status).toBe(200);
    expect(w0.data.balance).toBe(0);
    expect(w0.data.balance_paise).toBe(0);
    expect(w0.data.transactions).toEqual([]);

    // 2. Booking pre-ride with Wallet while balance is ₹0 MUST be rejected
    const zeroBook = await invokeApi(handler, '/rides', {
      method: 'POST',
      token,
      body: {
        vehicle_category_id: 5,
        estimated_fare: 180,
        payment_timing: 'pre_ride',
        payment_method: 'wallet',
      },
    });
    expect(zeroBook.status).toBe(400);
    expect(zeroBook.data.code).toBe('INSUFFICIENT_WALLET_BALANCE');

    // 3. Recharge ₹500 via UPI sandbox and pay ₹180 for a ride -> remaining balance = ₹320
    const rec = await invokeApi(handler, '/passenger/wallet/recharges', {
      method: 'POST',
      token,
      body: { amount: 500, payment_channel: 'upi_id', upi_id: 'firsttime@okicici' },
    });
    expect(rec.status).toBe(201);

    const completeRec = await invokeApi(handler, '/passenger/wallet/recharges/sandbox-complete', {
      method: 'POST',
      token,
      body: { order_id: rec.data.order_id, outcome: 'paid' },
    });
    expect(completeRec.status).toBe(200);
    expect(completeRec.data.balance).toBe(500);

    const paidBook = await invokeApi(handler, '/rides', {
      method: 'POST',
      token,
      body: {
        vehicle_category_id: 5,
        estimated_fare: 180,
        payment_timing: 'pre_ride',
        payment_method: 'wallet',
      },
    });
    expect(paidBook.status).toBe(201);

    const wBeforeLogout = await invokeApi(handler, '/passenger/wallet', { token });
    expect(wBeforeLogout.data.balance).toBe(320);

    // 4. Logout & sign back in -> balance MUST stay ₹320 (exact balance before logout)
    const lo = await invokeApi(handler, '/auth/logout', {
      method: 'POST',
      token,
      body: { refresh_token: rt },
    });
    expect(lo.status).toBe(200);

    const loginAgain = await invokeApi(handler, '/auth/login', {
      method: 'POST',
      body: { identifier: 'firsttime@riderx.test', password: 'Password!2026' },
    });
    expect(loginAgain.status).toBe(200);
    expect(loginAgain.data.user.wallet_balance).toBe(320);
    token = loginAgain.data.token as string;

    const meAfter = await invokeApi(handler, '/auth/me', { token });
    expect(meAfter.data.user.wallet_balance).toBe(320);

    const wAfter = await invokeApi(handler, '/passenger/wallet', { token });
    expect(wAfter.data.balance).toBe(320);
    expect(wAfter.data.balance_paise).toBe(32000);
  });

  it('resets untouched legacy default ₹2,500 balances to ₹0 while preserving transacted ₹2,500 balances', async () => {
    blobStoreData.set('db', {
      next_ids: { user: 3, driver: 1, doc: 1, ride: 1, payment: 1, ticket: 1, wallet_tx: 2, recharge: 2 },
      users: [
        {
          id: 1,
          full_name: 'Legacy Default User',
          email: 'legacy@riderx.test',
          phone: '9811111111',
          password_hash: legacyHash('LegacyPass!1'),
          role: 'passenger',
          avatar_color: '#10B981',
          wallet_balance: 2500,
          is_active: true,
          created_at: new Date().toISOString(),
        },
        {
          id: 2,
          full_name: 'Deposited User',
          email: 'deposited@riderx.test',
          phone: '9822222222',
          password_hash: legacyHash('LegacyPass!1'),
          role: 'passenger',
          avatar_color: '#3B82F6',
          wallet_balance: 2500,
          is_active: true,
          created_at: new Date().toISOString(),
        },
      ],
      drivers: [],
      driver_docs: [],
      vehicles: [{ id: 5, slug: 'car-4', name: 'Compact', category_group: 'car', seating_capacity: 4, base_fare: 50, per_km_rate: 14, per_min_rate: 2, ac_available: true, luggage_capacity: '2', fuel_type: 'CNG', description: 'Compact', specs: {} }],
      locations: [],
      rides: [],
      payments: [],
      tickets: [],
      reset_codes: [],
      wallet_txs: [
        {
          id: 1,
          user_id: 2,
          booking_id: null,
          recharge_id: 1,
          tx_type: 'topup',
          category: 'recharge',
          balance_bucket: 'cash',
          status: 'completed',
          amount: 2500,
          balance_after: 2500,
          description: 'UPI Recharge Settled',
          gateway_ref: 'pay_real_1',
          created_at: new Date().toISOString(),
        },
      ],
      recharges: [
        {
          id: 1,
          user_id: 2,
          amount: 2500,
          amount_paise: 250000,
          currency: 'INR',
          provider: 'razorpay_sandbox',
          payment_channel: 'upi_id',
          upi_id: 'deposited@okicici',
          gateway_order_id: 'order_real_1',
          gateway_payment_id: 'pay_real_1',
          status: 'paid',
          failure_reason: '',
          expires_at: new Date(Date.now() + 600000).toISOString(),
          verified_at: new Date().toISOString(),
          created_at: new Date().toISOString(),
        },
      ],
    });

    const { default: handler } = await import('../../../netlify/functions/api.mts');

    const u1 = await invokeApi(handler, '/auth/login', {
      method: 'POST',
      body: { identifier: 'legacy@riderx.test', password: 'LegacyPass!1' },
    });
    expect(u1.status).toBe(200);
    expect(u1.data.user.wallet_balance).toBe(0);

    const u2 = await invokeApi(handler, '/auth/login', {
      method: 'POST',
      body: { identifier: 'deposited@riderx.test', password: 'LegacyPass!1' },
    });
    expect(u2.status).toBe(200);
    expect(u2.data.user.wallet_balance).toBe(2500);
  });
});

