package com.recordar.android.calls

import android.content.Context
import android.util.Log
import com.google.firebase.auth.FirebaseAuth
import com.recordar.android.audio.AacEncoder
import com.recordar.android.data.RecordarApiClient
import com.recordar.android.data.RecordarApiException
import com.recordar.android.data.RecordarRepository
import com.recordar.android.model.RecordingDoc
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/**
 * Transcribes recordings whose first attempt failed (server over its AI quota, no network, app
 * closed mid-way). The audio is always kept, so a failure only ever delays the transcript.
 */
object TranscriptionRecovery {
    private const val TAG = "RecordarRetry"
    private const val STALE_TRANSCRIBING_MS = 30 * 60_000L
    private const val RETRY_EVERY_MS = 10 * 60_000L
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val mutex = Mutex()
    @Volatile private var looping = false

    enum class Outcome { DONE, RATE_LIMITED, NO_AUDIO, FAILED }

    /** Starts the background loop if it is not running: retry now, then every ten minutes while work remains. */
    fun kick(context: Context) {
        if (looping) return
        looping = true
        val app = context.applicationContext
        scope.launch {
            try {
                while (true) {
                    val left = runCatching { retryAllFailed(app) }
                        .onFailure { Log.e(TAG, "retry pass failed", it) }
                        .getOrDefault(1)
                    if (left == 0) break
                    delay(RETRY_EVERY_MS)
                }
            } finally {
                looping = false
            }
        }
    }

    private fun needsRetry(rec: RecordingDoc): Boolean = when (rec.status) {
        "error" -> true
        // Left "transcribing" by a crash or a killed app
        "transcribing" -> System.currentTimeMillis() - rec.updatedAt.time > STALE_TRANSCRIBING_MS
        else -> false
    }

    /** One pass over every failed recording, shortest first. Returns how many still need a transcript. */
    suspend fun retryAllFailed(context: Context): Int = mutex.withLock {
        val user = FirebaseAuth.getInstance().currentUser ?: return@withLock 0
        val repository = RecordarRepository(context.applicationContext)
        val pending = repository.fetchRecordings(user.uid).filter(::needsRetry).sortedBy { it.durationSec }
        if (pending.isEmpty()) return@withLock 0
        Log.i(TAG, "${pending.size} recording(s) waiting for a transcript")
        val apiClient = RecordarApiClient()
        var left = pending.size
        for (rec in pending) {
            when (retryOneLocked(rec, user.uid, user.displayName.orEmpty(), repository, apiClient)) {
                Outcome.DONE -> left--
                // The quota is shared by every request, so stop and come back later
                Outcome.RATE_LIMITED -> break
                else -> Unit
            }
        }
        Log.i(TAG, "retry pass finished, $left still waiting")
        left
    }

    suspend fun retryOne(context: Context, rec: RecordingDoc): Outcome = mutex.withLock {
        val user = FirebaseAuth.getInstance().currentUser ?: return@withLock Outcome.FAILED
        retryOneLocked(rec, user.uid, user.displayName.orEmpty(), RecordarRepository(context.applicationContext), RecordarApiClient())
    }

    private suspend fun retryOneLocked(
        rec: RecordingDoc,
        uid: String,
        userName: String,
        repository: RecordarRepository,
        apiClient: RecordarApiClient,
    ): Outcome = withContext(Dispatchers.IO) {
        try {
            val ready = repository.compressedAudioFile(rec.id).takeIf { it.exists() && it.length() > 1024 }
            val local = if (ready == null) repository.ensureLocalAudioFile(uid, rec) else null
            if (ready == null && local == null) {
                Log.w(TAG, "${rec.id}: no audio on this phone or in the cloud")
                return@withContext Outcome.NO_AUDIO
            }
            val isWav = local != null && local.inputStream().use { s ->
                val head = ByteArray(4)
                s.read(head) == 4 && String(head, Charsets.US_ASCII) == "RIFF"
            }
            val compressed = ready ?: if (isWav) repository.compressForUpload(rec.id, local!!) else null
            val uploadFile = compressed ?: local!!
            val uploadMime = when {
                compressed != null -> AacEncoder.MIME_TYPE
                isWav -> "audio/wav"
                else -> rec.audioMimeType.ifBlank { "audio/mp4" }
            }

            if (!rec.hasCloudAudio) {
                runCatching { repository.syncAudioFileToCloud(uid, rec.id, uploadFile, uploadMime) }
                    .onFailure { Log.e(TAG, "${rec.id}: audio sync failed", it) }
            }

            Log.i(TAG, "${rec.id}: transcribing ${uploadFile.length() / 1024} KB ($uploadMime)")
            val result = apiClient.transcribeFile(
                audioFile = uploadFile,
                mimeType = uploadMime,
                languageMode = rec.languageMode,
                durationSec = rec.durationSec,
                recorderUserName = userName,
                expectedParticipants = emptyList(),
            )
            val placeholderTitle = Regex("^(Recording|Call|Watch recording) · ").containsMatchIn(rec.title)
            repository.updateRecordingContent(
                rec.copy(
                    title = if (placeholderTitle) result.title.ifBlank { rec.title } else rec.title,
                    detectedLanguage = result.detectedLanguage,
                    speakers = result.speakers,
                    segments = result.segments,
                    summaryBullets = result.summaryBullets,
                    tags = result.tags,
                    soundEvents = result.soundEvents,
                    status = "ready",
                )
            )
            Log.i(TAG, "${rec.id}: transcribed, ${result.segments.size} segments")
            Outcome.DONE
        } catch (err: RecordarApiException) {
            Log.w(TAG, "${rec.id}: server said ${err.message}")
            if (rec.status != "error") runCatching { repository.updateRecordingContent(rec.copy(status = "error")) }
            if (err.isRateLimited) Outcome.RATE_LIMITED else Outcome.FAILED
        } catch (err: Throwable) {
            Log.e(TAG, "${rec.id}: retry failed", err)
            if (rec.status != "error") runCatching { repository.updateRecordingContent(rec.copy(status = "error")) }
            Outcome.FAILED
        }
    }
}
