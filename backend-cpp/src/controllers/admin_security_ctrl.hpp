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
#include "../utils/logger.hpp"
#include "../validators/validators.hpp"
#include "auth_ctrl.hpp"

namespace riderx::controllers {

inline std::optional<riderx::security::TokenClaims> extract_challenge_or_admin(
    const riderx::middleware::AppContext& ctx,
    const crow::request& req,
    const nlohmann::json& body
) {
    std::string tok = body.value("mfa_challenge_token", "");
    if (!tok.empty()) {
        return riderx::security::verify_mfa_challenge_jwt(ctx.config.jwt_secret, tok);
    }
    auto claims = riderx::middleware::extract_auth(req, ctx.config.jwt_secret);
    if (claims && claims->role == "admin") return claims;
    return std::nullopt;
}

inline crow::response handle_mfa_verify_impl(
    riderx::middleware::AppContext& ctx,
    const crow::request& req,
    bool is_enrollment_confirm
) {
    std::string ip = riderx::middleware::client_ip(req);
    if (!ctx.rate_limiter.allow("admin_mfa:" + ip, 12, 60)) {
        return riderx::middleware::json_res(429, {{"error", "Too many MFA attempts. Wait a minute."}});
    }
    try {
        auto body = nlohmann::json::parse(req.body);
        auto claims = extract_challenge_or_admin(ctx, req, body);
        if (!claims || claims->role != "admin") {
            return riderx::middleware::json_res(401, {{"error", "MFA challenge token expired or invalid."}});
        }

        std::string totp_code = riderx::validators::trim(body.value("code", ""));
        std::string rec_code = riderx::validators::trim(body.value("recovery_code", ""));

        auto lease = ctx.pool->acquire();
        pqxx::work tx(lease.get());

        auto row = tx.exec(
            "SELECT u.email, u.full_name, u.is_active, "
            "aa.admin_role, aa.is_suspended, aa.token_version, "
            "am.secret_enc, am.is_verified, am.last_used_step, am.failed_attempts, "
            "(am.locked_until IS NOT NULL AND am.locked_until > NOW()) AS is_locked, "
            "am.recovery_hashes_json::text AS recovery_json "
            "FROM users u "
            "JOIN admin_accounts aa ON aa.user_id = u.id "
            "JOIN admin_mfa am ON am.user_id = u.id "
            "WHERE u.id = $1 FOR UPDATE OF am",
            pqxx::params{claims->user_id}
        );
        if (row.empty()) {
            return riderx::middleware::json_res(400, {{"error", "MFA has not been initialized. Enroll MFA first."}});
        }
        const auto& r = row[0];
        if (!r["is_active"].as<bool>() || r["is_suspended"].as<bool>()) {
            return riderx::middleware::json_res(403, {{"error", "Administrator account is suspended."}, {"code", "ADMIN_SUSPENDED"}});
        }
        if (r["is_locked"].as<bool>()) {
            return riderx::middleware::json_res(429, {{"error", "MFA temporarily locked due to repeated failures."}, {"code", "MFA_LOCKED"}});
        }
        if (!is_enrollment_confirm && !r["is_verified"].as<bool>()) {
            return riderx::middleware::json_res(403, {{"error", "Complete initial MFA enrollment before signing in."}, {"code", "MFA_SETUP_REQUIRED"}});
        }

        std::string email = r["email"].as<std::string>();
        std::string admin_role = r["admin_role"].as<std::string>();
        bool verified = false;
        int64_t matched_step = r["last_used_step"].as<int64_t>();
        nlohmann::json recovery_arr = nlohmann::json::parse(r["recovery_json"].as<std::string>("[]"));

        if (!totp_code.empty()) {
            auto secret_opt = riderx::services::decrypt_mfa_secret_with_fallback(ctx.config, r["secret_enc"].as<std::string>());
            if (secret_opt) {
                auto step_opt = riderx::security::verify_totp_code(*secret_opt, totp_code, matched_step);
                if (step_opt) {
                    verified = true;
                    matched_step = *step_opt;
                }
            }
        } else if (!rec_code.empty() && !is_enrollment_confirm) {
            for (size_t i = 0; i < recovery_arr.size(); ++i) {
                if (recovery_arr[i].is_string() &&
                    riderx::security::verify_secret_code(rec_code, recovery_arr[i].get<std::string>())) {
                    verified = true;
                    recovery_arr.erase(recovery_arr.begin() + static_cast<long>(i));
                    break;
                }
            }
        }

        if (!verified) {
            int fails = r["failed_attempts"].as<int>() + 1;
            if (fails >= 5) {
                tx.exec("UPDATE admin_mfa SET failed_attempts = $2, locked_until = NOW() + INTERVAL '10 minutes', updated_at = NOW() WHERE user_id = $1",
                        pqxx::params{claims->user_id, fails});
            } else {
                tx.exec("UPDATE admin_mfa SET failed_attempts = $2, updated_at = NOW() WHERE user_id = $1",
                        pqxx::params{claims->user_id, fails});
            }
            riderx::middleware::record_admin_audit(tx, claims->user_id, email, admin_role, "ADMIN_MFA_FAILED", "admin_mfa", std::to_string(claims->user_id), nlohmann::json::object(), ip);
            tx.commit();
            return riderx::middleware::json_res(401, {{"error", "Invalid MFA verification code or replay detected."}, {"code", "INVALID_MFA"}});
        }

        tx.exec(
            "UPDATE admin_mfa SET is_verified = TRUE, last_used_step = $2, failed_attempts = 0, locked_until = NULL, "
            "recovery_hashes_json = $3::jsonb, enrolled_at = COALESCE(enrolled_at, NOW()), updated_at = NOW() WHERE user_id = $1",
            pqxx::params{claims->user_id, matched_step, recovery_arr.dump()}
        );
        tx.exec("UPDATE admin_accounts SET last_mfa_at = NOW(), updated_at = NOW() WHERE user_id = $1", pqxx::params{claims->user_id});

        if (is_enrollment_confirm) {
            riderx::middleware::record_admin_audit(tx, claims->user_id, email, admin_role, "ADMIN_MFA_ENROLLED", "admin_mfa", std::to_string(claims->user_id), nlohmann::json::object(), ip);
        } else if (!rec_code.empty()) {
            riderx::middleware::record_admin_audit(tx, claims->user_id, email, admin_role, "ADMIN_MFA_RECOVERY_USED", "admin_mfa", std::to_string(claims->user_id), {{"remaining_codes", recovery_arr.size()}}, ip);
        }

        int tok_ver = effective_user_token_version(tx, claims->user_id, "admin");
        std::string full_name = r["full_name"].as<std::string>();
        nlohmann::json user_obj = fetch_user_profile_json(tx, claims->user_id, &ctx.config);
        std::string rt = issue_refresh_token(tx, claims->user_id);
        riderx::services::record_auth_audit(
            tx, claims->user_id, email, "admin",
            is_enrollment_confirm ? "2FA_ENABLED" : (!rec_code.empty() ? "2FA_RECOVERY_USED" : "LOGIN_2FA_SUCCESS"),
            true, {{"admin_role", admin_role}}, ip
        );
        tx.commit();

        std::string jwt = riderx::security::create_jwt(
            ctx.config.jwt_secret, claims->user_id, email, "admin", full_name,
            1800, admin_role, true, tok_ver, "access"
        );
        return riderx::middleware::json_res(200, {
            {"token", jwt},
            {"refresh_token", rt},
            {"user", user_obj},
            {"mfa_verified", true}
        });
    } catch (...) {
        return riderx::middleware::json_res(400, {{"error", "MFA verification failed."}});
    }
}

template <typename App>
void register_admin_security_routes(App& app, riderx::middleware::AppContext& ctx) {
    // 1. ONE-TIME SUPER ADMIN BOOTSTRAP (Disabled permanently once first SUPER_ADMIN exists)
    CROW_ROUTE(app, "/api/admin/bootstrap").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        std::string ip = riderx::middleware::client_ip(req);
        if (!ctx.rate_limiter.allow("admin_bootstrap:" + ip, 5, 60)) {
            return riderx::middleware::json_res(429, {{"error", "Too many bootstrap attempts."}});
        }
        if (ctx.config.admin_bootstrap_secret.size() < 24) {
            return riderx::middleware::json_res(503, {{"error", "RIDERX_ADMIN_BOOTSTRAP_SECRET (>= 24 chars) is not configured on this server."}});
        }
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string supplied_secret = req.get_header_value("X-Bootstrap-Secret");
            if (supplied_secret.empty()) supplied_secret = body.value("bootstrap_secret", "");

            if (!riderx::security::constant_time_eq(supplied_secret, ctx.config.admin_bootstrap_secret)) {
                riderx::logger::security("admin_bootstrap_bad_secret", {{"ip", ip}});
                return riderx::middleware::json_res(403, {{"error", "Invalid bootstrap secret."}});
            }

            std::string full_name = riderx::validators::trim(body.value("full_name", ""));
            std::string email = riderx::validators::to_lower(riderx::validators::trim(body.value("email", "")));
            std::string phone = riderx::validators::normalize_phone_10(body.value("phone", ""));
            std::string password = body.value("password", "");

            if (full_name.size() < 2 || !riderx::validators::is_valid_email(email) ||
                !riderx::validators::is_valid_phone(phone) || !riderx::validators::is_valid_password(password, true)) {
                return riderx::middleware::json_res(400, {
                    {"error", "Valid full_name, email, 10-digit phone, and strong password (8+ chars) required."}
                });
            }

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());

