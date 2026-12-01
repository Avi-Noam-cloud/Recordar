package com.recordar.wear

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.net.Uri
import android.os.IBinder
import android.os.PowerManager
import android.util.Log
import com.google.android.gms.wearable.Wearable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.tasks.await
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.sqrt

data class WearState(
    val isRecording: Boolean = false,
    val isPaused: Boolean = false,
    val elapsedSec: Double = 0.0,
    val level: Float = 0.08f,
    val status: String = "Tap to record",
    val waitingToSync: Int = 0,
)

/** Shared recording state plus the hand-off of finished recordings to the phone app. */
object WearRecorder {
    const val TAG = "RecordarWear"
    const val CHANNEL_PATH_PREFIX = "/recordar/recording/"
    private val _state = MutableStateFlow(WearState())
    val state: StateFlow<WearState> = _state.asStateFlow()
    private val syncMutex = Mutex()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    fun update(block: (WearState) -> WearState) = _state.update(block)

    fun outbox(context: Context): File = File(context.filesDir, "outbox").apply { mkdirs() }

    fun pending(context: Context): List<File> =
        outbox(context).listFiles { f -> f.isFile && f.name.endsWith(".wav") && f.length() > 44 }?.sortedBy { it.name }.orEmpty()

    fun syncInBackground(context: Context) {
        val app = context.applicationContext
        scope.launch {
            syncPending(app)
            retryUntilSent(app)
        }
    }

    /**
     * A recording that was cut off (battery died, watch restarted, app killed) is left as a
     * ".wav.part" file whose header still says zero bytes. Give it a correct header and move it
     * into the outbox so it is sent like any other recording instead of being lost.
     */
    fun recoverInterrupted(context: Context) {
        if (state.value.isRecording) return
        outbox(context).listFiles { f -> f.isFile && f.name.endsWith(".wav.part") }?.forEach { part ->
            runCatching {
                val dataBytes = (part.length() - 44).coerceAtLeast(0) and 1L.inv()
                if (dataBytes <= 16_000 * 2L) { // under one second of 16 kHz mono audio
                    part.delete()
                    return@runCatching
                }
                val size = dataBytes.coerceAtMost(Int.MAX_VALUE.toLong() - 44).toInt()
                RandomAccessFile(part, "rw").use { raf ->
                    raf.seek(4); raf.write(intLe(36 + size))
                    raf.seek(40); raf.write(intLe(size))
                }
                part.renameTo(File(part.parentFile, part.name.removeSuffix(".part")))
                Log.i(TAG, "recovered interrupted recording ${part.name} ($dataBytes bytes)")
            }.onFailure { Log.e(TAG, "could not recover ${part.name}", it) }
        }
    }

    private fun intLe(v: Int): ByteArray =
        byteArrayOf((v and 0xFF).toByte(), ((v shr 8) and 0xFF).toByte(), ((v shr 16) and 0xFF).toByte(), ((v shr 24) and 0xFF).toByte())

    @Volatile private var retrying = false

    /** Keeps trying while recordings are still waiting, so one missed connection does not strand them. */
    suspend fun retryUntilSent(context: Context) {
        if (retrying) return
        retrying = true
        try {
            var attempts = 0
            while (attempts < 60 && pending(context).isNotEmpty()) {
                kotlinx.coroutines.delay(60_000L)
                if (!state.value.isRecording) syncPending(context)
                attempts++
            }
        } finally {
            retrying = false
        }
    }

    /** Sends every finished recording to the paired phone. Files stay on the watch until the phone has them. */
    suspend fun syncPending(context: Context) = syncMutex.withLock {
        recoverInterrupted(context)
        val files = pending(context)
        update { it.copy(waitingToSync = files.size) }
        if (files.isEmpty()) return@withLock
        try {
            val node = Wearable.getNodeClient(context).connectedNodes.await().firstOrNull { it.isNearby }
                ?: Wearable.getNodeClient(context).connectedNodes.await().firstOrNull()
            if (node == null) {
                if (!state.value.isRecording) update { it.copy(status = "Phone not connected") }
                return@withLock
            }
            val channels = Wearable.getChannelClient(context)
            for (file in files) {
                if (!state.value.isRecording) update { it.copy(status = "Sending to phone") }
                val channel = channels.openChannel(node.id, CHANNEL_PATH_PREFIX + file.name).await()
                channels.sendFile(channel, Uri.fromFile(file)).await()
                // sendFile returns once the transfer is queued; wait for the phone to close the channel
                val done = kotlinx.coroutines.CompletableDeferred<Boolean>()
                val callback = object : com.google.android.gms.wearable.ChannelClient.ChannelCallback() {
                    override fun onOutputClosed(ch: com.google.android.gms.wearable.ChannelClient.Channel, closeReason: Int, appError: Int) {
                        done.complete(closeReason == CLOSE_REASON_NORMAL)
                    }
                    override fun onChannelClosed(ch: com.google.android.gms.wearable.ChannelClient.Channel, closeReason: Int, appError: Int) {
                        if (!done.isCompleted) done.complete(false)
                    }
                }
                channels.registerChannelCallback(channel, callback).await()
                val ok = kotlinx.coroutines.withTimeoutOrNull(10 * 60_000L) { done.await() } ?: false
                runCatching { channels.unregisterChannelCallback(channel, callback).await() }
                runCatching { channels.close(channel).await() }
                if (ok) {
                    file.delete()
                    Log.i(TAG, "sent ${file.name}")
                } else {
                    Log.w(TAG, "send of ${file.name} did not complete; will retry")
                    break
                }
            }
        } catch (err: Exception) {
            Log.e(TAG, "sync failed", err)
        }
        val left = pending(context).size
        update {
            it.copy(
                waitingToSync = left,
                status = if (it.isRecording) it.status else if (left == 0) "Sent to phone" else "$left waiting for phone",
            )
        }
    }
}

