#pragma once

#include <crow.h>
#include <nlohmann/json.hpp>
#include <pqxx/pqxx>
#include <string>

#include "../middleware/admin_auth.hpp"
#include "../middleware/http_middleware.hpp"
#include "../security/crypto.hpp"
#include "../utils/logger.hpp"
#include "../validators/validators.hpp"

namespace riderx::controllers {

inline nlohmann::json fetch_user_profile_json(pqxx::work& tx, int uid) {
    auto ures = tx.exec(
        "SELECT u.id, u.full_name, u.email, u.phone, u.role, u.avatar_color, "
        "COALESCE(w.balance_paise, 0) AS balance_paise, "
        "COALESCE(w.promo_balance_paise, 0) AS promo_balance_paise "
        "FROM users u LEFT JOIN wallets w ON w.user_id = u.id WHERE u.id = $1",
        pqxx::params{uid}
    );
    if (ures.empty()) return nlohmann::json::object();

    const auto& u = ures[0];
    std::string role = u["role"].as<std::string>();
    int64_t bal_p = u["balance_paise"].as<int64_t>();
    int64_t promo_p = u["promo_balance_paise"].as<int64_t>();
    nlohmann::json obj = {
        {"id", uid},
        {"full_name", u["full_name"].as<std::string>()},
        {"email", u["email"].as<std::string>()},
        {"phone", u["phone"].as<std::string>()},
        {"role", role},
        {"avatar_color", u["avatar_color"].as<std::string>()},
        {"wallet_balance", static_cast<double>(bal_p) / 100.0},
        {"wallet_balance_paise", bal_p},
        {"promo_balance", static_cast<double>(promo_p) / 100.0},
        {"promo_balance_paise", promo_p}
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

template <typename App>
void register_auth_routes(App& app, riderx::middleware::AppContext& ctx) {
    // 1. REGISTER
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

            auto ures = tx.exec(
                "INSERT INTO users (full_name, email, phone, password_hash, role, avatar_color) "
                "VALUES ($1, $2, $3, $4, $5, $6) RETURNING id",
                pqxx::params{full_name, email, phone, pw_hash, role, role == "driver" ? "#059669" : "#0284C7"}
            );
            int uid = ures[0]["id"].as<int>();

            // Initialize unique persistent Wallet at INR 0 (cash & promo paise = 0) and Passenger profile
            tx.exec(
                "INSERT INTO wallets (user_id, balance, balance_paise, promo_balance_paise) "
                "VALUES ($1, 0.00, 0, 0) ON CONFLICT (user_id) DO NOTHING",
                pqxx::params{uid}
            );
            tx.exec("INSERT INTO passengers (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING", pqxx::params{uid});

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

            nlohmann::json user_obj = fetch_user_profile_json(tx, uid);
            std::string refresh_token = issue_refresh_token(tx, uid);
            tx.commit();

            std::string token = riderx::security::create_jwt(ctx.config.jwt_secret, uid, email, role, full_name);
            riderx::logger::info("auth_register", {{"user_id", uid}, {"role", role}});
            return riderx::middleware::json_res(201, {
                {"token", token},
                {"refresh_token", refresh_token},
                {"user", user_obj}
            });
        } catch (const pqxx::unique_violation&) {
            return riderx::middleware::json_res(409, {{"error", "Email or vehicle registration already exists."}, {"code", "CONFLICT"}});
        } catch (const std::exception& e) {
            riderx::logger::warn("auth_register_error", {{"msg", e.what()}});
            return riderx::middleware::json_res(400, {{"error", "Invalid registration payload."}});
        }
    });

    // 2. LOGIN (Argon2id verify + transparent upgrade of legacy hashes + Rate Limiter)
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

