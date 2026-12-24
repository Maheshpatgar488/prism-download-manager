# Prism Download Manager — Android Port Design

**Date:** 2026-12-24
**Status:** Approved for implementation (user delegated approach selection and asked to build)
**Selected Approach:** A1 — Tauri 2 Android (`app/src-tauri` mobile target) + Mobile-First Obsidian Glass React UI (ExpoKit interaction patterns)

---

## 1. Intent & Why

Bring Prism's real multi-connection download engine, BitTorrent client, archive extractor, Hugging Face model downloader, site grabber, scheduler, and Prism Send local transfer tool to Android as an installable Tauri 2 mobile application, while keeping a single shared codebase with desktop.

Rather than rewriting 22+ views, custom visualizations (`ConnectionLanes`, `FileMap`, `PieceMap`, `SpeedChart`), and 18 locales into Kotlin/Compose or separate React Native screens, **Approach A1** compiles Prism's Rust core (`prism-engine`, `prism-core`, `prism-torrent`, `prism-send`) directly for Android via Tauri 2's mobile target and adapts the React 19 UI to a single-webview, touch-first mobile experience modeled on ExpoKit's mobile gestures and navigation patterns inside Prism's **Obsidian Glass** design system.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
1. **Compile-ready Tauri 2 Android target (`app/src-tauri`)**:
   - Shared `lib.rs` entrypoint (`#[cfg_attr(mobile, tauri::mobile_entry_point)]`) alongside thin desktop `main.rs`.
   - Clean `#[cfg(not(target_os = "android"))]` gating for desktop-only crates (`tray-icon`, `window-vibrancy`, `tauri-plugin-autostart`, `tauri-plugin-single-instance`, `tauri-plugin-window-state`, `tauri-plugin-global-shortcut`, `tauri-plugin-updater`, `drag`, `arboard`, `prism-native-host`).
   - Complete Android Gradle/Kotlin shell (`app/src-tauri/gen/android`) with Prism icons, manifest permissions, `FileProvider`, `MainActivity` intent handling, `PrismAndroidPlugin` Tauri mobile bridge, and `PrismForegroundService` for background download persistence and progress notifications.
2. **Android-safe Rust Core (`crates/`)**:
   - Android data & public `Downloads/Prism` directory resolution via `PRISM_DATA_DIR` and `PRISM_DOWNLOAD_DIR` injected from Android `Context` at startup.
   - Safe Android platform implementations in `prism-core` (`platform.rs`, `clipboard.rs`, `archive.rs`, `antivirus.rs`, `manager/mod.rs`) and `prism-engine` (`http/client.rs`, `storage.rs`) including `rustls-platform-verifier` Android initialization.
   - Graceful handling for desktop `yt-dlp` / `ffmpeg` / `deno` CLI tools (hidden/explained cleanly on Android where executing downloaded binaries from app data storage is restricted by SELinux/W^X, while preserving direct HTTP/FTP/HLS/DASH streams in `prism-engine`).
3. **Mobile-First Obsidian Glass UI (`app/src/`)**:
   - Single-WebView modal/sheet stack replacing desktop's 12 separate OS windows on mobile (`IS_MOBILE` = Android user agent, coarse-pointer phone width `<= 760px`, or `?mobile=1` preview query).
   - ExpoKit-inspired mobile primitives in React + `motion/react` + Obsidian Glass tokens:
     - `MobileBottomNav`: floating/docked glass navigation bar (`Downloads`, `Queues`, `Send / Tools`, `Settings`, plus center `+` Add URL action) with spring active indicator and live active-download badge.
     - `MobileBottomSheet`: draggable, spring-physics bottom sheet with grabber pill, drag-to-dismiss, `100dvh` viewport sizing, and `env(safe-area-inset-*)` clearance.
     - `MobileDownloadList`: touch-first download cards (`>= 44px` hit targets, FileTile artwork, inline progress, status badge, quick Play/Pause/Open action, and action sheet trigger) replacing the multi-column desktop table on narrow/mobile screens.
     - Responsive mobile layouts for every view (`Details`, `Capture` + `ZipContents`, `AddUrl`, `Batch`, `Torrent`, `Model`, `Send`, `Tools`, `Complete`, `Settings`, `Scheduler`, `Grabber`, `Onboarding`).
