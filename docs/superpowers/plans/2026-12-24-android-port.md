# Prism Android Port Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Port Prism Download Manager to a full Tauri 2 Android app (`app/src-tauri` + Android Gradle/Kotlin shell + mobile-first Obsidian Glass React UI modeled on ExpoKit's mobile interaction patterns) while keeping desktop builds working unchanged.

**Architecture:** Compile `prism-engine`, `prism-core`, `prism-torrent`, and `prism-send` inside `app/src-tauri/src/lib.rs` (`#[tauri::mobile_entry_point]`) behind `#[cfg]` platform gates, bridge Android Intents, Scoped Storage (`MediaStore.Downloads` export + `ContentResolver` cache import), and a `START_STICKY` `PrismDownloadService` foreground service via `PrismAndroidPlugin.kt` + JNI, and replace desktop's fixed sidebar + 12 separate windows on mobile with a single-WebView mobile shell featuring ExpoKit-inspired spring bottom navigation, draggable bottom sheets, action sheets, and touch-first download cards.

**Tech Stack:** Rust 1.88+ (Tauri 2.12, tokio, reqwest, rustls-platform-verifier, rusqlite, librqbit), Kotlin/Android Gradle (AGP 9.5.2, minSdk 24, targetSdk 35), React 19, TypeScript 5.9, Zustand 5, Motion 12, CSS Design Tokens (Obsidian Glass).

