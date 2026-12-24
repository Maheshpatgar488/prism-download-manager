package dev.prism.manager

import android.Manifest
import android.app.Activity
import android.app.DownloadManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import android.webkit.WebView
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import app.tauri.PermissionState
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.util.UUID
import java.util.concurrent.Executors

@InvokeArg
class SyncForegroundArgs {
    var activeCount: Int = 0
    var speedBps: Long = 0
    var sendActive: Boolean = false
}

@InvokeArg
class ExportFileArg {
    var sourcePath: String = ""
    var fileName: String = ""
    var category: String = "other"
}

@InvokeArg
class ExportToDownloadsArgs {
    var itemId: String = ""
    var isTorrent: Boolean = false
    var removeStaging: Boolean = true
    var files: Array<ExportFileArg> = emptyArray()
}

@InvokeArg
class OpenTargetArgs {
    var itemId: String? = null
    var path: String = ""
}

@InvokeArg
class MaterializeArgs {
    var itemId: String? = null
    var paths: Array<String> = emptyArray()
}

@InvokeArg
class DeleteExportArgs {
    var itemId: String = ""
}

@InvokeArg
class PickFilesArgs {
    var multiple: Boolean = false
    var mimeTypes: Array<String> = arrayOf("*/*")
}

@InvokeArg
class ClipboardWriteArgs {
    var text: String = ""
}

@TauriPlugin(
    permissions = [
        Permission(strings = [Manifest.permission.POST_NOTIFICATIONS], alias = "notifications"),
    ],
)
class PrismAndroidPlugin(private val activity: Activity) : Plugin(activity) {

    data class PendingIntentData(
        val kind: String,
        val value: String? = null,
        val route: String? = null,
        val itemId: String? = null,
        val extraUrls: List<String> = emptyList(),
    )