            if (role == "admin") {
                auto adm = tx.exec(
                    "SELECT aa.admin_role, aa.is_suspended, aa.token_version, COALESCE(am.is_verified, FALSE) AS mfa_enrolled "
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
                int tok_ver = adm[0]["token_version"].as<int>();
                tx.commit();

                std::string challenge_tok = riderx::security::create_jwt(
                    ctx.config.jwt_secret, uid, em, "admin", name, 300, a_role, false, tok_ver, "mfa_challenge"
                );
                return riderx::middleware::json_res(200, {
                    {"mfa_required", true},
                    {"mfa_setup_required", !mfa_enrolled},
                    {"mfa_challenge_token", challenge_tok},
                    {"admin_role", a_role},
                    {"email", em}
                });
            }

            nlohmann::json user_obj = fetch_user_profile_json(tx, uid);
            std::string refresh_token = issue_refresh_token(tx, uid);
            tx.commit();

            std::string token = riderx::security::create_jwt(ctx.config.jwt_secret, uid, em, role, name);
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
            int tok_ver = 1;
            if (role == "admin") {
                auto adm = tx.exec(
                    "SELECT aa.admin_role, aa.is_suspended, aa.token_version, COALESCE(am.is_verified, FALSE) AS mfa_enrolled, "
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
                tok_ver = adm[0]["token_version"].as<int>();
            }
            tx.exec("UPDATE refresh_tokens SET revoked_at = NOW() WHERE id = $1", pqxx::params{rt_id});
            std::string next_rt = issue_refresh_token(tx, uid);
            nlohmann::json user_obj = fetch_user_profile_json(tx, uid);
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

    // 5. FORGOT PASSWORD (Stores Salted SHA-256 Hash Only + Rate Limit)
    CROW_ROUTE(app, "/api/auth/forgot-password").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        std::string ip = riderx::middleware::client_ip(req);
        if (!ctx.rate_limiter.allow("forgot:" + ip, 5, 60)) {
            return riderx::middleware::json_res(429, {{"error", "Too many reset requests. Wait a minute."}});
        }
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string email = riderx::validators::to_lower(riderx::validators::trim(body.value("email", "")));
            if (!riderx::validators::is_valid_email(email)) {
                return riderx::middleware::json_res(400, {{"error", "Valid email address is required."}});
            }

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto res = tx.exec("SELECT id, full_name, email FROM users WHERE LOWER(TRIM(email)) = $1", pqxx::params{email});
            if (res.empty()) {
                return riderx::middleware::json_res(404, {{"error", "No account found for this email."}, {"code", "ACCOUNT_NOT_FOUND"}});
            }

            int uid = res[0]["id"].as<int>();
            std::string code = riderx::security::generate_numeric_code(6);
            std::string code_hash = riderx::security::hash_secret_code(code);

            tx.exec("UPDATE password_resets SET used = TRUE WHERE user_id = $1 AND used = FALSE", pqxx::params{uid});
            tx.exec(
                "INSERT INTO password_resets (user_id, email, code_hash, expires_at) VALUES ($1, $2, $3, NOW() + INTERVAL '10 minutes')",
                pqxx::params{uid, email, code_hash}
            );
            tx.commit();

            nlohmann::json out = {
                {"message", "6-digit verification code issued for " + email + " (valid for 10 minutes)."},
                {"email", email},
                {"full_name", res[0]["full_name"].as<std::string>()}
            };
            // Never return verification code in production responses!
            if (ctx.config.expose_dev_reset_code) {
                out["verification_code_preview"] = code;
                out["dev_notice"] = "Development preview only; configure SMTP in production.";
            }
            return riderx::middleware::json_res(200, out);
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Could not process forgot-password request."}});
        }
    });

    // 6. RESET PASSWORD (Hashed Verification + Attempt Limit + Argon2id Update)
    CROW_ROUTE(app, "/api/auth/reset-password").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        std::string ip = riderx::middleware::client_ip(req);
        if (!ctx.rate_limiter.allow("reset:" + ip, 10, 60)) {
            return riderx::middleware::json_res(429, {{"error", "Too many reset verification attempts."}});
        }
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string email = riderx::validators::to_lower(riderx::validators::trim(body.value("email", "")));
            std::string code = riderx::validators::trim(body.value("code", ""));
            std::string new_password = body.value("new_password", "");

            if (!riderx::validators::is_valid_email(email) || code.size() != 6 ||
                !riderx::validators::is_valid_password(new_password, ctx.config.env == "production")) {
                return riderx::middleware::json_res(400, {{"error", "Valid email, 6-digit code, and strong password are required."}});
            }

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto rres = tx.exec(
                "SELECT pr.id, pr.code_hash, pr.attempts, u.id AS user_id, u.email, u.role, u.full_name, u.is_active "
                "FROM password_resets pr JOIN users u ON u.id = pr.user_id "
                "WHERE LOWER(TRIM(pr.email)) = $1 AND pr.used = FALSE AND pr.expires_at > NOW() "
                "ORDER BY pr.created_at DESC LIMIT 1 FOR UPDATE",
                pqxx::params{email}
            );
            if (rres.empty()) {
                return riderx::middleware::json_res(400, {{"error", "Reset code expired or not found. Request a new one."}});
            }

            int reset_id = rres[0]["id"].as<int>();
            int attempts = rres[0]["attempts"].as<int>();
            if (attempts >= 5) {
                tx.exec("UPDATE password_resets SET used = TRUE WHERE id = $1", pqxx::params{reset_id});
                tx.commit();
                return riderx::middleware::json_res(429, {{"error", "Too many invalid attempts. Request a fresh code."}});
            }

            if (!riderx::security::verify_secret_code(code, rres[0]["code_hash"].as<std::string>())) {
                tx.exec("UPDATE password_resets SET attempts = attempts + 1 WHERE id = $1", pqxx::params{reset_id});
                tx.commit();
                return riderx::middleware::json_res(400, {{"error", "Invalid verification code."}});
            }

            int uid = rres[0]["user_id"].as<int>();
            std::string new_hash = riderx::security::hash_password(new_password);
            tx.exec("UPDATE users SET password_hash = $2, updated_at = NOW() WHERE id = $1", pqxx::params{uid, new_hash});
            tx.exec("UPDATE password_resets SET used = TRUE WHERE id = $1", pqxx::params{reset_id});
            tx.exec("UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL", pqxx::params{uid});

            nlohmann::json user_obj = fetch_user_profile_json(tx, uid);
            std::string rt = issue_refresh_token(tx, uid);
            tx.commit();

            std::string token = riderx::security::create_jwt(
                ctx.config.jwt_secret, uid, email,
                rres[0]["role"].as<std::string>(), rres[0]["full_name"].as<std::string>()
            );
            return riderx::middleware::json_res(200, {
                {"message", "Password updated cleanly."},
                {"token", token},
                {"refresh_token", rt},
                {"user", user_obj}
            });
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Password reset failed."}});
        }
    });

    // 7. CURRENT USER SESSION
    CROW_ROUTE(app, "/api/auth/me").methods(crow::HTTPMethod::Get)([&](const crow::request& req) {
        auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
        if (!claims) return riderx::middleware::json_res(401, {{"error", "Unauthorized"}});
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            nlohmann::json user_obj = fetch_user_profile_json(tx, claims->user_id);
            tx.commit();
            if (user_obj.empty()) return riderx::middleware::json_res(404, {{"error", "User not found"}});
            return riderx::middleware::json_res(200, {{"user", user_obj}});
        } catch (...) {
            return riderx::middleware::json_res(500, {{"error", "Failed to load user profile."}});
        }
    });
}

} // namespace riderx::controllers