4. **Preserve desktop unchanged**: Desktop Windows, macOS, and Linux builds, layouts, and behaviors remain intact.

### Non-Goals
- Rewriting the UI in Jetpack Compose or Expo React Native (rejected Approach B and A2).
- Bundling Python/`yt-dlp` or LGPL/GPL native FFmpeg `.so` binaries into the APK for v1.
- Desktop browser extension native messaging (`prism-native-host`) on Android.

### Anti-Goals
- Leaving desktop-only multi-window calls (`open_window` spawning new OS windows) active on Android, which fails on mobile WebView.
- Dropping existing Prism features (torrents, Hugging Face, Prism Send, scheduler, grabber, ZIP peek, 18 locales, 6 accents, dark/light themes) from the mobile UI.
- Creating unverified claims about APK builds or emulator tests when the environment cannot download dependencies offline.

---

## 3. Constraints & External Environment Notes

- **Android W^X / SELinux (`targetSdk >= 29`)**: Android forbids `execve` on dynamically downloaded executables in app-writable storage. Therefore `prism-video::VideoService` tool auto-downloads (`yt-dlp`, `ffmpeg`, `deno`) are disabled on Android and surfaced gracefully in UI (`video` / `tools` inform the user instead of failing cryptically), while `prism-engine` direct HTTP/FTP/HLS/DASH downloads, `prism-torrent`, `prism-send`, and pure-Rust archives (`zip`, `7z`, `tar`, `gz`, `xz`, `bz2`, `zst`) work natively.
- **UnRAR C++ (`vendor/unrar`) on Android**: `unrar` builds C++ RARLAB code; gating `unrar` behind `#[cfg(not(target_os = "android"))]` (returning `ExtractError::Unsupported` for `.rar` on Android) keeps NDK cross-compilation reliable without C++ STL linkage issues while preserving pure-Rust ZIP/7z/tar extraction.
- **TLS verification (`rustls-platform-verifier`)**: `prism-engine` uses `rustls-platform-verifier 0.7.1`, which requires `rustls_platform_verifier::android::init_with_env` on Android plus the `org.rustls:rustls-platform-verifier` Gradle dependency.
- **Environment constraints noted during recon**:
  - **Mobbin MCP**: Unavailable (`Mobbin MCP requires a paid plan`, `https://mobbin.com/pricing`). UI redesign draws strictly from Prism's `Obsidian Glass` design system, ExpoKit MIT interaction specifications, and Android Material/WebView mobile ergonomics.
  - **Offline devbox**: Outbound network to `registry.npmjs.org`, `crates.io`, and `dl.google.com` is blocked in this VM and `node_modules`/Cargo registry cache/NDK/emulator images are not preinstalled, so code changes are written completely and verified statically by review, with exact build/test commands documented for a networked host.

---

## 4. Architecture

### 4.1 Rust Core (`crates/`)

1. **`crates/prism-core/src/paths.rs`**:
   - Add `pub const DOWNLOAD_DIR_ENV: &str = "PRISM_DOWNLOAD_DIR";`.
   - `default_download_dir()` checks `PRISM_DOWNLOAD_DIR` first, then `dirs::download_dir()`, then `dirs::home_dir().map(|h| h.join("Downloads"))`, and finally `data_dir().join("Downloads")` (so Android never falls back to `"."`).
2. **`crates/prism-core/src/platform.rs`**:
   - Add `#[cfg(target_os = "android")] mod imp` providing `power` (`Err(PlatformError::Unsupported)`), `set_keep_awake` (no-op; Android ForegroundService manages wake lock), and `schedule_wake` (`Err(PlatformError::Unsupported)`).
   - Ensure `desktop_session()` returns `None` on Android (`cfg!(all(target_os = "linux", not(target_os = "android")))` — note in Rust `target_os = "android"` is NOT `target_os = "linux"`, which is already safe).
