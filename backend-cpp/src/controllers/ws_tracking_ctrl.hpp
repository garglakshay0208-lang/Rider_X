#pragma once

#include <crow.h>
#include <mutex>
#include <nlohmann/json.hpp>
#include <pqxx/pqxx>
#include <string>
#include <unordered_map>
#include <unordered_set>

#include "../middleware/http_middleware.hpp"
#include "../utils/logger.hpp"
#include "../validators/validators.hpp"

namespace riderx::controllers {

class TrackingHub {
public:
    struct ClientMeta {
        int user_id = 0;
        std::string role;
        int booking_id = 0;
    };

    void add_client(crow::websocket::connection& conn, ClientMeta meta) {
        std::lock_guard<std::mutex> lock(mu_);
        clients_[&conn] = std::move(meta);
    }

    void remove_client(crow::websocket::connection& conn) {
        std::lock_guard<std::mutex> lock(mu_);
        clients_.erase(&conn);
    }

    void update_subscription(crow::websocket::connection& conn, int booking_id) {
        std::lock_guard<std::mutex> lock(mu_);
        auto it = clients_.find(&conn);
        if (it != clients_.end()) {
            it->second.booking_id = booking_id;
        }
    }

    std::optional<ClientMeta> get_client(crow::websocket::connection& conn) {
        std::lock_guard<std::mutex> lock(mu_);
        auto it = clients_.find(&conn);
        if (it == clients_.end()) return std::nullopt;
        return it->second;
    }

    void broadcast_booking_update(int booking_id, const nlohmann::json& payload) {
        std::string serialized = payload.dump();
        std::lock_guard<std::mutex> lock(mu_);
        for (auto& [conn, meta] : clients_) {
            if (meta.booking_id == booking_id || meta.role == "admin") {
                conn->send_text(serialized);
            }
        }
    }

private:
    std::mutex mu_;
    std::unordered_map<crow::websocket::connection*, ClientMeta> clients_;
};

inline void register_ws_tracking_routes(
    crow::App<riderx::middleware::CORSMiddleware>& app,
    riderx::middleware::AppContext& ctx,
    TrackingHub& hub
) {
    CROW_WEBSOCKET_ROUTE(app, "/ws/tracking")
        .onaccept([&](const crow::request& req, void**) {
            std::string token;
            std::string auth_hdr = req.get_header_value("Authorization");
            if (auth_hdr.rfind("Bearer ", 0) == 0) {
                token = auth_hdr.substr(7);
            } else if (const char* q = req.url_params.get("token")) {
                token = q;
            }
            auto claims = riderx::security::verify_jwt(ctx.config.jwt_secret, token);
            return claims.has_value();
        })
        .onopen([&](crow::websocket::connection& conn) {
            // Initial role/subscription set cleanly via first authenticate JSON frame
            hub.add_client(conn, TrackingHub::ClientMeta{0, "", 0});
            conn.send_text(nlohmann::json({{"type", "connected"}, {"message", "Authenticate with token frame"}}).dump());
        })
        .onclose([&](crow::websocket::connection& conn, const std::string&, uint16_t) {
            hub.remove_client(conn);
        })
        .onmessage([&](crow::websocket::connection& conn, const std::string& data, bool is_binary) {
            if (is_binary) return;
            try {
                auto msg = nlohmann::json::parse(data);
                std::string type = msg.value("type", "");

                if (type == "auth") {
                    std::string tok = msg.value("token", "");
                    auto claims = riderx::security::verify_jwt(ctx.config.jwt_secret, tok);
                    if (!claims) {
                        conn.send_text(nlohmann::json({{"type", "error"}, {"error", "Invalid token"}}).dump());
                        conn.close("Unauthorized");
                        return;
                    }
                    int bid = msg.value("booking_id", 0);
                    hub.add_client(conn, TrackingHub::ClientMeta{claims->user_id, claims->role, bid});
                    conn.send_text(nlohmann::json({{"type", "authenticated"}, {"user_id", claims->user_id}, {"role", claims->role}, {"booking_id", bid}}).dump());
                    return;
                }

                auto meta = hub.get_client(conn);
                if (!meta || meta->user_id == 0) {
                    conn.send_text(nlohmann::json({{"type", "error"}, {"error", "Authenticate first"}}).dump());
                    return;
                }

                if (type == "subscribe") {
                    hub.update_subscription(conn, msg.value("booking_id", 0));
                    return;
                }

                if (type == "driver_location") {
                    if (meta->role != "driver") {
                        conn.send_text(nlohmann::json({{"type", "error"}, {"error", "Only drivers can broadcast location"}}).dump());
                        return;
                    }
                    double lat = msg.at("lat").get<double>();
                    double lng = msg.at("lng").get<double>();
                    double speed = std::max(0.0, msg.value("speed_kmph", 0.0));
                    int booking_id = msg.value("booking_id", 0);
                    std::string source = msg.value("source", "websocket");
                    if (source != "gps" && source != "websocket" && source != "seed_demo") {
                        source = "websocket";
                    }
                    if (!riderx::validators::is_valid_coordinates(lat, lng)) {
                        conn.send_text(nlohmann::json({{"type", "error"}, {"error", "Invalid coordinates"}}).dump());
                        return;
                    }

                    auto lease = ctx.pool->acquire();
                    pqxx::work tx(lease.get());
                    auto dres = tx.exec("SELECT id FROM drivers WHERE user_id = $1", pqxx::params{meta->user_id});
                    if (!dres.empty()) {
                        int drv_id = dres[0]["id"].as<int>();
                        tx.exec(
                            "INSERT INTO driver_locations (driver_id, lat, lng, speed_kmph, source) VALUES ($1, $2, $3, $4, $5)",
                            pqxx::params{drv_id, lat, lng, speed, source}
                        );
                    }
                    tx.commit();

                    if (booking_id > 0) {
                        hub.broadcast_booking_update(booking_id, {
                            {"type", "location_update"},
                            {"booking_id", booking_id},
                            {"lat", lat},
                            {"lng", lng},
                            {"speed_kmph", speed},
                            {"source", source}
                        });
                    }
                }
            } catch (...) {
                conn.send_text(nlohmann::json({{"type", "error"}, {"error", "Malformed WebSocket message"}}).dump());
            }
        });
}

} // namespace riderx::controllers