            // Advisory transaction lock prevents simultaneous bootstrap race conditions
            tx.exec("SELECT pg_advisory_xact_lock(99887766)");
            auto sa = tx.exec("SELECT COUNT(*) AS c FROM admin_accounts WHERE admin_role = 'SUPER_ADMIN'");
            if (sa[0]["c"].as<int>() > 0) {
                tx.commit();
                return riderx::middleware::json_res(409, {
                    {"error", "Initial Super Admin already exists. One-time bootstrap is permanently closed."},
                    {"code", "BOOTSTRAP_CLOSED"}
                });
            }

            auto existing = tx.exec("SELECT id FROM users WHERE LOWER(TRIM(email)) = $1", pqxx::params{email});
            if (!existing.empty()) {
                return riderx::middleware::json_res(409, {{"error", "Email is already used by an existing user."}});
            }

            std::string pw_hash = riderx::security::hash_password(password);
            auto ures = tx.exec(
                "INSERT INTO users (full_name, email, phone, password_hash, role, avatar_color) "
                "VALUES ($1,$2,$3,$4,'admin','#D97706') RETURNING id",
                pqxx::params{full_name, email, phone, pw_hash}
            );
            int uid = ures[0]["id"].as<int>();
            tx.exec("INSERT INTO wallets (user_id, balance) VALUES ($1, 0.00)", pqxx::params{uid});
            tx.exec(
                "INSERT INTO admin_accounts (user_id, admin_role, mfa_enforced, created_by_bootstrap) "
                "VALUES ($1, 'SUPER_ADMIN', TRUE, TRUE)",
                pqxx::params{uid}
            );
            riderx::middleware::record_admin_audit(
                tx, uid, email, "SUPER_ADMIN",
                "ADMIN_BOOTSTRAP", "admin_account", std::to_string(uid),
                {{"email", email}}, ip
            );
            tx.commit();