3. **`crates/prism-core/src/clipboard.rs` & `Cargo.toml`**:
   - Move `arboard` to `[target.'cfg(not(target_os = "android"))'.dependencies]`.
   - Gate `ClipboardMonitor::spawn` body for `#[cfg(target_os = "android")]` as an idle stub handle so `CoreOptions` compiles cleanly without background clipboard polling.
4. **`crates/prism-core/src/archive.rs` & `Cargo.toml`**:
   - Move `unrar` to `[target.'cfg(not(target_os = "android"))'.dependencies]`.
   - Gate `extract_rar` on `#[cfg(not(target_os = "android"))]`; on Android return `Err(ExtractError::Unsupported)`.
5. **`crates/prism-core/src/manager/mod.rs` & `crates/prism-core/src/settings.rs`**:
   - On Android (`cfg!(target_os = "android")`), default `ipc` and `clipboard` in `CoreOptions` / `Core::start` safely: `ipc` can remain disabled on Android (`ipc: !cfg!(target_os = "android")`) since there is no desktop native-messaging extension, and `sync_ffmpeg_path` / `video.auto_update` skip desktop binary downloads on Android.
   - Expose `pub fn platform_capabilities() -> PlatformCapabilities` (via `Bootstrap` or `platform_capabilities` command) indicating `{ isMobile, isAndroid, canOpenFolder, canUseVideoTools, canUseRar, canSelfUpdate, canLaunchAtStartup }` so the UI adapts cleanly without hardcoded desktop assumptions.
6. **`crates/prism-engine/Cargo.toml` & `src/storage.rs` & `src/http/client.rs`**:
   - Enable `rustix` `fs` on `any(target_os = "linux", target_os = "android")` in `crates/prism-engine/Cargo.toml` and `storage.rs` (`fallocate` works on Android Linux kernels).
   - Provide `#[cfg(target_os = "android")] pub fn init_tls_verifier(...)` wrapper calling `rustls_platform_verifier::android::init_with_env` when invoked from JNI / mobile setup, or `ndk_context` bridge.

### 4.2 Tauri 2 Android Shell (`app/src-tauri/`)

1. **`app/src-tauri/Cargo.toml`**:
   - Add `[lib] name = "prism_app_lib" crate-type = ["staticlib", "cdylib", "rlib"]`.
   - Keep shared dependencies (`prism-core`, `prism-torrent`, `prism-send`, `tauri` without `tray-icon`/`macos-private-api`, `tauri-plugin-notification`, `tauri-plugin-dialog`, `tauri-plugin-opener`, `tokio`, `serde`, `serde_json`, `anyhow`, `tracing`, `tracing-subscriber`, `tracing-appender`, `url`, `jni` on android).
   - Gate desktop-only plugins and crates under `[target.'cfg(not(any(target_os = "android", target_os = "ios")))'.dependencies]`: `prism-native-host`, `tauri` (`tray-icon` feature), `tauri-plugin-single-instance`, `tauri-plugin-autostart`, `tauri-plugin-window-state`, `tauri-plugin-global-shortcut`, `tauri-plugin-updater`, `tauri-plugin-process`, `window-vibrancy`, `arboard`.
2. **`app/src-tauri/src/lib.rs` & `main.rs`**:
   - Move core app setup, commands, and `#[cfg_attr(mobile, tauri::mobile_entry_point)] pub fn run()` into `lib.rs`; `main.rs` simply calls `prism_app_lib::run()`.
   - Gate desktop modules (`appimage`, `dragged`, `integration`, `packaged`, `sound`, `tray`, `updates`, `windows`) behind `#[cfg(not(any(target_os = "android", target_os = "ios")))]`.
   - Add `#[cfg(target_os = "android")] mod android;` implementing:
     - `PrismAndroid` Tauri plugin registration (`api.register_android_plugin("dev.prism.manager", "PrismAndroidPlugin")`) + JNI `rustls_platform_verifier` initialization.
     - Storage path setup from Android plugin / `app.path()` into `PRISM_DATA_DIR` and `PRISM_DOWNLOAD_DIR` before `Core::start`.
     - Pending/live Share & View Intent forwarding (`handle_shared_intent(url_or_path)`) into `Core::capture` / `CoreEvent::OpenRoute` (emits `"open-route"` to the single WebView so `Capture`, `Torrent`, `Video`, or `Model` sheet opens automatically).
     - `CoreEvent` bridge that pushes aggregated active count, download speed, and progress percentage to Kotlin `PrismForegroundService` (throttled to <= 2 Hz while active, stops service cleanly when idle).
     - Android-safe stubs/implementations for `commands.rs`: `open_window` emits `"open-route"` to the main WebView on mobile; `clipboard_read`/`write` delegate to Android `ClipboardManager` via plugin or WebView; `open_item`/`reveal_item`/`open_path` invoke Android `Intent.ACTION_VIEW` via `FileProvider` / `DocumentsUI`; `set_autostart` & `toggle_mini` are safe no-ops on Android.