    companion object {
        private const val PREFS_EXPORTS = "prism_exports"
        private val URL_REGEX = Regex("""(?:https?://|ftp://|magnet:\?)[^\s<>"'()\[\],;]+""", RegexOption.IGNORE_CASE)
        private val ioPool = Executors.newSingleThreadExecutor()

        @Volatile
        private var pendingIntent: PendingIntentData? = null

        @Volatile
        private var activeWebView: WebView? = null

        @Volatile
        private var lastBackPressMs: Long = 0L

        @JvmStatic
        external fun nativeOnIntent()

        fun attachWebView(webView: WebView) {
            activeWebView = webView
        }

        fun handleBackPress(activity: Activity) {
            val webView = activeWebView
            if (webView == null) {
                handleRootBack(activity)
                return
            }
            webView.post {
                webView.evaluateJavascript(
                    "(function(){try{return window.__prismAndroidBack?window.__prismAndroidBack():'exit';}catch(e){return 'exit';}})()",
                ) { raw ->
                    val handled = raw == "\"handled\"" || raw == "true"
                    if (handled) return@evaluateJavascript
                    if (webView.canGoBack()) {
                        webView.goBack()
                    } else {
                        handleRootBack(activity)
                    }
                }
            }
        }

        private fun handleRootBack(activity: Activity) {
            val now = android.os.SystemClock.elapsedRealtime()
            if (now - lastBackPressMs <= 2000L) {
                lastBackPressMs = 0L
                activity.moveTaskToBack(true)
            } else {
                lastBackPressMs = now
                android.widget.Toast.makeText(
                    activity,
                    "Press back again to exit",
                    android.widget.Toast.LENGTH_SHORT,
                ).show()
            }
        }

        fun notifyIntentChanged() {
            try {
                nativeOnIntent()
            } catch (_: Throwable) {
            }
        }

        fun captureIntent(context: Context, intent: Intent): Boolean {
            val action = intent.action ?: return false
            val completedId = intent.getStringExtra("completedDownloadId")
            if (!completedId.isNullOrBlank()) {
                pendingIntent = PendingIntentData(kind = "complete", itemId = completedId)
                return true
            }
            when (action) {
                Intent.ACTION_VIEW -> {
                    val uri = intent.data ?: return false
                    if (uri.scheme.equals("magnet", ignoreCase = true)) {
                        pendingIntent = PendingIntentData(kind = "torrent", value = uri.toString())
                        return true
                    }
                    if (uri.scheme.equals("content", ignoreCase = true) || uri.scheme.equals("file", ignoreCase = true)) {
                        val name = resolveDisplayName(context, uri) ?: uri.lastPathSegment ?: "download.torrent"
                        if (name.endsWith(".torrent", ignoreCase = true) ||
                            context.contentResolver.getType(uri) == "application/x-bittorrent"
                        ) {
                            val local = copyUriToCache(context, uri, name) ?: return false
                            pendingIntent = PendingIntentData(kind = "torrent", value = local.absolutePath)
                            return true
                        }
                        val local = copyUriToCache(context, uri, name) ?: return false
                        pendingIntent = PendingIntentData(kind = "url", value = "file://${local.absolutePath}")
                        return true
                    }
                    if (uri.scheme.equals("http", true) || uri.scheme.equals("https", true) || uri.scheme.equals("ftp", true)) {
                        pendingIntent = PendingIntentData(kind = "url", value = uri.toString())
                        return true
                    }
                }
                Intent.ACTION_SEND -> {
                    val stream = getParcelableUri(intent, Intent.EXTRA_STREAM)
                    if (stream != null) {
                        val name = resolveDisplayName(context, stream) ?: "shared.torrent"
                        val local = copyUriToCache(context, stream, name) ?: return false
                        val kind = if (name.endsWith(".torrent", ignoreCase = true)) "torrent" else "url"
                        val valStr = if (kind == "torrent") local.absolutePath else "file://${local.absolutePath}"
                        pendingIntent = PendingIntentData(kind = kind, value = valStr)
                        return true
                    }
                    val text = intent.getStringExtra(Intent.EXTRA_TEXT) ?: return false
                    val urls = URL_REGEX.findAll(text).map { it.value }.distinct().toList()
                    if (urls.size > 1) {
                        pendingIntent = PendingIntentData(kind = "batch", extraUrls = urls)
                        return true
                    } else if (urls.size == 1) {
                        val u = urls.first()
                        val kind = if (u.startsWith("magnet:", ignoreCase = true)) "torrent" else "url"
                        pendingIntent = PendingIntentData(kind = kind, value = u)
                        return true
                    }
                }
                Intent.ACTION_SEND_MULTIPLE -> {
                    val text = intent.getStringExtra(Intent.EXTRA_TEXT)
                    if (!text.isNullOrBlank()) {
                        val urls = URL_REGEX.findAll(text).map { it.value }.distinct().toList()
                        if (urls.isNotEmpty()) {
                            pendingIntent = if (urls.size == 1) {
                                PendingIntentData(kind = "url", value = urls.first())
                            } else {
                                PendingIntentData(kind = "batch", extraUrls = urls)
                            }
                            return true
                        }
                    }
                }
            }
            return false
        }

        @Suppress("DEPRECATION")
        private fun getParcelableUri(intent: Intent, key: String): Uri? {
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableExtra(key, Uri::class.java)
            } else {
                intent.getParcelableExtra(key)
            }
        }

        private fun resolveDisplayName(context: Context, uri: Uri): String? {
            if (uri.scheme.equals("file", ignoreCase = true)) {
                return uri.path?.let { File(it).name }
            }
            return try {
                context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                    ?.use { cursor ->
                        if (cursor.moveToFirst()) cursor.getString(0) else null
                    }
            } catch (_: Throwable) {
                null
            }
        }

        private fun sanitizeFileName(raw: String): String {
            val base = raw.replace(Regex("""[/\\:*?"<>|\u0000-\u001F]"""), "_").trim('.', ' ')
            return if (base.isEmpty()) "import_${System.currentTimeMillis()}" else base
        }

