package com.recordar.android.calls

import android.app.Notification
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat
import com.recordar.android.RecordarApplication
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Saves, uploads and transcribes call recordings after a call ends, even if the app is closed. */
class CallProcessingService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private var running = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val notification: Notification = NotificationCompat.Builder(this, RecordarApplication.CHANNEL_RECORDING)
            .setSmallIcon(android.R.drawable.stat_sys_upload)
            .setContentTitle("Saving recording")
            .setContentText("Transcribing and syncing")
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }

        if (!running) {
            running = true
            scope.launch {
                try {
                    // The capture script needs a few seconds after hang-up to close the file
                    var waited = 0
                    while (CallCapture.pendingRecordings(this@CallProcessingService).isEmpty() &&
                        CallCapture.pendingWatchRecordings(this@CallProcessingService).isEmpty() && waited < 20
                    ) {
                        delay(1000)
                        waited++
                    }
                    val created = CallRecordingProcessor.processPending(this@CallProcessingService)
                    Log.i("RecordarCalls", "processed $created call recording(s)")
                } finally {
                    running = false
                    stopForeground(STOP_FOREGROUND_REMOVE)
                    stopSelf()
                }
            }
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    companion object {
        private const val NOTIFICATION_ID = 4202

        /**
         * Android may refuse to start a foreground service from the background. In that case the
         * recording stays on disk and is picked up the next time the app is opened.
         */
        fun start(context: Context) {
            try {
                context.startForegroundService(Intent(context, CallProcessingService::class.java))
            } catch (err: Exception) {
                Log.w("RecordarCalls", "could not start processing now, will retry when the app opens", err)
            }
        }
    }
}
