#include <cassert>
#include <cmath>
#include <iostream>
#include <string>

#include "../src/security/crypto.hpp"
#include "../src/security/rate_limiter.hpp"
#include "../src/services/fare_calculator.hpp"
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

} // namespace

int main() {
    test_argon2id_and_legacy_password();
    test_jwt_create_verify_and_tamper();
    test_secret_code_otp_hashing();
    test_rate_limiter();
    test_validators();
    test_authoritative_fare_breakdown();
    std::cout << "ALL 6 C++ UNIT TEST SUITES PASSED\n";
    return 0;
}
