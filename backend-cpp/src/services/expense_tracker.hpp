#pragma once

#include <algorithm>
#include <array>
#include <cstdint>
#include <iomanip>
#include <nlohmann/json.hpp>
#include <optional>
#include <pqxx/pqxx>
#include <sstream>
#include <string>

#include "wallet_service.hpp"

namespace riderx::services {

inline std::string month_short_label(int year, int month) {
    static constexpr std::array<const char*, 12> kMonths = {
        "Jan", "Feb", "Mar", "Apr", "May", "Jun",
        "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
    };
    int idx = std::clamp(month, 1, 12) - 1;
    return std::string(kMonths[idx]) + " " + std::to_string(year);
}

inline std::pair<int, int> prev_year_month(int year, int month) {
    if (month <= 1) return {year - 1, 12};
    return {year, month - 1};
}

/**
 * Authoritative Monthly Travel Expense Calculator:
 * - Queries ONLY settled payments (`status IN ('completed', 'refunded')`) and confirmed refunds (`status IN ('completed', 'SUCCESSFUL')`).
 * - Excludes pending, failed, and cancelled attempts.
 * - Uses consistent IST (`Asia/Kolkata`) month boundaries.
 * - Separates gross ride spending from refunds received to compute net expenditure.
 */
inline nlohmann::json compute_monthly_tracker(
    pqxx::work& tx,
    int user_id,
    int year,
    int month,
    std::optional<int> compare_year_opt = std::nullopt,
    std::optional<int> compare_month_opt = std::nullopt
) {
    year = std::clamp(year, 2020, 2099);
    month = std::clamp(month, 1, 12);

    auto calc_period_totals = [&](int y, int m) -> std::tuple<int64_t, int64_t, int> {
        auto p = tx.exec(
            "SELECT COUNT(*) AS ride_cnt, COALESCE(SUM(pay.amount_paise), 0) AS gross_paise "
            "FROM payments pay "
            "JOIN passengers pas ON pas.id = pay.passenger_id "
            "WHERE pas.user_id = $1 "
            "  AND pay.status IN ('completed', 'refunded') "
            "  AND EXTRACT(YEAR FROM COALESCE(pay.paid_at, pay.created_at) AT TIME ZONE 'Asia/Kolkata')::int = $2 "
            "  AND EXTRACT(MONTH FROM COALESCE(pay.paid_at, pay.created_at) AT TIME ZONE 'Asia/Kolkata')::int = $3",
            pqxx::params{user_id, y, m}
        );
        auto rf = tx.exec(
            "SELECT COALESCE(SUM(r.amount_paise), 0) AS refund_paise "
            "FROM refunds r "
            "JOIN wallets w ON w.id = r.wallet_id "
            "WHERE w.user_id = $1 "
            "  AND r.status IN ('completed', 'SUCCESSFUL') "
            "  AND EXTRACT(YEAR FROM COALESCE(r.completed_at, r.created_at) AT TIME ZONE 'Asia/Kolkata')::int = $2 "
            "  AND EXTRACT(MONTH FROM COALESCE(r.completed_at, r.created_at) AT TIME ZONE 'Asia/Kolkata')::int = $3",
            pqxx::params{user_id, y, m}
        );
        int64_t gross = p[0]["gross_paise"].as<int64_t>();
        int64_t refunds = rf[0]["refund_paise"].as<int64_t>();
        int rides = p[0]["ride_cnt"].as<int>();
        return {gross, refunds, rides};
    };

    auto [gross_p, refund_p, completed_rides] = calc_period_totals(year, month);
    int64_t net_p = std::max<int64_t>(0, gross_p - refund_p);
    int64_t avg_p = completed_rides > 0 ? (gross_p / completed_rides) : 0;

    auto [def_cy, def_cm] = prev_year_month(year, month);
    int cmp_y = compare_year_opt.value_or(def_cy);
    int cmp_m = compare_month_opt.value_or(def_cm);
    auto [cmp_gross, cmp_ref, cmp_rides] = calc_period_totals(cmp_y, cmp_m);
    int64_t cmp_net = std::max<int64_t>(0, cmp_gross - cmp_ref);
    int64_t delta_p = net_p - cmp_net;
    double delta_pct = (cmp_net > 0) ? (static_cast<double>(delta_p) * 100.0 / static_cast<double>(cmp_net)) : 0.0;

    // Weekly breakdown within selected month
    auto wk_rows = tx.exec(
        "SELECT LEAST(5, ((EXTRACT(DAY FROM COALESCE(pay.paid_at, pay.created_at) AT TIME ZONE 'Asia/Kolkata')::int - 1) / 7) + 1) AS wk, "
        "COUNT(*) AS rides, COALESCE(SUM(pay.amount_paise), 0) AS spent_paise "
        "FROM payments pay "
        "JOIN passengers pas ON pas.id = pay.passenger_id "
        "WHERE pas.user_id = $1 AND pay.status IN ('completed', 'refunded') "
        "  AND EXTRACT(YEAR FROM COALESCE(pay.paid_at, pay.created_at) AT TIME ZONE 'Asia/Kolkata')::int = $2 "
        "  AND EXTRACT(MONTH FROM COALESCE(pay.paid_at, pay.created_at) AT TIME ZONE 'Asia/Kolkata')::int = $3 "
        "GROUP BY wk ORDER BY wk ASC",
        pqxx::params{user_id, year, month}
    );
    nlohmann::json weekly = nlohmann::json::array();
    for (const auto& w : wk_rows) {
        int wk = w["wk"].as<int>();
        int64_t sp = w["spent_paise"].as<int64_t>();
        weekly.push_back({
            {"week", wk},
            {"label", "Week " + std::to_string(wk)},
            {"rides", w["rides"].as<int>()},
            {"spent_paise", sp},
            {"spent_inr", paise_to_inr(sp)}
        });
    }

    // Daily expenditure history for selected month
    auto day_rows = tx.exec(
        "SELECT TO_CHAR(COALESCE(pay.paid_at, pay.created_at) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS day_key, "
        "COUNT(*) AS rides, COALESCE(SUM(pay.amount_paise), 0) AS spent_paise "
        "FROM payments pay "
        "JOIN passengers pas ON pas.id = pay.passenger_id "
        "WHERE pas.user_id = $1 AND pay.status IN ('completed', 'refunded') "
        "  AND EXTRACT(YEAR FROM COALESCE(pay.paid_at, pay.created_at) AT TIME ZONE 'Asia/Kolkata')::int = $2 "
        "  AND EXTRACT(MONTH FROM COALESCE(pay.paid_at, pay.created_at) AT TIME ZONE 'Asia/Kolkata')::int = $3 "
        "GROUP BY day_key ORDER BY day_key ASC",
        pqxx::params{user_id, year, month}
    );
    nlohmann::json daily = nlohmann::json::array();
    for (const auto& d : day_rows) {
        int64_t sp = d["spent_paise"].as<int64_t>();
        daily.push_back({
            {"date", d["day_key"].as<std::string>()},
            {"rides", d["rides"].as<int>()},
            {"spent_paise", sp},
            {"spent_inr", paise_to_inr(sp)}
        });
    }

    // Payment method breakdown
    auto pm_rows = tx.exec(
        "SELECT pay.method, COUNT(*) AS rides, COALESCE(SUM(pay.amount_paise), 0) AS total_paise "
        "FROM payments pay "
        "JOIN passengers pas ON pas.id = pay.passenger_id "
        "WHERE pas.user_id = $1 AND pay.status IN ('completed', 'refunded') "
        "  AND EXTRACT(YEAR FROM COALESCE(pay.paid_at, pay.created_at) AT TIME ZONE 'Asia/Kolkata')::int = $2 "
        "  AND EXTRACT(MONTH FROM COALESCE(pay.paid_at, pay.created_at) AT TIME ZONE 'Asia/Kolkata')::int = $3 "
        "GROUP BY pay.method ORDER BY total_paise DESC",
        pqxx::params{user_id, year, month}
    );
    nlohmann::json methods = nlohmann::json::array();
    for (const auto& m : pm_rows) {
        int64_t tp = m["total_paise"].as<int64_t>();
        double share = gross_p > 0 ? (static_cast<double>(tp) * 100.0 / static_cast<double>(gross_p)) : 0.0;
        methods.push_back({
            {"method", m["method"].as<std::string>()},
            {"rides", m["rides"].as<int>()},
            {"total_paise", tp},
            {"total_inr", paise_to_inr(tp)},
            {"share_pct", std::round(share * 10.0) / 10.0}
        });
    }

    // Rolling 6-month trend ending at selected year/month
    nlohmann::json trends = nlohmann::json::array();
    int ty = year, tm = month;
    std::vector<std::pair<int, int>> months_vec;
    for (int i = 0; i < 6; ++i) {
        months_vec.push_back({ty, tm});
        std::tie(ty, tm) = prev_year_month(ty, tm);
    }
    std::reverse(months_vec.begin(), months_vec.end());
    for (const auto& [my, mm] : months_vec) {
        auto [mg, mr, mcnt] = calc_period_totals(my, mm);
        int64_t mn = std::max<int64_t>(0, mg - mr);
        trends.push_back({
            {"year", my},
            {"month", mm},
            {"label", month_short_label(my, mm)},
            {"rides", mcnt},
            {"gross_paise", mg},
            {"gross_inr", paise_to_inr(mg)},
            {"refunds_paise", mr},
            {"refunds_inr", paise_to_inr(mr)},
            {"net_paise", mn},
            {"net_inr", paise_to_inr(mn)}
        });
    }

    // Itemized transactions inside selected month
    auto tx_rows = tx.exec(
        "SELECT pay.id AS payment_id, b.id AS booking_id, b.booking_code, "
        "b.pickup_name || ' -> ' || b.drop_name AS corridor, pay.method, pay.status, "
        "pay.amount_paise, pay.transaction_ref, COALESCE(r.amount_paise, 0) AS refund_paise, "
        "COALESCE(pay.paid_at, pay.created_at) AS settled_at "
        "FROM payments pay "
        "JOIN passengers pas ON pas.id = pay.passenger_id "
        "JOIN bookings b ON b.id = pay.booking_id "
        "LEFT JOIN refunds r ON r.payment_id = pay.id AND r.status IN ('completed', 'SUCCESSFUL') "
        "WHERE pas.user_id = $1 AND pay.status IN ('completed', 'refunded') "
        "  AND EXTRACT(YEAR FROM COALESCE(pay.paid_at, pay.created_at) AT TIME ZONE 'Asia/Kolkata')::int = $2 "
        "  AND EXTRACT(MONTH FROM COALESCE(pay.paid_at, pay.created_at) AT TIME ZONE 'Asia/Kolkata')::int = $3 "
        "ORDER BY settled_at DESC LIMIT 200",
        pqxx::params{user_id, year, month}
    );
    nlohmann::json items = nlohmann::json::array();
    for (const auto& t : tx_rows) {
        int64_t ap = t["amount_paise"].as<int64_t>();
        int64_t rp = t["refund_paise"].as<int64_t>();
        items.push_back({
            {"payment_id", t["payment_id"].as<int>()},
            {"booking_id", t["booking_id"].as<int>()},
            {"booking_code", t["booking_code"].as<std::string>()},
            {"corridor", t["corridor"].as<std::string>()},
            {"method", t["method"].as<std::string>()},
            {"status", t["status"].as<std::string>()},
            {"amount_paise", ap},
            {"amount_inr", paise_to_inr(ap)},
            {"refund_paise", rp},
            {"refund_inr", paise_to_inr(rp)},
            {"transaction_ref", t["transaction_ref"].as<std::string>()},
            {"settled_at", t["settled_at"].as<std::string>()}
        });
    }

    return {
        {"period", {{"year", year}, {"month", month}, {"label", month_short_label(year, month)}, {"timezone", "Asia/Kolkata"}}},
        {"summary", {
            {"gross_ride_payments_paise", gross_p},
            {"gross_ride_payments_inr", paise_to_inr(gross_p)},
            {"refunds_received_paise", refund_p},
            {"refunds_received_inr", paise_to_inr(refund_p)},
            {"net_expenditure_paise", net_p},
            {"net_expenditure_inr", paise_to_inr(net_p)},
            {"completed_rides", completed_rides},
            {"average_per_ride_paise", avg_p},
            {"average_per_ride_inr", std::round(paise_to_inr(avg_p) * 100.0) / 100.0}
        }},
        {"comparison", {
            {"year", cmp_y},
            {"month", cmp_m},
            {"label", month_short_label(cmp_y, cmp_m)},
            {"rides", cmp_rides},
            {"net_expenditure_paise", cmp_net},
            {"net_expenditure_inr", paise_to_inr(cmp_net)},
            {"delta_paise", delta_p},
            {"delta_inr", paise_to_inr(delta_p)},
            {"delta_pct", std::round(delta_pct * 10.0) / 10.0}
        }},
        {"weekly_breakdown", weekly},
        {"daily_history", daily},
        {"payment_method_breakdown", methods},
        {"monthly_trends", trends},
        {"transactions", items}
    };
}

inline nlohmann::json compute_yearly_tracker(pqxx::work& tx, int user_id, int year) {
    year = std::clamp(year, 2020, 2099);
    nlohmann::json months = nlohmann::json::array();
    int64_t yr_gross = 0, yr_ref = 0;
    int yr_rides = 0;

    for (int m = 1; m <= 12; ++m) {
        auto p = tx.exec(
            "SELECT COUNT(*) AS ride_cnt, COALESCE(SUM(pay.amount_paise), 0) AS gross_paise "
            "FROM payments pay JOIN passengers pas ON pas.id = pay.passenger_id "
            "WHERE pas.user_id = $1 AND pay.status IN ('completed', 'refunded') "
            "  AND EXTRACT(YEAR FROM COALESCE(pay.paid_at, pay.created_at) AT TIME ZONE 'Asia/Kolkata')::int = $2 "
            "  AND EXTRACT(MONTH FROM COALESCE(pay.paid_at, pay.created_at) AT TIME ZONE 'Asia/Kolkata')::int = $3",
            pqxx::params{user_id, year, m}
        );
        auto rf = tx.exec(
            "SELECT COALESCE(SUM(r.amount_paise), 0) AS refund_paise "
            "FROM refunds r JOIN wallets w ON w.id = r.wallet_id "
            "WHERE w.user_id = $1 AND r.status IN ('completed', 'SUCCESSFUL') "
            "  AND EXTRACT(YEAR FROM COALESCE(r.completed_at, r.created_at) AT TIME ZONE 'Asia/Kolkata')::int = $2 "
            "  AND EXTRACT(MONTH FROM COALESCE(r.completed_at, r.created_at) AT TIME ZONE 'Asia/Kolkata')::int = $3",
            pqxx::params{user_id, year, m}
        );
        int64_t g = p[0]["gross_paise"].as<int64_t>();
        int64_t r = rf[0]["refund_paise"].as<int64_t>();
        int cnt = p[0]["ride_cnt"].as<int>();
        int64_t net = std::max<int64_t>(0, g - r);
        yr_gross += g;
        yr_ref += r;
        yr_rides += cnt;
        months.push_back({
            {"month", m},
            {"label", month_short_label(year, m)},
            {"rides", cnt},
            {"gross_paise", g},
            {"gross_inr", paise_to_inr(g)},
            {"refunds_paise", r},
            {"refunds_inr", paise_to_inr(r)},
            {"net_paise", net},
            {"net_inr", paise_to_inr(net)}
        });
    }

    int64_t yr_net = std::max<int64_t>(0, yr_gross - yr_ref);
    return {
        {"year", year},
        {"timezone", "Asia/Kolkata"},
        {"summary", {
            {"gross_ride_payments_paise", yr_gross},
            {"gross_ride_payments_inr", paise_to_inr(yr_gross)},
            {"refunds_received_paise", yr_ref},
            {"refunds_received_inr", paise_to_inr(yr_ref)},
            {"net_expenditure_paise", yr_net},
            {"net_expenditure_inr", paise_to_inr(yr_net)},
            {"completed_rides", yr_rides},
            {"average_per_ride_inr", yr_rides > 0 ? std::round(paise_to_inr(yr_gross / yr_rides) * 100.0) / 100.0 : 0.0}
        }},
        {"months", months}
    };
}

inline std::string csv_escape(const std::string& val) {
    std::string out = "\"";
    for (char c : val) {
        if (c == '"') out += "\"\"";
        else out.push_back(c);
    }
    out += "\"";
    return out;
}

inline std::string format_monthly_report_csv(const nlohmann::json& tracker) {
    std::ostringstream oss;
    const auto& period = tracker["period"];
    const auto& sum = tracker["summary"];
    oss << "Rider X Monthly Travel Expense Report\n";
    oss << "Period," << csv_escape(period["label"].get<std::string>()) << ",Timezone," << csv_escape(period["timezone"].get<std::string>()) << "\n";
    oss << "Gross Ride Payments (INR)," << std::fixed << std::setprecision(2) << sum["gross_ride_payments_inr"].get<double>() << "\n";
    oss << "Refunds Received (INR)," << std::fixed << std::setprecision(2) << sum["refunds_received_inr"].get<double>() << "\n";
    oss << "Net Travel Expenditure (INR)," << std::fixed << std::setprecision(2) << sum["net_expenditure_inr"].get<double>() << "\n";
    oss << "Completed Rides," << sum["completed_rides"].get<int>() << "\n";
    oss << "Average Ride Cost (INR)," << std::fixed << std::setprecision(2) << sum["average_per_ride_inr"].get<double>() << "\n\n";

    oss << "Payment Method Breakdown\n";
    oss << "Method,Rides,Total (INR),Share (%)\n";
    for (const auto& pm : tracker["payment_method_breakdown"]) {
        oss << csv_escape(pm["method"].get<std::string>()) << ","
            << pm["rides"].get<int>() << ","
            << std::fixed << std::setprecision(2) << pm["total_inr"].get<double>() << ","
            << std::fixed << std::setprecision(1) << pm["share_pct"].get<double>() << "\n";
    }

    oss << "\nTransactions\n";
    oss << "Booking Code,Corridor,Payment Method,Amount (INR),Refund (INR),Status,Transaction Ref,Timestamp\n";
    for (const auto& t : tracker["transactions"]) {
        oss << csv_escape(t["booking_code"].get<std::string>()) << ","
            << csv_escape(t["corridor"].get<std::string>()) << ","
            << csv_escape(t["method"].get<std::string>()) << ","
            << std::fixed << std::setprecision(2) << t["amount_inr"].get<double>() << ","
            << std::fixed << std::setprecision(2) << t["refund_inr"].get<double>() << ","
            << csv_escape(t["status"].get<std::string>()) << ","
            << csv_escape(t["transaction_ref"].get<std::string>()) << ","
            << csv_escape(t["settled_at"].get<std::string>()) << "\n";
    }
    return oss.str();
}

} // namespace riderx::services
