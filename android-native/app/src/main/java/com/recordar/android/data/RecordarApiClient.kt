package com.recordar.android.data

import android.util.Base64
import com.recordar.android.BuildConfig
import com.recordar.android.model.ActionItemsBundle
import com.recordar.android.model.IdentifySpeakersResult
import com.recordar.android.model.LanguageMode
import com.recordar.android.model.LiveChunkResult
import com.recordar.android.model.Speaker
import com.recordar.android.model.SummaryResult
import com.recordar.android.model.TranscriptSegment
import com.recordar.android.model.TranscriptionResult
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.File
import java.util.concurrent.TimeUnit

class RecordarApiClient(
    private val baseUrl: String = BuildConfig.RECORDAR_API_BASE_URL.trimEnd('/'),
) {
    private val json = Json {
        ignoreUnknownKeys = true
        coerceInputValues = true
    }

    private val client = OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        // Transcription of quiet or long audio can take several minutes on the server
        .readTimeout(600, TimeUnit.SECONDS)
        .writeTimeout(120, TimeUnit.SECONDS)
        .build()

    @Serializable
    private data class TranscribeRequest(
        val audioBase64: String? = null,
        val fileUri: String? = null,
        val mimeType: String,
        val languageMode: String,
        val durationSec: Double,
        val recorderUserName: String,
        val expectedParticipants: List<String>,
    )

    @Serializable
    private data class KnownSpeakerPayload(
        val id: String,
        val label: String,
    )

    @Serializable
    private data class LiveChunkRequest(
        val audioBase64: String,
        val mimeType: String,
        val languageMode: String,
        val startSec: Double,
        val endSec: Double,
        val recentContext: String,
        val knownSpeakers: List<KnownSpeakerPayload>,
        val recorderUserName: String,
        val expectedParticipants: List<String>,
    )

    @Serializable
    private data class IdentifySpeakersRequest(
        val segments: List<TranscriptSegment>,
        val speakers: List<Speaker>,
        val title: String,
        val recorderUserName: String,
        val expectedParticipants: List<String>,
        val overwriteCustom: Boolean,
    )

    @Serializable
    private data class SummarizeRequest(
        val segments: List<TranscriptSegment>,
        val speakers: List<Speaker>,
        val targetLanguage: String,
    )

    @Serializable
    private data class ActionItemsRequest(
        val title: String,
        val segments: List<TranscriptSegment>,
        val speakers: List<Speaker>,
        val summaryBullets: List<String>,
        val targetLanguage: String,
    )

    suspend fun transcribeFile(
        audioFile: File,
        mimeType: String,
        languageMode: LanguageMode,
        durationSec: Double,
        recorderUserName: String,
        expectedParticipants: List<String>,
    ): TranscriptionResult = withContext(Dispatchers.IO) {
        // Big files go up in parts and are passed by reference: reading a long recording into
        // memory to base64 it is what crashed the app on a 100-minute WAV.
        val large = audioFile.length() > INLINE_AUDIO_MAX_BYTES
        val payload = TranscribeRequest(
            audioBase64 = if (large) null else Base64.encodeToString(audioFile.readBytes(), Base64.NO_WRAP),
            fileUri = if (large) uploadLargeAudio(audioFile, mimeType) else null,
            mimeType = mimeType,
            languageMode = languageMode.wireValue,
            durationSec = durationSec,
            recorderUserName = recorderUserName,
            expectedParticipants = expectedParticipants,
        )
        postJson("/api/transcribe", json.encodeToString(payload))
    }

    suspend fun transcribeLiveChunk(
        wavBytes: ByteArray,
        languageMode: LanguageMode,
        startSec: Double,
        endSec: Double,
        recentContext: String,
        knownSpeakers: List<Speaker>,
        recorderUserName: String,
        expectedParticipants: List<String>,
    ): LiveChunkResult = withContext(Dispatchers.IO) {
        val b64 = Base64.encodeToString(wavBytes, Base64.NO_WRAP)
        val payload = LiveChunkRequest(
            audioBase64 = b64,
            mimeType = "audio/wav",
            languageMode = languageMode.wireValue,
            startSec = startSec,
            endSec = endSec,
            recentContext = recentContext,
            knownSpeakers = knownSpeakers.map { KnownSpeakerPayload(it.id, it.label) },
            recorderUserName = recorderUserName,
            expectedParticipants = expectedParticipants,
        )
        postJson("/api/transcribe-chunk", json.encodeToString(payload))
    }

    suspend fun identifySpeakers(
        segments: List<TranscriptSegment>,
        speakers: List<Speaker>,
        title: String,
        recorderUserName: String,
        expectedParticipants: List<String>,
        overwriteCustom: Boolean = false,
    ): IdentifySpeakersResult = withContext(Dispatchers.IO) {
        val payload = IdentifySpeakersRequest(
            segments = segments,
            speakers = speakers,
            title = title,
            recorderUserName = recorderUserName,
            expectedParticipants = expectedParticipants,
            overwriteCustom = overwriteCustom,
        )
        postJson("/api/identify-speakers", json.encodeToString(payload))
    }

    suspend fun regenerateSummary(
        segments: List<TranscriptSegment>,
        speakers: List<Speaker>,
        targetLanguage: String,
    ): SummaryResult = withContext(Dispatchers.IO) {
        val payload = SummarizeRequest(
            segments = segments,
            speakers = speakers,
            targetLanguage = targetLanguage,
        )
        postJson("/api/summarize", json.encodeToString(payload))
    }

    suspend fun extractActionItems(
        title: String,
        segments: List<TranscriptSegment>,
        speakers: List<Speaker>,
        summaryBullets: List<String>,
        targetLanguage: String = "same",
    ): ActionItemsBundle = withContext(Dispatchers.IO) {
        val payload = ActionItemsRequest(
            title = title,
            segments = segments,
            speakers = speakers,
            summaryBullets = summaryBullets,
            targetLanguage = targetLanguage,
        )
        postJson("/api/action-items", json.encodeToString(payload))
    }

    @Serializable
    private data class UploadStartRequest(val mimeType: String, val sizeBytes: Long)

    @Serializable
    private data class UploadStartResponse(val uploadToken: String = "")

    @Serializable
    private data class UploadPartResponse(val fileUri: String = "")

    /** Streams a large audio file to the server in 8 MB parts and returns its file reference. */
    private fun uploadLargeAudio(audioFile: File, mimeType: String): String {
        val size = audioFile.length()
        val start: UploadStartResponse =
            postJson("/api/upload/start", json.encodeToString(UploadStartRequest(mimeType, size)))
        if (start.uploadToken.isBlank()) throw IllegalStateException("Could not start the audio upload.")
        var fileUri = ""
        java.io.RandomAccessFile(audioFile, "r").use { raf ->
            val buf = ByteArray(UPLOAD_PART_BYTES)
            var offset = 0L
            while (offset < size) {
                val want = minOf(buf.size.toLong(), size - offset).toInt()
                raf.seek(offset)
                raf.readFully(buf, 0, want)
                val isFinal = offset + want >= size
                val request = Request.Builder()
                    .url("$baseUrl/api/upload/part?token=${start.uploadToken}&offset=$offset" + if (isFinal) "&final=1" else "")
                    .post(buf.toRequestBody(OCTET_MEDIA_TYPE, 0, want))
                    .build()
                client.newCall(request).execute().use { response ->
                    val raw = response.body?.string().orEmpty()
                    if (!response.isSuccessful) throw RecordarApiException(response.code, raw.take(200))
                    if (isFinal) fileUri = json.decodeFromString<UploadPartResponse>(raw).fileUri
                }
                offset += want
            }
        }
        if (fileUri.isBlank()) throw IllegalStateException("Audio upload did not complete.")
        return fileUri
    }

    private inline fun <reified T> postJson(path: String, bodyString: String): T {
        val request = Request.Builder()
            .url("$baseUrl$path")
            .post(bodyString.toRequestBody(JSON_MEDIA_TYPE))
            .build()

        client.newCall(request).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                throw RecordarApiException(response.code, raw.take(200))
            }
            return json.decodeFromString<T>(raw)
        }
    }

    companion object {
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
        private val OCTET_MEDIA_TYPE = "application/octet-stream".toMediaType()
        private const val INLINE_AUDIO_MAX_BYTES = 12L * 1024 * 1024
        private const val UPLOAD_PART_BYTES = 8 * 1024 * 1024
    }
}

/** A non-success answer from the Recordar server. 429 means its AI quota is used up for now. */
class RecordarApiException(val code: Int, detail: String) :
    IllegalStateException("Recordar API error ($code): $detail") {
    val isRateLimited: Boolean get() = code == 429
}
