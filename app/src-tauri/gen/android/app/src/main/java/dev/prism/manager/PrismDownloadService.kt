package dev.prism.manager

import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import java.util.Locale

class PrismDownloadService : Service() {

    companion object {
        const val NOTIFICATION_ID = 4101
        const val ACTION_UPDATE = "dev.prism.manager.action.UPDATE_FOREGROUND"
        const val ACTION_STOP = "dev.prism.manager.action.STOP_FOREGROUND"
        const val ACTION_PAUSE_ALL = "dev.prism.manager.action.PAUSE_ALL"

        private const val EXTRA_ACTIVE_COUNT = "activeCount"
        private const val EXTRA_SPEED_BPS = "speedBps"
        private const val EXTRA_SEND_ACTIVE = "sendActive"

        @JvmStatic
        external fun nativePauseAll()

        @JvmStatic
        external fun nativeActiveCount(): Int

        fun sync(context: Context, activeCount: Int, speedBps: Long, sendActive: Boolean) {
            if (activeCount <= 0 && !sendActive) {
                context.startService(Intent(context, PrismDownloadService::class.java).apply {
                    action = ACTION_STOP
                })
                return
            }
            val intent = Intent(context, PrismDownloadService::class.java).apply {
                action = ACTION_UPDATE
                putExtra(EXTRA_ACTIVE_COUNT, activeCount)
                putExtra(EXTRA_SPEED_BPS, speedBps)
                putExtra(EXTRA_SEND_ACTIVE, sendActive)
            }
            ContextCompat.startForegroundService(context, intent)
        }
    }

    private var wakeLock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                releaseWakeLock()
                ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_PAUSE_ALL -> {
                try {
                    nativePauseAll()
                } catch (_: Throwable) {
                }
                releaseWakeLock()
                ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            else -> {
                val activeCount = intent?.getIntExtra(EXTRA_ACTIVE_COUNT, nativeActiveCount())
                    ?: nativeActiveCount()
                val speedBps = intent?.getLongExtra(EXTRA_SPEED_BPS, 0L) ?: 0L
                val sendActive = intent?.getBooleanExtra(EXTRA_SEND_ACTIVE, false) ?: false
                if (activeCount <= 0 && !sendActive) {
                    releaseWakeLock()
                    ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
                    stopSelf()
                    return START_NOT_STICKY
                }
                acquireWakeLock()
                val notification = buildNotification(activeCount, speedBps, sendActive)
                val fgType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                } else {
                    0
                }
                ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, fgType)
                return START_STICKY
            }
        }
    }

    override fun onDestroy() {
        releaseWakeLock()
        super.onDestroy()
    }

    private fun acquireWakeLock() {
        val lock = wakeLock ?: run {
            val pm = getSystemService(PowerManager::class.java) ?: return
            pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "prism:download_wakelock").apply {
                setReferenceCounted(false)
                wakeLock = this
            }
        }
        if (!lock.isHeld) {
            lock.acquire(4L * 60L * 60L * 1000L)
        }
    }

    private fun releaseWakeLock() {
        wakeLock?.let {
            if (it.isHeld) {
                it.release()
            }
        }
    }

    private fun buildNotification(activeCount: Int, speedBps: Long, sendActive: Boolean): android.app.Notification {
        val openIntent = PendingIntent.getActivity(
            this,
            1,
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val pauseIntent = PendingIntent.getService(
            this,
            2,
            Intent(this, PrismDownloadService::class.java).apply { action = ACTION_PAUSE_ALL },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val title = when {
            activeCount > 0 && sendActive -> "$activeCount downloads & LAN transfer active"
            activeCount == 1 -> "Downloading 1 file"
            activeCount > 1 -> "Downloading $activeCount files"
            else -> "Prism Send transfer active"
        }
        val body = if (speedBps > 0) {
            "Speed: ${formatRate(speedBps)}"
        } else {
            "Running in background"
        }
        val builder = NotificationCompat.Builder(this, PrismApplication.CHANNEL_PROGRESS)
            .setSmallIcon(R.drawable.ic_stat_prism)
            .setContentTitle(title)
            .setContentText(body)
            .setContentIntent(openIntent)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
        if (activeCount > 0) {
            builder.addAction(0, "Pause All", pauseIntent)
        }
        return builder.build()
    }

    private fun formatRate(bps: Long): String {
        val kb = 1024.0
        val mb = kb * 1024.0
        val gb = mb * 1024.0
        return when {
            bps >= gb -> String.format(Locale.US, "%.2f GB/s", bps / gb)
            bps >= mb -> String.format(Locale.US, "%.1f MB/s", bps / mb)
            bps >= kb -> String.format(Locale.US, "%.0f KB/s", bps / kb)
            else -> "$bps B/s"
        }
    }
}
