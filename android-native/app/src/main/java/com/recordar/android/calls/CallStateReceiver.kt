package com.recordar.android.calls

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.telephony.TelephonyManager
import android.util.Log

/**
 * Fires when the phone call state changes. When a call becomes active it starts capture
 * through Shizuku; when the call ends it hands the finished file to [CallProcessingService].
 */
class CallStateReceiver : BroadcastReceiver() {
    companion object {
        private const val TAG = "RecordarCalls"
        const val ACTION_TEST_CAPTURE = "com.recordar.android.TEST_CAPTURE"
    }

    override fun onReceive(context: Context, intent: Intent) {
        val appContext = context.applicationContext
        if (intent.action == ACTION_TEST_CAPTURE) {
            // Diagnostic: adb shell am broadcast -n com.recordar.android/.calls.CallStateReceiver -a <action>
            val pending = goAsync()
            Thread {
                try {
                    val ready = CallCapture.waitForShizuku()
                    Log.i(TAG, "test capture: shizuku binder=$ready state=${CallCapture.shizukuState(appContext)}")
                    Log.i(TAG, "test capture: " + CallCapture.startCapture(appContext))
                } finally {
                    pending.finish()
                }
            }.start()
            return
        }
        if (intent.action != TelephonyManager.ACTION_PHONE_STATE_CHANGED) return
        val state = intent.getStringExtra(TelephonyManager.EXTRA_STATE) ?: return
        // Backup path for when the watcher service is not running (it normally sees the call first)
        CallCapture.onPhoneState(appContext, state, "broadcast")
        CallWatchService.sync(appContext)
    }
}
