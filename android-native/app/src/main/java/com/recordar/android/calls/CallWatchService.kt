package com.recordar.android.calls

import android.Manifest
import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.telephony.TelephonyCallback
import android.telephony.TelephonyManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.recordar.android.MainActivity
import com.recordar.android.RecordarApplication

/**
 * Stays running while automatic call recording is on, so call state changes arrive
 * immediately. (Android delays phone-state broadcasts to apps that are only cached in
 * the background, which would make recordings start late or not at all.)
 */
class CallWatchService : Service() {
    private var callback: TelephonyCallback? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE
        )
        val notification: Notification = NotificationCompat.Builder(this, RecordarApplication.CHANNEL_RECORDING)
            .setSmallIcon(android.R.drawable.stat_sys_phone_call)
            .setContentTitle("Call recording is on")
            .setContentText("Recordar will record your phone calls")
            .setContentIntent(open)
            .setOngoing(true)
            .setSilent(true)
            .build()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        if (!CallCapture.isEnabled(this)) {
            stopSelf()
            return START_NOT_STICKY
        }
        registerCallback()
        return START_STICKY
    }

    private fun registerCallback() {
        if (callback != null) return
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED) {
            Log.w(TAG, "watch service: call detection permission missing")
            return
        }
        val telephony = getSystemService(TelephonyManager::class.java) ?: return
        val cb = object : TelephonyCallback(), TelephonyCallback.CallStateListener {
            override fun onCallStateChanged(state: Int) {
                val name = when (state) {
                    TelephonyManager.CALL_STATE_OFFHOOK -> TelephonyManager.EXTRA_STATE_OFFHOOK
                    TelephonyManager.CALL_STATE_RINGING -> TelephonyManager.EXTRA_STATE_RINGING
                    else -> TelephonyManager.EXTRA_STATE_IDLE
                }
                CallCapture.onPhoneState(applicationContext, name, "service")
            }
        }
        runCatching { telephony.registerTelephonyCallback(mainExecutor, cb) }
            .onSuccess { callback = cb; Log.i(TAG, "watch service: listening for calls") }
            .onFailure { Log.e(TAG, "watch service: could not listen for calls", it) }
    }

    override fun onDestroy() {
        callback?.let { cb ->
            runCatching { getSystemService(TelephonyManager::class.java)?.unregisterTelephonyCallback(cb) }
        }
        callback = null
        super.onDestroy()
    }

    companion object {
        private const val TAG = "RecordarCalls"
        private const val NOTIFICATION_ID = 4203

        /** Starts or stops the watcher to match the current setting. Safe to call any time. */
        fun sync(context: Context) {
            val intent = Intent(context, CallWatchService::class.java)
            if (CallCapture.isEnabled(context)) {
                try {
                    context.startForegroundService(intent)
                } catch (err: Exception) {
                    Log.w(TAG, "could not start the call watcher from the background", err)
                }
            } else {
                context.stopService(intent)
            }
        }
    }
}
