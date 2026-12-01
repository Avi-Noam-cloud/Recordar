package com.recordar.android.model

import kotlinx.serialization.Serializable
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import kotlin.math.abs
import kotlin.math.floor

@Serializable
enum class LanguageMode(val wireValue: String, val shortLabel: String, val fullLabel: String) {
    AUTO("auto", "Auto EN / עב", "Auto-detect English & Hebrew"),
    MIXED("mixed", "Mixed עב/EN", "Mixed Hebrew + English"),
    HE("he", "עברית", "Hebrew (עברית)"),
    EN("en", "English", "English");

    companion object {
        fun fromWire(value: String?): LanguageMode =
            entries.firstOrNull { it.wireValue == value } ?: AUTO
    }
}

@Serializable
data class Speaker(
    val id: String,
    val label: String,
    val colorIndex: Int = 0,
)

@Serializable
data class TranscriptSegment(
    val id: String,
    val speakerId: String,
    val startSec: Double,
    val endSec: Double,
    val text: String,
    val language: String = "mixed",
)

@Serializable
data class Bookmark(
    val id: String,
    val timeSec: Double,
    val label: String,
)

@Serializable
data class SoundEvent(
    val id: String,
    val type: String,
    val startSec: Double,
    val endSec: Double,
)

data class RecordingDoc(
    val id: String,
    val ownerId: String,
    val title: String,
    val languageMode: LanguageMode = LanguageMode.AUTO,
    val detectedLanguage: String = "unknown",
    val durationSec: Double = 0.0,
    val audioMimeType: String = "audio/wav",
    val hasCloudAudio: Boolean = false,
    val audioChunkCount: Int = 0,
    val waveform: List<Float> = emptyList(),
    val speakers: List<Speaker> = emptyList(),
    val segments: List<TranscriptSegment> = emptyList(),
    val summaryBullets: List<String> = emptyList(),
    val tags: List<String> = emptyList(),
    val bookmarks: List<Bookmark> = emptyList(),
    val soundEvents: List<SoundEvent> = emptyList(),
    val folder: String = "",
    val locationLabel: String = "",
    val shareId: String = "",
    val searchText: String = "",
    val status: String = "ready",
    val deviceLabel: String = "Android",
    val isStarred: Boolean = false,
    val createdAt: Date = Date(),
    val updatedAt: Date = Date(),
)

@Serializable
data class TranscriptionResult(
    val title: String = "Untitled Recording",
    val detectedLanguage: String = "mixed",
    val speakers: List<Speaker> = emptyList(),
    val segments: List<TranscriptSegment> = emptyList(),
    val summaryBullets: List<String> = emptyList(),
    val tags: List<String> = emptyList(),
    val soundEvents: List<SoundEvent> = emptyList(),
)

@Serializable
data class SpeakerNameUpdate(
    val speakerId: String,
    val name: String,
)

@Serializable
data class LiveChunkResult(
    val segments: List<TranscriptSegment> = emptyList(),
    val speakerNameUpdates: List<SpeakerNameUpdate> = emptyList(),
)

@Serializable
data class SpeakerNameMatch(
    val speakerId: String,
    val previousLabel: String = "",
    val inferredName: String,
    val confidence: String = "medium",
    val evidence: String = "",
)

@Serializable
data class IdentifySpeakersResult(
    val speakers: List<Speaker> = emptyList(),
    val matches: List<SpeakerNameMatch> = emptyList(),
)

@Serializable
data class SummaryResult(
    val title: String = "",
    val summaryBullets: List<String> = emptyList(),
    val tags: List<String> = emptyList(),
)

data class MeetParticipant(
    val id: String,
    val name: String,
    val email: String? = null,
    val source: String = "calendar",
    val isActive: Boolean = false,
)

data class MeetCallInfo(
    val id: String,
    val title: String,
    val meetingCode: String,
    val meetingUri: String,
    val conferenceRecordName: String? = null,
    val status: String = "upcoming",
    val startTime: String? = null,
    val participants: List<MeetParticipant> = emptyList(),
)

private val HEBREW_REGEX = Regex("[\\u0590-\\u05FF]")
private val LATIN_REGEX = Regex("[A-Za-z]")

fun isRtlText(text: String, hint: String? = null): Boolean {
    if (hint == "he") return true
    if (hint == "en") return false
    val heCount = HEBREW_REGEX.findAll(text).count()
    val enCount = LATIN_REGEX.findAll(text).count()
    if (heCount == 0) return false
    if (enCount == 0) return true
    return heCount >= enCount * 0.55
}

fun formatTimestamp(sec: Double): String {
    val safe = sec.coerceAtLeast(0.0).toInt()
    val hrs = safe / 3600
    val mins = (safe % 3600) / 60
    val rem = safe % 60
    return if (hrs > 0) {
        String.format(Locale.US, "%d:%02d:%02d", hrs, mins, rem)
    } else {
        String.format(Locale.US, "%02d:%02d", mins, rem)
    }
}

fun formatLiveClock(sec: Double): String {
    val safe = sec.coerceAtLeast(0.0)
    val mins = floor(safe / 60.0).toInt()
    val rem = floor(safe % 60.0).toInt()
    val tenths = floor((safe % 1.0) * 10.0).toInt()
    return String.format(Locale.US, "%02d:%02d.%d", mins, rem, tenths)
}

fun formatRecordingDate(date: Date): String {
    val now = Calendar.getInstance()
    val target = Calendar.getInstance().apply { time = date }
    val timeStr = SimpleDateFormat("h:mm a", Locale.getDefault()).format(date)

    val sameYear = now.get(Calendar.YEAR) == target.get(Calendar.YEAR)
    val dayDiff = now.get(Calendar.DAY_OF_YEAR) - target.get(Calendar.DAY_OF_YEAR)

    return when {
        sameYear && dayDiff == 0 -> "Today · $timeStr"
        sameYear && dayDiff == 1 -> "Yesterday · $timeStr"
        else -> {
            val dateStr = SimpleDateFormat("MMM d", Locale.getDefault()).format(date)
            "$dateStr · $timeStr"
        }
    }
}

fun buildSearchText(
    title: String,
    speakers: List<Speaker>,
    segments: List<TranscriptSegment>,
    summaryBullets: List<String>,
    tags: List<String>,
    bookmarks: List<Bookmark>,
    soundEvents: List<SoundEvent>,
    folder: String,
    locationLabel: String,
): String {
    val parts = buildList {
        add(title)
        add(folder)
        add(locationLabel)
        speakers.forEach { add(it.label) }
        tags.forEach { add(it) }
        bookmarks.forEach { add(it.label) }
        soundEvents.forEach { add(it.type) }
        summaryBullets.forEach { add(it) }
        segments.forEach { add(it.text) }
    }
    return parts.filter { it.isNotBlank() }.joinToString(" ").lowercase(Locale.ROOT).take(99_500)
}

fun sanitizeId(raw: String): String {
    val cleaned = raw.replace(Regex("[^a-zA-Z0-9_-]"), "_").take(120)
    return cleaned.ifEmpty { "rec_${System.currentTimeMillis()}" }
}

fun safeColorIndex(index: Int): Int = abs(index) % 6
