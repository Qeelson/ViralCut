# Entry point for Android Gradle externalNativeBuild.
cmake_minimum_required(VERSION 3.22.1)
project(viralcut_whisper_android LANGUAGES C CXX)

if(NOT ANDROID)
  message(FATAL_ERROR "ViralCut whisper runtime must be configured with the Android NDK toolchain.")
endif()

if(NOT DEFINED WHISPER_CPP_DIR OR NOT EXISTS "${WHISPER_CPP_DIR}/CMakeLists.txt")
  message(FATAL_ERROR "Set WHISPER_CPP_DIR to a local whisper.cpp source checkout. No network fetch is performed.")
endif()

set(WHISPER_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(WHISPER_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
set(WHISPER_BUILD_SERVER OFF CACHE BOOL "" FORCE)
set(WHISPER_BUILD_BENCHMARKS OFF CACHE BOOL "" FORCE)
set(GGML_NATIVE OFF CACHE BOOL "" FORCE)
set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)

add_subdirectory("${WHISPER_CPP_DIR}" "${CMAKE_CURRENT_BINARY_DIR}/whisper.cpp" EXCLUDE_FROM_ALL)
add_subdirectory(src/main/cpp)
