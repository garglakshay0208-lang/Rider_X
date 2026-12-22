#pragma once

#include <pqxx/pqxx>
#include <string>
#include <vector>

#include "../config/env.hpp"
#include "../db/pool.hpp"
#include "../security/crypto.hpp"
#include "../utils/logger.hpp"

namespace riderx::repositories {

inline void seed_demo_operations_if_empty(riderx::db::ConnectionPool& pool, const riderx::config::AppConfig& cfg) {
    if (!cfg.seed_demo_fleet) return;
    if (cfg.demo_admin_password.empty() || cfg.demo_driver_password.empty()) return;

    try {
        auto lease = pool.acquire();
        pqxx::work tx(lease.get());

        auto cnt = tx.exec("SELECT COUNT(*) AS c FROM users WHERE role IN ('admin', 'driver')");
        if (cnt[0]["c"].as<int>() > 0) {
            tx.commit();
            return;
        }

        // Seed vehicles & locations baseline cleanly if missing
        struct VehSeed {
            const char* slug; const char* name; const char* group; int cap;
            double base; double km; double min; bool ac; const char* lug; const char* fuel; const char* desc;
        };
        const std::vector<VehSeed> vehs = {
            {"bike", "Moto Bike", "two_wheeler", 1, 20.0, 7.5, 1.0, false, "1 Backpack", "Petrol / EV", "Agile two-wheeler for beating urban traffic."},
            {"rickshaw", "Cycle / Smart Rickshaw", "three_wheeler", 2, 18.0, 8.5, 1.1, false, "2 Small Bags", "Pedal EV", "Eco neighborhood connector for short metro hops."},
            {"e-rickshaw", "E-Rickshaw", "three_wheeler", 4, 22.0, 9.0, 1.2, false, "2 Medium Bags", "Electric", "Quiet 4-seat electric commuter rickshaw."},
            {"auto", "Auto Rickshaw", "three_wheeler", 3, 30.0, 11.5, 1.4, false, "2 Cabin Trolleys", "CNG", "Metered CNG three-wheeler for city errands."},
            {"car-4", "Compact Hatch (4 Seater)", "car", 4, 50.0, 14.5, 2.0, true, "2 Suitcases", "CNG / Petrol", "AC compact hatchback for daily commutes."},
            {"car-5", "Executive Sedan (5 Seater)", "car", 5, 70.0, 17.5, 2.3, true, "3 Large Suitcases", "Petrol / Hybrid", "Quiet cabin sedan ideal for airport runs."},
            {"car-6", "Comfort MPV (6 Seater)", "car", 6, 95.0, 21.0, 2.6, true, "4 Large Suitcases", "Diesel / Hybrid", "Captain-seat family MPV for group rides."},
            {"car-7", "Prime SUV (7 Seater)", "car", 7, 115.0, 24.0, 2.9, true, "5 Suitcases + Rack", "Diesel / EV", "High-clearance 7-seater SUV for team travel."},
            {"car-8", "Maxi Van (8 Seater)", "car", 8, 140.0, 27.5, 3.2, true, "7 Large Suitcases", "Diesel", "Full-size 8-passenger group shuttle van."}
        };

        for (size_t i = 0; i < vehs.size(); ++i) {
            const auto& v = vehs[i];
            tx.exec(
                "INSERT INTO vehicles (slug, name, category_group, seating_capacity, base_fare, per_km_rate, per_min_rate, ac_available, luggage_capacity, fuel_type, description, sort_order) "
                "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (slug) DO NOTHING",
                pqxx::params{v.slug, v.name, v.group, v.cap, v.base, v.km, v.min, v.ac, v.lug, v.fuel, v.desc, static_cast<int>(i + 1)}
            );
        }

        // Seed 1 Ops Admin (Argon2id hashed at runtime)
        std::string admin_hash = riderx::security::hash_password(cfg.demo_admin_password);
        auto adm = tx.exec(
            "INSERT INTO users (full_name, email, phone, password_hash, role, avatar_color) "
            "VALUES ('Rider X Operations Admin', 'admin@riderx.ai', '9999000001', $1, 'admin', '#10B981') "
            "ON CONFLICT (email) DO NOTHING RETURNING id",
            pqxx::params{admin_hash}
        );
        if (!adm.empty()) {
            tx.exec("INSERT INTO wallets (user_id, balance) VALUES ($1, 0.00) ON CONFLICT (user_id) DO NOTHING", pqxx::params{adm[0]["id"].as<int>()});
        }

        // Seed 10 synthetic NCR fleet drivers (zero customer accounts created!)
        std::string drv_hash = riderx::security::hash_password(cfg.demo_driver_password);
        struct DrvSeed {
            const char* name; const char* email; const char* phone; const char* slug;
            const char* model; const char* plate; const char* color; const char* lic;
            double rating; int trips; double lat; double lng;
        };
        const std::vector<DrvSeed> drvs = {
            {"Vikram Singh", "vikram@riderx.ai", "9811001001", "bike", "Ather 450X Pro", "DL-3S-EV-4102", "Pearl & Cyan", "DL-032018004112", 4.92, 612, 28.6340, 77.2140},
            {"Arjun Kumar", "arjun@riderx.ai", "9811001002", "rickshaw", "Smart Cycle E-Assist", "DL-1R-PK-1029", "Mint Green", "DL-012020009114", 4.81, 340, 28.6260, 77.2210},
            {"Rohan Das", "rohan@riderx.ai", "9811001003", "e-rickshaw", "Mahindra Treo Zor", "DL-1E-RK-8834", "Sky Blue", "DL-022019005531", 4.86, 425, 28.6180, 77.2280},
            {"Karthik Verma", "karthik@riderx.ai", "9811001004", "auto", "Bajaj RE CNG BS6", "DL-1R-CN-3910", "Emerald & Gold", "DL-042017003219", 4.89, 890, 28.6280, 77.2050},
            {"Deepak Sharma", "deepak@riderx.ai", "9811001005", "car-4", "Maruti Swift CNG", "DL-1C-AB-2209", "Pearl White", "DL-052016001189", 4.94, 745, 28.6220, 77.1950},
            {"Suresh Nair", "suresh@riderx.ai", "9811001006", "car-5", "Honda City e:HEV", "DL-8C-ZX-7741", "Champagne Silver", "DL-082015007822", 4.97, 1120, 28.6090, 77.1820},
            {"Manish Yadav", "manish@riderx.ai", "9811001007", "car-5", "Hyundai Aura SX", "HR-26-DK-9903", "Arctic Silver", "HR-262018004410", 4.88, 530, 28.5620, 77.1310},
            {"Imran Khan", "imran@riderx.ai", "9811001008", "car-6", "Maruti Ertiga Hybrid", "DL-3C-MP-5512", "Sapphire Blue", "DL-032017006290", 4.91, 495, 28.5750, 77.2040},
            {"Nisha Kapoor", "nisha@riderx.ai", "9811001009", "car-7", "Toyota Innova Hycross", "DL-10-SUV-6190", "Champagne Gold", "DL-102016002845", 4.98, 680, 28.5480, 77.1680},
            {"Rajesh Mehta", "rajesh@riderx.ai", "9811001010", "car-8", "Force Urbania 8S", "DL-1V-MX-3044", "Arctic & Teal", "DL-092014009311", 4.93, 315, 28.5910, 77.1450}
        };

        for (const auto& d : drvs) {
            auto ures = tx.exec(
                "INSERT INTO users (full_name, email, phone, password_hash, role, avatar_color) "
                "VALUES ($1,$2,$3,$4,'driver','#059669') ON CONFLICT (email) DO NOTHING RETURNING id",
                pqxx::params{d.name, d.email, d.phone, drv_hash}
            );
            if (ures.empty()) continue;
            int uid = ures[0]["id"].as<int>();
            tx.exec("INSERT INTO wallets (user_id, balance) VALUES ($1, $2) ON CONFLICT (user_id) DO NOTHING", pqxx::params{uid, d.trips * 185.0});

            auto vres = tx.exec("SELECT id FROM vehicles WHERE slug = $1", pqxx::params{d.slug});
            if (vres.empty()) continue;
            int vid = vres[0]["id"].as<int>();

            auto dres = tx.exec(
                "INSERT INTO drivers (user_id, vehicle_id, vehicle_model, vehicle_number, vehicle_color, license_number, verification_status, is_available, rating_avg, total_trips, total_earnings) "
                "VALUES ($1,$2,$3,$4,$5,$6,'verified',TRUE,$7,$8,$9) ON CONFLICT (user_id) DO NOTHING RETURNING id",
                pqxx::params{uid, vid, d.model, d.plate, d.color, d.lic, d.rating, d.trips, d.trips * 185.0}
            );
            if (!dres.empty()) {
                int did = dres[0]["id"].as<int>();
                tx.exec(
                    "INSERT INTO driver_documents (driver_id, doc_type, doc_number, status) "
                    "VALUES ($1, 'driving_license', $2, 'approved'), ($1, 'rc_book', $3, 'approved')",
                    pqxx::params{did, d.lic, d.plate}
                );
                tx.exec(
                    "INSERT INTO driver_locations (driver_id, lat, lng, speed_kmph, source) VALUES ($1, $2, $3, 0.0, 'seed_demo')",
                    pqxx::params{did, d.lat, d.lng}
                );
            }
        }

        tx.commit();
        riderx::logger::info("seed_demo_operations_complete", {{"drivers_seeded", drvs.size()}});
    } catch (const std::exception& e) {
        riderx::logger::warn("seed_demo_skipped_or_failed", {{"reason", e.what()}});
    }
}

} // namespace riderx::repositories
