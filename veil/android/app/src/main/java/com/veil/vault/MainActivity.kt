package com.veil.vault

import android.os.Bundle
import androidx.core.view.WindowCompat
import com.getcapacitor.BridgeActivity

/**
 * MainActivity — entry point.
 *
 * Back resistance: while the Veil lock layer is active (VeilPlugin.locked),
 * the native Back press is consumed here and the WebView never sees it —
 * the user cannot casually bypass the lock screen.
 *
 * What Android still permits (and Veil therefore never claims to block):
 * force-close from Recents, App Info, or `adb shell am force-stop`.
 */
class MainActivity : BridgeActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(VeilPlugin::class.java)
        super.onCreate(savedInstanceState)
        WindowCompat.enableEdgeToEdge(window)
    }

    @Deprecated("Deprecated in Java")
    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        if (VeilPlugin.locked) {
            // consume — stay on the fluid lock layer
            return
        }
        super.onBackPressed()
    }
}