/** Records in a foreground service so it keeps going with the screen off or the app closed. */
class WearRecordingService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var job: Job? = null
    private var recorder: AudioRecord? = null
    private var wakeLock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> stopRecording()
            ACTION_TOGGLE_PAUSE -> WearRecorder.update {
                it.copy(isPaused = !it.isPaused, status = if (!it.isPaused) "Paused" else "Recording")
            }
            else -> startRecording()
        }
        return START_NOT_STICKY
    }

    @SuppressLint("MissingPermission")
    private fun startRecording() {
        if (job != null) return
        startForeground(NOTIFICATION_ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)

        val minBuf = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
            .coerceAtLeast(SAMPLE_RATE / 2)
        val rec = AudioRecord(
            MediaRecorder.AudioSource.VOICE_RECOGNITION, SAMPLE_RATE,
            AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, minBuf * 2,
        )
        if (rec.state != AudioRecord.STATE_INITIALIZED) {
            rec.release()
            WearRecorder.update { it.copy(status = "Mic unavailable") }
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return
        }
        recorder = rec
        wakeLock = getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "recordar:wear-recording")
            .apply { acquire(4 * 60 * 60 * 1000L) }

        val part = File(WearRecorder.outbox(this), "watch_${System.currentTimeMillis()}.wav.part")
        WearRecorder.update { WearState(isRecording = true, status = "Recording", waitingToSync = it.waitingToSync) }
        rec.startRecording()

        job = scope.launch {
            var dataBytes = 0L
            try {
                RandomAccessFile(part, "rw").use { out ->
                    out.write(wavHeader(0))
                    val shorts = ShortArray(1600)
                    val bytes = ByteArray(shorts.size * 2)
                    while (isActive) {
                        val read = rec.read(shorts, 0, shorts.size)
                        if (read <= 0) continue
                        if (WearRecorder.state.value.isPaused) continue
                        var sumSq = 0.0
                        for (i in 0 until read) {
                            val s = shorts[i].toInt()
                            sumSq += s.toDouble() * s
                            bytes[i * 2] = (s and 0xFF).toByte()
                            bytes[i * 2 + 1] = ((s shr 8) and 0xFF).toByte()
                        }
                        out.write(bytes, 0, read * 2)
                        dataBytes += read * 2
                        val rms = sqrt(sumSq / read) / 32768.0
                        WearRecorder.update {
                            it.copy(level = (rms * 4.5).coerceIn(0.08, 1.0).toFloat(), elapsedSec = dataBytes / (SAMPLE_RATE * 2.0))
                        }
                    }
                }
            } finally {
                // Runs on stop: write the real sizes and move the file into the outbox proper
                runCatching {
                    RandomAccessFile(part, "rw").use { it.seek(0); it.write(wavHeader(dataBytes)) }
                    if (dataBytes > SAMPLE_RATE * 2L) part.renameTo(File(part.parentFile, part.name.removeSuffix(".part"))) else part.delete()
                }
            }
        }
    }

    private fun stopRecording() {
        val elapsed = WearRecorder.state.value.elapsedSec
        val running = job
        job = null
        runCatching { recorder?.stop() }
        scope.launch {
            running?.cancel()
            running?.join()
            recorder?.release()
            recorder = null
            runCatching { wakeLock?.release() }
            wakeLock = null
            WearRecorder.update { WearState(status = "Saved (${formatWatchTime(elapsed)})") }
            WearRecorder.syncPending(applicationContext)
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            WearRecorder.syncInBackground(applicationContext)
        }
    }

    private fun notification(): Notification {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL_ID, "Recording", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 0, Intent(this, WearMainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        return Notification.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("Recordar is recording")
            .setContentIntent(open)
            .setOngoing(true)
            .build()
    }

    private fun wavHeader(dataBytes: Long): ByteArray {
        val size = dataBytes.coerceAtMost(Int.MAX_VALUE - 44L).toInt()
        val buf = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
        buf.put("RIFF".toByteArray(Charsets.US_ASCII)); buf.putInt(36 + size)
        buf.put("WAVE".toByteArray(Charsets.US_ASCII)); buf.put("fmt ".toByteArray(Charsets.US_ASCII))
        buf.putInt(16); buf.putShort(1); buf.putShort(1)
        buf.putInt(SAMPLE_RATE); buf.putInt(SAMPLE_RATE * 2); buf.putShort(2); buf.putShort(16)
        buf.put("data".toByteArray(Charsets.US_ASCII)); buf.putInt(size)
        return buf.array()
    }

    companion object {
        const val ACTION_START = "com.recordar.wear.START"
        const val ACTION_STOP = "com.recordar.wear.STOP"
        const val ACTION_TOGGLE_PAUSE = "com.recordar.wear.TOGGLE_PAUSE"
        private const val CHANNEL_ID = "recordar_wear_recording"
        private const val NOTIFICATION_ID = 5101
        private const val SAMPLE_RATE = 16_000

        fun send(context: Context, action: String) {
            val intent = Intent(context, WearRecordingService::class.java).setAction(action)
            if (action == ACTION_START) context.startForegroundService(intent) else context.startService(intent)
        }
    }
}

internal fun formatWatchTime(sec: Double): String {
    val total = sec.toInt().coerceAtLeast(0)
    return "%d:%02d".format(total / 60, total % 60)
}
