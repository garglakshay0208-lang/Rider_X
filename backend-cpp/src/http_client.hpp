#pragma once

#include <algorithm>
#include <cstring>
#include <curl/curl.h>
#include <nlohmann/json.hpp>
#include <optional>
#include <string>

namespace riderx::http {

struct HttpResult {
    long status_code = 0;
    bool ok = false;
    std::string body;
    std::string error;
};

inline size_t write_cb(void* contents, size_t size, size_t nmemb, void* userp) {
    auto* str = static_cast<std::string*>(userp);
    str->append(static_cast<char*>(contents), size * nmemb);
    return size * nmemb;
}

inline std::optional<nlohmann::json> post_json(const std::string& url, const nlohmann::json& body, long timeout_sec = 8) {
    CURL* curl = curl_easy_init();
    if (!curl) return std::nullopt;

    std::string response_str;
    std::string payload = body.dump();
    struct curl_slist* headers = nullptr;
    headers = curl_slist_append(headers, "Content-Type: application/json");

    curl_easy_setopt(curl, CURLOPT_URL, url.c_str());
    curl_easy_setopt(curl, CURLOPT_HTTPHEADER, headers);
    curl_easy_setopt(curl, CURLOPT_POSTFIELDS, payload.c_str());
    curl_easy_setopt(curl, CURLOPT_POSTFIELDSIZE, static_cast<long>(payload.size()));
    curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, write_cb);
    curl_easy_setopt(curl, CURLOPT_WRITEDATA, &response_str);
    curl_easy_setopt(curl, CURLOPT_TIMEOUT, timeout_sec);
    curl_easy_setopt(curl, CURLOPT_CONNECTTIMEOUT, 3L);

    CURLcode res = curl_easy_perform(curl);
    long http_code = 0;
    curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &http_code);

    curl_slist_free_all(headers);
    curl_easy_cleanup(curl);

    if (res != CURLE_OK || http_code < 200 || http_code >= 300) {
        return std::nullopt;
    }
    try {
        return nlohmann::json::parse(response_str);
    } catch (...) {
        return std::nullopt;
    }
}

inline std::optional<nlohmann::json> post_json_basic_auth(
    const std::string& url,
    const std::string& username,
    const std::string& password,
    const nlohmann::json& body,
    long timeout_sec = 8
) {
    CURL* curl = curl_easy_init();
    if (!curl) return std::nullopt;

    std::string response_str;
    std::string payload = body.dump();
    struct curl_slist* headers = nullptr;
    headers = curl_slist_append(headers, "Content-Type: application/json");

    curl_easy_setopt(curl, CURLOPT_URL, url.c_str());
    curl_easy_setopt(curl, CURLOPT_HTTPAUTH, CURLAUTH_BASIC);
    curl_easy_setopt(curl, CURLOPT_USERNAME, username.c_str());
    curl_easy_setopt(curl, CURLOPT_PASSWORD, password.c_str());
    curl_easy_setopt(curl, CURLOPT_HTTPHEADER, headers);
    curl_easy_setopt(curl, CURLOPT_POSTFIELDS, payload.c_str());
    curl_easy_setopt(curl, CURLOPT_POSTFIELDSIZE, static_cast<long>(payload.size()));
    curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, write_cb);
    curl_easy_setopt(curl, CURLOPT_WRITEDATA, &response_str);
    curl_easy_setopt(curl, CURLOPT_TIMEOUT, timeout_sec);
    curl_easy_setopt(curl, CURLOPT_CONNECTTIMEOUT, 4L);

    CURLcode res = curl_easy_perform(curl);
    long http_code = 0;
    curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &http_code);

    curl_slist_free_all(headers);
    curl_easy_cleanup(curl);

    if (res != CURLE_OK || http_code < 200 || http_code >= 300) {
        return std::nullopt;
    }
    try {
        return nlohmann::json::parse(response_str);
    } catch (...) {
        return std::nullopt;
    }
}

inline std::optional<nlohmann::json> get_json(const std::string& url, long timeout_sec = 5) {
    CURL* curl = curl_easy_init();
    if (!curl) return std::nullopt;

    std::string response_str;
    curl_easy_setopt(curl, CURLOPT_URL, url.c_str());
    curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, write_cb);
    curl_easy_setopt(curl, CURLOPT_WRITEDATA, &response_str);
    curl_easy_setopt(curl, CURLOPT_TIMEOUT, timeout_sec);
    curl_easy_setopt(curl, CURLOPT_CONNECTTIMEOUT, 3L);

    CURLcode res = curl_easy_perform(curl);
    long http_code = 0;
    curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &http_code);
    curl_easy_cleanup(curl);

    if (res != CURLE_OK || http_code < 200 || http_code >= 300) {
        return std::nullopt;
    }
    try {
        return nlohmann::json::parse(response_str);
    } catch (...) {
        return std::nullopt;
    }
}

