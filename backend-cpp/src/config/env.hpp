#pragma once

#include <cstdlib>
#include <stdexcept>
#include <string>
#include <vector>

namespace riderx::config {

inline std::string get_env(const char* name, const std::string& fallback = "") {
    const char* val = std::getenv(name);
    return (val && *val) ? std::string(val) : fallback;
}

struct AppConfig {
    std::string env;
    int port;
    std::string pg_dsn;
    std::string jwt_secret;
    std::string ai_service_url;
    std::string allowed_origins;
    std::string payment_webhook_secret;
    std::string demo_admin_password;
    std::string demo_driver_password;
    bool seed_demo_fleet;
    bool expose_dev_reset_code;
    int db_pool_size;

    static AppConfig load() {
        AppConfig cfg;
        cfg.env = get_env("RIDERX_ENV", "development");
        cfg.port = std::atoi(get_env("RIDERX_PORT", "8085").c_str());
        if (cfg.port <= 0) cfg.port = 8085;

        const bool is_prod = (cfg.env == "production");

        cfg.pg_dsn = get_env("RIDERX_PG_DSN", is_prod ? "" : "host=127.0.0.1 port=5432 dbname=riderx_hunt user=postgres connect_timeout=5");
        cfg.jwt_secret = get_env("RIDERX_JWT_SECRET", is_prod ? "" : "dev_only_ephemeral_secret_replace_in_prod_32chars");
        cfg.ai_service_url = get_env("RIDERX_AI_URL", "http://127.0.0.1:8011");
        cfg.allowed_origins = get_env("RIDERX_ALLOWED_ORIGINS", "http://127.0.0.1:5175,http://localhost:5175,https://riderx-smart-mobility.netlify.app");
        cfg.payment_webhook_secret = get_env("RIDERX_PAYMENT_WEBHOOK_SECRET", "");
        cfg.demo_admin_password = get_env("RIDERX_DEMO_ADMIN_PASS", is_prod ? "" : "admin123");
        cfg.demo_driver_password = get_env("RIDERX_DEMO_DRIVER_PASS", is_prod ? "" : "driver123");
        cfg.seed_demo_fleet = get_env("RIDERX_SEED_DEMO_FLEET", is_prod ? "false" : "true") == "true";
        cfg.expose_dev_reset_code = get_env("RIDERX_EXPOSE_DEV_CODES", is_prod ? "false" : "true") == "true";
        cfg.db_pool_size = std::max(2, std::atoi(get_env("RIDERX_DB_POOL_SIZE", "8").c_str()));

        if (is_prod) {
            if (cfg.pg_dsn.empty()) {
                throw std::runtime_error("FATAL: RIDERX_PG_DSN must be set in production mode");
            }
            if (cfg.jwt_secret.size() < 32) {
                throw std::runtime_error("FATAL: RIDERX_JWT_SECRET must be >= 32 characters in production mode");
            }
        }
        return cfg;
    }

    std::vector<std::string> cors_origins_list() const {
        std::vector<std::string> out;
        size_t start = 0;
        while (start < allowed_origins.size()) {
            auto comma = allowed_origins.find(',', start);
            if (comma == std::string::npos) comma = allowed_origins.size();
            auto item = allowed_origins.substr(start, comma - start);
            auto a = item.find_first_not_of(" \t");
            auto b = item.find_last_not_of(" \t");
            if (a != std::string::npos) out.push_back(item.substr(a, b - a + 1));
            start = comma + 1;
        }
        return out;
    }
};

} // namespace riderx::config
