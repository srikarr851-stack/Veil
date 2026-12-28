package com.veil.vault

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.net.Uri
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.app.admin.DevicePolicyManager
import android.provider.Settings
import android.util.Base64
import org.json.JSONObject
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.TimeUnit

/**
 * VeilNative — the only bridge between the fluid lock layer / Veil Manager web
 * UI and Android. No INTERNET permission exists in this app; nothing here can
 * reach the network.
 *
 * Responsibilities:
 *  - distinct haptic compositions (unlock snap, silent fail, menu pop, restore, panic, tick)
 *  - panic-shake detection via hardware accelerometer
 *  - Device Owner / Profile Owner real app hiding (setApplicationHidden /
 *    setPackagesSuspended), root best-effort fallback, and honest mode reporting
 *  - app launching, uninstall/app-info intents, icon extraction
 *  - biometric / device-credential gates for pattern re-record, reset and wipe
 *  - instant re-lock signaling when the app is backgrounded
 *  - FileProvider-based sharing of vault images
 */
@CapacitorPlugin(name = "VeilNative")
class VeilPlugin : Plugin() {

    companion object {
        @Volatile var locked: Boolean = true
            private set
        @Volatile var panicShake: Boolean = true
        @Volatile var relockBg: Boolean = true
        @Volatile private var pendingRelock: Boolean = false
        private const val SHAKE_THRESHOLD = 34f
        private const val SHAKE_MIN_INTERVAL_MS = 1200L
        /** Cross-profile action: parent instance → vault profile instance. */
        const val ACTION_OPEN_PROFILE = "com.veil.vault.OPEN_PROFILE"
    }

    private var sensorManager: SensorManager? = null
    private var shakeListener: SensorEventListener? = null
    private var lastShakeAt = 0L
    private val prev = FloatArray(3)
    private var hasPrev = false

    // ------------------------------------------------------------------ state

    @PluginMethod
    fun setLocked(call: PluginCall) {
        locked = call.getString("locked", "1") == "1"
        call.resolve()
    }

    @PluginMethod
    fun settingsSync(call: PluginCall) {
        try {
            val json = JSONObject(call.getString("json", "{}"))
            panicShake = json.optBoolean("panicShake", true)
            relockBg = json.optBoolean("relockBg", true)
            updateShakeListener()
            call.resolve()
        } catch (e: Exception) {
            call.reject("bad settings json")
        }
    }

    // ---------------------------------------------------------------- haptics

    @PluginMethod
    fun haptic(call: PluginCall) {
        val kind = call.getString("kind", "tick")
        val pattern: LongArray = when (kind) {
            "unlock" -> longArrayOf(0, 18, 70, 26, 55, 10)
            "silentFail" -> longArrayOf(0, 10, 90, 10)
            "menuPop" -> longArrayOf(0, 8)
            "restore" -> longArrayOf(0, 14, 50, 14, 50, 22)
            "panic" -> longArrayOf(0, 35, 60, 35, 60, 70)
            else -> longArrayOf(0, 5)
        }
        try { vibrate(pattern) } catch (_: Exception) {}
        call.resolve()
    }

    private fun vibrate(pattern: LongArray) {
        val vib: Vibrator = if (Build.VERSION.SDK_INT >= 31) {
            (context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager).defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            context.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
        }
        if (!vib.hasVibrator()) return
        vib.vibrate(VibrationEffect.createWaveform(pattern, -1))
    }

    // ------------------------------------------------------------- app lists

    @PluginMethod
    fun getInstalledApps(call: PluginCall) {
        val pm = context.packageManager
        val main = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val self = context.packageName
        val out = JSObject()
        val arr = com.getcapacitor.JSArray()
        try {
            val ris = pm.queryIntentActivities(main, 0)
            val seen = HashSet<String>()
            for (ri in ris) {
                val pkg = ri.activityInfo.packageName
                if (pkg == self || !seen.add(pkg)) continue
                val label = try { ri.loadLabel(pm).toString() } catch (e: Exception) { pkg }
                val o = JSObject()
                o.put("pkg", pkg)
                o.put("name", label)
                arr.put(o)
            }
            out.put("apps", arr)
            call.resolve(out)
        } catch (e: Exception) {
            call.reject("failed to list apps: ${e.message}")
        }
    }

