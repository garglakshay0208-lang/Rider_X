#pragma once

#include <algorithm>
#include <crow.h>
#include <nlohmann/json.hpp>
#include <pqxx/pqxx>
#include <string>
#include <vector>

#include "../middleware/admin_auth.hpp"
#include "../middleware/http_middleware.hpp"
#include "../security/crypto.hpp"
#include "../security/totp.hpp"
#include "../services/email_service.hpp"
#include "../services/mfa_service.hpp"
#include "../utils/logger.hpp"
#include "../validators/validators.hpp"

namespace riderx::controllers {

inline int effective_user_token_version(pqxx::work& tx, int uid, const std::string& role) {
    auto u = tx.exec("SELECT token_version FROM users WHERE id = $1", pqxx::params{uid});
    int uv = u.empty() ? 1 : u[0]["token_version"].as<int>();
    if (role == "admin") {
        auto a = tx.exec("SELECT token_version FROM admin_accounts WHERE user_id = $1", pqxx::params{uid});
        if (!a.empty()) uv = std::max(uv, a[0]["token_version"].as<int>());
    }
    return uv;
}

inline void revoke_all_user_sessions(pqxx::work& tx, int uid, const std::string& role) {
    tx.exec("UPDATE users SET token_version = token_version + 1, updated_at = NOW() WHERE id = $1", pqxx::params{uid});
    if (role == "admin") {
        tx.exec("UPDATE admin_accounts SET token_version = token_version + 1, updated_at = NOW() WHERE user_id = $1", pqxx::params{uid});
    }
    tx.exec("UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL", pqxx::params{uid});
}

inline nlohmann::json fetch_user_profile_json(pqxx::work& tx, int uid, const riderx::config::AppConfig* cfg = nullptr) {
    auto ures = tx.exec(
        "SELECT u.id, u.full_name, u.email, u.phone, u.role, u.avatar_color, "
        "u.email_verified, COALESCE(u.email_verified_at::text, '') AS email_verified_at, "
        "COALESCE(w.balance, 0.0) AS wallet_balance "
        "FROM users u LEFT JOIN wallets w ON w.user_id = u.id WHERE u.id = $1",
        pqxx::params{uid}
    );
    if (ures.empty()) return nlohmann::json::object();

    const auto& u = ures[0];
    std::string role = u["role"].as<std::string>();
    bool two_fa_enabled = false;
    std::string driver_policy = cfg ? riderx::services::get_driver_2fa_policy(tx, *cfg) : "recommended";

    if (role == "admin") {
        auto m = tx.exec("SELECT is_verified FROM admin_mfa WHERE user_id = $1", pqxx::params{uid});
        two_fa_enabled = !m.empty() && m[0]["is_verified"].as<bool>();
    } else {
        auto m = tx.exec("SELECT is_verified FROM user_mfa WHERE user_id = $1", pqxx::params{uid});
        two_fa_enabled = !m.empty() && m[0]["is_verified"].as<bool>();
    }

    nlohmann::json obj = {
        {"id", uid},
        {"full_name", u["full_name"].as<std::string>()},
        {"email", u["email"].as<std::string>()},
        {"phone", u["phone"].as<std::string>()},
        {"role", role},
        {"avatar_color", u["avatar_color"].as<std::string>()},
        {"email_verified", u["email_verified"].as<bool>()},
        {"email_verified_at", u["email_verified_at"].as<std::string>()},
        {"two_factor_enabled", two_fa_enabled},
        {"two_factor_required_by_policy", role == "admin" || (role == "driver" && driver_policy == "required")},
        {"driver_2fa_policy", driver_policy},
        {"wallet_balance", u["wallet_balance"].as<double>()}
    };

    if (role == "driver") {
        auto drv = tx.exec(
            "SELECT d.*, v.name AS vehicle_category_name, v.slug AS vehicle_slug "
            "FROM drivers d JOIN vehicles v ON v.id = d.vehicle_id WHERE d.user_id = $1",
            pqxx::params{uid}
        );
        if (!drv.empty()) {
            obj["driver"] = {
                {"id", drv[0]["id"].as<int>()},
                {"vehicle_model", drv[0]["vehicle_model"].as<std::string>()},
                {"vehicle_number", drv[0]["vehicle_number"].as<std::string>()},
                {"vehicle_category_name", drv[0]["vehicle_category_name"].as<std::string>()},
                {"vehicle_slug", drv[0]["vehicle_slug"].as<std::string>()},
                {"verification_status", drv[0]["verification_status"].as<std::string>()},
                {"is_available", drv[0]["is_available"].as<bool>()},
                {"rating_avg", drv[0]["rating_avg"].as<double>()},
                {"total_trips", drv[0]["total_trips"].as<int>()},
                {"total_earnings", drv[0]["total_earnings"].as<double>()}
            };
        }
    } else if (role == "admin") {
        auto adm = tx.exec(
            "SELECT aa.admin_role, aa.is_suspended, aa.mfa_enforced, "
            "COALESCE(am.is_verified, FALSE) AS mfa_enrolled "
            "FROM admin_accounts aa LEFT JOIN admin_mfa am ON am.user_id = aa.user_id "
            "WHERE aa.user_id = $1",
            pqxx::params{uid}
        );
        if (!adm.empty()) {
            std::string admin_role = adm[0]["admin_role"].as<std::string>();
            auto perms = tx.exec(
                "SELECT permission_key FROM admin_role_permissions WHERE admin_role = $1 ORDER BY permission_key ASC",
                pqxx::params{admin_role}
            );
            nlohmann::json plist = nlohmann::json::array();
            for (const auto& p : perms) plist.push_back(p["permission_key"].as<std::string>());
            obj["admin"] = {
                {"admin_role", admin_role},
                {"is_suspended", adm[0]["is_suspended"].as<bool>()},
                {"mfa_enforced", adm[0]["mfa_enforced"].as<bool>()},
                {"mfa_enrolled", adm[0]["mfa_enrolled"].as<bool>()},
                {"permissions", plist}
            };
        }
    }
    return obj;
}

inline std::string issue_refresh_token(pqxx::work& tx, int uid) {
    std::string raw_refresh = "rxr_" + riderx::security::random_hex(32);
    std::string token_hash = riderx::security::sha256_hex(raw_refresh);
    tx.exec(
        "INSERT INTO refresh_tokens (user_id, token_hash, expires_at) "
        "VALUES ($1, $2, NOW() + INTERVAL '30 days')",
        pqxx::params{uid, token_hash}
    );
    return raw_refresh;
}

inline std::optional<riderx::security::TokenClaims> extract_challenge_or_authenticated_user(
    riderx::middleware::AppContext& ctx,
    const crow::request& req,
    const nlohmann::json& body
) {
    std::string ch_tok = body.value("mfa_challenge_token", "");
    if (!ch_tok.empty()) {
        return riderx::security::verify_mfa_challenge_jwt(ctx.config.jwt_secret, ch_tok);
    }
    return riderx::middleware::extract_auth(ctx, req);
}

inline crow::response verify_second_factor_impl(
    riderx::middleware::AppContext& ctx,
    const crow::request& req,
    bool is_enrollment_confirm
) {
    std::string ip = riderx::middleware::client_ip(req);
    if (!ctx.rate_limiter.allow("mfa_verify:" + ip, 30, 60)) {
        return riderx::middleware::json_res(429, {{"error", "Too many verification attempts. Please wait a minute."}, {"code", "RATE_LIMITED"}});
    }
    try {
        auto body = nlohmann::json::parse(req.body);
        std::string ch_tok = body.value("mfa_challenge_token", "");
        bool from_challenge = !ch_tok.empty();
        auto claims = extract_challenge_or_authenticated_user(ctx, req, body);
        if (!claims) {
            return riderx::middleware::json_res(401, {{"error", "Verification session missing or expired."}});
        }

        std::string totp_code = riderx::validators::trim(body.value("code", ""));
        std::string rec_code = riderx::validators::trim(body.value("recovery_code", ""));

        auto lease = ctx.pool->acquire();
        pqxx::work tx(lease.get());

        auto urow = tx.exec(
            "SELECT id, email, full_name, role, is_active FROM users WHERE id = $1 FOR UPDATE",
            pqxx::params{claims->user_id}
        );
        if (urow.empty() || !urow[0]["is_active"].as<bool>()) {
            tx.commit();
            return riderx::middleware::json_res(403, {{"error", "Account is inactive or suspended."}, {"code", "ACCOUNT_DISABLED"}});
        }

        std::string email = urow[0]["email"].as<std::string>();
        std::string full_name = urow[0]["full_name"].as<std::string>();
        std::string role = urow[0]["role"].as<std::string>();
        std::string mfa_table = riderx::services::mfa_table_for_role(role);
        std::string admin_role;

        if (role == "admin") {
            auto adm = tx.exec(
                "SELECT admin_role, is_suspended FROM admin_accounts WHERE user_id = $1 FOR UPDATE",
                pqxx::params{claims->user_id}
            );
            if (adm.empty() || adm[0]["is_suspended"].as<bool>()) {
                tx.commit();
                return riderx::middleware::json_res(403, {{"error", "Administrator account is suspended."}, {"code", "ADMIN_SUSPENDED"}});
            }
            admin_role = adm[0]["admin_role"].as<std::string>();
        }

        auto mrow = tx.exec(
            "SELECT secret_enc, is_verified, last_used_step, failed_attempts, "
            "(locked_until IS NOT NULL AND locked_until > NOW()) AS is_locked, "
            "recovery_hashes_json::text AS recovery_json "
            "FROM " + mfa_table + " WHERE user_id = $1 FOR UPDATE",
            pqxx::params{claims->user_id}
        );
        if (mrow.empty() || mrow[0]["secret_enc"].as<std::string>().empty()) {
            tx.commit();
            return riderx::middleware::json_res(400, {{"error", "Two-step verification has not been set up. Enroll an authenticator app first."}});
        }
        const auto& m = mrow[0];
        if (m["is_locked"].as<bool>()) {
            tx.commit();
            return riderx::middleware::json_res(429, {{"error", "Too many failed 2FA attempts. Temporarily locked for 10 minutes."}, {"code", "MFA_LOCKED"}});
        }
        if (!is_enrollment_confirm && !m["is_verified"].as<bool>()) {
            tx.commit();
            return riderx::middleware::json_res(403, {{"error", "Complete 2FA authenticator setup before signing in."}, {"code", "MFA_SETUP_REQUIRED"}});
        }

        bool verified = false;
        int64_t matched_step = m["last_used_step"].as<int64_t>();
        nlohmann::json recovery_arr = nlohmann::json::parse(m["recovery_json"].as<std::string>("[]"), nullptr, false);
        if (!recovery_arr.is_array()) recovery_arr = nlohmann::json::array();

        if (!totp_code.empty()) {
            auto sec_opt = riderx::services::decrypt_mfa_secret_with_fallback(ctx.config, m["secret_enc"].as<std::string>());
            if (sec_opt) {
                auto step_opt = riderx::security::verify_totp_code(*sec_opt, totp_code, matched_step);
                if (step_opt) {
                    verified = true;
                    matched_step = *step_opt;
                }
            }
        } else if (!rec_code.empty() && !is_enrollment_confirm) {
            std::string normalized_rec = rec_code;
            for (char& c : normalized_rec) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
            for (size_t i = 0; i < recovery_arr.size(); ++i) {
                if (recovery_arr[i].is_string() &&
                    riderx::security::verify_secret_code(normalized_rec, recovery_arr[i].get<std::string>())) {
                    verified = true;
                    recovery_arr.erase(recovery_arr.begin() + static_cast<long>(i));
                    break;
                }
            }
        }

        if (!verified) {
            int fails = m["failed_attempts"].as<int>() + 1;
            if (fails >= 5) {
                tx.exec("UPDATE " + mfa_table + " SET failed_attempts = $2, locked_until = NOW() + INTERVAL '10 minutes', updated_at = NOW() WHERE user_id = $1",
                        pqxx::params{claims->user_id, fails});
            } else {
                tx.exec("UPDATE " + mfa_table + " SET failed_attempts = $2, updated_at = NOW() WHERE user_id = $1",
                        pqxx::params{claims->user_id, fails});
            }
            riderx::services::record_auth_audit(tx, claims->user_id, email, role, "LOGIN_2FA_FAILED", false, {{"attempts", fails}}, ip);
            if (role == "admin") {
                riderx::middleware::record_admin_audit(tx, claims->user_id, email, admin_role, "ADMIN_MFA_FAILED", mfa_table, std::to_string(claims->user_id), nlohmann::json::object(), ip);
            }
            tx.commit();
            return riderx::middleware::json_res(401, {{"error", "Invalid verification code or already used code."}, {"code", "INVALID_MFA"}});
        }

        tx.exec(
            "UPDATE " + mfa_table + " SET is_verified = TRUE, last_used_step = $2, failed_attempts = 0, locked_until = NULL, "
            "recovery_hashes_json = $3::jsonb, enrolled_at = COALESCE(enrolled_at, NOW()), updated_at = NOW() WHERE user_id = $1",
            pqxx::params{claims->user_id, matched_step, recovery_arr.dump()}
        );
        if (role == "admin") {
            tx.exec("UPDATE admin_accounts SET last_mfa_at = NOW(), updated_at = NOW() WHERE user_id = $1", pqxx::params{claims->user_id});
            if (is_enrollment_confirm) {
                riderx::middleware::record_admin_audit(tx, claims->user_id, email, admin_role, "ADMIN_MFA_ENROLLED", "admin_mfa", std::to_string(claims->user_id), nlohmann::json::object(), ip);
            } else if (!rec_code.empty()) {
                riderx::middleware::record_admin_audit(tx, claims->user_id, email, admin_role, "ADMIN_MFA_RECOVERY_USED", "admin_mfa", std::to_string(claims->user_id), {{"remaining_codes", recovery_arr.size()}}, ip);
            }
        }

        std::string evt = is_enrollment_confirm ? "2FA_ENABLED" : (!rec_code.empty() ? "2FA_RECOVERY_USED" : "LOGIN_2FA_SUCCESS");
        riderx::services::record_auth_audit(tx, claims->user_id, email, role, evt, true, {{"remaining_recovery_codes", recovery_arr.size()}}, ip);

        int tok_ver = effective_user_token_version(tx, claims->user_id, role);
        nlohmann::json user_obj = fetch_user_profile_json(tx, claims->user_id, &ctx.config);
        std::string rt;
        std::string jwt;
        if (from_challenge || role == "admin") {
            rt = issue_refresh_token(tx, claims->user_id);
            jwt = riderx::security::create_jwt(
                ctx.config.jwt_secret, claims->user_id, email, role, full_name,
                role == "admin" ? 1800 : 7200, admin_role, true, tok_ver, "access"
            );
        }
        tx.commit();

        nlohmann::json resp = {
            {"mfa_verified", true},
            {"two_factor_enabled", true},
            {"remaining_recovery_codes", recovery_arr.size()},
            {"user", user_obj}
        };
        if (!jwt.empty()) {
            resp["token"] = jwt;
            resp["refresh_token"] = rt;
        }
        return riderx::middleware::json_res(200, resp);
    } catch (...) {
        return riderx::middleware::json_res(400, {{"error", "Two-step verification failed."}});
    }
}

template <typename App>
void register_auth_routes(App& app, riderx::middleware::AppContext& ctx) {
    // 0. PUBLIC AUTH & SECURITY CAPABILITIES
    CROW_ROUTE(app, "/api/auth/capabilities").methods(crow::HTTPMethod::Get)([&](const crow::request&) {
        std::string policy = ctx.config.driver_2fa_policy;
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            policy = riderx::services::get_driver_2fa_policy(tx, ctx.config);
            tx.commit();
        } catch (...) {}
        return riderx::middleware::json_res(200, {
            {"email_configured", ctx.config.email_is_configured()},
            {"email_provider", ctx.config.email_is_configured() ? ctx.config.email_provider : "unconfigured"},
            {"driver_2fa_policy", policy}
        });
    });

