#pragma once

#include <cstdlib>
#include <pqxx/pqxx>
#include <string>

namespace riderx::db {

inline std::string connection_string() {
    const char* env = std::getenv("RIDERX_PG_DSN");
    if (env && *env) return std::string(env);
    return "host=127.0.0.1 port=5432 dbname=riderx_hunt user=postgres connect_timeout=5";
}

inline pqxx::connection connect() {
    return pqxx::connection(connection_string());
}

} // namespace riderx::db