    @PluginMethod
    fun getIcon(call: PluginCall) {
        val pkg = call.getString("pkg") ?: return call.reject("pkg required")
        val pm = context.packageManager
        val d = try { pm.getApplicationIcon(pkg) } catch (e: Exception) {
            call.resolve(JSObject().put("icon", JSONObject.NULL))
            return
        }
        try {
            val size = 96
            val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bmp)
            d.setBounds(0, 0, size, size)
            d.draw(canvas)
            val bos = ByteArrayOutputStream()
            bmp.compress(Bitmap.CompressFormat.PNG, 100, bos)
            bmp.recycle()
            val b64 = Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP)
            call.resolve(JSObject().put("icon", "data:image/png;base64,$b64"))
        } catch (e: Exception) {
            call.resolve(JSObject().put("icon", JSONObject.NULL))
        }
    }

    // -------------------------------------------------------- launch / system

    @PluginMethod
    fun launchApp(call: PluginCall) {
        val pkg = call.getString("pkg") ?: return call.reject("pkg required")
        val pm = context.packageManager
        try {
            val intent = pm.getLaunchIntentForPackage(pkg)
            if (intent == null) {
                call.reject("no launch intent for $pkg")
                return
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
            activity?.startActivity(intent)
            call.resolve()
        } catch (e: Exception) {
            call.reject("launch failed: ${e.message}")
        }
    }

    @PluginMethod
    fun openUrl(call: PluginCall) {
        val url = call.getString("url") ?: return call.reject("url required")
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            activity?.startActivity(intent)
            call.resolve()
        } catch (e: Exception) {
            call.reject("open failed: ${e.message}")
        }
    }

    @PluginMethod
    fun uninstallApp(call: PluginCall) {
        val pkg = call.getString("pkg") ?: return call.reject("pkg required")
        try {
            val intent = Intent(Intent.ACTION_DELETE, Uri.parse("package:$pkg"))
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            activity?.startActivity(intent)
            call.resolve()
        } catch (e: Exception) {
            call.reject("uninstall failed: ${e.message}")
        }
    }

    @PluginMethod
    fun appInfo(call: PluginCall) {
        val pkg = call.getString("pkg") ?: return call.reject("pkg required")
        try {
            val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$pkg"))
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            activity?.startActivity(intent)
            call.resolve()
        } catch (e: Exception) {
            call.reject("app info failed: ${e.message}")
        }
    }

    // ------------------------------------------------------- hiding & status

    private fun dpm(): DevicePolicyManager =
        context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager

    private fun admin(): ComponentName = ComponentName(context, AdminReceiver::class.java)

    private fun isOwner(): Boolean {
        val self = context.packageName
        return try {
            dpm().isDeviceOwnerApp(self) || dpm().isProfileOwnerApp(self)
        } catch (e: Exception) { false }
    }

    @PluginMethod
    fun getMode(call: PluginCall) {
        val self = context.packageName
        val res = JSObject()
        val owner = try { dpm().isDeviceOwnerApp(self) } catch (e: Exception) { false }
        val profile = try { dpm().isProfileOwnerApp(self) } catch (e: Exception) { false }
        res.put("mode", when {
            owner -> "device-owner"
            profile -> "profile-owner"
            else -> "none"
        })
        res.put("label", when {
            owner -> "Device Owner"
            profile -> "Work Profile Vault"
            else -> "Vault Shortcut Only"
        })
        res.put("canHide", owner || profile)
        // work-profile self-provisioning availability (no PC, no root needed)
        res.put("canProvision", try {
            dpm().isProvisioningAllowed(DevicePolicyManager.ACTION_PROVISION_MANAGED_PROFILE)
        } catch (e: Exception) { false })
        // does this device already run a managed profile? (parent user: profiles > 1)
        res.put("hasManagedProfile", try {
            val um = context.getSystemService(Context.USER_SERVICE) as android.os.UserManager
            um.userProfiles.size > 1
        } catch (e: Exception) { false })
        call.resolve(res)
    }

    /**
     * Self-provision a managed work profile — no PC, no root.
     * Fires the Android system wizard (ACTION_PROVISION_MANAGED_PROFILE) with
     * Veil's AdminReceiver as the profile owner component. Once provisioned,
     * the in-profile Veil instance can clone apps in and hide them with
     * setApplicationHidden for real OS-level invisibility inside the profile.
     */
    @PluginMethod
    fun provisionWorkProfile(call: PluginCall) {
        val self = context.packageName
        if (isOwner()) {
            call.resolve(JSObject().put("status", "already")
                .put("message", "Veil already owns a managed space."))
            return
        }
        val allowed = try {
            dpm().isProvisioningAllowed(DevicePolicyManager.ACTION_PROVISION_MANAGED_PROFILE)
        } catch (e: Exception) { false }
        if (!allowed) {
            call.resolve(JSObject().put("status", "not-allowed")
                .put("message", "This device already has a work profile, or disallows provisioning."))
            return
        }
        val act = activity
        if (act == null) { call.reject("no activity"); return }
        try {
            val intent = Intent(DevicePolicyManager.ACTION_PROVISION_MANAGED_PROFILE)
            intent.putExtra(DevicePolicyManager.EXTRA_PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME,
                ComponentName(context, AdminReceiver::class.java))
            intent.putExtra(DevicePolicyManager.EXTRA_PROVISIONING_SKIP_ENCRYPTION, false)
            startActivityForResult(call, intent, "onProvisionResult")
        } catch (e: Exception) {
            call.resolve(JSObject().put("status", "failed")
                .put("message", e.message ?: "provisioning could not start"))
        }
    }

    @ActivityCallback
    fun onProvisionResult(call: PluginCall, result: androidx.activity.result.ActivityResult) {
        if (call == null) return
        if (result.resultCode == android.app.Activity.RESULT_OK) {
            call.resolve(JSObject().put("status", "ok")
                .put("message", "Profile created. Finish Android's setup, then open Veil inside the work section of your launcher."))
        } else {
            call.resolve(JSObject().put("status", "cancelled")
                .put("message", "Setup cancelled — nothing changed."))
        }
    }

    /**
     * Launch Veil's instance inside the managed work profile via the
     * cross-profile intent filter installed by AdminReceiver. The profile
     * instance is the true vault: its Veil Manager hides apps for real.
     */
    @PluginMethod
    fun openVaultProfile(call: PluginCall) {
        try {
            val intent = Intent(ACTION_OPEN_PROFILE)
                .addCategory(Intent.CATEGORY_DEFAULT)
                .setPackage(context.packageName)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            activity?.startActivity(intent)
            call.resolve()
        } catch (e: Exception) {
            call.reject("Could not route into the work profile. Open Veil from the work section of your launcher instead.")
        }
    }

    @PluginMethod
    fun hideApp(call: PluginCall) {
        val pkg = call.getString("pkg") ?: return call.reject("pkg required")
        val res = JSObject()
        val owner = isOwner()
        var ok = false
        if (owner) {
            ok = try {
                dpm().setApplicationHidden(admin(), pkg, true)
            } catch (e: Exception) {
                try { dpm().setPackagesSuspended(admin(), arrayOf(pkg), true); true } catch (e2: Exception) { false }
            }
            if (!ok) {
                // Profile-owner clone path: install the parent-profile copy into
                // the vault profile, then hide it there.
                ok = try {
                    dpm().installExistingPackage(admin(), pkg)
                    dpm().setApplicationHidden(admin(), pkg, true)
                } catch (e3: Exception) { false }
            }
            if (!ok) ok = tryRoot("pm hide $pkg")
        } else {
            ok = tryRoot("pm hide $pkg")
        }
        res.put("ok", ok)
        res.put("method", if (ok) (if (owner) "owner" else "root") else "unsupported")
        call.resolve(res)
    }

    @PluginMethod
    fun restoreApp(call: PluginCall) {
        val pkg = call.getString("pkg") ?: return call.reject("pkg required")
        val res = JSObject()
        val owner = isOwner()
        var ok = false
        if (owner) {
            ok = try {
                dpm().setApplicationHidden(admin(), pkg, false)
            } catch (e: Exception) {
                try { dpm().setPackagesSuspended(admin(), arrayOf(pkg), false); true } catch (e2: Exception) { false }
            }
            if (!ok) ok = tryRoot("pm unhide $pkg") || tryRoot("pm unsuspend $pkg")
        } else {
            ok = tryRoot("pm unhide $pkg") || tryRoot("pm unsuspend $pkg")
        }
        res.put("ok", ok)
        res.put("method", if (ok) (if (owner) "owner" else "root") else "unsupported")
        call.resolve(res)
    }

    /** Root best-effort path (`pm hide`/`pm suspend` via su). Never faked:
     *  reports ok only if the shell command actually succeeded. */
    private fun tryRoot(cmd: String): Boolean {
        return try {
            val p = ProcessBuilder("su", "-c", cmd).redirectErrorStream(true).start()
            val finished = p.waitFor(4, TimeUnit.SECONDS)
            try { p.destroy() } catch (_: Exception) {}
            finished && p.exitValue() == 0
        } catch (e: Exception) { false }
    }

    // ------------------------------------------------------------- biometrics

    @PluginMethod
    fun biometricGate(call: PluginCall) {
        val act = activity
        if (act == null) {
            call.resolve(JSObject().put("ok", false))
            return
        }
        val title = call.getString("title", "Verify it\u2019s you") ?: "Verify it\u2019s you"
        val sub = call.getString("subtitle", "") ?: ""
        val authenticators = BiometricManager.Authenticators.BIOMETRIC_WEAK or
                BiometricManager.Authenticators.DEVICE_CREDENTIAL
        val bm = BiometricManager.from(act)
        val can = bm.canAuthenticate(authenticators)
        if (can == BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE) {
            // no biometric hardware and no credential gate available — do not block
            call.resolve(JSObject().put("ok", true).put("reason", "no-hardware"))
            return
        }
        val prompt = BiometricPrompt(act, ContextCompat.getMainExecutor(act),
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    call.resolve(JSObject().put("ok", true))
                }
                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    call.resolve(JSObject().put("ok", false).put("code", errorCode))
                }
            })
        val info = BiometricPrompt.PromptInfo.Builder()
            .setTitle(title)
            .setSubtitle(sub)
            .setAllowedAuthenticators(authenticators)
            .build()
        try { prompt.authenticate(info) } catch (e: Exception) {
            call.resolve(JSObject().put("ok", false).put("reason", "prompt-failed"))
        }
    }

    // ------------------------------------------------------------ panic shake

    private fun updateShakeListener() {
        val sm = sensorManager ?: context.getSystemService(Context.SENSOR_SERVICE) as SensorManager
        sensorManager = sm
        if (panicShake) {
            if (shakeListener != null) return
            val sensor = sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER) ?: return
            val listener = object : SensorEventListener {
                override fun onSensorChanged(event: SensorEvent) {
                    val x = event.values[0]; val y = event.values[1]; val z = event.values[2]
                    if (hasPrev) {
                        val delta = Math.abs(x - prev[0]) + Math.abs(y - prev[1]) + Math.abs(z - prev[2])
                        if (delta > SHAKE_THRESHOLD) {
                            val now = System.currentTimeMillis()
                            if (now - lastShakeAt > SHAKE_MIN_INTERVAL_MS) {
                                lastShakeAt = now
                                fireJs("window.veilNativeOnShake && window.veilNativeOnShake()")
                            }
                        }
                    }
                    prev[0] = x; prev[1] = y; prev[2] = z
                    hasPrev = true
                }
                override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
            }
            shakeListener = listener
            sm.registerListener(listener, sensor, SensorManager.SENSOR_DELAY_GAME)
        } else if (shakeListener != null) {
            try { sm.unregisterListener(shakeListener) } catch (_: Exception) {}
            shakeListener = null
            hasPrev = false
        }
    }

    // ------------------------------------------------- background re-locking

    override fun handleOnPause() {
        super.handleOnPause()
        if (relockBg && !locked) {
            pendingRelock = true
            fireJs("window.veilNativeOnPause && window.veilNativeOnPause()")
        }
    }

    override fun handleOnResume() {
        super.handleOnResume()
        if (pendingRelock) {
            pendingRelock = false
            fireJs("window.veilNativeOnResume && window.veilNativeOnResume()")
        }
    }

    private fun fireJs(script: String) {
        val wv = try { bridge.webView } catch (e: Exception) { null }
        wv?.post { wv.evaluateJavascript(script, null) }
    }

    override fun load() {
        super.load()
        updateShakeListener()
    }

    // ------------------------------------------------------------ share image

    @PluginMethod
    fun shareImage(call: PluginCall) {
        val data = call.getString("data") ?: return call.reject("data required")
        val name = call.getString("name", "veil-image") ?: "veil-image"
        try {
            val meta = data.substringBefore(",", "")
            val b64 = data.substringAfter("base64,", "")
            if (b64.isEmpty()) { call.reject("not a base64 data url"); return }
            val bytes = Base64.decode(b64, Base64.DEFAULT)
            val mime = if (meta.contains("image/png")) "image/png" else "image/jpeg"
            val ext = if (mime == "image/png") "png" else "jpg"
            val file = File(context.cacheDir, "${name.replace(Regex("[^a-zA-Z0-9_-]"), "_")}.$ext")
            FileOutputStream(file).use { it.write(bytes) }
            val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
            val intent = Intent(Intent.ACTION_SEND).apply {
                type = mime
                putExtra(Intent.EXTRA_STREAM, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            val chooser = Intent.createChooser(intent, "Share via").apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            activity?.startActivity(chooser)
            call.resolve()
        } catch (e: Exception) {
            call.reject("share failed: ${e.message}")
        }
    }
}
