package dev.prism.manager

import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {

    override val handleBackNavigation: Boolean = false

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
        )
        super.onCreate(savedInstanceState)
        onBackPressedDispatcher.addCallback(
            this,
            object : androidx.activity.OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    PrismAndroidPlugin.handleBackPress(this@MainActivity)
                }
            },
        )
        intent?.let { handleIncomingIntent(it, notifyNative = false) }
    }

    override fun onWebViewCreate(webView: android.webkit.WebView) {
        super.onWebViewCreate(webView)
        PrismAndroidPlugin.attachWebView(webView)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent, notifyNative = true)
    }

    private fun handleIncomingIntent(intent: Intent, notifyNative: Boolean) {
        if (PrismAndroidPlugin.captureIntent(this, intent) && notifyNative) {
            PrismAndroidPlugin.notifyIntentChanged()
        }
    }
}
