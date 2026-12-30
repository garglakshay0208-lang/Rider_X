#pragma once

#include <crow.h>
#include <nlohmann/json.hpp>
#include <optional>
#include <pqxx/pqxx>
#include <string>
#include <vector>

#include "../security/totp.hpp"
#include "../utils/logger.hpp"
#include "http_middleware.hpp"

namespace riderx::middleware {

struct AdminAuthContext {
    int user_id = 0;
    std::string email;
    std::string full_name;
    std::string admin_role;
    std::vector<std::string> permissions;
    bool mfa_verified = false;
    int64_t last_mfa_epoch = 0;
};

struct AdminAuthOutcome {
    bool ok = false;
    int http_status = 403;
    std::string error;
    std::string code;
    std::optional<AdminAuthContext> admin;
};

inline void record_admin_audit(
    pqxx::work& tx,
    std::optional<int> actor_user_id,
    const std::string& actor_email,
    const std::string& actor_admin_role,
    const std::string& action,
    const std::string& target_type = "",
    const std::string& target_id = "",
    const nlohmann::json& details = nlohmann::json::object(),
    const std::string& ip_address = ""
) {
    if (actor_user_id.has_value()) {
        tx.exec(
            "INSERT INTO admin_audit_logs "
            "(actor_user_id, actor_email, actor_admin_role, action, target_type, target_id, details_json, ip_address) "
            "VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)",
            pqxx::params{
                *actor_user_id, actor_email, actor_admin_role, action,
                target_type, target_id, details.dump(), ip_address
            }
        );
    } else {
        tx.exec(
            "INSERT INTO admin_audit_logs "
            "(actor_user_id, actor_email, actor_admin_role, action, target_type, target_id, details_json, ip_address) "
            "VALUES (NULL, $1, $2, $3, $4, $5, $6::jsonb, $7)",
            pqxx::params{
                actor_email, actor_admin_role, action,
                target_type, target_id, details.dump(), ip_address
            }
        );
    }
}

inline bool is_valid_subordinate_admin_role(const std::string& role) {
    return role == "OPERATIONS_ADMIN" || role == "SUPPORT_ADMIN" || role == "FINANCE_ADMIN";
}

inline bool is_valid_any_admin_role(const std::string& role) {
    return role == "SUPER_ADMIN" || is_valid_subordinate_admin_role(role);
}

inline AdminAuthOutcome authorize_admin(
    AppContext& ctx,
    const crow::request& req,
    const std::string& required_permission = "",
    int64_t require_recent_auth_sec = 0
) {
    auto claims = extract_auth(req, ctx.config.jwt_secret);
    if (!claims) {
        return {false, 401, "Authentication token missing or invalid.", "UNAUTHORIZED", std::nullopt};
    }
    if (claims->role != "admin") {
        return {false, 403, "Administrator access required.", "FORBIDDEN_NON_ADMIN", std::nullopt};
    }
    if (!claims->mfa_verified) {
        return {false, 403, "MFA verification required for admin operations.", "MFA_REQUIRED", std::nullopt};
    }

    try {
        auto lease = ctx.pool->acquire();
        pqxx::work tx(lease.get());

        auto ares = tx.exec(
            "SELECT u.email, u.full_name, u.is_active, u.token_version AS user_token_version, "
            "aa.admin_role, aa.is_suspended, aa.token_version, "
            "COALESCE(EXTRACT(EPOCH FROM aa.last_mfa_at)::bigint, 0) AS last_mfa_epoch, "
            "COALESCE(am.is_verified, FALSE) AS mfa_enrolled "
            "FROM users u "
            "JOIN admin_accounts aa ON aa.user_id = u.id "
            "LEFT JOIN admin_mfa am ON am.user_id = u.id "
            "WHERE u.id = $1",
            pqxx::params{claims->user_id}
        );
        if (ares.empty()) {
            tx.commit();
            return {false, 403, "Admin provisioning record not found.", "ADMIN_NOT_PROVISIONED", std::nullopt};
        }

        const auto& r = ares[0];
        if (!r["is_active"].as<bool>() || r["is_suspended"].as<bool>()) {
            tx.commit();
            return {false, 403, "Administrator account is suspended.", "ADMIN_SUSPENDED", std::nullopt};
        }
        int effective_tv = std::max(r["token_version"].as<int>(), r["user_token_version"].as<int>());
        if (claims->token_version < effective_tv) {
            tx.commit();
            return {false, 401, "Administrator session has been revoked. Please sign in again.", "SESSION_REVOKED", std::nullopt};
        }
        if (!r["mfa_enrolled"].as<bool>()) {
            tx.commit();
            return {false, 403, "TOTP MFA enrollment is mandatory before accessing admin APIs.", "MFA_SETUP_REQUIRED", std::nullopt};
        }

        int64_t last_mfa = r["last_mfa_epoch"].as<int64_t>();
        if (require_recent_auth_sec > 0) {
            int64_t now = riderx::security::current_unix_seconds();
            if (last_mfa <= 0 || (now - last_mfa) > require_recent_auth_sec) {
                tx.commit();
                return {false, 403, "Recent MFA verification required for sensitive action.", "RECENT_AUTH_REQUIRED", std::nullopt};
            }
        }

        std::string admin_role = r["admin_role"].as<std::string>();
        auto perms = tx.exec(
            "SELECT permission_key FROM admin_role_permissions WHERE admin_role = $1 ORDER BY permission_key ASC",
            pqxx::params{admin_role}
        );
        std::vector<std::string> perm_list;
        bool has_required = required_permission.empty();
        for (const auto& p : perms) {
            std::string key = p["permission_key"].as<std::string>();
            if (key == required_permission) has_required = true;
            perm_list.push_back(std::move(key));
        }
        tx.commit();

        if (!has_required) {
            return {false, 403, "Missing required permission: " + required_permission, "INSUFFICIENT_PERMISSION", std::nullopt};
        }

        AdminAuthContext out;
        out.user_id = claims->user_id;
        out.email = r["email"].as<std::string>();
        out.full_name = r["full_name"].as<std::string>();
        out.admin_role = admin_role;
        out.permissions = std::move(perm_list);
        out.mfa_verified = true;
        out.last_mfa_epoch = last_mfa;
        return {true, 200, "", "", out};
    } catch (const std::exception& ex) {
        riderx::logger::error("authorize_admin_error", {{"msg", ex.what()}});
        return {false, 500, "Admin authorization check failed.", "AUTH_CHECK_ERROR", std::nullopt};
    }
}

} // namespace riderx::middleware