3. **`app/src-tauri/capabilities/` & `tauri.conf.json` / `tauri.android.conf.json`**:
   - Move window-management & autostart permissions out of `default.json` into `capabilities/desktop.json` (`"platforms": ["linux", "macOS", "windows"]`).
   - Add `capabilities/mobile.json` (`"platforms": ["android", "iOS"]`) with `core:default`, `dialog:default`, `opener:default`, `notification:default`, and `prism-android:default` permissions.
   - Add `app/src-tauri/tauri.android.conf.json` configuring `minSdkVersion: 24`, single `main` window without `decorations: false` / `transparent: true` desktop assumptions (`decorations: true`, `transparent: false` or standard mobile webview), and safe CSP.
4. **Android Project (`app/src-tauri/gen/android/`)**:
   - Complete Gradle wrapper + `build.gradle.kts` + `app/build.gradle.kts` (with `rustls-platform-verifier` Maven repo + `Cargo.lock` version provider, `compileSdk = 35`/`36`, `minSdk = 24`, `targetSdk = 35`, `androidx.core:core-ktx`, `androidx.appcompat`, `androidx.webkit`, `tauri` Rust/NDK gradle plugin integration).
   - `AndroidManifest.xml`: `INTERNET`, `ACCESS_NETWORK_STATE`, `ACCESS_WIFI_STATE`, `CHANGE_WIFI_MULTICAST_STATE` (for Prism Send mDNS), `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_DATA_SYNC`, `POST_NOTIFICATIONS`, `WAKE_LOCK`, `READ_EXTERNAL_STORAGE` / `WRITE_EXTERNAL_STORAGE` (`maxSdkVersion="28"`), `MainActivity` with `launchMode="singleTask"` + `ACTION_SEND` (`text/plain`, `application/x-bittorrent`), `ACTION_VIEW` (`http`, `https`, `magnet`, `.torrent`), `PrismDownloadService` (`foregroundServiceType="dataSync"`), `FileProvider`.
   - Kotlin sources under `app/src-tauri/gen/android/app/src/main/java/dev/prism/manager/`:
     - `MainActivity.kt`: extends `TauriActivity`, enables edge-to-edge dark/light bars, initializes `rustls-platform-verifier` JNI, caches cold-start & `onNewIntent` shared URLs/files, requests `POST_NOTIFICATIONS` on Android 13+.
     - `PrismAndroidPlugin.kt`: `@TauriPlugin` exposing `getDirs`, `takePendingIntents`, `updateDownloadNotification`, `openFileWithSystem`, `revealDownloadsFolder`, `readClipboard`, `writeClipboard`, `vibrateHaptic`.
     - `PrismDownloadService.kt`: Android `Service` managing `NotificationChannel("prism_downloads")`, updating live progress notification with Pause All / Open actions, holding `PARTIAL_WAKE_LOCK` + `WifiLock` only while active.
   - Launcher icons copied/scaled from `assets/brand/png/` into `mipmap-*` + adaptive icon XML + `file_paths.xml` + `strings.xml`.

### 4.3 Mobile React UI (`app/src/`)