    // 1. REGISTER (Email starts unverified; sends single-use verification link if email configured)
    CROW_ROUTE(app, "/api/auth/register").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        std::string ip = riderx::middleware::client_ip(req);
        if (!ctx.rate_limiter.allow("register:" + ip, 12, 60)) {
            return riderx::middleware::json_res(429, {{"error", "Too many registration attempts. Try again shortly."}});
        }
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string full_name = riderx::validators::trim(body.value("full_name", ""));
            std::string email = riderx::validators::to_lower(riderx::validators::trim(body.value("email", "")));
            std::string phone = riderx::validators::normalize_phone_10(body.value("phone", ""));
            std::string password = body.value("password", "");
            std::string raw_role = riderx::validators::to_lower(riderx::validators::trim(body.value("role", "passenger")));
            if (raw_role.find("admin") != std::string::npos) {
                riderx::logger::security("public_admin_register_blocked", {{"ip", ip}, {"email", email}, {"requested_role", raw_role}});
                try {
                    auto lease = ctx.pool->acquire();
                    pqxx::work tx(lease.get());
                    riderx::middleware::record_admin_audit(
                        tx, std::nullopt, email, "PUBLIC",
                        "PUBLIC_ADMIN_REGISTER_BLOCKED", "user", email,
                        {{"requested_role", raw_role}}, ip
                    );
                    tx.commit();
                } catch (...) {}
                return riderx::middleware::json_res(403, {
                    {"error", "Administrator accounts cannot be created via public registration. An invitation from a Super Admin is required."},
                    {"code", "ADMIN_REGISTER_FORBIDDEN"}
                });
            }
            if (raw_role != "passenger" && raw_role != "driver") {
                return riderx::middleware::json_res(400, {{"error", "Public registration only supports passenger and driver roles."}});
            }
            std::string role = raw_role;

            if (full_name.size() < 2 || full_name.size() > 120) {
                return riderx::middleware::json_res(400, {{"error", "Full name must be between 2 and 120 characters."}});
            }
            if (!riderx::validators::is_valid_email(email)) {
                return riderx::middleware::json_res(400, {{"error", "Please enter a valid email address."}});
            }
            if (!riderx::validators::is_valid_phone(phone)) {
                return riderx::middleware::json_res(400, {{"error", "Please enter a valid 10-digit mobile number."}});
            }
            const bool strict_prod = (ctx.config.env == "production");
            if (!riderx::validators::is_valid_password(password, strict_prod)) {
                return riderx::middleware::json_res(400, {
                    {"error", strict_prod ? "Password must be at least 8 characters." : "Password must be at least 6 characters."}
                });
            }

