#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <string>

#include "../security/crypto.hpp"

namespace riderx::services {

inline int64_t inr_to_paise(double inr) {
    if (!std::isfinite(inr) || inr <= 0.0) return 0;
    return static_cast<int64_t>(std::llround(inr * 100.0));
}

inline double paise_to_inr(int64_t paise) {
    return static_cast<double>(paise) / 100.0;
}

inline std::string hmac_sha256_hex_str(const std::string& secret, const std::string& payload) {
    auto raw = riderx::security::hmac_sha256_raw(secret, payload);
    return riderx::security::to_hex(reinterpret_cast<const unsigned char*>(raw.data()), raw.size());
}

/**
 * Verifies Razorpay Standard Checkout payment signature:
 * expected = HMAC-SHA256-HEX(key_secret, order_id + "|" + payment_id).
 */
inline bool verify_razorpay_payment_signature(
    const std::string& secret,
    const std::string& order_id,
    const std::string& payment_id,
    const std::string& provided_sig_hex
) {
    if (secret.empty() || order_id.empty() || payment_id.empty() || provided_sig_hex.empty()) {
        return false;
    }
    std::string expected = hmac_sha256_hex_str(secret, order_id + "|" + payment_id);
    return riderx::security::constant_time_eq(expected, provided_sig_hex);
}

/**
 * Verifies Razorpay Webhook signature (`X-Razorpay-Signature`):
 * expected = HMAC-SHA256-HEX(webhook_secret, raw_request_body).
 */
inline bool verify_razorpay_webhook_signature(
    const std::string& webhook_secret,
    const std::string& raw_body,
    const std::string& provided_sig_hex
) {
    if (webhook_secret.empty() || raw_body.empty() || provided_sig_hex.empty()) {
        return false;
    }
    std::string expected = hmac_sha256_hex_str(webhook_secret, raw_body);
    return riderx::security::constant_time_eq(expected, provided_sig_hex);
}

struct PromoWalletSplit {
    bool sufficient = false;
    int64_t promo_applied_paise = 0;
    int64_t cash_applied_paise = 0;
    int64_t total_paise = 0;
};

/**
 * Promotional Credit Rule:
 * - Promo credits sit in a separate bucket from withdrawable/top-up cash balance.
 * - Up to 20% of an eligible ride fare can be offset by non-expired promotional credits.
 * - Remaining fare must come strictly from cash wallet balance.
 */
inline PromoWalletSplit compute_wallet_split(
    int64_t fare_paise,
    int64_t cash_balance_paise,
    int64_t promo_balance_paise,
    bool promo_active
) {
    PromoWalletSplit out;
    out.total_paise = std::max<int64_t>(0, fare_paise);
    if (out.total_paise == 0) {
        out.sufficient = true;
        return out;
    }

    int64_t promo_cap = (out.total_paise * 20) / 100; // max 20% per ride
    int64_t usable_promo = (promo_active && promo_balance_paise > 0)
        ? std::min(promo_balance_paise, promo_cap)
        : 0;

    int64_t cash_needed = out.total_paise - usable_promo;
    if (cash_balance_paise < cash_needed) {
        out.sufficient = false;
        out.promo_applied_paise = usable_promo;
        out.cash_applied_paise = cash_needed;
        return out;
    }

    out.sufficient = true;
    out.promo_applied_paise = usable_promo;
    out.cash_applied_paise = cash_needed;
    return out;
}

struct RefundPolicyDecision {
    bool eligible = false;
    int64_t refund_paise = 0;
    int64_t cancellation_fee_paise = 0;
    std::string policy_code;
    std::string explanation;
};

/**
 * Rider X Cancellation & Refund Policy:
 * - REQUESTED / DRIVER_ASSIGNED: 100% full refund.
 * - ACCEPTED within 180s grace window: 100% full refund.
 * - ACCEPTED (after 180s) or OTP_VERIFIED: cancellation fee = min(max(2500, paid * 10 / 100), 5000, paid), remainder refunded.
 * - RIDE_STARTED or completed states: 0% automatic refund (Admin review via controlled refund endpoint required).
 */
inline RefundPolicyDecision evaluate_cancellation_refund(
    int64_t paid_paise,
    const std::string& ride_status,
    int64_t seconds_since_accept
) {
    if (paid_paise <= 0) {
        return {false, 0, 0, "NO_PAID_CAPTURE", "No captured fare requires refunding; unpaid balance waived."};
    }
    if (ride_status == "REQUESTED" || ride_status == "DRIVER_ASSIGNED") {
        return {true, paid_paise, 0, "FULL_REFUND_PRE_DISPATCH",
                "100% refund issued because cancellation occurred before driver acceptance."};
    }
    if (ride_status == "ACCEPTED" && seconds_since_accept >= 0 && seconds_since_accept <= 180) {
        return {true, paid_paise, 0, "FULL_REFUND_GRACE_WINDOW",
                "100% refund issued within the 3-minute post-acceptance grace period."};
    }
    if (ride_status == "ACCEPTED" || ride_status == "OTP_VERIFIED") {
        int64_t ten_pct = (paid_paise * 10) / 100;
        int64_t fee = std::clamp<int64_t>(ten_pct, 2500, 5000);
        if (fee > paid_paise) fee = paid_paise;
        int64_t refund = paid_paise - fee;
        return {refund > 0, refund, fee, "PARTIAL_REFUND_POST_ACCEPT_FEE",
                "Late post-acceptance dispatch fee deducted per cancellation policy; balance refunded to wallet."};
    }
    return {false, 0, paid_paise, "NO_AUTO_REFUND_AFTER_START",
            "Automatic refund is unavailable once the ride has started. Contact support for admin dispute review."};
}

inline std::string normalize_payment_state(const std::string& db_status) {
    if (db_status == "created") return "CREATED";
    if (db_status == "paid" || db_status == "completed" || db_status == "SUCCESSFUL") return "SUCCESSFUL";
    if (db_status == "failed" || db_status == "cancelled" || db_status == "expired" || db_status == "FAILED") return "FAILED";
    return "PENDING";
}

} // namespace riderx::services
