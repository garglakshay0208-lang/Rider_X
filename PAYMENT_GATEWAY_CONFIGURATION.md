# Rider X — Payment Gateway & UPI Integration Configuration Guide

**Selected Provider for India:** Razorpay India (Orders REST API + Standard Checkout + UPI Intent/QR + HMAC-SHA256 Webhooks)  
**Backend Integration Files:** `backend-cpp/src/config/env.hpp`, `backend-cpp/src/controllers/wallet_ctrl.hpp`, `backend-cpp/src/services/wallet_service.hpp`  

---

## 1. Supported Modes & Current Status

| Mode (`RIDERX_PAYMENT_MODE`) | Behavior | Credentials Needed | Current Status |
| :--- | :--- | :--- | :--- |
| **`disabled`** (production fallback if unconfigured) | `POST /api/wallet/deposit/create-order` returns `503 GATEWAY_UNCONFIGURED`; zero simulated credits allowed. | None | **IMPLEMENTED** |
| **`sandbox`** (dev/staging verification) | Generates deterministic sandbox orders (`order_rx_sbx_*`) + `upi://pay?...` intent URIs; supports HMAC-SHA256 verify, webhooks, and explicit dev test controls (`/sandbox-complete`). Strictly blocked when `RIDERX_ENV=production` or live keys set. | `RIDERX_RAZORPAY_WEBHOOK_SECRET` (or `RIDERX_RAZORPAY_KEY_SECRET`) | **IMPLEMENTED & TESTED** |
| **`live`** (real INR UPI/Card/NetBanking collection) | Calls `https://api.razorpay.com/v1/orders` via `libcurl` HTTP Basic Auth (`key_id:key_secret`), opens Razorpay Checkout in browser (`window.Razorpay`), verifies signature (`${order_id}\|${payment_id}`) and webhook. | Real `RIDERX_RAZORPAY_KEY_ID` (`rzp_live_*` or `rzp_test_*`), `RIDERX_RAZORPAY_KEY_SECRET`, `RIDERX_RAZORPAY_WEBHOOK_SECRET`, `RIDERX_MERCHANT_UPI_VPA` | **BLOCKED (MERCHANT CREDENTIALS NOT CONFIGURED HERE)** |

---

## 2. Environment Variables Required (Never Commit Secrets)

Configure these in your backend host environment or untracked `.env` file (see `.env.example`):

```env
RIDERX_ENV=production
RIDERX_PAYMENT_MODE=live

# Razorpay Merchant API Credentials (from Razorpay Dashboard -> Settings -> API Keys)
RIDERX_RAZORPAY_KEY_ID=rzp_test_or_live_key_id
RIDERX_RAZORPAY_KEY_SECRET=rzp_test_or_live_secret

# Webhook Secret (from Razorpay Dashboard -> Developers -> Webhooks)
RIDERX_RAZORPAY_WEBHOOK_SECRET=your_webhook_hmac_secret
RIDERX_PAYMENT_WEBHOOK_SECRET=your_webhook_hmac_secret

# Approved Merchant VPA shown inside QR/Intent URI (when configured)
RIDERX_MERCHANT_UPI_VPA=merchant@okaxis

# Customer bank withdrawals remain disabled under RBI PPI assessment
RIDERX_WITHDRAWALS_ENABLED=false
```

To use the frontend Razorpay modal in `frontend/index.html`, include `<script src="https://checkout.razorpay.com/v1/checkout.js"></script>` when enabling live/test merchant Checkout; when omitted, Rider X renders UPI ID / QR / Intent confirmation waiting on backend signature verification or webhook delivery.

---

## 3. Razorpay Webhook Setup & Endpoint Mapping

Register the HTTPS webhook endpoint in your Razorpay Dashboard:
- **Webhook URL:** `https://<your-cpp-api-domain>/api/webhooks/payment` (alias: `/api/payments/razorpay/webhook`)
- **Subscribed Events:** `payment.captured`, `order.paid`, `payment.failed`
- **Signature Verification Header:** `X-Razorpay-Signature` (`HMAC-SHA256(webhook_secret, raw_request_body)`)
- **Server-Side Checks Before Crediting:**
  1. Constant-time signature match (`CRYPTO_memcmp`).
  2. Order locked via `SELECT ... FROM wallet_recharges WHERE gateway_order_id = $1 FOR UPDATE`.
  3. Exact `amount_paise` and `currency == 'INR'` match.
  4. Duplicate webhooks (`status == 'paid'`) safely return `{ already_processed: true }` with zero double-credit.

---

## 4. Merchant Onboarding & Regulatory Checklist (Before Live Launch)

1. Complete Razorpay Business KYC, PAN, GSTIN, and current bank account settlement verification.
2. Enable UPI Intent, UPI Collect, and QR methods on the Razorpay merchant account.
3. Generate **Test Mode** API Keys first (`rzp_test_*`), verify test UPI handles end-to-end, and only then swap to **Live Mode** keys (`rzp_live_*`).
4. **Customer Withdrawals (`RIDERX_WITHDRAWALS_ENABLED=false`):** Razorpay Standard Checkout supports **inbound collection only**. Enabling customer bank withdrawals would additionally require RazorpayX Payouts onboarding, beneficiary bank/IFSC penny-drop KYC, and applicable RBI PPI regulatory authorization.