            std::string pw_hash = riderx::security::hash_password(password);

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());

            auto existing = tx.exec("SELECT id FROM users WHERE LOWER(TRIM(email)) = $1", pqxx::params{email});
            if (!existing.empty()) {
                return riderx::middleware::json_res(409, {
                    {"error", "This email is already registered. Please sign in or reset your password."},
                    {"code", "EMAIL_EXISTS"}
                });
            }

            // Never trust frontend email_verified status; always initialize FALSE
            auto ures = tx.exec(
                "INSERT INTO users (full_name, email, phone, password_hash, role, avatar_color, email_verified) "
                "VALUES ($1, $2, $3, $4, $5, $6, FALSE) RETURNING id",
                pqxx::params{full_name, email, phone, pw_hash, role, role == "driver" ? "#059669" : "#0284C7"}
            );
            int uid = ures[0]["id"].as<int>();

            // Initialize normalized Wallet & Passenger/Driver profiles
            tx.exec("INSERT INTO wallets (user_id, balance) VALUES ($1, 2000.00)", pqxx::params{uid});
            auto wres = tx.exec("SELECT id FROM wallets WHERE user_id = $1", pqxx::params{uid});
            tx.exec(
                "INSERT INTO wallet_transactions (wallet_id, tx_type, amount, balance_after, description) "
                "VALUES ($1, 'credit', 2000.00, 2000.00, 'Welcome Mobility Credit')",
                pqxx::params{wres[0]["id"].as<int>()}
            );
            tx.exec("INSERT INTO passengers (user_id) VALUES ($1)", pqxx::params{uid});

            if (role == "driver") {
                int vid = body.value("vehicle_category_id", 5);
                std::string v_model = riderx::validators::trim(body.value("vehicle_model", "Fleet Sedan"));
                std::string v_num = riderx::validators::trim(body.value("vehicle_number", "DL-01-RX-" + std::to_string(1000 + uid)));
                std::string lic = riderx::validators::trim(body.value("license_number", "DL01-2026-" + std::to_string(100 + uid)));

                auto dres = tx.exec(
                    "INSERT INTO drivers (user_id, vehicle_id, vehicle_model, vehicle_number, license_number, verification_status, is_available) "
                    "VALUES ($1, $2, $3, $4, $5, 'pending', FALSE) RETURNING id",
                    pqxx::params{uid, vid, v_model, v_num, lic}
                );
                int did = dres[0]["id"].as<int>();
                tx.exec(
                    "INSERT INTO driver_documents (driver_id, doc_type, doc_number, status) "
                    "VALUES ($1, 'driving_license', $2, 'pending'), ($1, 'rc_book', $3, 'pending')",
                    pqxx::params{did, lic, v_num}
                );
                tx.exec(
                    "INSERT INTO driver_locations (driver_id, lat, lng, speed_kmph, source) VALUES ($1, 28.6250, 77.2150, 0.0, 'seed_demo')",
                    pqxx::params{did}
                );
            }

            // Issue single-use time-limited email verification token (24h expiry, stored hashed)
            std::string ev_raw = "rxev_" + riderx::security::random_hex(24);
            std::string ev_hash = riderx::security::sha256_hex(ev_raw);
            tx.exec(
                "INSERT INTO email_verifications (user_id, email, token_hash, expires_at, ip_address) "
                "VALUES ($1, $2, $3, NOW() + INTERVAL '24 hours', $4)",
                pqxx::params{uid, email, ev_hash, ip}
            );
            auto email_res = riderx::services::send_email_verification_email(
                ctx.config, tx, uid, email, full_name, ev_raw
            );
            riderx::services::record_auth_audit(
                tx, uid, email, role, "REGISTER", true,
                {{"email_delivery_configured", email_res.configured}, {"email_delivered", email_res.delivered}}, ip
            );

            nlohmann::json user_obj = fetch_user_profile_json(tx, uid, &ctx.config);
            std::string driver_policy = riderx::services::get_driver_2fa_policy(tx, ctx.config);
            if (role == "driver" && driver_policy == "required") {
                tx.commit();
                std::string challenge_tok = riderx::security::create_jwt(
                    ctx.config.jwt_secret, uid, email, "driver", full_name, 600, "", false, 1, "mfa_challenge"
                );
                return riderx::middleware::json_res(201, {
                    {"mfa_required", true},
                    {"mfa_setup_required", true},
                    {"mfa_challenge_token", challenge_tok},
                    {"role", "driver"},
                    {"email", email},
                    {"email_verification", {
                        {"configured", email_res.configured},
                        {"delivered", email_res.delivered},
                        {"provider", email_res.provider}
                    }}
                });
            }

            std::string refresh_token = issue_refresh_token(tx, uid);
            tx.commit();

            std::string token = riderx::security::create_jwt(ctx.config.jwt_secret, uid, email, role, full_name, 7200, "", false, 1, "access");
            riderx::logger::info("auth_register", {{"user_id", uid}, {"role", role}});
            return riderx::middleware::json_res(201, {
                {"token", token},
                {"refresh_token", refresh_token},
                {"user", user_obj},
                {"email_verification", {
                    {"configured", email_res.configured},
                    {"delivered", email_res.delivered},
                    {"provider", email_res.provider}
                }}
            });
        } catch (const pqxx::unique_violation&) {
            return riderx::middleware::json_res(409, {{"error", "Email or vehicle registration already exists."}, {"code", "CONFLICT"}});
        } catch (const std::exception& e) {
            riderx::logger::warn("auth_register_error", {{"msg", e.what()}});
            return riderx::middleware::json_res(400, {{"error", "Invalid registration payload."}});
        }
    });

    // 2. LOGIN (Argon2id Verify + Role & User 2FA Enforcement + Refresh Token)
    CROW_ROUTE(app, "/api/auth/login").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        std::string ip = riderx::middleware::client_ip(req);
        if (!ctx.rate_limiter.allow("login:" + ip, 15, 60)) {
            riderx::logger::security("login_rate_limited", {{"ip", ip}});
            return riderx::middleware::json_res(429, {{"error", "Too many login attempts. Please wait a minute."}});
        }
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string identifier;
            for (const char* k : {"identifier", "email", "phone", "username"}) {
                if (body.contains(k) && body[k].is_string()) {
                    identifier = riderx::validators::trim(body[k].get<std::string>());
                    if (!identifier.empty()) break;
                }
            }
            std::string password = body.value("password", "");
            if (identifier.empty() || password.empty()) {
                return riderx::middleware::json_res(400, {{"error", "Email or phone and password are required."}});
            }

            std::string phone10 = riderx::validators::normalize_phone_10(identifier);
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());

            auto res = tx.exec(
                "SELECT id, full_name, email, password_hash, role, is_active "
                "FROM users "
                "WHERE LOWER(TRIM(email)) = LOWER($1) "
                "   OR (LENGTH($2) >= 10 AND RIGHT(REGEXP_REPLACE(phone, '[^0-9]', '', 'g'), 10) = $2) "
                "   OR LOWER(TRIM(full_name)) = LOWER($1)",
                pqxx::params{identifier, phone10}
            );
            if (res.empty()) {
                return riderx::middleware::json_res(404, {
                    {"error", "No account found with that email or phone. Please create an account."},
                    {"code", "ACCOUNT_NOT_FOUND"}
                });
            }

            int matched_idx = -1;
            bool matched_suspended = false;
            for (pqxx::result::size_type i = 0; i < res.size(); ++i) {
                if (riderx::security::verify_password(password, res[i]["password_hash"].as<std::string>())) {
                    if (!res[i]["is_active"].as<bool>()) {
                        matched_suspended = true;
                        continue;
                    }
                    matched_idx = static_cast<int>(i);
                    break;
                }
            }

            if (matched_idx < 0) {
                if (matched_suspended) {
                    return riderx::middleware::json_res(403, {{"error", "Account suspended by Administrator."}, {"code", "ACCOUNT_DISABLED"}});
                }
                riderx::services::record_auth_audit(tx, std::nullopt, identifier, "", "LOGIN_FAILED", false, nlohmann::json::object(), ip);
                tx.commit();
                riderx::logger::security("login_wrong_password", {{"ip", ip}});
                return riderx::middleware::json_res(401, {{"error", "Incorrect password."}, {"code", "WRONG_PASSWORD"}});
            }

            const auto& row = res[matched_idx];
            int uid = row["id"].as<int>();
            std::string role = row["role"].as<std::string>();
            std::string name = row["full_name"].as<std::string>();
            std::string em = row["email"].as<std::string>();

            if (riderx::security::needs_rehash(row["password_hash"].as<std::string>())) {
                tx.exec("UPDATE users SET password_hash = $2 WHERE id = $1",
                        pqxx::params{uid, riderx::security::hash_password(password)});
            }

            int tok_ver = effective_user_token_version(tx, uid, role);

            if (role == "admin") {
                auto adm = tx.exec(
                    "SELECT aa.admin_role, aa.is_suspended, COALESCE(am.is_verified, FALSE) AS mfa_enrolled "
                    "FROM admin_accounts aa LEFT JOIN admin_mfa am ON am.user_id = aa.user_id "
                    "WHERE aa.user_id = $1",
                    pqxx::params{uid}
                );
                if (adm.empty()) {
                    tx.commit();
                    return riderx::middleware::json_res(403, {{"error", "Admin account provisioning incomplete."}, {"code", "ADMIN_NOT_PROVISIONED"}});
                }
                if (adm[0]["is_suspended"].as<bool>()) {
                    riderx::middleware::record_admin_audit(tx, uid, em, adm[0]["admin_role"].as<std::string>(), "ADMIN_SUSPENDED_LOGIN_BLOCKED", "user", std::to_string(uid), nlohmann::json::object(), ip);
                    tx.commit();
                    return riderx::middleware::json_res(403, {{"error", "Administrator account is suspended."}, {"code", "ADMIN_SUSPENDED"}});
                }
                std::string a_role = adm[0]["admin_role"].as<std::string>();
                bool mfa_enrolled = adm[0]["mfa_enrolled"].as<bool>();
                riderx::services::record_auth_audit(tx, uid, em, role, "LOGIN_2FA_CHALLENGE", true, {{"admin_role", a_role}, {"setup_required", !mfa_enrolled}}, ip);
                tx.commit();

                std::string challenge_tok = riderx::security::create_jwt(
                    ctx.config.jwt_secret, uid, em, "admin", name, 300, a_role, false, tok_ver, "mfa_challenge"
                );
                return riderx::middleware::json_res(200, {
                    {"mfa_required", true},
                    {"mfa_setup_required", !mfa_enrolled},
                    {"mfa_challenge_token", challenge_tok},
                    {"admin_role", a_role},
                    {"role", "admin"},
                    {"email", em}
                });
            }

            // Check optional / policy-required 2FA for passengers and drivers
            auto umfa = tx.exec("SELECT is_verified FROM user_mfa WHERE user_id = $1", pqxx::params{uid});
            bool user_mfa_enabled = !umfa.empty() && umfa[0]["is_verified"].as<bool>();
            std::string driver_policy = riderx::services::get_driver_2fa_policy(tx, ctx.config);
            bool driver_must_enroll = (role == "driver" && driver_policy == "required" && !user_mfa_enabled);

            if (user_mfa_enabled || driver_must_enroll) {
                riderx::services::record_auth_audit(
                    tx, uid, em, role, "LOGIN_2FA_CHALLENGE", true,
                    {{"setup_required", driver_must_enroll}}, ip
                );
                tx.commit();
                std::string challenge_tok = riderx::security::create_jwt(
                    ctx.config.jwt_secret, uid, em, role, name, 300, "", false, tok_ver, "mfa_challenge"
                );
                return riderx::middleware::json_res(200, {
                    {"mfa_required", true},
                    {"mfa_setup_required", driver_must_enroll},
                    {"mfa_challenge_token", challenge_tok},
                    {"role", role},
                    {"email", em}
                });
            }

            nlohmann::json user_obj = fetch_user_profile_json(tx, uid, &ctx.config);
            std::string refresh_token = issue_refresh_token(tx, uid);
            riderx::services::record_auth_audit(tx, uid, em, role, "LOGIN_SUCCESS", true, nlohmann::json::object(), ip);
            tx.commit();

            std::string token = riderx::security::create_jwt(ctx.config.jwt_secret, uid, em, role, name, 7200, "", false, tok_ver, "access");
            return riderx::middleware::json_res(200, {
                {"token", token},
                {"refresh_token", refresh_token},
                {"user", user_obj}
            });
        } catch (const std::exception&) {
            return riderx::middleware::json_res(400, {{"error", "Malformed login request."}});
        }
    });

    // 3. REFRESH TOKEN ROTATION
    CROW_ROUTE(app, "/api/auth/refresh").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string raw_rt = body.value("refresh_token", "");
            if (raw_rt.empty()) {
                return riderx::middleware::json_res(400, {{"error", "refresh_token is required."}});
            }
            std::string rt_hash = riderx::security::sha256_hex(raw_rt);
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());

            auto r = tx.exec(
                "SELECT rt.id, rt.user_id, u.email, u.role, u.full_name, u.is_active "
                "FROM refresh_tokens rt JOIN users u ON u.id = rt.user_id "
                "WHERE rt.token_hash = $1 AND rt.revoked_at IS NULL AND rt.expires_at > NOW() FOR UPDATE",
                pqxx::params{rt_hash}
            );
            if (r.empty() || !r[0]["is_active"].as<bool>()) {
                return riderx::middleware::json_res(401, {{"error", "Invalid or expired refresh token."}});
            }

            int rt_id = r[0]["id"].as<int>();
            int uid = r[0]["user_id"].as<int>();
            std::string role = r[0]["role"].as<std::string>();
            std::string admin_role;
            bool mfa_ok = false;
            int tok_ver = effective_user_token_version(tx, uid, role);
            if (role == "admin") {
                auto adm = tx.exec(
                    "SELECT aa.admin_role, aa.is_suspended, COALESCE(am.is_verified, FALSE) AS mfa_enrolled, "
                    "COALESCE(EXTRACT(EPOCH FROM aa.last_mfa_at)::bigint, 0) AS last_mfa_epoch "
                    "FROM admin_accounts aa LEFT JOIN admin_mfa am ON am.user_id = aa.user_id WHERE aa.user_id = $1",
                    pqxx::params{uid}
                );
                if (adm.empty() || adm[0]["is_suspended"].as<bool>() || !adm[0]["mfa_enrolled"].as<bool>()) {
                    tx.exec("UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1", pqxx::params{rt_id});
                    tx.commit();
                    return riderx::middleware::json_res(401, {{"error", "Admin session invalid or suspended. Sign in with MFA."}});
                }
                int64_t now = riderx::security::current_unix_seconds();
                if (now - adm[0]["last_mfa_epoch"].as<int64_t>() > 43200) {
                    tx.exec("UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1", pqxx::params{rt_id});
                    tx.commit();
                    return riderx::middleware::json_res(401, {{"error", "Admin MFA session expired. Sign in again."}});
                }
                admin_role = adm[0]["admin_role"].as<std::string>();
                mfa_ok = true;
            } else {
                auto um = tx.exec("SELECT is_verified FROM user_mfa WHERE user_id = $1", pqxx::params{uid});
                mfa_ok = !um.empty() && um[0]["is_verified"].as<bool>();
            }
            tx.exec("UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1", pqxx::params{rt_id});
            std::string next_rt = issue_refresh_token(tx, uid);
            nlohmann::json user_obj = fetch_user_profile_json(tx, uid, &ctx.config);
            tx.commit();

            std::string next_jwt = riderx::security::create_jwt(
                ctx.config.jwt_secret, uid,
                r[0]["email"].as<std::string>(),
                role,
                r[0]["full_name"].as<std::string>(),
                role == "admin" ? 1800 : 7200,
                admin_role, mfa_ok, tok_ver, "access"
            );
            return riderx::middleware::json_res(200, {
                {"token", next_jwt},
                {"refresh_token", next_rt},
                {"user", user_obj}
            });
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Could not refresh token."}});
        }
    });

    // 4. LOGOUT (Revokes Refresh Token)
    CROW_ROUTE(app, "/api/auth/logout").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        try {
            auto body = req.body.empty() ? nlohmann::json::object() : nlohmann::json::parse(req.body);
            std::string raw_rt = body.value("refresh_token", "");
            if (!raw_rt.empty()) {
                std::string rt_hash = riderx::security::sha256_hex(raw_rt);
                auto lease = ctx.pool->acquire();
                pqxx::work tx(lease.get());
                tx.exec("UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = $1", pqxx::params{rt_hash});
                tx.commit();
            }
            return riderx::middleware::json_res(200, {{"message", "Signed out cleanly."}});
        } catch (...) {
            return riderx::middleware::json_res(200, {{"message", "Signed out."}});
        }
    });

    // 5. FORGOT PASSWORD (Non-Enumerating + 20-Min CSPRNG Hashed Token + Real Email Provider)
    CROW_ROUTE(app, "/api/auth/forgot-password").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        std::string ip = riderx::middleware::client_ip(req);
        if (!ctx.rate_limiter.allow("forgot:" + ip, 8, 60)) {
            return riderx::middleware::json_res(429, {{"error", "Too many password reset requests. Wait a minute before trying again."}});
        }
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string email = riderx::validators::to_lower(riderx::validators::trim(body.value("email", "")));
            if (!riderx::validators::is_valid_email(email)) {
                return riderx::middleware::json_res(400, {{"error", "Please enter a valid email address."}});
            }
            if (!ctx.rate_limiter.allow("forgot_email:" + email, 4, 300)) {
                return riderx::middleware::json_res(429, {{"error", "Please wait a few minutes before requesting another reset email."}});
            }

            if (!ctx.config.email_is_configured()) {
                return riderx::middleware::json_res(503, {
                    {"error", "Password reset email delivery is currently unavailable. Please try again later or contact support."},
                    {"email_configured", false},
                    {"provider", "unconfigured"},
                    {"code", "EMAIL_PROVIDER_UNCONFIGURED"}
                });
            }

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto res = tx.exec(
                "SELECT id, full_name, email, role, is_active FROM users WHERE LOWER(TRIM(email)) = $1",
                pqxx::params{email}
            );

            bool email_cfg = ctx.config.email_is_configured();
            if (!res.empty() && res[0]["is_active"].as<bool>()) {
                int uid = res[0]["id"].as<int>();
                std::string full_name = res[0]["full_name"].as<std::string>();
                std::string role = res[0]["role"].as<std::string>();

                // Invalidate any previous unused reset tokens for this user
                tx.exec(
                    "UPDATE password_resets SET used = TRUE, used_at = COALESCE(used_at, NOW()) "
                    "WHERE user_id = $1 AND used = FALSE",
                    pqxx::params{uid}
                );

                std::string raw_tok = "rxrst_" + riderx::security::random_hex(24);
                std::string tok_hash = riderx::security::sha256_hex(raw_tok);
                tx.exec(
                    "INSERT INTO password_resets (user_id, email, code_hash, token_hash, expires_at, ip_address) "
                    "VALUES ($1, $2, '', $3, NOW() + INTERVAL '20 minutes', $4)",
                    pqxx::params{uid, email, tok_hash, ip}
                );

                auto d_res = riderx::services::send_password_reset_email(
                    ctx.config, tx, uid, email, full_name, raw_tok
                );
                riderx::services::record_auth_audit(
                    tx, uid, email, role, "FORGOT_PASSWORD_REQUESTED", true,
                    {{"email_configured", d_res.configured}, {"delivered", d_res.delivered}, {"provider", d_res.provider}}, ip
                );
                tx.commit();
            } else {
                riderx::services::record_auth_audit(
                    tx, std::nullopt, email, "", "FORGOT_PASSWORD_UNKNOWN_EMAIL", true,
                    {{"email_configured", email_cfg}}, ip
                );
                tx.commit();
            }

            // Never reveal whether email exists! Never include reset tokens/codes in public response!
            return riderx::middleware::json_res(200, {
                {"message", "If an active account exists for that email address, a password reset link (valid for 20 minutes) has been sent."},
                {"email_configured", email_cfg},
                {"provider", email_cfg ? ctx.config.email_provider : "unconfigured"}
            });
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Could not process password reset request."}});
        }
    });

    // 5B. VALIDATE RESET TOKEN (Read-only check before displaying Reset form)
    CROW_ROUTE(app, "/api/auth/reset-password/validate").methods(crow::HTTPMethod::Get)([&](const crow::request& req) {
        const char* tok_ptr = req.url_params.get("token");
        std::string raw_tok = tok_ptr ? riderx::validators::trim(tok_ptr) : "";
        if (raw_tok.size() < 16) {
            return riderx::middleware::json_res(400, {{"valid", false}, {"error", "Reset token is missing or invalid."}});
        }
        try {
            std::string tok_hash = riderx::security::sha256_hex(raw_tok);
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto res = tx.exec(
                "SELECT pr.id, pr.expires_at, (pr.expires_at <= NOW()) AS expired, pr.used, pr.used_at, u.is_active "
                "FROM password_resets pr JOIN users u ON u.id = pr.user_id "
                "WHERE pr.token_hash = $1",
                pqxx::params{tok_hash}
            );
            tx.commit();
            if (res.empty()) {
                return riderx::middleware::json_res(400, {{"valid", false}, {"error", "Password reset link is invalid."}});
            }
            const auto& r = res[0];
            if (r["used"].as<bool>() || !r["used_at"].is_null()) {
                return riderx::middleware::json_res(400, {{"valid", false}, {"error", "This password reset link has already been used."}});
            }
            if (r["expired"].as<bool>()) {
                return riderx::middleware::json_res(400, {{"valid", false}, {"error", "This password reset link has expired. Request a new link."}});
            }
            if (!r["is_active"].as<bool>()) {
                return riderx::middleware::json_res(403, {{"valid", false}, {"error", "Account is suspended or inactive."}});
            }
            return riderx::middleware::json_res(200, {
                {"valid", true},
                {"expires_at", r["expires_at"].as<std::string>()}
            });
        } catch (...) {
            return riderx::middleware::json_res(500, {{"valid", false}, {"error", "Could not validate reset link."}});
        }
    });

    // 6. RESET PASSWORD (Single-Use Hashed Token + Expiry + Argon2id + Full Session Revocation + Audit)
    CROW_ROUTE(app, "/api/auth/reset-password").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        std::string ip = riderx::middleware::client_ip(req);
        if (!ctx.rate_limiter.allow("reset:" + ip, 10, 60)) {
            return riderx::middleware::json_res(429, {{"error", "Too many password reset attempts. Please wait a minute."}});
        }
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string raw_tok = riderx::validators::trim(body.value("token", ""));
            std::string new_password = body.value("new_password", "");
            std::string confirm_password = body.value("confirm_password", "");

            if (raw_tok.size() < 16) {
                return riderx::middleware::json_res(400, {{"error", "Valid single-use reset token is required."}});
            }
            if (!confirm_password.empty() && new_password != confirm_password) {
                return riderx::middleware::json_res(400, {{"error", "New password and confirmation do not match."}});
            }
            const bool strict_prod = (ctx.config.env == "production");
            if (!riderx::validators::is_valid_password(new_password, strict_prod)) {
                return riderx::middleware::json_res(400, {
                    {"error", strict_prod ? "Password must be at least 8 characters." : "Password must be at least 6 characters."}
                });
            }

            std::string tok_hash = riderx::security::sha256_hex(raw_tok);
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());

            auto rres = tx.exec(
                "SELECT pr.id, pr.used, pr.used_at, (pr.expires_at <= NOW()) AS expired, "
                "u.id AS user_id, u.email, u.role, u.is_active "
                "FROM password_resets pr JOIN users u ON u.id = pr.user_id "
                "WHERE pr.token_hash = $1 FOR UPDATE OF pr",
                pqxx::params{tok_hash}
            );
            if (rres.empty()) {
                riderx::services::record_auth_audit(tx, std::nullopt, "", "", "PASSWORD_RESET_FAILED", false, {{"reason", "invalid_token"}}, ip);
                tx.commit();
                return riderx::middleware::json_res(400, {{"error", "Invalid password reset link."}});
            }
            const auto& r = rres[0];
            int uid = r["user_id"].as<int>();
            std::string email = r["email"].as<std::string>();
            std::string role = r["role"].as<std::string>();

            if (r["used"].as<bool>() || !r["used_at"].is_null()) {
                riderx::services::record_auth_audit(tx, uid, email, role, "PASSWORD_RESET_FAILED", false, {{"reason", "token_reused"}}, ip);
                tx.commit();
                return riderx::middleware::json_res(400, {{"error", "This password reset link has already been used."}});
            }
            if (r["expired"].as<bool>()) {
                riderx::services::record_auth_audit(tx, uid, email, role, "PASSWORD_RESET_FAILED", false, {{"reason", "token_expired"}}, ip);
                tx.commit();
                return riderx::middleware::json_res(400, {{"error", "This password reset link has expired. Request a new one."}});
            }
            if (!r["is_active"].as<bool>()) {
                tx.commit();
                return riderx::middleware::json_res(403, {{"error", "Account is suspended or inactive."}});
            }

            std::string new_hash = riderx::security::hash_password(new_password);
            tx.exec("UPDATE users SET password_hash = $2, updated_at = NOW() WHERE id = $1", pqxx::params{uid, new_hash});
            tx.exec("UPDATE password_resets SET used = TRUE, used_at = NOW() WHERE user_id = $1 AND used = FALSE", pqxx::params{uid});
            revoke_all_user_sessions(tx, uid, role);

            riderx::services::record_auth_audit(tx, uid, email, role, "PASSWORD_RESET_COMPLETED", true, {{"sessions_revoked", true}}, ip);
            if (role == "admin") {
                riderx::middleware::record_admin_audit(tx, uid, email, "ADMIN", "ADMIN_PASSWORD_RESET_COMPLETED", "user", std::to_string(uid), {{"sessions_revoked", true}}, ip);
            }
            tx.commit();

            return riderx::middleware::json_res(200, {
                {"message", "Password updated cleanly. All previous sessions have been revoked. Please sign in with your new password."},
                {"sessions_revoked", true}
            });
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Password reset failed."}});
        }
    });

    // 7. EMAIL VERIFICATION (GET/POST /api/auth/verify-email + POST /api/auth/resend-verification)
    auto handle_verify_email = [&](const crow::request& req, const std::string& raw_tok) {
        std::string ip = riderx::middleware::client_ip(req);
        if (!ctx.rate_limiter.allow("verify_email:" + ip, 15, 60)) {
            return riderx::middleware::json_res(429, {{"error", "Too many verification attempts. Please wait a minute."}});
        }
        if (raw_tok.size() < 16) {
            return riderx::middleware::json_res(400, {{"verified", false}, {"error", "Verification token is missing or invalid."}});
        }
        try {
            std::string tok_hash = riderx::security::sha256_hex(raw_tok);
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());

            auto res = tx.exec(
                "SELECT ev.id, ev.user_id, ev.email, ev.used_at, (ev.expires_at <= NOW()) AS expired, "
                "u.role, u.email_verified "
                "FROM email_verifications ev JOIN users u ON u.id = ev.user_id "
                "WHERE ev.token_hash = $1 FOR UPDATE OF ev",
                pqxx::params{tok_hash}
            );
            if (res.empty()) {
                riderx::services::record_auth_audit(tx, std::nullopt, "", "", "EMAIL_VERIFY_FAILED", false, {{"reason", "invalid_token"}}, ip);
                tx.commit();
                return riderx::middleware::json_res(400, {{"verified", false}, {"error", "Email verification link is invalid."}});
            }
            const auto& r = res[0];
            int uid = r["user_id"].as<int>();
            std::string email = r["email"].as<std::string>();
            std::string role = r["role"].as<std::string>();

            if (!r["used_at"].is_null()) {
                riderx::services::record_auth_audit(tx, uid, email, role, "EMAIL_VERIFY_FAILED", false, {{"reason", "token_reused"}}, ip);
                tx.commit();
                return riderx::middleware::json_res(400, {{"verified", false}, {"error", "This verification link has already been used."}});
            }
            if (r["expired"].as<bool>()) {
                riderx::services::record_auth_audit(tx, uid, email, role, "EMAIL_VERIFY_FAILED", false, {{"reason", "token_expired"}}, ip);
                tx.commit();
                return riderx::middleware::json_res(400, {{"verified", false}, {"error", "This verification link has expired. Request a new one."}});
            }

            tx.exec(
                "UPDATE users SET email_verified = TRUE, email_verified_at = COALESCE(email_verified_at, NOW()), updated_at = NOW() "
                "WHERE id = $1 AND LOWER(TRIM(email)) = LOWER(TRIM($2))",
                pqxx::params{uid, email}
            );
            tx.exec("UPDATE email_verifications SET used_at = COALESCE(used_at, NOW()) WHERE user_id = $1 AND used_at IS NULL", pqxx::params{uid});
            auto vts = tx.exec("SELECT COALESCE(email_verified_at::text, '') AS ts FROM users WHERE id = $1", pqxx::params{uid});
            riderx::services::record_auth_audit(tx, uid, email, role, "EMAIL_VERIFIED", true, nlohmann::json::object(), ip);
            tx.commit();

            return riderx::middleware::json_res(200, {
                {"verified", true},
                {"email", email},
                {"email_verified_at", vts.empty() ? "" : vts[0]["ts"].as<std::string>()},
                {"message", "Email address verified successfully."}
            });
        } catch (...) {
            return riderx::middleware::json_res(400, {{"verified", false}, {"error", "Could not verify email link."}});
        }
    };

    CROW_ROUTE(app, "/api/auth/verify-email").methods(crow::HTTPMethod::Get)([&, handle_verify_email](const crow::request& req) {
        const char* tok_ptr = req.url_params.get("token");
        std::string raw_tok = tok_ptr ? riderx::validators::trim(tok_ptr) : "";
        return handle_verify_email(req, raw_tok);
    });

    CROW_ROUTE(app, "/api/auth/verify-email").methods(crow::HTTPMethod::Post)([&, handle_verify_email](const crow::request& req) {
        std::string raw_tok;
        try {
            auto body = nlohmann::json::parse(req.body);
            raw_tok = riderx::validators::trim(body.value("token", ""));
        } catch (...) {}
        return handle_verify_email(req, raw_tok);
    });

    CROW_ROUTE(app, "/api/auth/resend-verification").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        std::string ip = riderx::middleware::client_ip(req);
        if (!ctx.rate_limiter.allow("resend_ev_ip:" + ip, 8, 60)) {
            return riderx::middleware::json_res(429, {{"error", "Too many verification email requests. Wait a minute."}});
        }
        try {
            auto body = req.body.empty() ? nlohmann::json::object() : nlohmann::json::parse(req.body);
            auto claims = riderx::middleware::extract_auth(ctx, req);
            std::string target_email = claims
                ? riderx::validators::to_lower(claims->email)
                : riderx::validators::to_lower(riderx::validators::trim(body.value("email", "")));

            if (!riderx::validators::is_valid_email(target_email)) {
                return riderx::middleware::json_res(400, {{"error", "Valid email address or active login required."}});
            }
            if (!ctx.rate_limiter.allow("resend_ev_email:" + target_email, 4, 300)) {
                return riderx::middleware::json_res(429, {{"error", "Verification email limit reached. Please check your inbox or wait a few minutes."}});
            }

            bool cfg_ok = ctx.config.email_is_configured();
            if (!cfg_ok && !claims) {
                return riderx::middleware::json_res(503, {
                    {"error", "Verification email delivery is currently unavailable. Please try again later or contact support."},
                    {"email_configured", false},
                    {"code", "EMAIL_PROVIDER_UNCONFIGURED"}
                });
            }

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto ures = claims
                ? tx.exec("SELECT id, full_name, email, role, email_verified, is_active FROM users WHERE id = $1 FOR UPDATE", pqxx::params{claims->user_id})
                : tx.exec("SELECT id, full_name, email, role, email_verified, is_active FROM users WHERE LOWER(TRIM(email)) = $1 FOR UPDATE", pqxx::params{target_email});

            bool delivered = false;
            std::string provider = cfg_ok ? ctx.config.email_provider : "unconfigured";

            if (!ures.empty() && ures[0]["is_active"].as<bool>()) {
                int uid = ures[0]["id"].as<int>();
                if (ures[0]["email_verified"].as<bool>()) {
                    tx.commit();
                    return riderx::middleware::json_res(200, {
                        {"already_verified", true},
                        {"message", "Your email address is already verified."},
                        {"email_configured", cfg_ok}
                    });
                }
                if (!cfg_ok) {
                    tx.commit();
                    return riderx::middleware::json_res(503, {
                        {"error", "Verification email delivery is currently unavailable. Please try again later or contact support."},
                        {"email_configured", false},
                        {"code", "EMAIL_PROVIDER_UNCONFIGURED"}
                    });
                }
                std::string email = ures[0]["email"].as<std::string>();
                std::string full_name = ures[0]["full_name"].as<std::string>();
                std::string role = ures[0]["role"].as<std::string>();

                tx.exec("UPDATE email_verifications SET used_at = COALESCE(used_at, NOW()) WHERE user_id = $1 AND used_at IS NULL", pqxx::params{uid});
                std::string ev_raw = "rxev_" + riderx::security::random_hex(24);
                tx.exec(
                    "INSERT INTO email_verifications (user_id, email, token_hash, expires_at, ip_address) "
                    "VALUES ($1, $2, $3, NOW() + INTERVAL '24 hours', $4)",
                    pqxx::params{uid, email, riderx::security::sha256_hex(ev_raw), ip}
                );
                auto d_res = riderx::services::send_email_verification_email(ctx.config, tx, uid, email, full_name, ev_raw);
                delivered = d_res.delivered;
                provider = d_res.provider;
                riderx::services::record_auth_audit(
                    tx, uid, email, role, "EMAIL_VERIFICATION_SENT", true,
                    {{"email_configured", d_res.configured}, {"delivered", d_res.delivered}}, ip
                );
            }
            tx.commit();

            return riderx::middleware::json_res(200, {
                {"message", claims ? "Verification email processed." : "If that email is registered and unverified, a verification link has been prepared."},
                {"email_configured", cfg_ok},
                {"delivered", delivered},
                {"provider", provider}
            });
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Could not resend verification email."}});
        }
    });

    // 8. ACCOUNT SECURITY SETTINGS OVERVIEW
    CROW_ROUTE(app, "/api/auth/security").methods(crow::HTTPMethod::Get)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(ctx, req);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());

            nlohmann::json profile = fetch_user_profile_json(tx, claims->user_id, &ctx.config);
            if (profile.empty()) return riderx::middleware::json_res(404, {{"error", "Account not found."}});

            std::string role = profile.value("role", std::string("passenger"));
            std::string mfa_table = riderx::services::mfa_table_for_role(role);
            auto mres = tx.exec(
                "SELECT is_verified, COALESCE(enrolled_at::text, '') AS enrolled_at, "
                "COALESCE(jsonb_array_length(recovery_hashes_json), 0) AS rec_count "
                "FROM " + mfa_table + " WHERE user_id = $1",
                pqxx::params{claims->user_id}
            );
            bool two_fa_enabled = !mres.empty() && mres[0]["is_verified"].as<bool>();
            int backup_left = mres.empty() ? 0 : mres[0]["rec_count"].as<int>();
            std::string enrolled_at = mres.empty() ? "" : mres[0]["enrolled_at"].as<std::string>();

            auto sres = tx.exec(
                "SELECT COUNT(*) AS c FROM refresh_tokens WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > NOW()",
                pqxx::params{claims->user_id}
            );
            int active_sessions = sres[0]["c"].as<int>();

            auto evts = tx.exec(
                "SELECT id, event_type, success, details_json::text AS details, ip_address, created_at "
                "FROM auth_audit_logs WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 20",
                pqxx::params{claims->user_id}
            );
            nlohmann::json evt_arr = nlohmann::json::array();
            for (const auto& e : evts) {
                evt_arr.push_back({
                    {"id", e["id"].as<int64_t>()},
                    {"event_type", e["event_type"].as<std::string>()},
                    {"success", e["success"].as<bool>()},
                    {"details", nlohmann::json::parse(e["details"].as<std::string>("{}"), nullptr, false)},
                    {"ip_address", e["ip_address"].as<std::string>()},
                    {"created_at", e["created_at"].as<std::string>()}
                });
            }
            std::string driver_policy = riderx::services::get_driver_2fa_policy(tx, ctx.config);
            tx.commit();

            bool required_by_policy = (role == "admin") || (role == "driver" && driver_policy == "required");
            return riderx::middleware::json_res(200, {
                {"email", profile["email"]},
                {"email_verified", profile["email_verified"]},
                {"email_verified_at", profile["email_verified_at"]},
                {"role", role},
                {"two_factor_enabled", two_fa_enabled},
                {"two_factor_required_by_policy", required_by_policy},
                {"can_disable_2fa", !required_by_policy},
                {"driver_2fa_policy", driver_policy},
                {"backup_codes_remaining", backup_left},
                {"mfa_enrolled_at", enrolled_at},
                {"active_refresh_sessions", active_sessions},
                {"email_configured", ctx.config.email_is_configured()},
                {"email_provider", ctx.config.email_is_configured() ? ctx.config.email_provider : "unconfigured"},
                {"recent_events", evt_arr}
            });
        } catch (...) {
            return riderx::middleware::json_res(500, {{"error", "Could not load account security settings."}});
        }
    });

    // 9. UNIVERSAL 2FA ENROLLMENT (Works for Passenger, Driver, Admin + Login Challenge)
    CROW_ROUTE(app, "/api/auth/2fa/enroll").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        std::string ip = riderx::middleware::client_ip(req);
        try {
            auto body = req.body.empty() ? nlohmann::json::object() : nlohmann::json::parse(req.body);
            auto claims = extract_challenge_or_authenticated_user(ctx, req, body);
            if (!claims) return riderx::middleware::json_res(401, {{"error", "Authentication required to set up 2FA."}});

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());

            auto urow = tx.exec("SELECT email, role, is_active FROM users WHERE id = $1 FOR UPDATE", pqxx::params{claims->user_id});
            if (urow.empty() || !urow[0]["is_active"].as<bool>()) {
                tx.commit();
                return riderx::middleware::json_res(403, {{"error", "Account is inactive."}});
            }
            std::string email = urow[0]["email"].as<std::string>();
            std::string role = urow[0]["role"].as<std::string>();
            std::string mfa_table = riderx::services::mfa_table_for_role(role);

            auto existing = tx.exec("SELECT is_verified FROM " + mfa_table + " WHERE user_id = $1 FOR UPDATE", pqxx::params{claims->user_id});
            if (!existing.empty() && existing[0]["is_verified"].as<bool>()) {
                tx.commit();
                return riderx::middleware::json_res(409, {{"error", "Two-Step Verification is already enabled on this account."}});
            }

            auto enrolled = riderx::services::create_mfa_enrollment_in_table(tx, ctx.config, claims->user_id, email, role);
            riderx::services::record_auth_audit(tx, claims->user_id, email, role, "2FA_ENROLL_STARTED", true, nlohmann::json::object(), ip);
            tx.commit();

            return riderx::middleware::json_res(200, {
                {"secret_base32", enrolled.secret_base32},
                {"otpauth_uri", enrolled.otpauth_uri},
                {"recovery_codes", enrolled.recovery_codes}
            });
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Could not start 2FA enrollment."}});
        }
    });

    // 10. CONFIRM & ENABLE 2FA (Requires Valid Authenticator Code Before Enabling)
    CROW_ROUTE(app, "/api/auth/2fa/enable").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        return verify_second_factor_impl(ctx, req, true);
    });

    // 11. VERIFY 2FA CHALLENGE DURING LOGIN (TOTP or Single-Use Backup Recovery Code)
    CROW_ROUTE(app, "/api/auth/2fa/verify").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        return verify_second_factor_impl(ctx, req, false);
    });

    // 12. REGENERATE BACKUP RECOVERY CODES (Requires Password + Live TOTP Code Re-Auth)
    CROW_ROUTE(app, "/api/auth/2fa/recovery-codes/regenerate").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        std::string ip = riderx::middleware::client_ip(req);
        if (!ctx.rate_limiter.allow("rec_regen:" + ip, 8, 60)) {
            return riderx::middleware::json_res(429, {{"error", "Too many requests. Wait a minute."}});
        }
        auto claims = riderx::middleware::extract_auth(ctx, req);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string password = body.value("password", "");
            std::string totp_code = riderx::validators::trim(body.value("code", ""));
            if (password.empty() || totp_code.size() != 6) {
                return riderx::middleware::json_res(400, {{"error", "Current password and 6-digit authenticator code are required."}});
            }

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto urow = tx.exec("SELECT email, role, password_hash FROM users WHERE id = $1 FOR UPDATE", pqxx::params{claims->user_id});
            if (urow.empty() || !riderx::security::verify_password(password, urow[0]["password_hash"].as<std::string>())) {
                tx.commit();
                return riderx::middleware::json_res(401, {{"error", "Current password is incorrect."}});
            }
            std::string email = urow[0]["email"].as<std::string>();
            std::string role = urow[0]["role"].as<std::string>();
            std::string mfa_table = riderx::services::mfa_table_for_role(role);

            auto mrow = tx.exec("SELECT secret_enc, is_verified, last_used_step FROM " + mfa_table + " WHERE user_id = $1 FOR UPDATE", pqxx::params{claims->user_id});
            if (mrow.empty() || !mrow[0]["is_verified"].as<bool>()) {
                tx.commit();
                return riderx::middleware::json_res(400, {{"error", "Enable 2FA before regenerating backup codes."}});
            }
            auto sec_opt = riderx::services::decrypt_mfa_secret_with_fallback(ctx.config, mrow[0]["secret_enc"].as<std::string>());
            if (!sec_opt) {
                tx.commit();
                return riderx::middleware::json_res(500, {{"error", "Could not decrypt 2FA secret."}});
            }
            auto step_opt = riderx::security::verify_totp_code(*sec_opt, totp_code, mrow[0]["last_used_step"].as<int64_t>());
            if (!step_opt) {
                tx.commit();
                return riderx::middleware::json_res(401, {{"error", "Invalid or replayed authenticator code."}});
            }

            auto new_codes = riderx::security::generate_recovery_codes(8);
            nlohmann::json hashed = nlohmann::json::array();
            for (const auto& c : new_codes) hashed.push_back(riderx::security::hash_secret_code(c));

            tx.exec(
                "UPDATE " + mfa_table + " SET last_used_step = $2, recovery_hashes_json = $3::jsonb, updated_at = NOW() WHERE user_id = $1",
                pqxx::params{claims->user_id, *step_opt, hashed.dump()}
            );
            if (role == "admin") {
                tx.exec("UPDATE admin_accounts SET last_mfa_at = NOW(), updated_at = NOW() WHERE user_id = $1", pqxx::params{claims->user_id});
            }
            riderx::services::record_auth_audit(tx, claims->user_id, email, role, "2FA_RECOVERY_CODES_REGENERATED", true, nlohmann::json::object(), ip);
            tx.commit();

            return riderx::middleware::json_res(200, {
                {"recovery_codes", new_codes},
                {"message", "New single-use backup recovery codes generated. Previous backup codes are invalidated."}
            });
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Could not regenerate backup codes."}});
        }
    });

    // 13. DISABLE 2FA (Blocked for Admins & Policy-Required Drivers; Revokes Sessions & Bumps token_version)
    CROW_ROUTE(app, "/api/auth/2fa/disable").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        std::string ip = riderx::middleware::client_ip(req);
        auto claims = riderx::middleware::extract_auth(ctx, req);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string password = body.value("password", "");
            std::string totp_code = riderx::validators::trim(body.value("code", ""));
            if (password.empty() || totp_code.empty()) {
                return riderx::middleware::json_res(400, {{"error", "Password and current 2FA/recovery code are required to disable 2FA."}});
            }

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto urow = tx.exec("SELECT email, full_name, role, password_hash FROM users WHERE id = $1 FOR UPDATE", pqxx::params{claims->user_id});
            if (urow.empty()) {
                tx.commit();
                return riderx::middleware::json_res(404, {{"error", "User not found."}});
            }
            std::string email = urow[0]["email"].as<std::string>();
            std::string full_name = urow[0]["full_name"].as<std::string>();
            std::string role = urow[0]["role"].as<std::string>();
            std::string driver_policy = riderx::services::get_driver_2fa_policy(tx, ctx.config);

            if (role == "admin") {
                tx.commit();
                return riderx::middleware::json_res(403, {{"error", "Two-Step Verification is mandatory for administrators and cannot be disabled."}, {"code", "ROLE_2FA_MANDATORY"}});
            }
            if (role == "driver" && driver_policy == "required") {
                tx.commit();
                return riderx::middleware::json_res(403, {{"error", "Platform policy requires Drivers to keep 2FA enabled."}, {"code", "DRIVER_2FA_POLICY_REQUIRED"}});
            }
            if (!riderx::security::verify_password(password, urow[0]["password_hash"].as<std::string>())) {
                tx.commit();
                return riderx::middleware::json_res(401, {{"error", "Current password is incorrect."}});
            }

            auto mrow = tx.exec(
                "SELECT secret_enc, is_verified, last_used_step, recovery_hashes_json::text AS rec_json "
                "FROM user_mfa WHERE user_id = $1 FOR UPDATE",
                pqxx::params{claims->user_id}
            );
            if (mrow.empty() || !mrow[0]["is_verified"].as<bool>()) {
                tx.commit();
                return riderx::middleware::json_res(400, {{"error", "2FA is not currently enabled."}});
            }

            bool ok = false;
            auto sec_opt = riderx::services::decrypt_mfa_secret_with_fallback(ctx.config, mrow[0]["secret_enc"].as<std::string>());
            if (sec_opt && totp_code.size() == 6) {
                ok = riderx::security::verify_totp_code(*sec_opt, totp_code, mrow[0]["last_used_step"].as<int64_t>()).has_value();
            }
            if (!ok) {
                nlohmann::json rec_arr = nlohmann::json::parse(mrow[0]["rec_json"].as<std::string>("[]"), nullptr, false);
                std::string upper = totp_code;
                for (char& c : upper) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
                if (rec_arr.is_array()) {
                    for (const auto& rhash : rec_arr) {
                        if (rhash.is_string() && riderx::security::verify_secret_code(upper, rhash.get<std::string>())) {
                            ok = true;
                            break;
                        }
                    }
                }
            }
            if (!ok) {
                riderx::services::record_auth_audit(tx, claims->user_id, email, role, "2FA_DISABLE_FAILED", false, nlohmann::json::object(), ip);
                tx.commit();
                return riderx::middleware::json_res(401, {{"error", "Invalid 2FA or backup recovery code."}});
            }

            tx.exec(
                "UPDATE user_mfa SET is_verified = FALSE, secret_enc = '', recovery_hashes_json = '[]'::jsonb, last_used_step = 0, updated_at = NOW() WHERE user_id = $1",
                pqxx::params{claims->user_id}
            );
            revoke_all_user_sessions(tx, claims->user_id, role);
            int next_tv = effective_user_token_version(tx, claims->user_id, role);
            std::string next_rt = issue_refresh_token(tx, claims->user_id);
            nlohmann::json user_obj = fetch_user_profile_json(tx, claims->user_id, &ctx.config);
            riderx::services::record_auth_audit(tx, claims->user_id, email, role, "2FA_DISABLED", true, {{"other_sessions_revoked", true}}, ip);
            tx.commit();

            std::string next_jwt = riderx::security::create_jwt(
                ctx.config.jwt_secret, claims->user_id, email, role, full_name, 7200, "", false, next_tv, "access"
            );
            return riderx::middleware::json_res(200, {
                {"two_factor_enabled", false},
                {"token", next_jwt},
                {"refresh_token", next_rt},
                {"user", user_obj},
                {"message", "Two-Step Verification disabled and previous sessions revoked."}
            });
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Could not disable 2FA."}});
        }
    });

    // 14. LOST AUTHENTICATOR DEVICE RECOVERY (Additional Identity Proof + Role Protections)
    CROW_ROUTE(app, "/api/auth/2fa/recovery/request").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        std::string ip = riderx::middleware::client_ip(req);
        if (!ctx.rate_limiter.allow("mfa_rec_req:" + ip, 6, 300)) {
            return riderx::middleware::json_res(429, {{"error", "Too many device recovery attempts. Please wait."}});
        }
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string ch_tok = body.value("mfa_challenge_token", "");
            auto claims = riderx::security::verify_mfa_challenge_jwt(ctx.config.jwt_secret, ch_tok);
            if (!claims) {
                return riderx::middleware::json_res(401, {{"error", "Sign in with your email and password first before starting device recovery."}});
            }

            std::string phone_in = riderx::validators::normalize_phone_10(body.value("phone", ""));
            std::string email_in = riderx::validators::to_lower(riderx::validators::trim(body.value("email", "")));
            if (phone_in.size() != 10) {
                return riderx::middleware::json_res(400, {{"error", "Enter your registered 10-digit mobile number for identity verification."}});
            }

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto urow = tx.exec(
                "SELECT email, full_name, phone, role, email_verified, is_active FROM users WHERE id = $1 FOR UPDATE",
                pqxx::params{claims->user_id}
            );
            if (urow.empty() || !urow[0]["is_active"].as<bool>()) {
                tx.commit();
                return riderx::middleware::json_res(403, {{"error", "Account is suspended."}});
            }
            std::string db_email = riderx::validators::to_lower(urow[0]["email"].as<std::string>());
            std::string db_phone = riderx::validators::normalize_phone_10(urow[0]["phone"].as<std::string>());
            std::string full_name = urow[0]["full_name"].as<std::string>();
            std::string role = urow[0]["role"].as<std::string>();
            bool email_verified = urow[0]["email_verified"].as<bool>();

            if ((!email_in.empty() && email_in != db_email) || phone_in != db_phone) {
                riderx::services::record_auth_audit(tx, claims->user_id, db_email, role, "2FA_DEVICE_RECOVERY_FAILED", false, {{"reason", "phone_or_email_mismatch"}}, ip);
                tx.commit();
                return riderx::middleware::json_res(403, {{"error", "Identity verification failed. Registered phone number or email does not match."}, {"code", "IDENTITY_MISMATCH"}});
            }

            tx.exec("UPDATE mfa_recovery_requests SET status = 'expired' WHERE user_id = $1 AND status IN ('pending', 'pending_admin_review')", pqxx::params{claims->user_id});

            if (role == "admin") {
                auto adm = tx.exec("SELECT admin_role FROM admin_accounts WHERE user_id = $1", pqxx::params{claims->user_id});
                std::string a_role = adm.empty() ? "" : adm[0]["admin_role"].as<std::string>();
                if (a_role == "SUPER_ADMIN") {
                    std::string bs_hdr = req.get_header_value("X-Bootstrap-Secret");
                    if (bs_hdr.empty()) bs_hdr = body.value("bootstrap_secret", "");
                    if (ctx.config.admin_bootstrap_secret.size() < 24 ||
                        !riderx::security::constant_time_eq(bs_hdr, ctx.config.admin_bootstrap_secret)) {
                        riderx::services::record_auth_audit(tx, claims->user_id, db_email, role, "2FA_SUPERADMIN_RECOVERY_BLOCKED", false, nlohmann::json::object(), ip);
                        tx.commit();
                        return riderx::middleware::json_res(403, {
                            {"error", "Super Admin device recovery requires backup recovery codes or verified platform bootstrap secret + phone verification."},
                            {"code", "SUPER_ADMIN_PROTECTED_RECOVERY"}
                        });
                    }
                    std::string raw_tok = "rxrec_" + riderx::security::random_hex(24);
                    tx.exec(
                        "INSERT INTO mfa_recovery_requests (user_id, user_role, phone_verified, token_hash, status, expires_at, ip_address) "
                        "VALUES ($1, $2, TRUE, $3, 'pending', NOW() + INTERVAL '15 minutes', $4)",
                        pqxx::params{claims->user_id, role, riderx::security::sha256_hex(raw_tok), ip}
                    );
                    auto d_res = riderx::services::send_mfa_recovery_email(ctx.config, tx, claims->user_id, db_email, full_name, raw_tok);
                    riderx::services::record_auth_audit(tx, claims->user_id, db_email, role, "2FA_DEVICE_RECOVERY_REQUESTED", true, {{"admin_role", a_role}, {"delivered", d_res.delivered}}, ip);
                    tx.commit();
                    return riderx::middleware::json_res(200, {
                        {"status", "email_sent"},
                        {"email_configured", d_res.configured},
                        {"delivered", d_res.delivered},
                        {"message", "Super Admin recovery verification link prepared for your registered email (valid 15 minutes)."}
                    });
                }

                // Subordinate admin recovery requires explicit SUPER_ADMIN approval (never self-service bypass)
                std::string placeholder_hash = riderx::security::sha256_hex("rxrec_adm_" + riderx::security::random_hex(24));
                tx.exec(
                    "INSERT INTO mfa_recovery_requests (user_id, user_role, phone_verified, token_hash, status, expires_at, ip_address) "
                    "VALUES ($1, $2, TRUE, $3, 'pending_admin_review', NOW() + INTERVAL '24 hours', $4)",
                    pqxx::params{claims->user_id, role, placeholder_hash, ip}
                );
                riderx::middleware::record_admin_audit(tx, claims->user_id, db_email, a_role, "ADMIN_MFA_RECOVERY_SUBMITTED", "user", std::to_string(claims->user_id), {{"phone_verified", true}}, ip);
                riderx::services::record_auth_audit(tx, claims->user_id, db_email, role, "2FA_DEVICE_RECOVERY_ADMIN_REVIEW", true, {{"admin_role", a_role}}, ip);
                tx.commit();
                return riderx::middleware::json_res(202, {
                    {"status", "pending_admin_review"},
                    {"message", "Administrator 2FA recovery request submitted. A Super Admin must approve resetting your authenticator."}
                });
            }

            // Passengers and Drivers: require verified email + phone match; if email not verified, escalate to Admin support review
            if (!email_verified) {
                std::string placeholder_hash = riderx::security::sha256_hex("rxrec_sup_" + riderx::security::random_hex(24));
                tx.exec(
                    "INSERT INTO mfa_recovery_requests (user_id, user_role, phone_verified, token_hash, status, expires_at, ip_address) "
                    "VALUES ($1, $2, TRUE, $3, 'pending_admin_review', NOW() + INTERVAL '24 hours', $4)",
                    pqxx::params{claims->user_id, role, placeholder_hash, ip}
                );
                riderx::services::record_auth_audit(tx, claims->user_id, db_email, role, "2FA_DEVICE_RECOVERY_ADMIN_REVIEW", true, {{"reason", "email_unverified"}}, ip);
                tx.commit();
                return riderx::middleware::json_res(202, {
                    {"status", "pending_admin_review"},
                    {"message", "Your email is unverified, so lost-device recovery has been queued for Administrator review."}
                });
            }

            std::string raw_tok = "rxrec_" + riderx::security::random_hex(24);
            tx.exec(
                "INSERT INTO mfa_recovery_requests (user_id, user_role, phone_verified, token_hash, status, expires_at, ip_address) "
                "VALUES ($1, $2, TRUE, $3, 'pending', NOW() + INTERVAL '15 minutes', $4)",
                pqxx::params{claims->user_id, role, riderx::security::sha256_hex(raw_tok), ip}
            );
            auto d_res = riderx::services::send_mfa_recovery_email(ctx.config, tx, claims->user_id, db_email, full_name, raw_tok);
            riderx::services::record_auth_audit(tx, claims->user_id, db_email, role, "2FA_DEVICE_RECOVERY_REQUESTED", true, {{"delivered", d_res.delivered}}, ip);
            tx.commit();

            return riderx::middleware::json_res(200, {
                {"status", "email_sent"},
                {"email_configured", d_res.configured},
                {"delivered", d_res.delivered},
                {"message", "Identity confirmed. A lost-device recovery link (valid 15 minutes) has been processed for your verified email."}
            });
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Could not start device recovery."}});
        }
    });

    CROW_ROUTE(app, "/api/auth/2fa/recovery/complete").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        std::string ip = riderx::middleware::client_ip(req);
        if (!ctx.rate_limiter.allow("mfa_rec_comp:" + ip, 8, 60)) {
            return riderx::middleware::json_res(429, {{"error", "Too many attempts. Please wait a minute."}});
        }
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string raw_tok = riderx::validators::trim(body.value("token", ""));
            std::string phone_in = riderx::validators::normalize_phone_10(body.value("phone", ""));
            std::string password = body.value("password", "");
            if (raw_tok.size() < 16 || phone_in.size() != 10 || password.empty()) {
                return riderx::middleware::json_res(400, {{"error", "Recovery token, registered 10-digit phone number, and password are required."}});
            }

            std::string tok_hash = riderx::security::sha256_hex(raw_tok);
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());

            auto rres = tx.exec(
                "SELECT mr.id, mr.user_id, mr.status, (mr.expires_at <= NOW()) AS expired, "
                "u.email, u.phone, u.role, u.password_hash, u.is_active "
                "FROM mfa_recovery_requests mr JOIN users u ON u.id = mr.user_id "
                "WHERE mr.token_hash = $1 FOR UPDATE OF mr",
                pqxx::params{tok_hash}
            );
            if (rres.empty()) {
                return riderx::middleware::json_res(400, {{"error", "Invalid device recovery link."}});
            }
            const auto& r = rres[0];
            int rid = r["id"].as<int>();
            int uid = r["user_id"].as<int>();
            std::string email = r["email"].as<std::string>();
            std::string role = r["role"].as<std::string>();
            std::string db_phone = riderx::validators::normalize_phone_10(r["phone"].as<std::string>());

            if (r["status"].as<std::string>() != "pending" || r["expired"].as<bool>() || !r["is_active"].as<bool>()) {
                tx.commit();
                return riderx::middleware::json_res(400, {{"error", "Recovery link has expired or already been used."}});
            }
            if (phone_in != db_phone || !riderx::security::verify_password(password, r["password_hash"].as<std::string>())) {
                riderx::services::record_auth_audit(tx, uid, email, role, "2FA_DEVICE_RECOVERY_FAILED", false, {{"reason", "identity_verify_failed"}}, ip);
                tx.commit();
                return riderx::middleware::json_res(401, {{"error", "Phone number or password verification failed."}});
            }

            std::string mfa_table = riderx::services::mfa_table_for_role(role);
            tx.exec("UPDATE mfa_recovery_requests SET status = 'completed', completed_at = NOW() WHERE id = $1", pqxx::params{rid});
            tx.exec(
                "UPDATE " + mfa_table + " SET is_verified = FALSE, secret_enc = '', recovery_hashes_json = '[]'::jsonb, last_used_step = 0, updated_at = NOW() WHERE user_id = $1",
                pqxx::params{uid}
            );
            revoke_all_user_sessions(tx, uid, role);
            riderx::services::record_auth_audit(tx, uid, email, role, "2FA_DEVICE_RECOVERY_COMPLETED", true, nlohmann::json::object(), ip);
            if (role == "admin") {
                riderx::middleware::record_admin_audit(tx, uid, email, "SUPER_ADMIN", "ADMIN_MFA_RECOVERY_COMPLETED", "user", std::to_string(uid), nlohmann::json::object(), ip);
            }
            tx.commit();

            return riderx::middleware::json_res(200, {
                {"recovered", true},
                {"message", "Lost 2FA device cleared and all previous sessions revoked. Please sign in again to re-configure security."}
            });
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Could not complete device recovery."}});
        }
    });

    // 15. CURRENT USER SESSION (Stateful Token Version Check)
    CROW_ROUTE(app, "/api/auth/me").methods(crow::HTTPMethod::Get)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(ctx, req);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            nlohmann::json user_obj = fetch_user_profile_json(tx, claims->user_id, &ctx.config);
            tx.commit();
            if (user_obj.empty()) return riderx::middleware::json_res(404, {{"error", "User not found"}});
            return riderx::middleware::json_res(200, {{"user", user_obj}});
        } catch (...) {
            return riderx::middleware::json_res(500, {{"error", "Failed to load user profile."}});
        }
    });
}

} // namespace riderx::controllers
