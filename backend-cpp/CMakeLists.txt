cmake_minimum_required(VERSION 3.20)
project(riderx_backend LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

set(CROW_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(CROW_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(CROW_INSTALL OFF CACHE BOOL "" FORCE)
set(CROW_USE_BOOST OFF CACHE BOOL "" FORCE)

if(EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/third_party/Crow/CMakeLists.txt")
    add_subdirectory(third_party/Crow)
else()
    include(FetchContent)
    FetchContent_Declare(
        Crow
        GIT_REPOSITORY https://github.com/CrowCpp/Crow.git
        GIT_TAG v1.2.1
    )
    FetchContent_MakeAvailable(Crow)
endif()

find_package(OpenSSL REQUIRED)
find_package(CURL REQUIRED)
find_package(nlohmann_json REQUIRED)
find_package(PostgreSQL REQUIRED)

find_path(PQXX_INCLUDE_DIR pqxx/pqxx)
find_library(PQXX_LIBRARY NAMES pqxx)

add_executable(riderx_server
    src/main.cpp
)

target_include_directories(riderx_server PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/src
    ${PQXX_INCLUDE_DIR}
    ${PostgreSQL_INCLUDE_DIRS}
)

target_compile_definitions(riderx_server PRIVATE
    ASIO_STANDALONE
    _WIN32_WINNT=0x0A00
)

target_link_libraries(riderx_server PRIVATE
    Crow::Crow
    OpenSSL::SSL
    OpenSSL::Crypto
    CURL::libcurl
    nlohmann_json::nlohmann_json
    ${PQXX_LIBRARY}
    ${PostgreSQL_LIBRARIES}
    ws2_32
    mswsock
    crypt32
)

enable_testing()
add_executable(riderx_tests
    tests/test_main.cpp
)
target_include_directories(riderx_tests PRIVATE
    ${CMAKE_CURRENT_SOURCE_DIR}/src
)
target_link_libraries(riderx_tests PRIVATE
    OpenSSL::Crypto
    nlohmann_json::nlohmann_json
)
add_test(NAME RiderXCxxUnitTests COMMAND riderx_tests)

