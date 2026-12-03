package com.recordar.android.calls

import android.content.Context
import android.util.Log
import com.google.firebase.auth.FirebaseAuth
import com.recordar.android.audio.AacEncoder
import com.recordar.android.audio.AudioCaptureEngine
import com.recordar.android.data.RecordarApiClient
import com.recordar.android.data.RecordarRepository
import com.recordar.android.model.RecordingDoc
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File
import java.io.RandomAccessFile
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.abs

/** Turns finished call WAV files into normal Recordar recordings (saved, transcribed, synced). */
object CallRecordingProcessor {
    private const val TAG = "RecordarCalls"
    private const val HEADER_BYTES = 44L
    private const val MIN_CALL_SECONDS = 3.0
    private val mutex = Mutex()
    private lateinit var appContext: Context

    private enum class Kind(val idPrefix: String, val titlePrefix: String, val folder: String, val deviceLabel: String) {
        CALL("rec_call_", "Call", "Calls", "Android"),
        WATCH("rec_watch_", "Watch recording", "", "Wear OS"),
    }

    /** Processes every pending call file. Returns how many recordings were created. */
    suspend fun processPending(context: Context): Int = mutex.withLock {
        val user = FirebaseAuth.getInstance().currentUser ?: return@withLock 0
        appContext = context.applicationContext
        val repository = RecordarRepository(context.applicationContext)
        val apiClient = RecordarApiClient()
        // Empty captures (no audio arrived) are just a WAV header: remove them
        CallCapture.callsDir(context).listFiles { f -> f.isFile && f.name.endsWith(".wav") && f.length() <= 44 }
            ?.forEach { if (System.currentTimeMillis() - it.lastModified() > 60_000) it.delete() }
        var created = 0
        for (file in CallCapture.pendingRecordings(context)) {
            try {
                if (processOne(file, user.uid, user.displayName.orEmpty(), repository, apiClient, Kind.CALL)) created++
            } catch (err: Throwable) {
                Log.e(TAG, "processing ${file.name} failed", err)
            }
        }
        for (file in CallCapture.pendingWatchRecordings(context)) {
            try {
                if (processOne(file, user.uid, user.displayName.orEmpty(), repository, apiClient, Kind.WATCH)) created++
            } catch (err: Throwable) {
                Log.e(TAG, "processing ${file.name} failed", err)
            }
        }
        created
    }

    private suspend fun processOne(
        source: File,
        uid: String,
        userName: String,
        repository: RecordarRepository,
        apiClient: RecordarApiClient,
        kind: Kind,
    ): Boolean = withContext(Dispatchers.IO) {
        val dataBytes = source.length() - HEADER_BYTES
        val durationSec = dataBytes.toDouble() / AudioCaptureEngine.BYTES_PER_SEC
        // Calls under three seconds are misdials. A watch recording was made on purpose, so keep
        // anything the watch chose to send instead of dropping a short note without a trace.
        val minSeconds = if (kind == Kind.WATCH) 0.5 else MIN_CALL_SECONDS
        if (durationSec < minSeconds) {
            Log.w(TAG, "dropping ${source.name}: only ${"%.1f".format(durationSec)} s")
            source.delete()
            return@withContext false
        }
        Log.i(TAG, "processing ${source.name} (${"%.1f".format(durationSec)} s)")
        fixWavHeader(source, dataBytes)

        val startedAt = Date(source.lastModified() - (durationSec * 1000).toLong())
        val recId = "${kind.idPrefix}${source.lastModified()}"
        val timeLabel = SimpleDateFormat("h:mm a", Locale.getDefault()).format(startedAt)
        val draft = RecordingDoc(
            id = recId,
            ownerId = uid,
            title = "${kind.titlePrefix} · $timeLabel",
            durationSec = durationSec,
            audioMimeType = "audio/wav",
            waveform = waveformPeaks(source, dataBytes),
            folder = kind.folder,
            status = "transcribing",
            deviceLabel = kind.deviceLabel,
        )

        repository.createRecording(draft)
        val cached = repository.cacheLocalAudio(recId, source)
        // The audio now lives in the app's own storage, so the capture file can go
        source.delete()

        val compressed = repository.compressForUpload(recId, cached)
        val uploadFile = compressed ?: cached
        val uploadMime = if (compressed != null) AacEncoder.MIME_TYPE else "audio/wav"

        runCatching { repository.syncAudioFileToCloud(uid, recId, uploadFile, uploadMime) }
            .onFailure { Log.e(TAG, "audio sync failed for $recId", it) }

        try {
            suspend fun transcribe() = apiClient.transcribeFile(
                audioFile = uploadFile,
                mimeType = uploadMime,
                languageMode = draft.languageMode,
                durationSec = durationSec,
                recorderUserName = userName,
                expectedParticipants = emptyList(),
            )
            // One retry: the server occasionally times out or is briefly unavailable
            val result = try {
                transcribe()
            } catch (first: Exception) {
                Log.w(TAG, "transcription attempt 1 failed for $recId, retrying", first)
                transcribe()
            }
            repository.updateRecordingContent(
                draft.copy(
                    title = result.title.ifBlank { draft.title },
                    detectedLanguage = result.detectedLanguage,
                    speakers = result.speakers,
                    segments = result.segments,
                    summaryBullets = result.summaryBullets,
                    tags = result.tags,
                    soundEvents = result.soundEvents,
                    status = "ready",
                )
            )
        } catch (err: Exception) {
            Log.e(TAG, "transcription failed for $recId", err)
            runCatching { repository.updateRecordingContent(draft.copy(status = "error")) }
            // The audio is saved; the transcript is retried in the background until it works
            TranscriptionRecovery.kick(appContext)
        }
        true
    }

    /** The capture helper may be stopped before it writes final sizes; make the header match the file. */
    private fun fixWavHeader(file: File, dataBytes: Long) {
        runCatching {
            RandomAccessFile(file, "rw").use { raf ->
                val size = dataBytes.coerceAtMost(Int.MAX_VALUE.toLong() - 44).toInt()
                raf.seek(4)
                raf.write(intLe(36 + size))
                raf.seek(40)
                raf.write(intLe(size))
            }
        }
    }

    private fun intLe(v: Int): ByteArray =
        byteArrayOf((v and 0xFF).toByte(), ((v shr 8) and 0xFF).toByte(), ((v shr 16) and 0xFF).toByte(), ((v shr 24) and 0xFF).toByte())

    private fun waveformPeaks(file: File, dataBytes: Long, bars: Int = 96): List<Float> {
        if (dataBytes <= 0) return emptyList()
        val peaks = FloatArray(bars)
        val bytesPerBar = (dataBytes / bars).coerceAtLeast(2) and 1L.inv()
        val buf = ByteArray(8192)
        runCatching {
            RandomAccessFile(file, "r").use { raf ->
                for (b in 0 until bars) {
                    raf.seek(HEADER_BYTES + b * bytesPerBar)
                    // sample the first chunk of each bar: enough for a display waveform
                    val read = raf.read(buf, 0, minOf(buf.size.toLong(), bytesPerBar).toInt())
                    var peak = 0
                    var i = 0
                    while (i + 1 < read) {
                        val s = abs(((buf[i + 1].toInt() shl 8) or (buf[i].toInt() and 0xFF)).toShort().toInt())
                        if (s > peak) peak = s
                        i += 2
                    }
                    peaks[b] = (peak / 32768f).coerceIn(0.02f, 1f)
                }
            }
        }
        return peaks.toList()
    }
}
