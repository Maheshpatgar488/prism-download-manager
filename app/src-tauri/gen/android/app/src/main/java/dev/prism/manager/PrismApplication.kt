package dev.prism.manager

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build
import android.system.Os
import java.io.File

class PrismApplication : Application() {

    companion object {
        const val CHANNEL_PROGRESS = "prism_progress"
        const val CHANNEL_COMPLETE = "prism_complete"
        const val CHANNEL_ALERTS = "prism_alerts"

        @JvmStatic
        external fun nativeInitTls(context: Context)
    }

    override fun onCreate() {
        super.onCreate()
        configurePaths()
        ensureNotificationChannels()
        System.loadLibrary("prism_app_lib")
        nativeInitTls(applicationContext)
    }

    private fun configurePaths() {
        val dataDir = filesDir.apply { mkdirs() }
        val stageDir = File(filesDir, "downloads").apply { mkdirs() }
        val importDir = File(cacheDir, "imported").apply { mkdirs() }
        try {
            Os.setenv("PRISM_DATA_DIR", dataDir.absolutePath, true)
            Os.setenv("PRISM_DOWNLOAD_DIR", stageDir.absolutePath, true)
            Os.setenv("PRISM_IMPORT_CACHE_DIR", importDir.absolutePath, true)
        } catch (_: Throwable) {
            // Best-effort env fallback; Core also checks files/downloads.
        }
    }

    private fun ensureNotificationChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val mgr = getSystemService(NotificationManager::class.java) ?: return
        mgr.createNotificationChannel(
            NotificationChannel(
                CHANNEL_PROGRESS,
                "Active Downloads",
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = "Live progress and controls for running downloads and transfers"
                setShowBadge(false)
            },
        )
        mgr.createNotificationChannel(
            NotificationChannel(
                CHANNEL_COMPLETE,
                "Completed Downloads",
                NotificationManager.IMPORTANCE_DEFAULT,
            ).apply {
                description = "Notifications when downloads finish"
            },
        )
        mgr.createNotificationChannel(
            NotificationChannel(
                CHANNEL_ALERTS,
                "Alerts & Errors",
                NotificationManager.IMPORTANCE_HIGH,
            ).apply {
                description = "Failures and attention-needed prompts"
            },
        )
    }
}
