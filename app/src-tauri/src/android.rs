//! Android platform bridge: JNI bootstrap (`rustls-platform-verifier`), foreground service sync,
//! Scoped Storage (`MediaStore.Downloads`) export/materialization, SAF pickers, and share/view intents.

use jni::EnvUnowned;
use jni::errors::ThrowRuntimeExAndDefault;
use jni::objects::{JClass, JObject};
use jni::sys::jint;
use prism_core::events::CaptureSource;
use prism_core::manager::{Core, NewItem};
use prism_core::model::{DownloadItem, ItemKind};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{AppHandle, Emitter, Manager, Runtime};

/// Tauri mobile plugin handle bridging Rust commands and background core events to `PrismAndroidPlugin.kt`.
pub struct AndroidBridge<R: Runtime>(pub PluginHandle<R>);

pub fn init_plugin<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("prism-android")
        .setup(|app, api| {
            let handle = api.register_android_plugin("dev.prism.manager", "PrismAndroidPlugin")?;
            app.manage(AndroidBridge(handle));
            Ok(())
        })
        .build()
}

fn bridge(app: &AppHandle) -> Result<&AndroidBridge<tauri::Wry>, String> {
    app.try_state::<AndroidBridge<tauri::Wry>>()
        .map(|s| s.inner())
        .ok_or_else(|| "Android bridge is not initialized".to_string())
}

// ----- JNI entry points invoked from Kotlin -----------------------------------------------

/// Called once inside `PrismApplication.onCreate()` right after `Os.setenv(...)` sets
/// `PRISM_DATA_DIR`, `PRISM_DOWNLOAD_DIR`, and `PRISM_IMPORT_CACHE_DIR`.
#[unsafe(no_mangle)]
pub extern "system" fn Java_dev_prism_manager_PrismApplication_nativeInitTls<'caller>(
    mut unowned_env: EnvUnowned<'caller>,
    _class: JClass<'caller>,
    context: JObject<'caller>,
) {
    static INIT: std::sync::Once = std::sync::Once::new();
    INIT.call_once(|| {
        unowned_env
            .with_env(|env| rustls_platform_verifier::android::init_with_env(env, context))
            .resolve::<ThrowRuntimeExAndDefault>();
    });
}

/// Invoked when the user taps "Pause All" inside the Android foreground service notification.
#[unsafe(no_mangle)]
pub extern "system" fn Java_dev_prism_manager_PrismDownloadService_nativePauseAll<'caller>(
    _env: EnvUnowned<'caller>,
    _class: JClass<'caller>,
) {
    if let Some(core) = crate::CORE_HANDLE.get() {
        core.pause_all();
    }
}

/// Queried by `PrismDownloadService` to verify how many downloads remain active.
#[unsafe(no_mangle)]
pub extern "system" fn Java_dev_prism_manager_PrismDownloadService_nativeActiveCount<'caller>(
    _env: EnvUnowned<'caller>,
    _class: JClass<'caller>,
) -> jint {
    crate::CORE_HANDLE
        .get()
        .map_or(0, |c| c.active_count() as jint)
}

/// Invoked from `PrismAndroidPlugin.onNewIntent` when a new `VIEW`/`SEND`/notification intent lands.
#[unsafe(no_mangle)]
pub extern "system" fn Java_dev_prism_manager_PrismAndroidPlugin_nativeOnIntent<'caller>(
    _env: EnvUnowned<'caller>,
    _class: JClass<'caller>,
) {
    if let Some(app) = crate::APP_HANDLE.get() {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            consume_pending_intent(&app).await;
        });
    }
}

