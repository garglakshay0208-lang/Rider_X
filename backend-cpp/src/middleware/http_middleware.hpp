#pragma once

#include <crow.h>
#include <nlohmann/json.hpp>
#include <optional>
#include <string>
#include <vector>

#include "../config/env.hpp"
#include "../db/pool.hpp"
#include "../security/crypto.hpp"
#include "../security/rate_limiter.hpp"

namespace riderx::middleware {

inline crow::response json_res(int code, const nlohmann::json& body) {
    crow::response res(code, body.dump());
    res.add_header("Content-Type", "application/json; charset=utf-8");
    res.add_header("X-Content-Type-Options", "nosniff");
    res.add_header("X-Frame-Options", "DENY");
    res.add_header("Cache-Control", "no-store");
    return res;
}

struct CORSMiddleware {
    struct context {};
    std::vector<std::string> allowed_origins;

    bool is_allowed_origin(const std::string& origin) const {
        if (origin.empty()) return false;
        for (const auto& item : allowed_origins) {
            if (item == "*" || item == origin) return true;
        }
        return false;
    }

    void before_handle(crow::request& req, crow::response& res, context&) {
        std::string origin = req.get_header_value("Origin");
        if (is_allowed_origin(origin)) {
            res.add_header("Access-Control-Allow-Origin", origin);
            res.add_header("Vary", "Origin");
        } else if (!allowed_origins.empty() && allowed_origins[0] == "*") {
            res.add_header("Access-Control-Allow-Origin", "*");
        }
        res.add_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
        res.add_header("Access-Control-Allow-Headers", "Content-Type, Authorization, Idempotency-Key");
        if (req.method == crow::HTTPMethod::Options) {
            res.code = 204;
            res.end();
        }
    }

    void after_handle(crow::request& req, crow::response& res, context&) {
        std::string origin = req.get_header_value("Origin");
        if (is_allowed_origin(origin)) {
            res.add_header("Access-Control-Allow-Origin", origin);
            res.add_header("Vary", "Origin");
        }
        res.add_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
        res.add_header("Access-Control-Allow-Headers", "Content-Type, Authorization, Idempotency-Key");
        res.add_header("X-Content-Type-Options", "nosniff");
        res.add_header("X-Frame-Options", "DENY");
    }
};

struct AppContext {
    riderx::config::AppConfig config;
    riderx::db::ConnectionPool* pool = nullptr;
    riderx::security::RateLimiter rate_limiter;
};

inline std::optional<riderx::security::TokenClaims> extract_auth(
    const crow::request& req,
    const std::string& jwt_secret
) {
    std::string auth_hdr = req.get_header_value("Authorization");
    if (auth_hdr.rfind("Bearer ", 0) != 0) return std::nullopt;
    return riderx::security::verify_jwt(jwt_secret, auth_hdr.substr(7));
}

// Stateful authentication verification: enforces user is_active and token_version revocation
inline std::optional<riderx::security::TokenClaims> extract_auth(
    AppContext& ctx,
    const crow::request& req
) {
    auto claims = extract_auth(req, ctx.config.jwt_secret);
    if (!claims || !ctx.pool) return std::nullopt;
    try {
        auto lease = ctx.pool->acquire();
        pqxx::work tx(lease.get());
        auto res = tx.exec(
            "SELECT is_active, token_version FROM users WHERE id = $1",
            pqxx::params{claims->user_id}
        );
        if (res.empty() || !res[0]["is_active"].as<bool>()) {
            tx.commit();
            return std::nullopt;
        }
        int db_tv = res[0]["token_version"].as<int>();
        if (claims->token_version < db_tv) {
            tx.commit();
            return std::nullopt;
        }
        if (claims->role == "admin") {
            auto adm = tx.exec(
                "SELECT is_suspended, token_version FROM admin_accounts WHERE user_id = $1",
                pqxx::params{claims->user_id}
            );
            if (adm.empty() || adm[0]["is_suspended"].as<bool>() ||
                !claims->mfa_verified || claims->token_version < adm[0]["token_version"].as<int>()) {
                tx.commit();
                return std::nullopt;
            }
        }
        tx.commit();
        return claims;
    } catch (...) {
        return std::nullopt;
    }
}

inline std::string client_ip(const crow::request& req) {
    std::string fwd = req.get_header_value("X-Forwarded-For");
    if (!fwd.empty()) {
        auto comma = fwd.find(',');
        return comma == std::string::npos ? fwd : fwd.substr(0, comma);
    }
    return req.remote_ip_address.empty() ? "unknown" : req.remote_ip_address;
}

} // namespace riderx::middleware