        fun copyUriToCache(context: Context, uri: Uri, hintName: String? = null): File? {
            return try {
                val baseDir = File(context.cacheDir, "imported").apply { mkdirs() }
                val subDir = File(baseDir, UUID.randomUUID().toString().take(8)).apply { mkdirs() }
                val name = sanitizeFileName(hintName ?: resolveDisplayName(context, uri) ?: "file.bin")
                val dest = File(subDir, name)
                context.contentResolver.openInputStream(uri)?.use { input ->
                    FileOutputStream(dest).use { output ->
                        input.copyTo(output, bufferSize = 64 * 1024)
                    }
                } ?: return null
                dest
            } catch (_: Throwable) {
                null
            }
        }
    }

    data class SafeInsetsData(
        val top: Int = 0,
        val bottom: Int = 0,
        val left: Int = 0,
        val right: Int = 0,
        val ime: Int = 0,
    )

    @Volatile
    private var hostWebView: WebView? = null

    @Volatile
    private var lastSafeInsets: SafeInsetsData = SafeInsetsData()

    private fun dimenDp(name: String): Int {
        val resId = activity.resources.getIdentifier(name, "dimen", "android")
        if (resId <= 0) return 0
        val px = activity.resources.getDimensionPixelSize(resId)
        val density = activity.resources.displayMetrics.density.coerceAtLeast(1f)
        return kotlin.math.ceil((px / density).toDouble()).toInt()
    }

    private fun computeInsets(insets: WindowInsetsCompat?): SafeInsetsData {
        val density = activity.resources.displayMetrics.density.coerceAtLeast(1f)
        val bars = insets?.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
        val ime = insets?.getInsets(WindowInsetsCompat.Type.ime())
        val rawTop = bars?.let { kotlin.math.ceil((it.top / density).toDouble()).toInt() } ?: 0
        val rawBottom = bars?.let { kotlin.math.ceil((it.bottom / density).toDouble()).toInt() } ?: 0
        val rawLeft = bars?.let { kotlin.math.ceil((it.left / density).toDouble()).toInt() } ?: 0
        val rawRight = bars?.let { kotlin.math.ceil((it.right / density).toDouble()).toInt() } ?: 0
        val rawIme = ime?.let { kotlin.math.ceil((it.bottom / density).toDouble()).toInt() } ?: 0
        val fallbackTop = dimenDp("status_bar_height").coerceAtLeast(24)
        val fallbackBottom = dimenDp("navigation_bar_height").coerceAtLeast(16)
        val next = SafeInsetsData(
            top = if (rawTop > 0) rawTop else lastSafeInsets.top.takeIf { it > 0 } ?: fallbackTop,
            bottom = if (rawBottom > 0) rawBottom else lastSafeInsets.bottom.takeIf { it > 0 } ?: fallbackBottom,
            left = if (rawLeft > 0) rawLeft else lastSafeInsets.left,
            right = if (rawRight > 0) rawRight else lastSafeInsets.right,
            ime = rawIme,
        )
        lastSafeInsets = next
        return next
    }

    private fun pushSafeInsets(webView: WebView, s: SafeInsetsData) {
        if (s.top <= 0 && s.bottom <= 0 && s.left <= 0 && s.right <= 0) return
        val js =
            "(function(){var r=document.documentElement;if(!r)return;" +
                "r.style.setProperty('--android-safe-top','${s.top}px');" +
                "r.style.setProperty('--android-safe-bottom','${s.bottom}px');" +
                "r.style.setProperty('--android-safe-left','${s.left}px');" +
                "r.style.setProperty('--android-safe-right','${s.right}px');" +
                "r.style.setProperty('--android-safe-ime','${s.ime}px');})();"
        webView.post {
            webView.evaluateJavascript(js, null)
        }
    }

    private fun syncCurrentInsets(webView: WebView) {
        val rootInsets = ViewCompat.getRootWindowInsets(webView)
            ?: activity.window?.decorView?.let { ViewCompat.getRootWindowInsets(it) }
        pushSafeInsets(webView, computeInsets(rootInsets))
    }

    override fun load(webView: WebView) {
        hostWebView = webView
        attachWebView(webView)
        webView.settings.apply {
            domStorageEnabled = true
            useWideViewPort = true
            loadWithOverviewMode = false
            textZoom = 100
        }
        ViewCompat.setOnApplyWindowInsetsListener(webView) { v, windowInsets ->
            pushSafeInsets(webView, computeInsets(windowInsets))
            ViewCompat.onApplyWindowInsets(v, windowInsets)
        }
        activity.window?.decorView?.let { decor ->
            ViewCompat.setOnApplyWindowInsetsListener(decor) { v, windowInsets ->
                pushSafeInsets(webView, computeInsets(windowInsets))
                ViewCompat.onApplyWindowInsets(v, windowInsets)
            }
        }
        webView.post {
            ViewCompat.requestApplyInsets(webView)
            activity.window?.decorView?.let { ViewCompat.requestApplyInsets(it) }
            syncCurrentInsets(webView)
        }
        webView.postDelayed({ syncCurrentInsets(webView) }, 150)
        webView.postDelayed({ syncCurrentInsets(webView) }, 600)
    }

    @Command
    fun getSafeInsets(invoke: Invoke) {
        activity.runOnUiThread {
            val target = hostWebView ?: activity.window?.decorView
            val rootInsets = target?.let { ViewCompat.getRootWindowInsets(it) }
                ?: activity.window?.decorView?.let { ViewCompat.getRootWindowInsets(it) }
            val s = computeInsets(rootInsets)
            hostWebView?.let { pushSafeInsets(it, s) }
            invoke.resolve(
                JSObject().apply {
                    put("top", s.top)
                    put("bottom", s.bottom)
                    put("left", s.left)
                    put("right", s.right)
                    put("ime", s.ime)
                },
            )
        }
    }

    override fun onNewIntent(intent: Intent) {
        if (captureIntent(activity, intent)) {
            notifyIntentChanged()
        }
    }

    @Command
    fun syncForegroundService(invoke: Invoke) {
        val args = invoke.parseArgs(SyncForegroundArgs::class.java)
        PrismDownloadService.sync(activity, args.activeCount, args.speedBps, args.sendActive)
        invoke.resolve(JSObject())
    }

    @Command
    fun takePendingIntent(invoke: Invoke) {
        val data = pendingIntent
        pendingIntent = null
        val ret = JSObject()
        if (data == null) {
            ret.put("hasIntent", false)
        } else {
            ret.put("hasIntent", true)
            ret.put("kind", data.kind)
            if (data.value != null) ret.put("value", data.value)
            if (data.route != null) ret.put("route", data.route)
            if (data.itemId != null) ret.put("itemId", data.itemId)
            if (data.extraUrls.isNotEmpty()) ret.put("extraUrls", JSONArray(data.extraUrls))
        }
        invoke.resolve(ret)
    }

    @Command
    fun exportToDownloads(invoke: Invoke) {
        val args = invoke.parseArgs(ExportToDownloadsArgs::class.java)
        ioPool.execute {
            try {
                val exportedEntries = JSONArray()
                val prefs = activity.getSharedPreferences(PREFS_EXPORTS, Context.MODE_PRIVATE)
                val editor = prefs.edit()
                for (entry in args.files) {
                    val src = File(entry.sourcePath)
                    if (!src.exists()) continue
                    if (src.isDirectory) {
                        val rootFolder = sanitizeSegment(entry.fileName.ifBlank { src.name })
                        src.walkTopDown().filter { it.isFile }.forEach { child ->
                            val relParent = child.parentFile?.relativeToOrSelf(src)?.path?.replace('\\', '/') ?: ""
                            val subPath = buildRelativeDownloadDir(entry.category, if (relParent == "." || relParent.isBlank()) rootFolder else "$rootFolder/$relParent")
                            val uri = writePublicFile(child, child.name, subPath)
                            if (uri != null) {
                                exportedEntries.put(
                                    JSONObject()
                                        .put("sourcePath", child.absolutePath)
                                        .put("contentUri", uri.toString())
                                        .put("fileName", child.name)
                                        .put("mimeType", mimeFor(child.name)),
                                )
                                editor.putString("path:${child.absolutePath}", uri.toString())
                            }
                        }
                    } else {
                        val subPath = buildRelativeDownloadDir(entry.category, null)
                        val displayName = entry.fileName.ifBlank { src.name }
                        val uri = writePublicFile(src, displayName, subPath)
                        if (uri != null) {
                            exportedEntries.put(
                                JSONObject()
                                    .put("sourcePath", src.absolutePath)
                                    .put("contentUri", uri.toString())
                                    .put("fileName", displayName)
                                    .put("mimeType", mimeFor(displayName)),
                            )
                            editor.putString("path:${src.absolutePath}", uri.toString())
                            if (args.removeStaging && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                                src.delete()
                            }
                        }
                    }
                }
                if (args.itemId.isNotBlank() && exportedEntries.length() > 0) {
                    editor.putString("item:${args.itemId}", exportedEntries.toString())
                }
                editor.apply()
                invoke.resolve(JSObject())
            } catch (t: Throwable) {
                invoke.reject(t.message ?: "Failed to export file to Downloads")
            }
        }
    }

    @Command
    fun openFile(invoke: Invoke) {
        val args = invoke.parseArgs(OpenTargetArgs::class.java)
        try {
            val (uri, mime) = resolvePlayableUri(args.itemId, args.path)
                ?: return invoke.reject("Downloaded file not found")
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, mime)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(Intent.createChooser(intent, "Open with").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            invoke.resolve(JSObject())
        } catch (t: Throwable) {
            invoke.reject(t.message ?: "No installed app can open this file")
        }
    }

    @Command
    fun shareFile(invoke: Invoke) {
        val args = invoke.parseArgs(OpenTargetArgs::class.java)
        try {
            val (uri, mime) = resolvePlayableUri(args.itemId, args.path)
                ?: return invoke.reject("Downloaded file not found")
            val intent = Intent(Intent.ACTION_SEND).apply {
                type = mime
                putExtra(Intent.EXTRA_STREAM, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            activity.startActivity(Intent.createChooser(intent, "Share file").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            invoke.resolve(JSObject())
        } catch (t: Throwable) {
            invoke.reject(t.message ?: "Could not open share sheet")
        }
    }

    @Command
    fun revealDownloads(invoke: Invoke) {
        try {
            val intent = Intent(DownloadManager.ACTION_VIEW_DOWNLOADS).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity.startActivity(intent)
            invoke.resolve(JSObject())
        } catch (t: Throwable) {
            invoke.reject(t.message ?: "Could not open Android Downloads app")
        }
    }

    @Command
    fun materializeExport(invoke: Invoke) {
        val args = invoke.parseArgs(MaterializeArgs::class.java)
        ioPool.execute {
            try {
                val prefs = activity.getSharedPreferences(PREFS_EXPORTS, Context.MODE_PRIVATE)
                for (path in args.paths) {
                    val file = File(path)
                    if (file.exists()) continue
                    val uriStr = findContentUri(prefs, args.itemId, path)
                        ?: return@execute invoke.reject("Exported file is missing for $path")
                    file.parentFile?.mkdirs()
                    activity.contentResolver.openInputStream(Uri.parse(uriStr))?.use { input ->
                        FileOutputStream(file).use { output ->
                            input.copyTo(output, bufferSize = 64 * 1024)
                        }
                    } ?: return@execute invoke.reject("Cannot read exported copy from Downloads")
                }
                invoke.resolve(JSObject())
            } catch (t: Throwable) {
                invoke.reject(t.message ?: "Could not restore file from Downloads")
            }
        }
    }

    @Command
    fun deleteExported(invoke: Invoke) {
        val args = invoke.parseArgs(DeleteExportArgs::class.java)
        ioPool.execute {
            try {
                val prefs = activity.getSharedPreferences(PREFS_EXPORTS, Context.MODE_PRIVATE)
                val raw = prefs.getString("item:${args.itemId}", null)
                if (raw != null) {
                    val arr = JSONArray(raw)
                    val editor = prefs.edit()
                    for (i in 0 until arr.length()) {
                        val obj = arr.getJSONObject(i)
                        val uriStr = obj.optString("contentUri")
                        val srcPath = obj.optString("sourcePath")
                        if (uriStr.startsWith("content://")) {
                            try {
                                activity.contentResolver.delete(Uri.parse(uriStr), null, null)
                            } catch (_: Throwable) {
                            }
                        }
                        if (srcPath.isNotBlank()) editor.remove("path:$srcPath")
                    }
                    editor.remove("item:${args.itemId}").apply()
                }
                invoke.resolve(JSObject())
            } catch (_: Throwable) {
                invoke.resolve(JSObject())
            }
        }
    }

    @Command
    fun pickImportFiles(invoke: Invoke) {
        val args = invoke.parseArgs(PickFilesArgs::class.java)
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, args.multiple)
            val mimes = args.mimeTypes.filter { it.isNotBlank() }
            if (mimes.isEmpty()) {
                type = "*/*"
            } else if (mimes.size == 1) {
                type = mimes.first()
            } else {
                type = "*/*"
                putExtra(Intent.EXTRA_MIME_TYPES, mimes.toTypedArray())
            }
        }
        startActivityForResult(invoke, intent, "onPickFilesResult")
    }

    @ActivityCallback
    fun onPickFilesResult(invoke: Invoke, result: ActivityResult) {
        if (result.resultCode != Activity.RESULT_OK || result.data == null) {
            invoke.resolve(JSObject().apply { put("paths", JSONArray()) })
            return
        }
        val data = result.data!!
        val uris = mutableListOf<Uri>()
        data.clipData?.let { clip ->
            for (i in 0 until clip.itemCount) {
                clip.getItemAt(i)?.uri?.let { uris.add(it) }
            }
        }
        if (uris.isEmpty()) {
            data.data?.let { uris.add(it) }
        }
        ioPool.execute {
            val copied = uris.mapNotNull { copyUriToCache(activity, it)?.absolutePath }
            invoke.resolve(JSObject().apply { put("paths", JSONArray(copied)) })
        }
    }

    @Command
    fun clipboardRead(invoke: Invoke) {
        activity.runOnUiThread {
            val cm = activity.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            val text = cm?.primaryClip?.takeIf { it.itemCount > 0 }
                ?.getItemAt(0)
                ?.coerceToText(activity)
                ?.toString()
                ?: ""
            invoke.resolve(JSObject().apply { put("text", text) })
        }
    }

    @Command
    fun clipboardWrite(invoke: Invoke) {
        val args = invoke.parseArgs(ClipboardWriteArgs::class.java)
        activity.runOnUiThread {
            val cm = activity.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
            cm?.setPrimaryClip(ClipData.newPlainText("Prism", args.text))
            invoke.resolve(JSObject())
        }
    }

    @Command
    fun checkNotifications(invoke: Invoke) {
        val granted = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            getPermissionState("notifications") == PermissionState.GRANTED
        invoke.resolve(JSObject().apply { put("granted", granted) })
    }

    @Command
    fun requestNotifications(invoke: Invoke) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            getPermissionState("notifications") == PermissionState.GRANTED
        ) {
            invoke.resolve(JSObject().apply { put("granted", true) })
            return
        }
        requestPermissionForAlias("notifications", invoke, "onNotificationsPermission")
    }

    @PermissionCallback
    fun onNotificationsPermission(invoke: Invoke) {
        val granted = getPermissionState("notifications") == PermissionState.GRANTED
        invoke.resolve(JSObject().apply { put("granted", granted) })
    }

    private fun resolvePlayableUri(itemId: String?, path: String): Pair<Uri, String>? {
        val local = File(path)
        val mime = mimeFor(local.name.ifBlank { path })
        if (local.exists() && local.isFile) {
            val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", local)
            return uri to mime
        }
        val prefs = activity.getSharedPreferences(PREFS_EXPORTS, Context.MODE_PRIVATE)
        val uriStr = findContentUri(prefs, itemId, path) ?: return null
        return Uri.parse(uriStr) to mime
    }

    private fun findContentUri(prefs: android.content.SharedPreferences, itemId: String?, path: String): String? {
        prefs.getString("path:$path", null)?.let { return it }
        if (!itemId.isNullOrBlank()) {
            prefs.getString("item:$itemId", null)?.let { raw ->
                val arr = JSONArray(raw)
                for (i in 0 until arr.length()) {
                    val obj = arr.getJSONObject(i)
                    val s = obj.optString("sourcePath")
                    if (s == path || arr.length() == 1 || File(s).name == File(path).name) {
                        return obj.optString("contentUri").takeIf { it.isNotBlank() }
                    }
                }
            }
        }
        return null
    }

    private fun writePublicFile(src: File, displayName: String, relPath: String): Uri? {
        val mime = mimeFor(displayName)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, displayName)
                put(MediaStore.Downloads.MIME_TYPE, mime)
                put(MediaStore.Downloads.RELATIVE_PATH, relPath)
                put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val resolver = activity.contentResolver
            val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: return null
            return try {
                resolver.openOutputStream(uri)?.use { out ->
                    FileInputStream(src).use { input ->
                        input.copyTo(out, bufferSize = 64 * 1024)
                    }
                } ?: throw IllegalStateException("Cannot open MediaStore output stream")
                val ready = ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }
                resolver.update(uri, ready, null, null)
                uri
            } catch (t: Throwable) {
                resolver.delete(uri, null, null)
                throw t
            }
        } else {
            @Suppress("DEPRECATION")
            val downloadsRoot = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
            val sub = relPath.removePrefix(Environment.DIRECTORY_DOWNLOADS).trimStart('/')
            val destDir = if (sub.isNotBlank()) File(downloadsRoot, sub) else downloadsRoot
            destDir.mkdirs()
            val dest = uniqueFile(destDir, displayName)
            FileInputStream(src).use { input ->
                FileOutputStream(dest).use { out ->
                    input.copyTo(out, bufferSize = 64 * 1024)
                }
            }
            MediaScannerConnection.scanFile(activity, arrayOf(dest.absolutePath), arrayOf(mime), null)
            return FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", dest)
        }
    }

    private fun uniqueFile(dir: File, name: String): File {
        var candidate = File(dir, name)
        if (!candidate.exists()) return candidate
        val dot = name.lastIndexOf('.')
        val stem = if (dot > 0) name.substring(0, dot) else name
        val ext = if (dot > 0) name.substring(dot) else ""
        var n = 2
        while (candidate.exists()) {
            candidate = File(dir, "$stem ($n)$ext")
            n++
        }
        return candidate
    }

    private fun buildRelativeDownloadDir(category: String, extraSubdir: String?): String {
        val catSegment = categoryLabel(category)
        val base = Environment.DIRECTORY_DOWNLOADS + "/Prism" +
            if (catSegment != null) "/$catSegment" else ""
        return if (!extraSubdir.isNullOrBlank()) "$base/$extraSubdir" else base
    }

    private fun categoryLabel(category: String): String? {
        return when (category.lowercase()) {
            "", "other", "general" -> null
            "compressed" -> "Archives"
            "programs" -> "Apps"
            "documents" -> "Documents"
            "music" -> "Music"
            "video" -> "Video"
            "models" -> "Models"
            else -> sanitizeSegment(category.replaceFirstChar { it.uppercase() })
        }
    }

    private fun sanitizeSegment(s: String): String {
        return s.replace(Regex("""[/\\:*?"<>|\u0000-\u001F]"""), "_").trim('.', ' ')
    }

    private fun mimeFor(name: String): String {
        val ext = name.substringAfterLast('.', "").lowercase()
        if (ext.isEmpty()) return "application/octet-stream"
        return when (ext) {
            "torrent" -> "application/x-bittorrent"
            "mkv" -> "video/x-matroska"
            "mp4" -> "video/mp4"
            "ts" -> "video/mp2t"
            "aac" -> "audio/aac"
            "flac" -> "audio/flac"
            "zip" -> "application/zip"
            "7z" -> "application/x-7z-compressed"
            else -> MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"
        }
    }
}