// ----- Payloads exchanged with Kotlin -----------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ForegroundPayload {
    active_count: usize,
    speed_bps: u64,
    send_active: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportFileEntry {
    source_path: String,
    file_name: String,
    category: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportPayload {
    item_id: String,
    is_torrent: bool,
    remove_staging: bool,
    files: Vec<ExportFileEntry>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenTargetPayload {
    item_id: Option<String>,
    path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MaterializePayload {
    item_id: Option<String>,
    paths: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DeleteExportPayload {
    item_id: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct PickFilesPayload {
    multiple: bool,
    mime_types: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PickFilesResponse {
    paths: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TextResponse {
    text: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ClipboardWritePayload {
    text: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PermissionResponse {
    granted: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PendingIntentPayload {
    has_intent: bool,
    kind: Option<String>,
    value: Option<String>,
    route: Option<String>,
    item_id: Option<String>,
    extra_urls: Option<Vec<String>>,
}

#[derive(Serialize)]
struct EmptyPayload {}

#[derive(Deserialize)]
struct EmptyResponse {}

// ----- Native service & export hooks ------------------------------------------------------

pub async fn sync_foreground_service(
    app: &AppHandle,
    active_count: usize,
    speed_bps: u64,
    send_active: bool,
) {
    let Ok(b) = bridge(app) else {
        return;
    };
    let payload = ForegroundPayload {
        active_count,
        speed_bps,
        send_active,
    };
    if let Err(e) = b
        .0
        .run_mobile_plugin_async::<EmptyResponse>("syncForegroundService", payload)
        .await
    {
        tracing::warn!("android foreground sync failed: {e}");
    }
}

/// Exports finished files from internal staging (`files/downloads`) to Android public
/// `MediaStore.Downloads` (`Download/Prism[/<Category>]`), preserving sidecar tracks (`extra_files`)
/// or torrent directories, and removes private staging on single-file non-archive HTTP/Video items.
pub async fn export_completed(app: &AppHandle, item: &DownloadItem, extract_archives: bool) {
    let Ok(b) = bridge(app) else {
        return;
    };
    let primary = item.path();
    let mut files = vec![ExportFileEntry {
        source_path: primary.to_string_lossy().into_owned(),
        file_name: item.file_name.clone(),
        category: item.category.clone(),
    }];
    for extra in &item.extra_files {
        let name = extra
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| "audio.bin".to_string());
        files.push(ExportFileEntry {
            source_path: extra.to_string_lossy().into_owned(),
            file_name: name,
            category: item.category.clone(),
        });
    }
    let is_torrent = item.kind == ItemKind::Torrent;
    let is_auto_extract_archive =
        extract_archives && prism_core::archive::is_archive_name(&item.file_name);
    let payload = ExportPayload {
        item_id: item.id.clone(),
        is_torrent,
        remove_staging: !is_torrent && !is_auto_extract_archive,
        files,
    };
    if let Err(e) = b
        .0
        .run_mobile_plugin_async::<EmptyResponse>("exportToDownloads", payload)
        .await
    {
        tracing::warn!("android exportToDownloads failed for {}: {e}", item.id);
    }
}

pub async fn consume_pending_intent(app: &AppHandle) {
    let Ok(b) = bridge(app) else {
        return;
    };
    let pending = match b
        .0
        .run_mobile_plugin_async::<PendingIntentPayload>("takePendingIntent", EmptyPayload {})
        .await
    {
        Ok(p) => p,
        Err(e) => {
            tracing::warn!("takePendingIntent failed: {e}");
            return;
        }
    };
    if !pending.has_intent {
        return;
    }
    let Some(core) = app.try_state::<Core>().map(|s| s.inner().clone()) else {
        return;
    };
    match pending.kind.as_deref() {
        Some("torrent") => {
            if let Some(target) = pending.value {
                let _ = crate::windows::open(app, "torrent", Some(&crate::encode_path(&target)));
            }
        }
        Some("batch") => {
            if let Some(urls) = pending.extra_urls.filter(|u| !u.is_empty()) {
                let entries = urls
                    .into_iter()
                    .map(|url| prism_core::events::BatchEntry {
                        url,
                        ..Default::default()
                    })
                    .collect();
                core.open_batch("Shared links".into(), None, entries);
            }
        }
        Some("url") => {
            if let Some(url) = pending.value {
                core.capture(
                    NewItem {
                        url,
                        ..Default::default()
                    },
                    CaptureSource::Manual,
                );
            }
        }
        Some("complete") => {
            let _ = app.emit(
                "open-route",
                serde_json::json!({
                    "kind": "complete",
                    "id": pending.item_id,
                }),
            );
        }
        Some("route") => {
            if let Some(route) = pending.route {
                let _ = app.emit(
                    "open-route",
                    serde_json::json!({
                        "kind": route,
                        "id": pending.item_id,
                    }),
                );
            }
        }
        _ => {}
    }
}

pub async fn open_target(
    app: &AppHandle,
    item_id: Option<&str>,
    path: &Path,
) -> Result<(), String> {
    let b = bridge(app)?;
    b.0.run_mobile_plugin_async::<EmptyResponse>(
        "openFile",
        OpenTargetPayload {
            item_id: item_id.map(str::to_string),
            path: path.to_string_lossy().into_owned(),
        },
    )
    .await
    .map(|_| ())
    .map_err(|e| e.to_string())
}

pub async fn reveal_target(
    app: &AppHandle,
    item_id: Option<&str>,
    path: &Path,
) -> Result<(), String> {
    let b = bridge(app)?;
    b.0.run_mobile_plugin_async::<EmptyResponse>(
        "revealDownloads",
        OpenTargetPayload {
            item_id: item_id.map(str::to_string),
            path: path.to_string_lossy().into_owned(),
        },
    )
    .await
    .map(|_| ())
    .map_err(|e| e.to_string())
}

pub async fn share_target(
    app: &AppHandle,
    item_id: Option<&str>,
    path: &Path,
) -> Result<(), String> {
    let b = bridge(app)?;
    b.0.run_mobile_plugin_async::<EmptyResponse>(
        "shareFile",
        OpenTargetPayload {
            item_id: item_id.map(str::to_string),
            path: path.to_string_lossy().into_owned(),
        },
    )
    .await
    .map(|_| ())
    .map_err(|e| e.to_string())
}

pub async fn materialize_paths(
    app: &AppHandle,
    item_id: Option<&str>,
    paths: &[PathBuf],
) -> Result<(), String> {
    if paths.iter().all(|p| p.exists()) {
        return Ok(());
    }
    let b = bridge(app)?;
    b.0.run_mobile_plugin_async::<EmptyResponse>(
        "materializeExport",
        MaterializePayload {
            item_id: item_id.map(str::to_string),
            paths: paths
                .iter()
                .map(|p| p.to_string_lossy().into_owned())
                .collect(),
        },
    )
    .await
    .map(|_| ())
    .map_err(|e| e.to_string())
}

pub async fn delete_exported(app: &AppHandle, item_id: &str) {
    let Ok(b) = bridge(app) else {
        return;
    };
    let _ = b
        .0
        .run_mobile_plugin_async::<EmptyResponse>(
            "deleteExported",
            DeleteExportPayload {
                item_id: item_id.to_string(),
            },
        )
        .await;
}

pub async fn pick_import_files(
    app: &AppHandle,
    multiple: bool,
    mime_types: Vec<String>,
) -> Result<Vec<String>, String> {
    let b = bridge(app)?;
    let res = b
        .0
        .run_mobile_plugin_async::<PickFilesResponse>(
            "pickImportFiles",
            PickFilesPayload {
                multiple,
                mime_types,
            },
        )
        .await
        .map_err(|e| e.to_string())?;
    Ok(res.paths)
}

pub async fn clipboard_read(app: &AppHandle) -> Result<String, String> {
    let b = bridge(app)?;
    let res = b
        .0
        .run_mobile_plugin_async::<TextResponse>("clipboardRead", EmptyPayload {})
        .await
        .map_err(|e| e.to_string())?;
    Ok(res.text)
}

pub async fn clipboard_write(app: &AppHandle, text: String) -> Result<(), String> {
    let b = bridge(app)?;
    b.0.run_mobile_plugin_async::<EmptyResponse>("clipboardWrite", ClipboardWritePayload { text })
        .await
        .map(|_| ())
        .map_err(|e| e.to_string())
}

pub async fn request_notifications(app: &AppHandle) -> Result<bool, String> {
    let b = bridge(app)?;
    let res = b
        .0
        .run_mobile_plugin_async::<PermissionResponse>("requestNotifications", EmptyPayload {})
        .await
        .map_err(|e| e.to_string())?;
    Ok(res.granted)
}

pub async fn check_notifications(app: &AppHandle) -> Result<bool, String> {
    let b = bridge(app)?;
    let res = b
        .0
        .run_mobile_plugin_async::<PermissionResponse>("checkNotifications", EmptyPayload {})
        .await
        .map_err(|e| e.to_string())?;
    Ok(res.granted)
}

pub async fn get_safe_insets(app: &AppHandle) -> Result<crate::commands::SafeInsets, String> {
    let b = bridge(app)?;
    b.0.run_mobile_plugin_async::<crate::commands::SafeInsets>("getSafeInsets", EmptyPayload {})
        .await
        .map_err(|e| e.to_string())
}