**Spec:** [2026-12-24-android-port-design.md](file:///home/antigravity/Maheshpatgar488/prism-download-manager/docs/superpowers/specs/2026-12-24-android-port-design.md)

## Global Constraints

- Desktop Windows/macOS/Linux builds, behavior, and layouts must stay intact (`#[cfg(not(target_os = "android"))]`).
- All UI styling must use existing **Obsidian Glass** semantic CSS custom properties (`app/src/design/tokens.css`, `base.css`, `components.css`) and preserve all 18 locales, 6 accents, dark/light themes, and `reduce-motion` / `no-blur` support.
- No `MANAGE_EXTERNAL_STORAGE`; active downloads stage via POSIX `std::fs` in app-owned storage (`PRISM_DOWNLOAD_DIR`) and export completed files to `MediaStore.Downloads` (`Download/Prism[/<Category>]`).
- `content://` URIs from Android intents or file pickers are copied into `cacheDir/imported/` via Kotlin `ContentResolver` before handing `PathBuf` to Rust.
- `unrar` C++ dep, `arboard`, `yt-dlp`/`ffmpeg` runtime downloads, `prism-native-host`, `tray-icon`, `window-vibrancy`, `tauri-plugin-updater`, `autostart`, `single-instance`, `window-state`, `global-shortcut`, and `drag` are excluded on Android.
- Minimum interactive touch targets on mobile (`[data-mobile="true"]` / `max-width: 760px`) must be `>= 44px`.

## Review Focus

- Cold-start and `onNewIntent` Share/View intents (`http://`, `https://`, `magnet:`, `content://*.torrent`) arriving before WebView JS mounts must buffer in Kotlin and replay cleanly once the WebView UI initializes.
- Swiping `MainActivity` from Android Recents while downloads run must not kill `PrismDownloadService`; tapping **Pause All** in the notification must invoke Rust `Core::pause_all()` directly via JNI even without a live WebView.
- `VideoWindow` / `capture` on YouTube or other video-site URLs on Android must never invoke missing desktop `yt-dlp`, instead displaying an Android-safe notice and allowing direct stream URLs (`.mp4`, `.m3u8`, `.mpd`).
- `pickFolder` / `openItem` / `revealItem` on Android must never assume desktop `Explorer`/`Finder` or arbitrary POSIX folder paths; `openItem` resolves exported `MediaStore` / `FileProvider` URIs cleanly.
- `navigator.userAgent` on Android includes `Linux`; `IS_LINUX` and `CAN_DRAG_OUT` checks must explicitly exclude `IS_ANDROID` so desktop Linux-specific UI/drag behavior never activates on Android.

---

### Task 1: Rust Core & Engine Android Compatibility

**Files:**
- Modify: `crates/prism-engine/Cargo.toml`
- Modify: `crates/prism-engine/src/storage.rs`
- Modify: `crates/prism-engine/src/http/client.rs`
- Modify: `crates/prism-core/Cargo.toml`
- Modify: `crates/prism-core/src/paths.rs`
- Modify: `crates/prism-core/src/platform.rs`
- Modify: `crates/prism-core/src/clipboard.rs`
- Modify: `crates/prism-core/src/archive.rs`
- Modify: `crates/prism-core/src/manager/mod.rs`
- Modify: `crates/prism-core/src/manager/capture.rs`
- Modify: `crates/prism-core/src/manager/jobs.rs`
- Modify: `crates/prism-video/src/tools.rs`

**Interfaces:**
- Produces: `prism_core::paths::DOWNLOAD_DIR_ENV`, `prism_core::paths::default_download_dir()`, `prism_core::platform::PlatformCapabilities` (and `Bootstrap::capabilities`), `prism_engine::http::init_android_tls_verifier(...)` (on `target_os = "android"`).

- [ ] **Step 1: Add unit tests for `PRISM_DOWNLOAD_DIR` override and `PlatformCapabilities`** in `crates/prism-core/src/paths.rs` and `crates/prism-core/src/platform.rs` asserting `default_download_dir()` returns `PRISM_DOWNLOAD_DIR` when set and falls back under `data_dir().join("Downloads")` rather than `"."` when home/download dirs are absent.
- [ ] **Step 2: Gate `rustix` and Android TLS verifier in `prism-engine`** (`crates/prism-engine/Cargo.toml` `any(target_os = "linux", target_os = "android")`, `storage.rs`, and `http/client.rs` fallback/Android helper).
- [ ] **Step 3: Gate desktop-only dependencies (`arboard`, `unrar`) in `crates/prism-core/Cargo.toml` and implementations in `clipboard.rs` / `archive.rs` / `platform.rs`**.
- [ ] **Step 4: Update `paths.rs`, `prism-video/src/tools.rs`, and `prism-core/src/manager/`** so `CoreOptions::default()` disables desktop `ipc`/`clipboard` on Android, skips desktop `yt-dlp`/`ffmpeg` downloads on Android, guards `is_video_page` gracefully on Android, and includes `capabilities: PlatformCapabilities` on `Bootstrap`.
- [ ] **Step 5: Run `cargo test -p prism-core` (on a networked host) and commit**.

---

### Task 2: Tauri 2 Mobile Entrypoint, Capabilities, and Android Bridge

**Files:**
- Modify: `app/src-tauri/Cargo.toml`
- Create: `app/src-tauri/src/lib.rs` (migrating shared shell from `main.rs`)
- Modify: `app/src-tauri/src/main.rs`
- Create: `app/src-tauri/src/android.rs`
- Modify: `app/src-tauri/src/commands.rs`
- Modify: `app/src-tauri/src/send.rs`
- Modify: `app/src-tauri/tauri.conf.json`
- Create: `app/src-tauri/tauri.android.conf.json`
- Modify: `app/src-tauri/capabilities/default.json`
- Create: `app/src-tauri/capabilities/desktop.json`
- Create: `app/src-tauri/capabilities/mobile.json`

**Interfaces:**
- Consumes: `prism_core::Core`, `prism_core::paths::DATA_DIR_ENV`, `prism_core::paths::DOWNLOAD_DIR_ENV`.
- Produces: `prism_app_lib::run()`, `CORE_HANDLE: OnceLock<Core>`, Tauri commands `android_take_pending_intents`, `android_export_completed`, `android_platform_info`, JNI export `Java_dev_prism_manager_PrismDownloadService_nativePauseAll`.

- [ ] **Step 1: Add `[lib]` (`staticlib`, `cdylib`, `rlib`) and target-gated desktop dependencies in `app/src-tauri/Cargo.toml`**, adding `jni` under `[target.'cfg(target_os = "android")'.dependencies]`.
- [ ] **Step 2: Split `app/src-tauri/src/main.rs` into shared `lib.rs` (`#[cfg_attr(mobile, tauri::mobile_entry_point)] pub fn run()`) and thin desktop `main.rs`**, gating desktop modules (`appimage`, `dragged`, `integration`, `packaged`, `sound`, `tray`, `updates`, `windows`) with `#[cfg(not(any(target_os = "android", target_os = "ios")))]`.
- [ ] **Step 3: Implement `app/src-tauri/src/android.rs`** with:
  - `register_android_plugin("dev.prism.manager", "PrismAndroidPlugin")`,
  - reading `getDirs` to configure `PRISM_DATA_DIR` + `PRISM_DOWNLOAD_DIR` prior to `Core::start`,
  - forwarding `CoreEvent::Progress` / `ItemUpdated` / `Completed` to `PrismAndroidPlugin` (`updateDownloadNotification`, `exportCompletedFile`),
  - exposing JNI `Java_dev_prism_manager_PrismDownloadService_nativePauseAll` calling `CORE_HANDLE.get()` -> `pause_all()`,
  - bridging `open_window` / `open_details` / `open_tools` / `open_send` to emit `"open-route"` to the main WebView on mobile.
- [ ] **Step 4: Gate `commands.rs` and `send.rs`** for Android (using `android::open_file`, `android::reveal_downloads`, `android::read_clipboard`, `android::write_clipboard`, and keeping `SendService` alive while on Send route or transferring).
- [ ] **Step 5: Split `capabilities/default.json` into `default.json` + `desktop.json` + `mobile.json` and add `tauri.android.conf.json` (`minSdkVersion: 24`)**.

---

### Task 3: Android Gradle Project, Kotlin Plugin, Foreground Service, and Icons

**Files:**
- Create: `app/src-tauri/gen/android/build.gradle.kts`
- Create: `app/src-tauri/gen/android/settings.gradle`
- Create: `app/src-tauri/gen/android/gradle.properties`
- Create: `app/src-tauri/gen/android/tauri.properties`
- Create: `app/src-tauri/gen/android/app/build.gradle.kts`
- Create: `app/src-tauri/gen/android/app/proguard-rules.pro`
- Create: `app/src-tauri/gen/android/app/src/main/AndroidManifest.xml`
- Create: `app/src-tauri/gen/android/app/src/main/res/values/strings.xml`
- Create: `app/src-tauri/gen/android/app/src/main/res/values/themes.xml`
- Create: `app/src-tauri/gen/android/app/src/main/res/xml/file_paths.xml`
- Create: `app/src-tauri/gen/android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml`
- Create: `app/src-tauri/gen/android/app/src/main/res/drawable/ic_launcher_background.xml`
- Copy/stage mipmap PNG icons from `assets/brand/png/` into `mipmap-{mdpi,hdpi,xhdpi,xxhdpi,xxxhdpi}/`
- Create: `app/src-tauri/gen/android/app/src/main/java/dev/prism/manager/MainActivity.kt`
- Create: `app/src-tauri/gen/android/app/src/main/java/dev/prism/manager/PrismAndroidPlugin.kt`
- Create: `app/src-tauri/gen/android/app/src/main/java/dev/prism/manager/PrismDownloadService.kt`

- [ ] **Step 1: Create root Gradle config (`build.gradle.kts`, `settings.gradle`, `gradle.properties`, `tauri.properties`) and `app/build.gradle.kts`** including `rustls-platform-verifier` Maven repo + `Cargo.lock` `ValueSource` version resolver, `minSdk = 24`, `targetSdk = 35`, `compileSdk = 35`, and Rust NDK integration (`org.rust-lang` / Tauri Gradle task hook).
- [ ] **Step 2: Author `AndroidManifest.xml`, `file_paths.xml`, `strings.xml`, `themes.xml`, and adaptive/legacy mipmap icons** declaring `MainActivity` (`singleTask`, `ACTION_SEND`, `ACTION_VIEW` for `http`/`https`/`magnet`/`.torrent`), `PrismDownloadService` (`dataSync`), `FileProvider`, and Android permissions (`INTERNET`, `ACCESS_NETWORK_STATE`, `ACCESS_WIFI_STATE`, `CHANGE_WIFI_MULTICAST_STATE`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_DATA_SYNC`, `POST_NOTIFICATIONS`, `WAKE_LOCK`).
- [ ] **Step 3: Implement `MainActivity.kt`, `PrismAndroidPlugin.kt`, and `PrismDownloadService.kt`**:
  - `MainActivity.kt`: extends `TauriActivity`, sets edge-to-edge system bars, initializes `rustls-platform-verifier`, requests `POST_NOTIFICATIONS` on Android 13+, forwards `intent` and `onNewIntent` to `PrismAndroidPlugin`.
  - `PrismAndroidPlugin.kt`: `@TauriPlugin` handling `getDirs`, `takePendingIntents`, `importContentUri` (`ContentResolver` copy to `cacheDir/imported/`), `exportToDownloads` (`MediaStore.Downloads` under `Download/Prism`), `openFile` (`FileProvider` / `MediaStore` `ACTION_VIEW`), `revealDownloads`, `updateDownloadNotification`, `readClipboard`/`writeClipboard`, and `vibrateHaptic`.
  - `PrismDownloadService.kt`: `START_STICKY` foreground service managing `NotificationChannel("prism_downloads")`, live progress + speed notification, `Pause All` action invoking `nativePauseAll()`, and `PARTIAL_WAKE_LOCK` + `WifiLock` lifecycle.

---

### Task 4: Mobile Platform State, Single-WebView Routing, and Android Bridge in TS

**Files:**
- Modify: `app/index.html`
- Modify: `app/src/lib/platform.ts`
- Create: `app/src/lib/mobileNav.ts`
- Modify: `app/src/lib/api.ts`
- Modify: `app/src/lib/types.ts`
- Modify: `app/src/lib/actions.ts`
- Modify: `app/src/lib/win.ts`
- Modify: `app/src/lib/store.ts`
- Modify: `app/src/App.tsx`
- Create: `app/src/lib/mobileNav.test.ts`
- Modify: `app/src/lib/platform.test.ts`

**Interfaces:**
- Produces: `IS_ANDROID`, `isMobileShell()`, `useIsMobile()`, `useMobileNav`, `hapticTick()`, `PlatformCapabilities` on `Bootstrap`.

- [ ] **Step 1: Write unit tests in `app/src/lib/platform.test.ts` and `app/src/lib/mobileNav.test.ts`** testing Android user-agent classification (`IS_ANDROID === true`, `IS_LINUX === false`), mobile shell detection (`?mobile=1`, viewport width), and `mobileNav` tab/route stack transitions (`pushRoute`, `popRoute`, `replaceRoute`, `openActionSheet`).
- [ ] **Step 2: Update `app/index.html` (`viewport-fit=cover`) and `app/src/lib/platform.ts`** (`IS_ANDROID`, `!IS_ANDROID` guard on `IS_LINUX`, reactive `useIsMobile()`, `hapticTick`).
- [ ] **Step 3: Implement `app/src/lib/mobileNav.ts`** with Zustand store for mobile tabs (`downloads`, `queues`, `hub`, `settings`), sheet route stack replacing all 12 secondary desktop windows, and Android hardware Back / Escape handling.
- [ ] **Step 4: Wire single-WebView routing and Android intent events in `api.ts`, `actions.ts`, `win.ts`, `store.ts`, and `App.tsx`** so `openWindow`, `openDetails`, `openTools`, `openSend`, and Core `captureRequested`/`videoRequested`/`batchRequested`/`completeRequested` + `"open-route"` events drive `useMobileNav` cleanly on mobile and `WindowFrame` adapts seamlessly into a mobile sheet view.

---

### Task 5: ExpoKit-Inspired Obsidian Glass Mobile Components & Mobile Shell

**Files:**
- Create: `app/src/components/mobile/MobileBottomNav.tsx`
- Create: `app/src/components/mobile/MobileBottomSheet.tsx`
- Create: `app/src/components/mobile/MobileActionSheet.tsx`
- Create: `app/src/components/mobile/MobileTopBar.tsx`
- Create: `app/src/components/mobile/MobileDownloadList.tsx`
- Create: `app/src/components/mobile/MobileHubView.tsx`
- Create: `app/src/components/mobile/MobileQueuesView.tsx`
- Create: `app/src/styles/mobile.css`
- Modify: `app/src/main.tsx`
- Modify: `app/src/components/WindowFrame.tsx`
- Modify: `app/src/components/Modal.tsx`
- Modify: `app/src/components/ToastHost.tsx`
- Modify: `app/src/components/MenuHost.tsx`

**Interfaces:**
- Consumes: `useMobileNav`, `useApp`, `useUi`, `actions`, `Icon`, `FileTile`, `ProgressBar`.
- Produces: Complete touch-first Obsidian Glass mobile components with ExpoKit spring transitions (`stiffness: 380, damping: 34`), drag-to-dismiss sheets, and `>= 44px` hit targets.

- [ ] **Step 1: Build `MobileBottomNav.tsx` and `MobileBottomSheet.tsx`** with Obsidian Glass `.glass-strong` styling, spring-animated active tab pill, active download badge, center `+` Add URL trigger, grabber pill drag physics, and safe-area bottom insets.
- [ ] **Step 2: Build `MobileActionSheet.tsx` and update `MenuHost.tsx` / `ToastHost.tsx` / `Modal.tsx` / `WindowFrame.tsx`** so context menus and secondary windows render as mobile bottom sheets / full-height mobile views on `useIsMobile()`, and toasts clear the bottom navigation bar.
- [ ] **Step 3: Build `MobileTopBar.tsx`, `MobileDownloadList.tsx`, `MobileQueuesView.tsx`, and `MobileHubView.tsx`** providing:
  - Compact top header with aggregate download speed, expandable search input, horizontal filter & category chips, and multi-select toolbar;
  - Virtualized touch cards (`FileTile`, filename, status badge, progress bar, speed/ETA, single-tap primary action button, tap-for-Details, `...` / long-press Action Sheet);
  - Dedicated `Queues` tab (live queue start/stop + inline schedule quick access) and `Hub` tab (`Add URL`, `Batch`, `Torrent`, `AI Models (Hugging Face)`, `Prism Send`, `Site Grabber`, `ZIP Pack Tool`).
- [ ] **Step 4: Author `app/src/styles/mobile.css` and import it in `app/src/main.tsx`**.

---

### Task 6: Adapt MainWindow and All Secondary/Sheet Views for Mobile & Android

**Files:**
- Modify: `app/src/views/MainWindow.tsx`
- Modify: `app/src/views/DownloadTable.tsx`
- Modify: `app/src/views/EmptyState.tsx`
- Modify: `app/src/views/UpdateBanner.tsx`
- Modify: `app/src/views/Onboarding.tsx`
- Modify: `app/src/views/PostActionBanner.tsx`
- Modify: `app/src/views/sheets/SettingsSheet.tsx`
- Modify: `app/src/views/sheets/SchedulerSheet.tsx`
- Modify: `app/src/views/sheets/GrabberSheet.tsx`
- Modify: `app/src/views/sheets/GuideSheet.tsx`
- Modify: `app/src/windows/DetailsWindow.tsx`
- Modify: `app/src/windows/CaptureWindow.tsx`
- Modify: `app/src/windows/VideoWindow.tsx`
- Modify: `app/src/windows/ToolsWindow.tsx`
- Modify: `app/src/windows/CompleteWindow.tsx`
- Modify: `app/src/windows/SendWindow.tsx`
- Modify: `app/src/windows/TorrentWindow.tsx`
- Modify: `app/src/windows/ModelWindow.tsx`
- Modify: `app/src/windows/BatchWindow.tsx`
- Modify: `app/src/windows/AddUrlWindow.tsx`
- Modify: `app/src/locales/en.json`

- [ ] **Step 1: Update `MainWindow.tsx` and `DownloadTable.tsx`** to render `MobileTopBar` + `MobileDownloadList` + `MobileBottomNav` + `MobileRouteHost` when `useIsMobile()` is true, skipping desktop `Sidebar`, `Toolbar`, `TitleRow`, `BottomPane`, `StatusBar`, and `CAN_DRAG_OUT` on Android (`!IS_ANDROID`).
- [ ] **Step 2: Adapt `SettingsSheet.tsx`, `SchedulerSheet.tsx`, `GrabberSheet.tsx`, `GuideSheet.tsx`, `UpdateBanner.tsx`, `PostActionBanner.tsx`, and `Onboarding.tsx`** for mobile navigation (drill-down sections on narrow screens) and Android capabilities (hiding desktop browser integration, tray, autostart, desktop shortcuts, update checks, and power actions; adapting Onboarding to Share-to-Prism & Notification permissions).
- [ ] **Step 3: Adapt `DetailsWindow.tsx`, `CaptureWindow.tsx`, `CompleteWindow.tsx`, `VideoWindow.tsx`, `ToolsWindow.tsx`, `SendWindow.tsx`, `TorrentWindow.tsx`, `ModelWindow.tsx`, `BatchWindow.tsx`, and `AddUrlWindow.tsx`** for touch viewports, Android `extra_files` unmuxed HLS/DASH info, Android video-site/FFmpeg notices, and pure-Rust ZIP packing in `Tools`.
- [ ] **Step 4: Add any new English UI strings cleanly to `app/src/locales/en.json`**.

---

### Task 7: Self-Review, Documentation & Final Verification Report

**Files:**
- Modify: `BUILD.md` (add Android build prerequisites and commands)

- [ ] **Step 1: Document Android build/run commands (`rustup target add aarch64-linux-android`, `ndk`, `npm run tauri android build`, `android` CLI verification) in `BUILD.md`**.
- [ ] **Step 2: Verify `git diff`, inspect all modified TypeScript/Rust/Kotlin/CSS files for syntax/type consistency, and confirm whether local build/test commands can run**.
- [ ] **Step 3: Summarize exact verified vs. unverified items per `verification-before-completion`**.