inline HttpResult post_json_bearer(
    const std::string& url,
    const std::string& bearer_token,
    const nlohmann::json& body,
    long timeout_sec = 8
) {
    HttpResult out;
    CURL* curl = curl_easy_init();
    if (!curl) {
        out.error = "libcurl init failed";
        return out;
    }

    std::string response_str;
    std::string payload = body.dump();
    struct curl_slist* headers = nullptr;
    headers = curl_slist_append(headers, "Content-Type: application/json");
    if (!bearer_token.empty()) {
        std::string auth = "Authorization: Bearer " + bearer_token;
        headers = curl_slist_append(headers, auth.c_str());
    }

    curl_easy_setopt(curl, CURLOPT_URL, url.c_str());
    curl_easy_setopt(curl, CURLOPT_HTTPHEADER, headers);
    curl_easy_setopt(curl, CURLOPT_POSTFIELDS, payload.c_str());
    curl_easy_setopt(curl, CURLOPT_POSTFIELDSIZE, static_cast<long>(payload.size()));
    curl_easy_setopt(curl, CURLOPT_WRITEFUNCTION, write_cb);
    curl_easy_setopt(curl, CURLOPT_WRITEDATA, &response_str);
    curl_easy_setopt(curl, CURLOPT_TIMEOUT, timeout_sec);
    curl_easy_setopt(curl, CURLOPT_CONNECTTIMEOUT, 4L);

    CURLcode res = curl_easy_perform(curl);
    curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &out.status_code);
    curl_slist_free_all(headers);
    curl_easy_cleanup(curl);

    out.body = response_str;
    if (res != CURLE_OK) {
        out.error = curl_easy_strerror(res);
        return out;
    }
    out.ok = (out.status_code >= 200 && out.status_code < 300);
    if (!out.ok) {
        out.error = "HTTP " + std::to_string(out.status_code) + ": " + response_str.substr(0, 240);
    }
    return out;
}

struct SmtpUploadState {
    std::string payload;
    size_t offset = 0;
};

inline size_t smtp_read_cb(char* ptr, size_t size, size_t nmemb, void* userp) {
    auto* state = static_cast<SmtpUploadState*>(userp);
    size_t room = size * nmemb;
    if (room == 0 || state->offset >= state->payload.size()) return 0;
    size_t copy_n = std::min(room, state->payload.size() - state->offset);
    std::memcpy(ptr, state->payload.data() + state->offset, copy_n);
    state->offset += copy_n;
    return copy_n;
}

inline HttpResult send_smtp_message(
    const std::string& smtp_url,
    const std::string& smtp_user,
    const std::string& smtp_pass,
    const std::string& from_email,
    const std::string& to_email,
    const std::string& raw_rfc5322,
    long timeout_sec = 10
) {
    HttpResult out;
    CURL* curl = curl_easy_init();
    if (!curl) {
        out.error = "libcurl init failed";
        return out;
    }

    SmtpUploadState up{raw_rfc5322, 0};
    struct curl_slist* recipients = nullptr;
    recipients = curl_slist_append(recipients, to_email.c_str());

    curl_easy_setopt(curl, CURLOPT_URL, smtp_url.c_str());
    if (!smtp_user.empty()) {
        curl_easy_setopt(curl, CURLOPT_USERNAME, smtp_user.c_str());
        curl_easy_setopt(curl, CURLOPT_PASSWORD, smtp_pass.c_str());
    }
    curl_easy_setopt(curl, CURLOPT_USE_SSL, static_cast<long>(CURLUSESSL_TRY));
    curl_easy_setopt(curl, CURLOPT_MAIL_FROM, from_email.c_str());
    curl_easy_setopt(curl, CURLOPT_MAIL_RCPT, recipients);
    curl_easy_setopt(curl, CURLOPT_READFUNCTION, smtp_read_cb);
    curl_easy_setopt(curl, CURLOPT_READDATA, &up);
    curl_easy_setopt(curl, CURLOPT_UPLOAD, 1L);
    curl_easy_setopt(curl, CURLOPT_TIMEOUT, timeout_sec);
    curl_easy_setopt(curl, CURLOPT_CONNECTTIMEOUT, 5L);

    CURLcode res = curl_easy_perform(curl);
    curl_slist_free_all(recipients);
    curl_easy_cleanup(curl);

    if (res != CURLE_OK) {
        out.error = curl_easy_strerror(res);
        return out;
    }
    out.ok = true;
    out.status_code = 250;
    return out;
}

} // namespace riderx::http
