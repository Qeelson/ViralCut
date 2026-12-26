# ViralCut Build Environment Setup

Status: Phase 1, Step 7 implementation specification
Last reviewed: 2026-12-26

This document defines the supported build environments for ViralCut. It does not claim that toolchains are installed or that platform builds have passed. Each environment must be provisioned and verified on its own host or an appropriate CI runner.

## 1. Shared toolchain

The shared application uses a TypeScript frontend and a Rust core inside the Tauri 2 application shell.

Required on development/build hosts:
- Git
- Node.js LTS and npm (or the repository's later selected package manager)
- Rust stable via rustup
- Tauri CLI, installed as a project development dependency when the application scaffold is created
- Platform-specific native dependencies listed below

Once the project scaffold exists, commit the JavaScript lockfile and Rust Cargo.lock. CI must use locked dependency installation/builds. Do not silently upgrade toolchains in release workflows.

## 2. Android build host

Required:
- Android Studio
- Android Studio's bundled JDK, with JAVA_HOME configured
- Android SDK Platform and Platform-Tools
- Android SDK Build-Tools
- Android SDK Command-line Tools
- Android NDK (Side by side)
- Rust Android targets:
  - aarch64-linux-android (primary 64-bit ARM target)
  - armv7-linux-androideabi (optional 32-bit ARM, only if the supported-device policy requires it)
  - x86_64-linux-android and i686-linux-android for emulator/testing where needed

Environment variables:
- JAVA_HOME: Android Studio's bundled JBR/JDK
- ANDROID_HOME: Android SDK directory
- NDK_HOME: selected installed NDK directory

Android validation requirements:
- Build and install a debug APK on a physical Android device.
- Test at least one entry-level, one mid-range and one flagship Android device before release.
- Include a 16 KB memory-page compatibility check. Current Tauri mobile guidance identifies NDK r28 or newer as the straightforward route to 16 KB-aligned native libraries; verify the actual packaged APK/AAB rather than assuming alignment.
- Test both supported CPU architectures if 32-bit support is retained.
- Validate Android WebView version/capabilities because Tauri uses the device's system WebView.

Android Studio and SDK/NDK installation is a build-host task. The Pixel 6 Pro is a test device, not the minimum hardware target.

## 3. Windows build host

Required:
- Supported Windows 10/11 development host
- Microsoft Visual Studio Build Tools with the **Desktop development with C++** workload
- MSVC toolchain and Windows SDK
- Microsoft Edge WebView2 Runtime
- Rust stable MSVC toolchain (normally x86_64-pc-windows-msvc)
- Node.js LTS and npm

Optional:
- Enable the Windows VBScript optional feature only if building MSI installers and the packaging toolchain requires it.

Validation:
- Build and launch the desktop application.
- Test file-picker access, local media paths, background worker behavior and export permissions.
- Produce and install the selected Windows installer format before release.

## 4. macOS build host

Required:
- Supported macOS host
- Xcode, or Xcode Command Line Tools for desktop-only development
- Rust stable for the host architecture
- Node.js LTS and npm

Validation:
- Build and launch on Apple Silicon.
- If Intel Macs remain in the support policy, build and test the x86_64 target on a suitable Intel/macOS runner or host.
- Verify signing, hardened runtime and packaging separately before distribution.
- Test AVFoundation/VideoToolbox integration and local file permissions.

## 5. Linux build host

Required:
- A supported Linux distribution and its package manager
- Rust stable
- Node.js LTS and npm
- C/C++ compiler and build tools
- Tauri system dependencies, including WebKitGTK 4.1 development files, OpenSSL development files, app-indicator libraries, librsvg and xdo where required by the distribution

For Debian/Ubuntu-family hosts, the current Tauri prerequisite guide lists packages including:
- libwebkit2gtk-4.1-dev
- build-essential
- curl, wget and file
- libxdo-dev
- libssl-dev
- libayatana-appindicator3-dev
- librsvg2-dev

Other distributions require their equivalent package names. Do not assume Debian package names work on Fedora, Arch or other distributions.

Validation:
- Build and launch on a supported Linux distribution.
- Test local file access, media codecs, hardware acceleration availability and output-folder permissions.
- Package and test the selected AppImage/deb/rpm formats before release.

## 6. Build matrix and architecture policy

The first supported release build matrix should be:
- Android: arm64-v8a as the primary physical-device ABI; decide on 32-bit ARM only after compatibility and package-size testing.
- Windows: x86_64 initially; add ARM64 only after a real build and test pass.
- macOS: Apple Silicon initially; add Intel only if the project can test and maintain it.
- Linux: x86_64 initially; other architectures require explicit build and test coverage.

These are initial build targets, not a claim that all target hardware is supported. The compatibility policy must be based on actual tests.

## 7. CI responsibilities

Use GitHub Actions with separate hosted runners:
- ubuntu-latest for Linux checks/builds
- windows-latest for Windows checks/builds
- macos-latest for macOS checks/builds
- Android build job on a suitable Linux or macOS runner with Java, Android SDK/NDK and Rust Android targets installed

CI should:
1. Check out the existing repository without replacing its history.
2. Install the pinned Node and Rust toolchains.
3. Install platform dependencies.
4. Run formatting, linting and unit tests.
5. Build the shared frontend/core for the runner's platform.
6. Build Android artifacts in the Android job.
7. Upload build artifacts for inspection; do not publish releases automatically until release signing and approval are configured.

GitHub Pages remains the static website/device-lab deployment. It is not a native application build host and does not run ViralCut's local processing engine.

## 8. Secrets, signing and reproducibility

- Never commit signing keys, keystores, certificates, passwords, access tokens or local SDK paths.
- Use GitHub Actions secrets only when signing/distribution is introduced, with least privilege.
- Keep local developer configuration out of Git.
- Pin toolchain versions in repository configuration when the scaffold is added.
- Keep Cargo.lock and the JavaScript lockfile under version control.
- Record OS, architecture, toolchain versions and build result for every release candidate.

## 9. Completion criteria for this step

Step 7 is complete when:
- This platform setup specification is committed.
- Each actual build host has its required toolchain installed.
- A minimal Tauri shell can be built for Android, Windows, macOS and Linux.
- CI records a successful build/check for each platform.
- Android package alignment and supported ABI checks pass.

The first item is completed by this document. The remaining items require the application scaffold and access to the relevant build hosts, so they must not be reported as complete yet.

## Official references

- Tauri v2 prerequisites: https://v2.tauri.app/start/prerequisites/
- Tauri v2 mobile development: https://v2.tauri.app/develop/mobile/
- Tauri v2 mobile plugin development and Android 16 KB memory-page guidance: https://v2.tauri.app/develop/plugins/develop-mobile/
- Tauri WebView versions: https://tauri.app/reference/webview-versions/
