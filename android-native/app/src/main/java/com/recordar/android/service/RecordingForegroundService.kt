package com.recordar.android.service

import android.app.Notification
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
import com.recordar.android.MainActivity
import com.recordar.android.RecordarApplication
import com.recordar.android.audio.AudioCaptureEngine
import com.recordar.android.audio.FinishedRecordingAudio
import com.recordar.android.audio.LiveAudioChunk
import com.recordar.android.model.Bookmark
import com.recordar.android.model.formatTimestamp
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import java.io.File

data class LiveRecordingServiceState(
    val isRecording: Boolean = false,
    val isPaused: Boolean = false,
    val elapsedSec: Double = 0.0,
    val liveBars: List<Float> = List(48) { 0.08f },
    val bookmarks: List<Bookmark> = emptyList(),
)

/**
 * Native Android Foreground Microphone Service that keeps Recordar recording reliably
 * when the phone screen is locked or while switching to Google Meet / other apps.
 */
class RecordingForegroundService : Service() {

    private var engine: AudioCaptureEngine? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private var lastNotificationSec = -1

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START -> startCapture()
            ACTION_TOGGLE_PAUSE -> togglePause()
            ACTION_BOOKMARK -> addBookmark()
            ACTION_STOP -> stopCapture(save = true)
            ACTION_DISCARD -> stopCapture(save = false)
        }
        return START_NOT_STICKY
    }

    private fun startCapture() {
        if (_state.value.isRecording) return

        acquireWakeLock()
        ServiceCompat.startForeground(
            this,
            NOTIFICATION_ID,
            buildNotification(elapsedSec = 0.0, paused = false),
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            } else {
                0
            }
        )

        val capture = AudioCaptureEngine(
            outputDir = File(filesDir, "recordings"),
            onLiveAmplitude = { amp, elapsed ->
                _state.update { current ->
                    val nextBars = (current.liveBars.drop(1) + amp).takeLast(48)
                    current.copy(elapsedSec = elapsed, liveBars = nextBars)
                }
                val wholeSec = elapsed.toInt()
                if (wholeSec != lastNotificationSec) {
                    lastNotificationSec = wholeSec
                    updateNotification(elapsed, _state.value.isPaused)
                }
            },
            onLiveChunkReady = { chunk ->
                _liveChunks.tryEmit(chunk)
            }
        )

        val started = capture.start(clearVoiceEnabled = true)
        if (!started) {
            releaseWakeLock()
            stopSelf()
            return
        }

        engine = capture
        lastNotificationSec = 0
        _state.value = LiveRecordingServiceState(
            isRecording = true,
            isPaused = false,
            elapsedSec = 0.0,
            liveBars = List(48) { 0.08f },
            bookmarks = emptyList(),
        )
    }

    private fun togglePause() {
        val current = _state.value
        if (!current.isRecording) return
        val nextPaused = !current.isPaused
        engine?.setPaused(nextPaused)
        _state.update { it.copy(isPaused = nextPaused) }
        updateNotification(current.elapsedSec, nextPaused)
    }

    private fun addBookmark() {
        val current = _state.value
        if (!current.isRecording) return
        val idx = current.bookmarks.size + 1
        val bookmark = Bookmark(
            id = "bm_${System.currentTimeMillis()}_$idx",
            timeSec = current.elapsedSec,
            label = "Bookmark $idx"
        )
        _state.update { it.copy(bookmarks = it.bookmarks + bookmark) }
    }

    private fun stopCapture(save: Boolean) {
        val bookmarks = _state.value.bookmarks
        val finished = if (save) engine?.stop() else {
            engine?.discard()
            null
        }
        engine = null
        _state.value = LiveRecordingServiceState()
        releaseWakeLock()
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()

        if (save && finished != null) {
            _finishedRecordings.tryEmit(finished to bookmarks)
        }
    }

    private fun updateNotification(elapsedSec: Double, paused: Boolean) {
        val nm = getSystemService(android.app.NotificationManager::class.java) ?: return
        nm.notify(NOTIFICATION_ID, buildNotification(elapsedSec, paused))
    }

    private fun buildNotification(elapsedSec: Double, paused: Boolean): Notification {
        val openAppIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val pauseIntent = PendingIntent.getService(
            this,
            1,
            Intent(this, RecordingForegroundService::class.java).apply { action = ACTION_TOGGLE_PAUSE },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val bookmarkIntent = PendingIntent.getService(
            this,
            2,
            Intent(this, RecordingForegroundService::class.java).apply { action = ACTION_BOOKMARK },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val stopIntent = PendingIntent.getService(
            this,
            3,
            Intent(this, RecordingForegroundService::class.java).apply { action = ACTION_STOP },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val statusTitle = if (paused) "Recordar · Paused" else "Recordar · Recording"
        return NotificationCompat.Builder(this, RecordarApplication.CHANNEL_RECORDING)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle(statusTitle)
            .setContentText("${formatTimestamp(elapsedSec)} · Live bilingual transcription active")
            .setOngoing(true)
            .setSilent(true)
            .setContentIntent(openAppIntent)
            .addAction(0, if (paused) "Resume" else "Pause", pauseIntent)
            .addAction(0, "Bookmark", bookmarkIntent)
            .addAction(0, "Stop", stopIntent)
            .build()
    }

    private fun acquireWakeLock() {
        val pm = getSystemService(PowerManager::class.java) ?: return
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Recordar:RecordingWakeLock").apply {
            acquire(6 * 60 * 60 * 1000L) // Up to 6h safety timeout
        }
    }

    private fun releaseWakeLock() {
        if (wakeLock?.isHeld == true) {
            wakeLock?.release()
        }
        wakeLock = null
    }

    override fun onDestroy() {
        releaseWakeLock()
        super.onDestroy()
    }

    companion object {
        private const val NOTIFICATION_ID = 4102
        const val ACTION_START = "com.recordar.android.action.START"
        const val ACTION_TOGGLE_PAUSE = "com.recordar.android.action.TOGGLE_PAUSE"
        const val ACTION_BOOKMARK = "com.recordar.android.action.BOOKMARK"
        const val ACTION_STOP = "com.recordar.android.action.STOP"
        const val ACTION_DISCARD = "com.recordar.android.action.DISCARD"

        private val _state = MutableStateFlow(LiveRecordingServiceState())
        val state: StateFlow<LiveRecordingServiceState> = _state.asStateFlow()

        private val _liveChunks = MutableSharedFlow<LiveAudioChunk>(extraBufferCapacity = 16)
        val liveChunks: SharedFlow<LiveAudioChunk> = _liveChunks.asSharedFlow()

        private val _finishedRecordings =
            MutableSharedFlow<Pair<FinishedRecordingAudio, List<Bookmark>>>(extraBufferCapacity = 4)
        val finishedRecordings: SharedFlow<Pair<FinishedRecordingAudio, List<Bookmark>>> =
            _finishedRecordings.asSharedFlow()

        fun sendAction(context: Context, action: String) {
            val intent = Intent(context, RecordingForegroundService::class.java).apply {
                this.action = action
            }
            if (action == ACTION_START) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }
    }
}