            std::string challenge = riderx::security::create_jwt(
                ctx.config.jwt_secret, uid, email, "admin", full_name, 600, "SUPER_ADMIN", false, 1, "mfa_challenge"
            );
            return riderx::middleware::json_res(201, {
                {"message", "Super Admin bootstrapped. Complete mandatory TOTP MFA enrollment to unlock the console."},
                {"mfa_required", true},
                {"mfa_setup_required", true},
                {"mfa_challenge_token", challenge},
                {"admin_role", "SUPER_ADMIN"},
                {"email", email}
            });
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Super Admin bootstrap failed."}});
        }
    });

    // 2. MFA ENROLLMENT (Generates AES-GCM Encrypted Base32 TOTP Secret + 8 Recovery Codes)
    CROW_ROUTE(app, "/api/admin/mfa/enroll").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        try {
            auto body = req.body.empty() ? nlohmann::json::object() : nlohmann::json::parse(req.body);
            auto claims = extract_challenge_or_admin(ctx, req, body);
            if (!claims || claims->role != "admin") {
                return riderx::middleware::json_res(401, {{"error", "Valid admin authentication or MFA challenge token required."}});
            }

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());

            auto adm = tx.exec(
                "SELECT u.email, aa.admin_role, aa.is_suspended, COALESCE(am.is_verified, FALSE) AS is_verified "
                "FROM users u JOIN admin_accounts aa ON aa.user_id = u.id "
                "LEFT JOIN admin_mfa am ON am.user_id = u.id "
                "WHERE u.id = $1 FOR UPDATE OF aa",
                pqxx::params{claims->user_id}
            );
            if (adm.empty() || adm[0]["is_suspended"].as<bool>()) {
                return riderx::middleware::json_res(403, {{"error", "Admin account not found or suspended."}});
            }
            if (adm[0]["is_verified"].as<bool>()) {
                return riderx::middleware::json_res(409, {{"error", "MFA is already enrolled and verified for this account."}});
            }

            std::string email = adm[0]["email"].as<std::string>();
            auto enrolled = riderx::services::create_mfa_enrollment_in_table(tx, ctx.config, claims->user_id, email, "admin");
            tx.commit();

            return riderx::middleware::json_res(200, {
                {"secret_base32", enrolled.secret_base32},
                {"otpauth_uri", enrolled.otpauth_uri},
                {"recovery_codes", enrolled.recovery_codes}
            });
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Could not initialize MFA enrollment."}});
        }
    });

    // 3. VERIFY INITIAL MFA ENROLLMENT OR SIGN-IN CHALLENGE -> ISSUES MFA_VERIFIED JWT
    CROW_ROUTE(app, "/api/admin/mfa/verify-enrollment").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        return handle_mfa_verify_impl(ctx, req, true);
    });
    CROW_ROUTE(app, "/api/admin/mfa/verify").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        return handle_mfa_verify_impl(ctx, req, false);
    });
    CROW_ROUTE(app, "/api/admin/mfa/reauth").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        return handle_mfa_verify_impl(ctx, req, false);
    });

    // 4. CREATE ADMIN INVITATION (SUPER_ADMIN Only + MFA + Recent Auth <= 15m)
    CROW_ROUTE(app, "/api/admin/invitations").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        auto auth = riderx::middleware::authorize_admin(ctx, req, "invitations:manage", 900);
        if (!auth.ok) return riderx::middleware::json_res(auth.http_status, {{"error", auth.error}, {"code", auth.code}});
        if (auth.admin->admin_role != "SUPER_ADMIN") {
            return riderx::middleware::json_res(403, {{"error", "Only SUPER_ADMIN may issue administrator invitations."}});
        }
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string email = riderx::validators::to_lower(riderx::validators::trim(body.value("email", "")));
            std::string target_role = riderx::validators::trim(body.value("admin_role", ""));
            int ttl_hours = std::clamp(body.value("expires_in_hours", 24), 1, 72);

            if (!riderx::validators::is_valid_email(email)) {
                return riderx::middleware::json_res(400, {{"error", "Valid invitee email is required."}});
            }
            if (!riderx::middleware::is_valid_subordinate_admin_role(target_role)) {
                return riderx::middleware::json_res(403, {
                    {"error", "Invitations may only assign OPERATIONS_ADMIN, SUPPORT_ADMIN, or FINANCE_ADMIN (SUPER_ADMIN cannot be invited)."},
                    {"code", "ROLE_ESCALATION_BLOCKED"}
                });
            }

            std::string raw_token = "rxinv_" + riderx::security::random_hex(24);
            std::string token_hash = riderx::security::sha256_hex(raw_token);
            std::string ip = riderx::middleware::client_ip(req);

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());

            auto existing = tx.exec("SELECT id FROM users WHERE LOWER(TRIM(email)) = $1", pqxx::params{email});
            if (!existing.empty()) {
                return riderx::middleware::json_res(409, {{"error", "Email is already registered on Rider X."}});
            }

            // Revoke previous unused invitations for same email
            tx.exec(
                "UPDATE admin_invitations SET revoked_at = NOW(), revoked_by_user_id = $2 "
                "WHERE LOWER(TRIM(email)) = $1 AND accepted_at IS NULL AND revoked_at IS NULL",
                pqxx::params{email, auth.admin->user_id}
            );

            auto ins = tx.exec(
                "INSERT INTO admin_invitations (email, admin_role, token_hash, invited_by_user_id, expires_at) "
                "VALUES ($1, $2, $3, $4, NOW() + make_interval(hours => $5)) RETURNING id, expires_at",
                pqxx::params{email, target_role, token_hash, auth.admin->user_id, ttl_hours}
            );
            int inv_id = ins[0]["id"].as<int>();

            riderx::middleware::record_admin_audit(
                tx, auth.admin->user_id, auth.admin->email, auth.admin->admin_role,
                "ADMIN_INVITE_CREATED", "admin_invitation", std::to_string(inv_id),
                {{"invitee_email", email}, {"assigned_role", target_role}, {"ttl_hours", ttl_hours}}, ip
            );
            tx.commit();

            return riderx::middleware::json_res(201, {
                {"invitation_id", inv_id},
                {"email", email},
                {"admin_role", target_role},
                {"expires_at", ins[0]["expires_at"].as<std::string>()},
                {"invite_token", raw_token},
                {"invite_url", "/admin-invite?token=" + raw_token}
            });
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Could not create admin invitation."}});
        }
    });

    // 5. LIST INVITATIONS
    CROW_ROUTE(app, "/api/admin/invitations").methods(crow::HTTPMethod::Get)([&](const crow::request& req) {
        auto auth = riderx::middleware::authorize_admin(ctx, req, "invitations:manage");
        if (!auth.ok) return riderx::middleware::json_res(auth.http_status, {{"error", auth.error}, {"code", auth.code}});
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto res = tx.exec(
                "SELECT ai.id, ai.email, ai.admin_role, ai.expires_at, ai.accepted_at, ai.revoked_at, ai.created_at, "
                "iu.email AS invited_by_email "
                "FROM admin_invitations ai JOIN users iu ON iu.id = ai.invited_by_user_id "
                "ORDER BY ai.created_at DESC LIMIT 50"
            );
            nlohmann::json arr = nlohmann::json::array();
            for (const auto& r : res) {
                arr.push_back({
                    {"id", r["id"].as<int>()},
                    {"email", r["email"].as<std::string>()},
                    {"admin_role", r["admin_role"].as<std::string>()},
                    {"invited_by_email", r["invited_by_email"].as<std::string>()},
                    {"expires_at", r["expires_at"].as<std::string>()},
                    {"accepted_at", r["accepted_at"].is_null() ? "" : r["accepted_at"].as<std::string>()},
                    {"revoked_at", r["revoked_at"].is_null() ? "" : r["revoked_at"].as<std::string>()},
                    {"created_at", r["created_at"].as<std::string>()}
                });
            }
            tx.commit();
            return riderx::middleware::json_res(200, {{"invitations", arr}});
        } catch (...) {
            return riderx::middleware::json_res(500, {{"error", "Failed to load invitations."}});
        }
    });

    // 6. REVOKE INVITATION
    CROW_ROUTE(app, "/api/admin/invitations/<int>/revoke").methods(crow::HTTPMethod::Post)([&](const crow::request& req, int inv_id) {
        auto auth = riderx::middleware::authorize_admin(ctx, req, "invitations:manage", 900);
        if (!auth.ok) return riderx::middleware::json_res(auth.http_status, {{"error", auth.error}, {"code", auth.code}});
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto res = tx.exec(
                "UPDATE admin_invitations SET revoked_at = NOW(), revoked_by_user_id = $2 "
                "WHERE id = $1 AND accepted_at IS NULL AND revoked_at IS NULL RETURNING email",
                pqxx::params{inv_id, auth.admin->user_id}
            );
            if (res.empty()) return riderx::middleware::json_res(404, {{"error", "Active invitation not found."}});
            riderx::middleware::record_admin_audit(
                tx, auth.admin->user_id, auth.admin->email, auth.admin->admin_role,
                "ADMIN_INVITE_REVOKED", "admin_invitation", std::to_string(inv_id),
                {{"email", res[0]["email"].as<std::string>()}}, riderx::middleware::client_ip(req)
            );
            tx.commit();
            return riderx::middleware::json_res(200, {{"revoked", true}, {"invitation_id", inv_id}});
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Could not revoke invitation."}});
        }
    });

    // 7. PUBLIC VALIDATE INVITATION (Verify Token Without Consuming)
    CROW_ROUTE(app, "/api/admin/invitations/validate").methods(crow::HTTPMethod::Get)([&](const crow::request& req) {
        const char* tok_ptr = req.url_params.get("token");
        std::string raw_tok = tok_ptr ? riderx::validators::trim(tok_ptr) : "";
        if (raw_tok.empty()) return riderx::middleware::json_res(400, {{"error", "token query param required."}});
        try {
            std::string hash = riderx::security::sha256_hex(raw_tok);
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto res = tx.exec(
                "SELECT email, admin_role, expires_at, (expires_at <= NOW()) AS expired, accepted_at, revoked_at "
                "FROM admin_invitations WHERE token_hash = $1",
                pqxx::params{hash}
            );
            tx.commit();
            if (res.empty()) return riderx::middleware::json_res(404, {{"error", "Invalid invitation token."}});
            const auto& r = res[0];
            if (!r["revoked_at"].is_null()) return riderx::middleware::json_res(410, {{"error", "Invitation has been revoked."}});
            if (!r["accepted_at"].is_null()) return riderx::middleware::json_res(409, {{"error", "Invitation has already been accepted."}});
            if (r["expired"].as<bool>()) return riderx::middleware::json_res(410, {{"error", "Invitation has expired."}});
            return riderx::middleware::json_res(200, {
                {"valid", true},
                {"email", r["email"].as<std::string>()},
                {"admin_role", r["admin_role"].as<std::string>()},
                {"expires_at", r["expires_at"].as<std::string>()}
            });
        } catch (...) {
            return riderx::middleware::json_res(500, {{"error", "Validation check failed."}});
        }
    });

    // 8. ACCEPT INVITATION (Atomic Single-Use Row Lock + Mandatory MFA Challenge Issued)
    CROW_ROUTE(app, "/api/admin/invitations/accept").methods(crow::HTTPMethod::Post)([&](const crow::request& req) {
        std::string ip = riderx::middleware::client_ip(req);
        if (!ctx.rate_limiter.allow("admin_invite_accept:" + ip, 10, 60)) {
            return riderx::middleware::json_res(429, {{"error", "Too many attempts."}});
        }
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string raw_tok = riderx::validators::trim(body.value("token", ""));
            std::string email = riderx::validators::to_lower(riderx::validators::trim(body.value("email", "")));
            std::string full_name = riderx::validators::trim(body.value("full_name", ""));
            std::string phone = riderx::validators::normalize_phone_10(body.value("phone", ""));
            std::string password = body.value("password", "");

            if (raw_tok.empty() || !riderx::validators::is_valid_email(email) || full_name.size() < 2 ||
                !riderx::validators::is_valid_phone(phone) || !riderx::validators::is_valid_password(password, true)) {
                return riderx::middleware::json_res(400, {
                    {"error", "Valid token, bound email, full_name, 10-digit phone, and strong password (8+ chars) required."}
                });
            }

            std::string hash = riderx::security::sha256_hex(raw_tok);
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());

            auto inv = tx.exec(
                "SELECT id, email, admin_role, invited_by_user_id, (expires_at <= NOW()) AS expired, accepted_at, revoked_at "
                "FROM admin_invitations WHERE token_hash = $1 FOR UPDATE",
                pqxx::params{hash}
            );
            if (inv.empty()) return riderx::middleware::json_res(404, {{"error", "Invalid invitation token."}, {"code", "INVALID_INVITE"}});
            const auto& r = inv[0];
            if (!r["revoked_at"].is_null()) return riderx::middleware::json_res(410, {{"error", "Invitation revoked."}, {"code", "INVITE_REVOKED"}});
            if (!r["accepted_at"].is_null()) return riderx::middleware::json_res(409, {{"error", "Invitation already consumed."}, {"code", "INVITE_REUSED"}});
            if (r["expired"].as<bool>()) return riderx::middleware::json_res(410, {{"error", "Invitation expired."}, {"code", "INVITE_EXPIRED"}});

            std::string bound_email = riderx::validators::to_lower(riderx::validators::trim(r["email"].as<std::string>()));
            if (bound_email != email) {
                return riderx::middleware::json_res(403, {{"error", "Email does not match the invited address."}, {"code", "EMAIL_MISMATCH"}});
            }
            std::string assigned_role = r["admin_role"].as<std::string>();
            if (!riderx::middleware::is_valid_subordinate_admin_role(assigned_role)) {
                return riderx::middleware::json_res(403, {{"error", "Unauthorized role in invitation."}, {"code", "ROLE_ESCALATION_BLOCKED"}});
            }

            auto existing = tx.exec("SELECT id FROM users WHERE LOWER(TRIM(email)) = $1", pqxx::params{email});
            if (!existing.empty()) {
                return riderx::middleware::json_res(409, {{"error", "An account already exists with this email."}});
            }

            std::string pw_hash = riderx::security::hash_password(password);
            auto ures = tx.exec(
                "INSERT INTO users (full_name, email, phone, password_hash, role, avatar_color) "
                "VALUES ($1,$2,$3,$4,'admin','#0EA5E9') RETURNING id",
                pqxx::params{full_name, email, phone, pw_hash}
            );
            int uid = ures[0]["id"].as<int>();
            int inv_id = r["id"].as<int>();
            int invited_by = r["invited_by_user_id"].as<int>();

            tx.exec("INSERT INTO wallets (user_id, balance) VALUES ($1, 0.00)", pqxx::params{uid});
            tx.exec(
                "INSERT INTO admin_accounts (user_id, admin_role, mfa_enforced, invited_by_user_id) "
                "VALUES ($1, $2, TRUE, $3)",
                pqxx::params{uid, assigned_role, invited_by}
            );
            tx.exec(
                "UPDATE admin_invitations SET accepted_at = NOW(), accepted_user_id = $2 WHERE id = $1",
                pqxx::params{inv_id, uid}
            );

            riderx::middleware::record_admin_audit(
                tx, uid, email, assigned_role,
                "ADMIN_INVITE_ACCEPTED", "admin_account", std::to_string(uid),
                {{"invitation_id", inv_id}, {"assigned_role", assigned_role}}, ip
            );
            tx.commit();

            std::string challenge = riderx::security::create_jwt(
                ctx.config.jwt_secret, uid, email, "admin", full_name, 600, assigned_role, false, 1, "mfa_challenge"
            );
            return riderx::middleware::json_res(201, {
                {"message", "Invitation accepted. Complete mandatory TOTP MFA enrollment."},
                {"mfa_required", true},
                {"mfa_setup_required", true},
                {"mfa_challenge_token", challenge},
                {"admin_role", assigned_role},
                {"email", email}
            });
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Failed to accept admin invitation."}});
        }
    });

    // 9. SECURITY OVERVIEW & ADMIN ACCOUNTS (SUPER_ADMIN / Audit View)
    CROW_ROUTE(app, "/api/admin/security/overview").methods(crow::HTTPMethod::Get)([&](const crow::request& req) {
        auto auth = riderx::middleware::authorize_admin(ctx, req, "overview:read");
        if (!auth.ok) return riderx::middleware::json_res(auth.http_status, {{"error", auth.error}, {"code", auth.code}});
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());

            nlohmann::json admins_arr = nlohmann::json::array();
            bool can_manage_admins = std::find(auth.admin->permissions.begin(), auth.admin->permissions.end(), "admins:manage") != auth.admin->permissions.end();
            bool can_view_audit = std::find(auth.admin->permissions.begin(), auth.admin->permissions.end(), "audit:view") != auth.admin->permissions.end();

            if (can_manage_admins) {
                auto adms = tx.exec(
                    "SELECT aa.id, aa.user_id, u.full_name, u.email, u.phone, aa.admin_role, aa.is_suspended, "
                    "aa.token_version, aa.created_by_bootstrap, COALESCE(am.is_verified, FALSE) AS mfa_enrolled, aa.last_mfa_at, aa.created_at "
                    "FROM admin_accounts aa JOIN users u ON u.id = aa.user_id "
                    "LEFT JOIN admin_mfa am ON am.user_id = aa.user_id ORDER BY aa.id ASC"
                );
                for (const auto& a : adms) {
                    admins_arr.push_back({
                        {"id", a["id"].as<int>()},
                        {"user_id", a["user_id"].as<int>()},
                        {"full_name", a["full_name"].as<std::string>()},
                        {"email", a["email"].as<std::string>()},
                        {"phone", a["phone"].as<std::string>()},
                        {"admin_role", a["admin_role"].as<std::string>()},
                        {"is_suspended", a["is_suspended"].as<bool>()},
                        {"token_version", a["token_version"].as<int>()},
                        {"created_by_bootstrap", a["created_by_bootstrap"].as<bool>()},
                        {"mfa_enrolled", a["mfa_enrolled"].as<bool>()},
                        {"last_mfa_at", a["last_mfa_at"].is_null() ? "" : a["last_mfa_at"].as<std::string>()},
                        {"created_at", a["created_at"].as<std::string>()}
                    });
                }
            }

            nlohmann::json logs_arr = nlohmann::json::array();
            if (can_view_audit) {
                auto logs = tx.exec(
                    "SELECT id, actor_user_id, actor_email, actor_admin_role, action, target_type, target_id, details_json::text AS details, ip_address, created_at "
                    "FROM admin_audit_logs ORDER BY created_at DESC, id DESC LIMIT 100"
                );
                for (const auto& l : logs) {
                    logs_arr.push_back({
                        {"id", l["id"].as<int64_t>()},
                        {"actor_user_id", l["actor_user_id"].is_null() ? nlohmann::json(nullptr) : nlohmann::json(l["actor_user_id"].as<int>())},
                        {"actor_email", l["actor_email"].as<std::string>()},
                        {"actor_admin_role", l["actor_admin_role"].as<std::string>()},
                        {"action", l["action"].as<std::string>()},
                        {"target_type", l["target_type"].as<std::string>()},
                        {"target_id", l["target_id"].as<std::string>()},
                        {"details", nlohmann::json::parse(l["details"].as<std::string>("{}"), nullptr, false)},
                        {"ip_address", l["ip_address"].as<std::string>()},
                        {"created_at", l["created_at"].as<std::string>()}
                    });
                }
            }

            std::string driver_policy = riderx::services::get_driver_2fa_policy(tx, ctx.config);
            tx.commit();
            return riderx::middleware::json_res(200, {
                {"current_admin", {
                    {"user_id", auth.admin->user_id},
                    {"email", auth.admin->email},
                    {"full_name", auth.admin->full_name},
                    {"admin_role", auth.admin->admin_role},
                    {"permissions", auth.admin->permissions},
                    {"last_mfa_epoch", auth.admin->last_mfa_epoch}
                }},
                {"driver_2fa_policy", driver_policy},
                {"admins", admins_arr},
                {"audit_logs", logs_arr}
            });
        } catch (...) {
            return riderx::middleware::json_res(500, {{"error", "Failed to load admin security overview."}});
        }
    });

    // 10. CHANGE ADMIN ROLE (SUPER_ADMIN Only + Recent MFA + Blocks Self/SUPER_ADMIN Escalation)
    CROW_ROUTE(app, "/api/admin/admins/<int>/role").methods(crow::HTTPMethod::Put)([&](const crow::request& req, int target_uid) {
        auto auth = riderx::middleware::authorize_admin(ctx, req, "admins:manage", 900);
        if (!auth.ok) return riderx::middleware::json_res(auth.http_status, {{"error", auth.error}, {"code", auth.code}});
        if (auth.admin->admin_role != "SUPER_ADMIN") {
            return riderx::middleware::json_res(403, {{"error", "Only SUPER_ADMIN may modify administrator roles."}});
        }
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string next_role = riderx::validators::trim(body.value("admin_role", ""));
            if (!riderx::middleware::is_valid_subordinate_admin_role(next_role)) {
                return riderx::middleware::json_res(403, {
                    {"error", "Cannot assign SUPER_ADMIN or invalid role."},
                    {"code", "ROLE_ESCALATION_BLOCKED"}
                });
            }
            if (target_uid == auth.admin->user_id) {
                return riderx::middleware::json_res(400, {{"error", "Cannot modify your own Super Admin role."}});
            }

            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto cur = tx.exec("SELECT aa.admin_role, u.email FROM admin_accounts aa JOIN users u ON u.id = aa.user_id WHERE aa.user_id = $1 FOR UPDATE", pqxx::params{target_uid});
            if (cur.empty()) return riderx::middleware::json_res(404, {{"error", "Administrator not found."}});
            std::string prev_role = cur[0]["admin_role"].as<std::string>();
            if (prev_role == "SUPER_ADMIN") {
                return riderx::middleware::json_res(403, {{"error", "Cannot downgrade a SUPER_ADMIN via role endpoint."}});
            }

            tx.exec("UPDATE admin_accounts SET admin_role = $2, token_version = token_version + 1, updated_at = NOW() WHERE user_id = $1",
                    pqxx::params{target_uid, next_role});
            riderx::middleware::record_admin_audit(
                tx, auth.admin->user_id, auth.admin->email, auth.admin->admin_role,
                "ADMIN_ROLE_CHANGED", "admin_account", std::to_string(target_uid),
                {{"target_email", cur[0]["email"].as<std::string>()}, {"from", prev_role}, {"to", next_role}},
                riderx::middleware::client_ip(req)
            );
            tx.commit();
            return riderx::middleware::json_res(200, {{"user_id", target_uid}, {"admin_role", next_role}});
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Failed updating admin role."}});
        }
    });

    // 11. SUSPEND / REACTIVATE ADMIN + REVOKE SESSIONS (SUPER_ADMIN Only + Recent MFA)
    CROW_ROUTE(app, "/api/admin/admins/<int>/suspend").methods(crow::HTTPMethod::Post)([&](const crow::request& req, int target_uid) {
        auto auth = riderx::middleware::authorize_admin(ctx, req, "admins:manage", 900);
        if (!auth.ok) return riderx::middleware::json_res(auth.http_status, {{"error", auth.error}, {"code", auth.code}});
        if (auth.admin->admin_role != "SUPER_ADMIN") {
            return riderx::middleware::json_res(403, {{"error", "Only SUPER_ADMIN may suspend or reactivate administrators."}});
        }
        if (target_uid == auth.admin->user_id) {
            return riderx::middleware::json_res(400, {{"error", "Cannot suspend your own active Super Admin account."}});
        }
        try {
            auto body = req.body.empty() ? nlohmann::json::object() : nlohmann::json::parse(req.body);
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto cur = tx.exec("SELECT aa.is_suspended, aa.admin_role, u.email FROM admin_accounts aa JOIN users u ON u.id = aa.user_id WHERE aa.user_id = $1 FOR UPDATE", pqxx::params{target_uid});
            if (cur.empty()) return riderx::middleware::json_res(404, {{"error", "Administrator not found."}});

            bool next_susp = body.contains("suspended") ? body["suspended"].get<bool>() : !cur[0]["is_suspended"].as<bool>();
            tx.exec("UPDATE admin_accounts SET is_suspended = $2, token_version = token_version + 1, updated_at = NOW() WHERE user_id = $1",
                    pqxx::params{target_uid, next_susp});
            tx.exec("UPDATE users SET is_active = $2, updated_at = NOW() WHERE id = $1", pqxx::params{target_uid, !next_susp});
            if (next_susp) {
                tx.exec("UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL", pqxx::params{target_uid});
            }

            riderx::middleware::record_admin_audit(
                tx, auth.admin->user_id, auth.admin->email, auth.admin->admin_role,
                next_susp ? "ADMIN_SUSPENDED" : "ADMIN_REACTIVATED",
                "admin_account", std::to_string(target_uid),
                {{"target_email", cur[0]["email"].as<std::string>()}}, riderx::middleware::client_ip(req)
            );
            tx.commit();
            return riderx::middleware::json_res(200, {{"user_id", target_uid}, {"is_suspended", next_susp}});
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Failed updating admin suspension."}});
        }
    });

    // 12. IMMEDIATE SESSION REVOCATION
    CROW_ROUTE(app, "/api/admin/admins/<int>/revoke-sessions").methods(crow::HTTPMethod::Post)([&](const crow::request& req, int target_uid) {
        auto auth = riderx::middleware::authorize_admin(ctx, req, "");
        if (!auth.ok) return riderx::middleware::json_res(auth.http_status, {{"error", auth.error}, {"code", auth.code}});
        bool can_manage = std::find(auth.admin->permissions.begin(), auth.admin->permissions.end(), "admins:manage") != auth.admin->permissions.end();
        if (target_uid != auth.admin->user_id && !can_manage) {
            return riderx::middleware::json_res(403, {{"error", "Insufficient permission to revoke another admin's sessions."}});
        }
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            tx.exec("UPDATE admin_accounts SET token_version = token_version + 1, updated_at = NOW() WHERE user_id = $1", pqxx::params{target_uid});
            tx.exec("UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL", pqxx::params{target_uid});
            riderx::middleware::record_admin_audit(
                tx, auth.admin->user_id, auth.admin->email, auth.admin->admin_role,
                "ADMIN_SESSION_REVOKED", "admin_account", std::to_string(target_uid),
                nlohmann::json::object(), riderx::middleware::client_ip(req)
            );
            tx.commit();
            return riderx::middleware::json_res(200, {{"revoked_user_id", target_uid}});
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Could not revoke admin sessions."}});
        }
    });

    // 13. LOST 2FA DEVICE RECOVERY REVIEW QUEUE (SUPER_ADMIN / admins:manage)
    CROW_ROUTE(app, "/api/admin/mfa/recovery-requests").methods(crow::HTTPMethod::Get)([&](const crow::request& req) {
        auto auth = riderx::middleware::authorize_admin(ctx, req, "admins:manage");
        if (!auth.ok) return riderx::middleware::json_res(auth.http_status, {{"error", auth.error}, {"code", auth.code}});
        try {
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            auto res = tx.exec(
                "SELECT mr.id, mr.user_id, mr.user_role, mr.phone_verified, mr.status, mr.review_notes, "
                "mr.expires_at, mr.created_at, u.full_name, u.email, u.phone "
                "FROM mfa_recovery_requests mr JOIN users u ON u.id = mr.user_id "
                "ORDER BY mr.created_at DESC LIMIT 50"
            );
            nlohmann::json arr = nlohmann::json::array();
            for (const auto& r : res) {
                arr.push_back({
                    {"id", r["id"].as<int>()},
                    {"user_id", r["user_id"].as<int>()},
                    {"user_role", r["user_role"].as<std::string>()},
                    {"full_name", r["full_name"].as<std::string>()},
                    {"email", r["email"].as<std::string>()},
                    {"phone", r["phone"].as<std::string>()},
                    {"phone_verified", r["phone_verified"].as<bool>()},
                    {"status", r["status"].as<std::string>()},
                    {"review_notes", r["review_notes"].as<std::string>()},
                    {"expires_at", r["expires_at"].as<std::string>()},
                    {"created_at", r["created_at"].as<std::string>()}
                });
            }
            tx.commit();
            return riderx::middleware::json_res(200, {{"recovery_requests", arr}});
        } catch (...) {
            return riderx::middleware::json_res(500, {{"error", "Failed to load 2FA recovery queue."}});
        }
    });

    CROW_ROUTE(app, "/api/admin/mfa/recovery-requests/<int>/approve").methods(crow::HTTPMethod::Post)([&](const crow::request& req, int req_id) {
        auto auth = riderx::middleware::authorize_admin(ctx, req, "admins:manage", 900);
        if (!auth.ok) return riderx::middleware::json_res(auth.http_status, {{"error", auth.error}, {"code", auth.code}});
        if (auth.admin->admin_role != "SUPER_ADMIN") {
            return riderx::middleware::json_res(403, {{"error", "Only SUPER_ADMIN may approve 2FA device resets."}});
        }
        try {
            auto body = req.body.empty() ? nlohmann::json::object() : nlohmann::json::parse(req.body);
            std::string notes = riderx::validators::trim(body.value("notes", "Approved by Super Admin after identity check"));
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());

            auto rres = tx.exec(
                "SELECT mr.user_id, mr.user_role, mr.status, u.email "
                "FROM mfa_recovery_requests mr JOIN users u ON u.id = mr.user_id "
                "WHERE mr.id = $1 FOR UPDATE OF mr",
                pqxx::params{req_id}
            );
            if (rres.empty() || rres[0]["status"].as<std::string>() != "pending_admin_review") {
                tx.commit();
                return riderx::middleware::json_res(404, {{"error", "Pending recovery request not found."}});
            }
            int uid = rres[0]["user_id"].as<int>();
            std::string target_role = rres[0]["user_role"].as<std::string>();
            std::string target_email = rres[0]["email"].as<std::string>();
            std::string mfa_table = riderx::services::mfa_table_for_role(target_role);

            tx.exec(
                "UPDATE mfa_recovery_requests SET status = 'completed', reviewed_by_user_id = $2, review_notes = $3, completed_at = NOW() WHERE id = $1",
                pqxx::params{req_id, auth.admin->user_id, notes}
            );
            tx.exec(
                "UPDATE " + mfa_table + " SET is_verified = FALSE, secret_enc = '', recovery_hashes_json = '[]'::jsonb, last_used_step = 0, updated_at = NOW() WHERE user_id = $1",
                pqxx::params{uid}
            );
            revoke_all_user_sessions(tx, uid, target_role);

            riderx::middleware::record_admin_audit(
                tx, auth.admin->user_id, auth.admin->email, auth.admin->admin_role,
                "MFA_RECOVERY_APPROVED", "mfa_recovery_request", std::to_string(req_id),
                {{"target_user_id", uid}, {"target_email", target_email}, {"notes", notes}},
                riderx::middleware::client_ip(req)
            );
            riderx::services::record_auth_audit(
                tx, uid, target_email, target_role, "2FA_DEVICE_RECOVERY_COMPLETED", true,
                {{"approved_by_super_admin", auth.admin->email}}, riderx::middleware::client_ip(req)
            );
            tx.commit();
            return riderx::middleware::json_res(200, {{"approved", true}, {"recovery_request_id", req_id}});
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Could not approve recovery request."}});
        }
    });

    // 14. UPDATE DRIVER 2FA POLICY (SUPER_ADMIN Only + Recent MFA)
    CROW_ROUTE(app, "/api/admin/security/driver-policy").methods(crow::HTTPMethod::Put)([&](const crow::request& req) {
        auto auth = riderx::middleware::authorize_admin(ctx, req, "system:config", 900);
        if (!auth.ok) return riderx::middleware::json_res(auth.http_status, {{"error", auth.error}, {"code", auth.code}});
        if (auth.admin->admin_role != "SUPER_ADMIN") {
            return riderx::middleware::json_res(403, {{"error", "Only SUPER_ADMIN may update platform 2FA policy."}});
        }
        try {
            auto body = nlohmann::json::parse(req.body);
            std::string next_pol = riderx::validators::trim(body.value("driver_2fa_policy", "recommended"));
            if (next_pol != "recommended" && next_pol != "required") {
                return riderx::middleware::json_res(400, {{"error", "driver_2fa_policy must be 'recommended' or 'required'."}});
            }
            auto lease = ctx.pool->acquire();
            pqxx::work tx(lease.get());
            tx.exec(
                "INSERT INTO platform_security_settings (setting_key, setting_value, updated_by_user_id, updated_at) "
                "VALUES ('driver_2fa_policy', $1, $2, NOW()) "
                "ON CONFLICT (setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value, updated_by_user_id = EXCLUDED.updated_by_user_id, updated_at = NOW()",
                pqxx::params{next_pol, auth.admin->user_id}
            );
            riderx::middleware::record_admin_audit(
                tx, auth.admin->user_id, auth.admin->email, auth.admin->admin_role,
                "DRIVER_2FA_POLICY_UPDATED", "platform_setting", "driver_2fa_policy",
                {{"driver_2fa_policy", next_pol}}, riderx::middleware::client_ip(req)
            );
            tx.commit();
            return riderx::middleware::json_res(200, {{"driver_2fa_policy", next_pol}});
        } catch (...) {
            return riderx::middleware::json_res(400, {{"error", "Failed to update driver 2FA policy."}});
        }
    });
}

} // namespace riderx::controllers