1. **Mobile Shell Detection & Single-WebView Routing**:
   - `app/src/lib/platform.ts`: add `IS_ANDROID`, `IS_MOBILE_SHELL` (true on Android, or viewport `<= 760px` with coarse pointer / `?mobile=1` override), and reactive `useIsMobile()` hook.
   - `app/src/lib/mobileNav.ts`: Zustand store managing `activeTab` (`"downloads" | "queues" | "tools" | "settings"`), `routeStack` (for full/bottom sheets that replace the 12 desktop windows: `addurl`, `capture`, `video`, `torrent`, `torrentfiles`, `model`, `batch`, `details`, `complete`, `send`, `tools`, `scheduler`, `grabber`, `whatsnew`, `guide`, plus `actionMenu` for item actions!).
   - `app/src/lib/api.ts`: intercept `openWindow`, `openDetails`, `openTools`, `openSend`, and desktop-only actions cleanly when `isMobileShell()` is active, pushing to `useMobileNav` instead of spawning secondary OS windows; listen for `"open-route"` events from Android Share/View intents!
2. **ExpoKit-Inspired Obsidian Glass Mobile Components (`app/src/components/mobile/`)**:
   - `MobileBottomNav.tsx`: floating frosted-glass capsule (`Obsidian Glass` `.glass-strong` + specular rim) with 4 tabs (`Downloads`, `Queues`, `Hub` [Send & Tools], `Settings`), spring-animated pill indicator (`motion/react` spring), active-download count badge, and integrated `+` primary action button.
   - `MobileBottomSheet.tsx`: draggable spring bottom sheet (`motion/react` drag + velocity snap + scrim) with grabber pill, sticky header, keyboard-safe scrolling, and `env(safe-area-inset-bottom)` footer.
   - `MobileActionSheet.tsx`: replaces right-click floating `MenuHost` on touch devices with a spring-animated bottom action sheet showing large tap rows (`Open`, `Share / Send`, `Resume/Pause`, `Details`, `Queue`, `Category`, `Delete`).
   - `MobileTopBar.tsx`: mobile header replacing desktop `Toolbar` + `TitleRow` clutter: shows brand/title, active aggregate speed badge, expandable search field, status filter chips strip (`All`, `Active`, `Waiting`, `Completed`, `Failed`), and quick filter/view switcher (categories, trash, queues).
   - `MobileDownloadList.tsx`: virtualized touch-friendly card list inside `DownloadTable.tsx` when `useIsMobile()` is true — displays `FileTile` (40px), filename, host + size/category meta, live progress bar (`ProgressBar`), status/speed/ETA readout, single-tap primary action (Pause/Resume/Open) + tap card to open `Details` sheet + long-press or `...` button to open `MobileActionSheet`, plus multi-select toolbar when in selection mode.
3. **Adaptive Mobile Views & Styles (`app/src/styles/mobile.css`)**:
   - Import `mobile.css` after `shell.css`, `main.css`, `sheets.css`, `windows.css`, `send.css`.
   - Use `100dvh`, `env(safe-area-inset-top)`, `env(safe-area-inset-bottom)`, `touch-action: manipulation`, and `>= 44px` tap targets under `[data-mobile="true"]` / `@media (max-width: 760px)`.
   - Adapt `MainWindow`, `WindowFrame` (renders as `MobileBottomSheet` or full-height mobile screen when inside mobile stack instead of `preview-desktop` / desktop caption bar!), `Modal` (renders as bottom sheet on mobile), `ToastHost` (positions cleanly above `MobileBottomNav`), `DetailsWindow` (touch-scrollable tabs: Overview + Live Chart, Connections/Peers, Info), `SettingsSheet` (section list -> drill-down page on mobile, hiding desktop-only sections like `browser` extension, `shortcuts`, tray/autostart rows while showing Android-relevant info), `Onboarding` (Android-tailored Share-to-Prism + Notification setup).
   - Update `app/index.html` viewport to `width=device-width, initial-scale=1.0, viewport-fit=cover`.

### 4.4 Resolved Architectural Rulings (from Builder Review)

