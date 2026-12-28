package com.veil.vault

import android.app.admin.DeviceAdminReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.app.admin.DevicePolicyManager

/**
 * Device admin receiver — the component that `dpm set-device-owner` targets AND
 * the receiver the system calls when in-app work-profile provisioning completes.
 *
 * Two honest provisioning paths, no decoys:
 *  - Device Owner (via ADB): real launcher/Settings hiding in the primary user.
 *  - Profile Owner (self-provisioned Work Profile, no PC/root): Veil installs
 *    itself in the new profile; apps cloned there are genuinely hidden from the
 *    work launcher and work Settings via setApplicationHidden.
 *
 * It requests no other policies.
 */
class AdminReceiver : DeviceAdminReceiver() {

    override fun onProfileProvisioningComplete(context: Context, intent: Intent) {
        try {
            val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
            val admin = ComponentName(context, AdminReceiver::class.java)

            // Name the profile so the badged work section reads "Veil Vault".
            try { dpm.setProfileName(admin, "Veil Vault") } catch (_: Exception) {}

            // Allow the personal (parent) instance to bounce into this profile
            // instance via the ACTION_OPEN_PROFILE cross-profile intent.
            try {
                dpm.addCrossProfileIntentFilter(
                    admin,
                    VeilPlugin.ACTION_OPEN_PROFILE,
                    Intent.CATEGORY_DEFAULT,
                    DevicePolicyManager.FLAG_PARENT_CAN_ACCESS_MANAGED_PROFILE
                )
            } catch (_: Exception) {}

            // Open Veil inside the profile so the user lands in the true vault
            // (first launch there runs the pattern setup for this user).
            val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
            launch?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            if (launch != null) context.startActivity(launch)
        } catch (_: Exception) {
        }
    }
}
