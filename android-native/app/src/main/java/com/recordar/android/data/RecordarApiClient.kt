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
        val audioBase64: String,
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
        val b64 = Base64.encodeToString(audioFile.readBytes(), Base64.NO_WRAP)
        val payload = TranscribeRequest(
            audioBase64 = b64,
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

    private inline fun <reified T> postJson(path: String, bodyString: String): T {
        val request = Request.Builder()
            .url("$baseUrl$path")
            .post(bodyString.toRequestBody(JSON_MEDIA_TYPE))
            .build()

        client.newCall(request).execute().use { response ->
            val raw = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                throw IllegalStateException("Recordar API error (${response.code}): ${raw.take(200)}")
            }
            return json.decodeFromString<T>(raw)
        }
    }

    companion object {
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
    }
}
