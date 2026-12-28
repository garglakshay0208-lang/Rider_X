#include <crow.h>
#include <cstdlib>
#include <iostream>

#include "config/env.hpp"
#include "controllers/admin_security_ctrl.hpp"
#include "controllers/auth_ctrl.hpp"
#include "controllers/booking_ctrl.hpp"
#include "controllers/portal_ctrl.hpp"
#include "controllers/wallet_ctrl.hpp"
#include "controllers/ws_tracking_ctrl.hpp"
#include "db/pool.hpp"
#include "middleware/http_middleware.hpp"
#include "repositories/seed_repo.hpp"
#include "utils/logger.hpp"

int main() {
    auto config = riderx::config::AppConfig::load();
    riderx::db::ConnectionPool pool(config.pg_dsn, config.db_pool_size);

    riderx::middleware::AppContext ctx{config, &pool, {}};
    riderx::controllers::TrackingHub hub;

    try {
        riderx::repositories::seed_demo_operations_if_empty(pool, config);
    } catch (const std::exception& ex) {
        riderx::logger::warn("startup_seed_skipped", {{"reason", ex.what()}});
    }

    crow::App<riderx::middleware::CORSMiddleware> app;
    app.get_middleware<riderx::middleware::CORSMiddleware>().allowed_origins = config.cors_origins_list();

    riderx::controllers::register_ws_tracking_routes(app, ctx, hub);
    riderx::controllers::register_auth_routes(app, ctx);
    riderx::controllers::register_admin_security_routes(app, ctx);
    riderx::controllers::register_booking_routes(app, ctx, hub);
    riderx::controllers::register_wallet_routes(app, ctx);
    riderx::controllers::register_portal_routes(app, ctx, hub);

    riderx::logger::info("server_starting", nlohmann::json{
        {"port", config.port},
        {"env", config.env},
        {"ai_service_url", config.ai_service_url}
    });

    app.port(static_cast<std::uint16_t>(config.port)).multithreaded().run();
    return 0;
}
