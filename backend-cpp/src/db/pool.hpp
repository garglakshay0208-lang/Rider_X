#pragma once

#include <condition_variable>
#include <memory>
#include <mutex>
#include <pqxx/pqxx>
#include <queue>
#include <string>

namespace riderx::db {

class ConnectionPool {
public:
    ConnectionPool(std::string dsn, size_t max_size = 8)
        : dsn_(std::move(dsn)), max_size_(max_size) {}

    class Lease {
    public:
        Lease(ConnectionPool& pool, std::unique_ptr<pqxx::connection> conn)
            : pool_(&pool), conn_(std::move(conn)) {}
        ~Lease() {
            if (pool_ && conn_) {
                pool_->release(std::move(conn_));
            }
        }
        Lease(const Lease&) = delete;
        Lease& operator=(const Lease&) = delete;
        Lease(Lease&& other) noexcept : pool_(other.pool_), conn_(std::move(other.conn_)) {
            other.pool_ = nullptr;
        }
        pqxx::connection& get() { return *conn_; }

    private:
        ConnectionPool* pool_;
        std::unique_ptr<pqxx::connection> conn_;
    };

    Lease acquire() {
        std::unique_ptr<pqxx::connection> conn;
        {
            std::unique_lock<std::mutex> lock(mu_);
            while (idle_.empty() && active_ >= max_size_) {
                cv_.wait(lock);
            }
            if (!idle_.empty()) {
                conn = std::move(idle_.front());
                idle_.pop();
            } else {
                ++active_;
            }
        }

        if (!conn || !conn->is_open()) {
            try {
                conn = std::make_unique<pqxx::connection>(dsn_);
            } catch (...) {
                std::lock_guard<std::mutex> lock(mu_);
                if (active_ > 0) --active_;
                cv_.notify_one();
                throw;
            }
        }
        return Lease(*this, std::move(conn));
    }

    bool ping() {
        try {
            auto lease = acquire();
            pqxx::work tx(lease.get());
            tx.exec("SELECT 1");
            tx.commit();
            return true;
        } catch (...) {
            return false;
        }
    }

private:
    void release(std::unique_ptr<pqxx::connection> conn) {
        std::lock_guard<std::mutex> lock(mu_);
        if (conn && conn->is_open() && idle_.size() < max_size_) {
            idle_.push(std::move(conn));
        } else if (active_ > 0) {
            --active_;
        }
        cv_.notify_one();
    }

    std::string dsn_;
    size_t max_size_;
    size_t active_ = 0;
    std::mutex mu_;
    std::condition_variable cv_;
    std::queue<std::unique_ptr<pqxx::connection>> idle_;
};

} // namespace riderx::db
