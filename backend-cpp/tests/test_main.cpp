#include <cassert>
#include <cmath>
#include <iostream>
#include <string>

#include "../src/security/crypto.hpp"
#include "../src/security/rate_limiter.hpp"
#include "../src/security/totp.hpp"
#include "../src/services/expense_tracker.hpp"
#include "../src/services/fare_calculator.hpp"
#include "../src/services/wallet_service.hpp"
#include "../src/validators/validators.hpp"

namespace {

void test_argon2id_and_legacy_password() {
    const std::string pw = "RiderX_StrongPass!2026";
    const std::string hash = riderx::security::hash_password(pw);
    assert(hash.rfind("$argon2id$", 0) == 0);
    assert(riderx::security::verify_password(pw, hash));
    assert(!riderx::security::verify_password("WrongPass123", hash));
    assert(!riderx::security::needs_rehash(hash));
    assert(riderx::security::needs_rehash("legacy_salt:0123abcdef"));
    std::cout << "[PASS] test_argon2id_and_legacy_password\n";
}

void test_jwt_create_verify_and_tamper() {
    const std::string secret = "unit_test_secret_key_with_sufficient_entropy_32b";
    const std::string tok = riderx::security::create_jwt(secret, 42, "aarav@riderx.in", "passenger", "Aarav Mehta", 3600);
    auto claims = riderx::security::verify_jwt(secret, tok);
    assert(claims.has_value());
    assert(claims->user_id == 42);
    assert(claims->email == "aarav@riderx.in");
    assert(claims->role == "passenger");
    assert(claims->name == "Aarav Mehta");

    std::string tampered = tok;
    tampered.back() = (tampered.back() == 'A') ? 'B' : 'A';
    assert(!riderx::security::verify_jwt(secret, tampered).has_value());
    assert(!riderx::security::verify_jwt("different_wrong_secret_key_32bytes!", tok).has_value());
    std::cout << "[PASS] test_jwt_create_verify_and_tamper\n";
}

void test_secret_code_otp_hashing() {
    std::string otp = riderx::security::generate_numeric_code(4);
    assert(otp.size() == 4);
    assert(riderx::validators::is_valid_otp_format(otp));

    std::string stored = riderx::security::hash_secret_code(otp);
    assert(stored != otp);
    assert(riderx::security::verify_secret_code(otp, stored));
    assert(!riderx::security::verify_secret_code("0000", stored) || otp == "0000");
    std::cout << "[PASS] test_secret_code_otp_hashing\n";
}

void test_rate_limiter() {
    riderx::security::RateLimiter limiter;
    assert(limiter.allow("ip:login:1", 3, 60));
    assert(limiter.allow("ip:login:1", 3, 60));
    assert(limiter.allow("ip:login:1", 3, 60));
    assert(!limiter.allow("ip:login:1", 3, 60));
    assert(limiter.allow("ip:login:2", 3, 60));
    std::cout << "[PASS] test_rate_limiter\n";
}

void test_validators() {
    assert(riderx::validators::is_valid_email("user.name+tag@example.com"));
    assert(!riderx::validators::is_valid_email("invalid-email"));
    assert(riderx::validators::normalize_phone_10("+91 98765 43210") == "9876543210");
    assert(riderx::validators::is_valid_phone("9876543210"));
    assert(!riderx::validators::is_valid_phone("12345"));
    assert(riderx::validators::is_valid_password("secret12"));
    assert(!riderx::validators::is_valid_password("12345"));
    assert(riderx::validators::is_valid_coordinates(28.6139, 77.2090));
    assert(!riderx::validators::is_valid_coordinates(99.0, 200.0));
    assert(riderx::validators::is_valid_upi("arjun.k@okicici"));
    assert(!riderx::validators::is_valid_upi("not_a_upi"));
    std::cout << "[PASS] test_validators\n";
}

void test_authoritative_fare_breakdown() {
    auto f = riderx::services::compute_authoritative_fare(70.0, 16.0, 1.5, 19.23, 38, 0.30);
    // 70 + 19.23*16 (307.68) + 38*1.5 (57.0) + 0 congestion (0.30 < 0.45) = 434.68
    assert(std::abs(f.base_fare - 70.0) < 0.01);
    assert(std::abs(f.distance_cost - 307.68) < 0.01);
    assert(std::abs(f.time_cost - 57.0) < 0.01);
    assert(f.congestion_surcharge >= 0.0);
    assert(std::abs(f.total_fare - (f.base_fare + f.distance_cost + f.time_cost + f.congestion_surcharge)) <= 0.02);

    auto hk = riderx::services::haversine_km(28.6139, 77.2090, 28.5562, 77.1000);
    assert(hk > 10.0 && hk < 16.0);
    std::cout << "[PASS] test_authoritative_fare_breakdown\n";
}

void test_totp_and_aes_gcm_mfa() {
    // RFC 6238 Test Vector: ASCII "12345678901234567890" -> Base32 "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
    const std::string rfc_secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
    // At Unix timestamp 59 (step 1), HMAC-SHA1 TOTP modulo 10^6 is 287082
    assert(riderx::security::compute_totp_at_step(rfc_secret, 1) == "287082");
    auto step_match = riderx::security::verify_totp_code(rfc_secret, "287082", 0, 59, 0);
    assert(step_match.has_value() && *step_match == 1);
    // Replay protection rejects same time step once already consumed
    assert(!riderx::security::verify_totp_code(rfc_secret, "287082", 1, 59, 0).has_value());

    std::string secret = riderx::security::generate_totp_secret(20);
    std::string key = "test_mfa_wrapping_key_32_bytes_secret!";
    std::string enc = riderx::security::encrypt_mfa_secret(key, secret);
    auto dec = riderx::security::decrypt_mfa_secret(key, enc);
    assert(dec.has_value() && *dec == secret);

    // Tampered ciphertext must fail authentication tag
    std::string tampered = enc;
    tampered.back() = (tampered.back() == 'a') ? 'b' : 'a';
    assert(!riderx::security::decrypt_mfa_secret(key, tampered).has_value());

    // MFA challenge JWT cannot verify as full access token
    std::string ch = riderx::security::create_jwt(key, 7, "sa@riderx.ai", "admin", "Super", 300, "SUPER_ADMIN", false, 1, "mfa_challenge");
    assert(!riderx::security::verify_jwt(key, ch).has_value());
    auto ch_claims = riderx::security::verify_mfa_challenge_jwt(key, ch);
    assert(ch_claims.has_value() && ch_claims->admin_role == "SUPER_ADMIN");
    std::cout << "[PASS] test_totp_and_aes_gcm_mfa\n";
}

void test_wallet_paise_gateway_and_refunds() {
    assert(riderx::services::inr_to_paise(199.95) == 19995);
    assert(riderx::services::inr_to_paise(-10.0) == 0);
    assert(std::abs(riderx::services::paise_to_inr(25050) - 250.50) < 0.0001);

    // Razorpay HMAC-SHA256 signature verification
    const std::string rzp_sec = "rzp_test_secret_abc123";
    const std::string ord = "order_rx_sbx_001";
    const std::string pay = "pay_rx_sbx_999";
    std::string valid_sig = riderx::services::hmac_sha256_hex_str(rzp_sec, ord + "|" + pay);
    assert(riderx::services::verify_razorpay_payment_signature(rzp_sec, ord, pay, valid_sig));
    assert(!riderx::services::verify_razorpay_payment_signature(rzp_sec, ord, pay, "deadbeef"));
    assert(!riderx::services::verify_razorpay_payment_signature("", ord, pay, valid_sig));

    // Webhook signature check
    const std::string wh_sec = "wh_secret_123";
    const std::string raw = R"({"event":"payment.captured","payload":{}})";
    std::string wh_sig = riderx::services::hmac_sha256_hex_str(wh_sec, raw);
    assert(riderx::services::verify_razorpay_webhook_signature(wh_sec, raw, wh_sig));
    assert(!riderx::services::verify_razorpay_webhook_signature(wh_sec, raw + " ", wh_sig));

    // Promotional credit split (max 20% cap per ride)
    // Fare 500 INR (50000p), Cash 420 INR (42000p), Promo 200 INR (20000p) active -> max promo 100 INR (10000p), cash 400 INR (40000p)
    auto split1 = riderx::services::compute_wallet_split(50000, 42000, 20000, true);
    assert(split1.sufficient);
    assert(split1.promo_applied_paise == 10000);
    assert(split1.cash_applied_paise == 40000);

    // Expired promo -> cannot offset fare, cash 42000 < 50000 -> insufficient
    auto split2 = riderx::services::compute_wallet_split(50000, 42000, 20000, false);
    assert(!split2.sufficient);
    assert(split2.promo_applied_paise == 0);

    // Cancellation refund policy
    auto r1 = riderx::services::evaluate_cancellation_refund(43000, "DRIVER_ASSIGNED", 10);
    assert(r1.eligible && r1.refund_paise == 43000 && r1.cancellation_fee_paise == 0);

    auto r2 = riderx::services::evaluate_cancellation_refund(43000, "ACCEPTED", 60); // within 180s grace
    assert(r2.eligible && r2.refund_paise == 43000 && r2.cancellation_fee_paise == 0);

    auto r3 = riderx::services::evaluate_cancellation_refund(43000, "ACCEPTED", 400); // after grace: 10% of 43000 = 4300 fee -> 38700 refund
    assert(r3.eligible && r3.cancellation_fee_paise == 4300 && r3.refund_paise == 38700);

    auto r4 = riderx::services::evaluate_cancellation_refund(43000, "RIDE_STARTED", 600);
    assert(!r4.eligible && r4.refund_paise == 0);

    // Monthly tracker pure helpers & CSV formatter
    assert(riderx::services::month_short_label(2026, 12) == "Dec 2026");
    assert(riderx::services::month_short_label(2026, 1) == "Jan 2026");
    auto prev1 = riderx::services::prev_year_month(2026, 1);
    assert(prev1.first == 2025 && prev1.second == 12);
    auto prev2 = riderx::services::prev_year_month(2026, 12);
    assert(prev2.first == 2026 && prev2.second == 11);

    nlohmann::json sample_tracker = {
        {"period", {{"label", "Dec 2026"}, {"timezone", "Asia/Kolkata"}}},
        {"summary", {
            {"gross_ride_payments_inr", 3500.0},
            {"refunds_received_inr", 300.0},
            {"net_expenditure_inr", 3200.0},
            {"completed_rides", 18},
            {"average_per_ride_inr", 194.44}
        }},
        {"payment_method_breakdown", nlohmann::json::array({
            {{"method", "wallet"}, {"rides", 12}, {"total_inr", 2400.0}, {"share_pct", 68.6}}
        })},
        {"transactions", nlohmann::json::array({
            {{"booking_code", "RX-10099"}, {"corridor", "Karnal -> Delhi"}, {"method", "wallet"}, {"amount_inr", 350.0}, {"refund_inr", 0.0}, {"status", "completed"}, {"transaction_ref", "WAL-1"}, {"settled_at", "2026-12-28T10:00:00Z"}}
        })}
    };
    const std::string csv = riderx::services::format_monthly_report_csv(sample_tracker);
    assert(csv.find("Net Travel Expenditure (INR),3200.00") != std::string::npos);
    assert(csv.find("RX-10099") != std::string::npos);

    std::cout << "[PASS] test_wallet_paise_gateway_and_refunds\n";
}

} // namespace

int main() {
    test_argon2id_and_legacy_password();
    test_jwt_create_verify_and_tamper();
    test_secret_code_otp_hashing();
    test_rate_limiter();
    test_validators();
    test_authoritative_fare_breakdown();
    test_totp_and_aes_gcm_mfa();
    test_wallet_paise_gateway_and_refunds();
    std::cout << "ALL 8 C++ UNIT TEST SUITES PASSED\n";
    return 0;
}
