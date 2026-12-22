#pragma once

#include <chrono>
#include <deque>
#include <mutex>
#include <string>
#include <unordered_map>

namespace riderx::security {

class RateLimiter {
public:
    bool allow(const std::string& key, size_t max_requests, int window_seconds) {
        auto now = std::chrono::steady_clock::now();
        auto cutoff = now - std::chrono::seconds(window_seconds);

        std::lock_guard<std::mutex> lock(mu_);
        auto& q = buckets_[key];
        while (!q.empty() && q.front() < cutoff) {
            q.pop_front();
        }
        if (q.size() >= max_requests) {
            return false;
        }
        q.push_back(now);
        return true;
    }

    void reset() {
        std::lock_guard<std::mutex> lock(mu_);
        buckets_.clear();
    }

private:
    std::mutex mu_;
    std::unordered_map<std::string, std::deque<std::chrono::steady_clock::time_point>> buckets_;
};

} // namespace riderx::security