1. **Android Scoped Storage, `MediaStore` Export, and `content://` URIs**:
   - Active downloads stage via standard POSIX `std::fs` inside Android app-owned storage (`PRISM_DOWNLOAD_DIR` = `context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)` or `filesDir/downloads`), keeping `prism-engine`, `librqbit`, and `prism-core::archive` POSIX `PathBuf` I/O unchanged without requiring `MANAGE_EXTERNAL_STORAGE`.
   - On completion (`CoreEvent::ItemUpdated` / `Completed` hook on Android), Kotlin copies completed file(s) into public **`MediaStore.Downloads`** under `Download/Prism[/<Category>]` so files appear immediately in Android's Files/Downloads app, storing the exported `content://` URI (`exportUri` / lookup metadata) for `Intent.ACTION_VIEW` opening/sharing.
   - Arbitrary POSIX folder pickers (`pickFolder` / `Browse…`) are hidden on Android; users organize downloads via Prism's category subfolders (`Download/Prism/<Category>`).
   - `content://` URIs returned by `ACTION_SEND`/`ACTION_VIEW` or file pickers (`.torrent`, `Prism Send`, `Tools` ZIP, settings/list import) are copied/streamed by `PrismAndroidPlugin` via `ContentResolver` into `cacheDir/imported/` so Rust always receives a readable `PathBuf`.

2. **Video Sites, HLS/DASH, and `Tools` without FFmpeg / `yt-dlp`**:
   - **HLS/DASH**: Saving single-track `.ts` or unmuxed video + `.audio.<ext>` (`extra_files`) from `prism-engine` is accepted for v1; mobile `Details` and `Complete` sheets surface `extra_files` and the remux note clearly.
   - **Video-site URLs (`yt-dlp`)**: Adding/sharing video-page URLs on Android bypasses `yt-dlp` execution and presents a clear Android-specific notice explaining that `yt-dlp` site extraction is desktop-only in v1 while direct `.mp4`/`.m3u8`/`.mpd` stream links download natively.
   - **`Tools`**: On Android, FFmpeg-dependent `Convert` and `Make smaller` tabs are hidden/replaced by a pure-Rust **Pack into ZIP** mode (plus a brief note that FFmpeg media conversion is desktop-only in v1).

3. **Background Lifecycle, JNI `Core` Ownership, Scheduler, and `Prism Send`**:
   - Rust stores an `OnceLock<Core>` handle (`prism_app_lib::CORE_HANDLE`) so `PrismDownloadService` (`START_STICKY` foreground service) outlives `MainActivity`/WebView destruction when downloads are active and invokes `Core::pause_all()` directly via JNI (`nativePauseAll()`) when the user taps **Pause All** in the notification.
   - Queue schedules evaluate while the Prism service/process is alive; desktop power actions (`Sleep`, `Hibernate`, `Shutdown`, `Lock`, `Run command`, `Wake computer`) are hidden on Android (`IS_ANDROID`), leaving `Do nothing`, `Play sound`, and `Exit Prism`.
   - `Prism Send` (`SendService`) runs while the Send screen is open and keeps `PrismDownloadService` alive while a Send transfer is active, stopping discovery once the user leaves Send and no transfer is active.

4. **Distribution & Updates**:
   - `tauri-plugin-updater`, `updates.rs`, `UpdateBanner`, and the `Check for updates` settings row are excluded/hidden on Android (`#[cfg(not(target_os = "android"))]`), keeping the build compliant for both Google Play AAB and GitHub APK releases without off-store self-update prompts.

---

## 5. Verification Strategy

- Write Vitest unit tests covering new pure-TS mobile routing (`mobileNav.ts`), platform detection (`platform.ts`), and responsive/mobile logic, plus Rust unit tests covering Android-safe path resolution and platform fallbacks (`prism-core`).
- Because this offline VM lacks network access to `registry.npmjs.org`, `crates.io`, and `dl.google.com` (and has no NDK/node_modules/Cargo cache/emulator), final compilation (`npm ci && npm run build`, `cargo test`, `npx tauri android build`, `android run` / `android layout` / `android screen`) is documented clearly with exact commands for verification in a networked environment.
