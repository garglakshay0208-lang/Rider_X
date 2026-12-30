#pragma once

#include <nlohmann/json.hpp>
#include <optional>
#include <pqxx/pqxx>
#include <string>
#include <vector>

#include "../config/env.hpp"
#include "../security/crypto.hpp"
#include "../security/totp.hpp"

namespace riderx::services {

inline std::string effective_mfa_wrapping_key(const riderx::config::AppConfig& cfg) {
    return !cfg.mfa_enc_key.empty() ? cfg.mfa_enc_key : cfg.jwt_secret;
}

inline std::optional<std::string> decrypt_mfa_secret_with_fallback(
    const riderx::config::AppConfig& cfg,
    const std::string& encoded
) {
    auto first = riderx::security::decrypt_mfa_secret(effective_mfa_wrapping_key(cfg), encoded);
    if (first.has_value()) return first;
    if (!cfg.mfa_enc_key.empty()) {
        return riderx::security::decrypt_mfa_secret(cfg.jwt_secret, encoded);
    }
    return std::nullopt;
}

inline std::string get_driver_2fa_policy(pqxx::work& tx, const riderx::config::AppConfig& cfg) {
    if (cfg.driver_2fa_policy == "required") return "required";
    auto res = tx.exec(
        "SELECT setting_value FROM platform_security_settings WHERE setting_key = 'driver_2fa_policy'"
    );
    if (!res.empty() && res[0]["setting_value"].as<std::string>() == "required") {
        return "required";
    }
    return "recommended";
}

inline std::string mfa_table_for_role(const std::string& role) {
    return role == "admin" ? "admin_mfa" : "user_mfa";
}

struct MfaEnrollmentPayload {
    std::string secret_base32;
    std::string otpauth_uri;
    std::vector<std::string> recovery_codes;
};

inline MfaEnrollmentPayload create_mfa_enrollment_in_table(
    pqxx::work& tx,
    const riderx::config::AppConfig& cfg,
    int uid,
    const std::string& email,
    const std::string& role
) {
    std::string table = mfa_table_for_role(role);
    std::string secret = riderx::security::generate_totp_secret(20);
    std::string secret_enc = riderx::security::encrypt_mfa_secret(effective_mfa_wrapping_key(cfg), secret);
    auto rec_codes = riderx::security::generate_recovery_codes(8);

    nlohmann::json hashed_rec = nlohmann::json::array();
    for (const auto& rc : rec_codes) {
        hashed_rec.push_back(riderx::security::hash_secret_code(rc));
    }

    std::string sql =
        "INSERT INTO " + table + " (user_id, secret_enc, is_verified, recovery_hashes_json, updated_at) "
        "VALUES ($1, $2, FALSE, $3::jsonb, NOW()) "
        "ON CONFLICT (user_id) DO UPDATE SET secret_enc = EXCLUDED.secret_enc, is_verified = FALSE, "
        "recovery_hashes_json = EXCLUDED.recovery_hashes_json, last_used_step = 0, failed_attempts = 0, locked_until = NULL, updated_at = NOW()";
    tx.exec(sql, pqxx::params{uid, secret_enc, hashed_rec.dump()});

    return {
        secret,
        riderx::security::build_otpauth_uri("RiderX", email, secret),
        rec_codes
    };
}

} // namespace riderx::services
