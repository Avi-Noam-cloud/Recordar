package com.recordar.android.data

import android.content.Context
import android.util.Base64
import com.google.firebase.FirebaseApp
import com.google.firebase.Timestamp
import com.google.firebase.auth.FirebaseUser
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.Query
import com.recordar.android.BuildConfig
import com.recordar.android.model.Bookmark
import com.recordar.android.model.LanguageMode
import com.recordar.android.model.RecordingDoc
import com.recordar.android.model.SoundEvent
import com.recordar.android.model.Speaker
import com.recordar.android.model.TranscriptSegment
import com.recordar.android.model.buildSearchText
import com.recordar.android.model.safeColorIndex
import com.recordar.android.model.sanitizeId
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import java.io.File
import java.util.Date

/**
 * Syncs Recordar profiles, recordings, bilingual transcripts, and chunked audio
 * with the exact same Firestore database & security rules used by the Mac/Web app.
 */
class RecordarRepository(
    private val context: Context,
) {
    private val db: FirebaseFirestore = FirebaseFirestore.getInstance(
        FirebaseApp.getInstance(),
        BuildConfig.FIRESTORE_DATABASE_ID
    )

    private val audioCacheDir: File
        get() = File(context.filesDir, "audio_cache").apply { mkdirs() }

    fun localAudioFile(recordingId: String): File =
        File(audioCacheDir, "${sanitizeId(recordingId)}.wav")

    suspend fun ensureUserProfile(user: FirebaseUser) {
        val ref = db.collection("users").document(user.uid)
        val snap = ref.get().await()
        val displayName = (user.displayName ?: "User").take(120)
        val email = (user.email ?: "user@example.com").take(256)
        val photoURL = (user.photoUrl?.toString() ?: "").take(512)

        if (!snap.exists()) {
            ref.set(
                mapOf(
                    "uid" to user.uid,
                    "displayName" to displayName,
                    "email" to email,
                    "photoURL" to photoURL,
                    "preferredLanguage" to "auto",
                    "theme" to "system",
                    "createdAt" to FieldValue.serverTimestamp(),
                    "updatedAt" to FieldValue.serverTimestamp(),
                )
            ).await()
        } else {
            ref.update(
                mapOf(
                    "displayName" to displayName,
                    "photoURL" to photoURL,
                    "updatedAt" to FieldValue.serverTimestamp(),
                )
            ).await()
        }
    }

    fun observeRecordings(uid: String): Flow<List<RecordingDoc>> = callbackFlow {
        val registration = db.collection("users")
            .document(uid)
            .collection("recordings")
            .whereEqualTo("ownerId", uid)
            .orderBy("createdAt", Query.Direction.DESCENDING)
            .addSnapshotListener { snapshot, error ->
                if (error != null) {
                    close(error)
                    return@addSnapshotListener
                }
                val docs = snapshot?.documents.orEmpty().mapNotNull { doc ->
                    runCatching { parseRecordingDoc(doc.id, doc.data.orEmpty()) }.getOrNull()
                }
                trySend(docs)
            }
        awaitClose { registration.remove() }
    }

    suspend fun createRecording(recording: RecordingDoc) {
        val id = sanitizeId(recording.id)
        val ref = db.collection("users")
            .document(recording.ownerId)
            .collection("recordings")
            .document(id)

        val payload = hashMapOf<String, Any>(
            "id" to id,
            "ownerId" to recording.ownerId,
            "title" to recording.title.take(200).ifBlank { "Untitled Recording" },
            "languageMode" to recording.languageMode.wireValue,
            "detectedLanguage" to recording.detectedLanguage,
            "durationSec" to recording.durationSec.coerceIn(0.0, 43200.0),
            "audioMimeType" to recording.audioMimeType.take(64),
            "hasCloudAudio" to recording.hasCloudAudio,
            "audioChunkCount" to recording.audioChunkCount.coerceIn(0, 30),
            "waveform" to recording.waveform.take(160).map { it.toDouble() },
            "speakers" to recording.speakers.take(20).map {
                mapOf("id" to it.id, "label" to it.label.take(48), "colorIndex" to safeColorIndex(it.colorIndex))
            },
            "segments" to recording.segments.take(1500).map {
                mapOf(
                    "id" to it.id,
                    "speakerId" to it.speakerId,
                    "startSec" to it.startSec,
                    "endSec" to it.endSec,
                    "text" to it.text.take(4000),
                    "language" to it.language
                )
            },
            "summaryBullets" to recording.summaryBullets.take(10),
            "tags" to recording.tags.take(12),
            "bookmarks" to recording.bookmarks.take(100).map {
                mapOf("id" to it.id, "timeSec" to it.timeSec, "label" to it.label.take(80))
            },
            "soundEvents" to recording.soundEvents.take(100).map {
                mapOf("id" to it.id, "type" to it.type.take(32), "startSec" to it.startSec, "endSec" to it.endSec)
            },
            "folder" to recording.folder.take(64),
            "locationLabel" to recording.locationLabel.take(120),
            "searchText" to buildSearchText(
                recording.title,
                recording.speakers,
                recording.segments,
                recording.summaryBullets,
                recording.tags,
                recording.bookmarks,
                recording.soundEvents,
                recording.folder,
                recording.locationLabel,
            ),
            "status" to recording.status,
            "deviceLabel" to recording.deviceLabel.take(64),
            "isStarred" to recording.isStarred,
            "createdAt" to FieldValue.serverTimestamp(),
            "updatedAt" to FieldValue.serverTimestamp(),
        )
        ref.set(payload).await()
    }

    suspend fun updateRecordingContent(recording: RecordingDoc) {
        val ref = db.collection("users")
            .document(recording.ownerId)
            .collection("recordings")
            .document(recording.id)

        val updates = hashMapOf<String, Any>(
            "title" to recording.title.take(200).ifBlank { "Untitled Recording" },
            "languageMode" to recording.languageMode.wireValue,
            "detectedLanguage" to recording.detectedLanguage,
            "durationSec" to recording.durationSec.coerceIn(0.0, 43200.0),
            "speakers" to recording.speakers.take(20).map {
                mapOf("id" to it.id, "label" to it.label.take(48), "colorIndex" to safeColorIndex(it.colorIndex))
            },
            "segments" to recording.segments.take(1500).map {
                mapOf(
                    "id" to it.id,
                    "speakerId" to it.speakerId,
                    "startSec" to it.startSec,
                    "endSec" to it.endSec,
                    "text" to it.text.take(4000),
                    "language" to it.language
                )
            },
            "summaryBullets" to recording.summaryBullets.take(10),
            "tags" to recording.tags.take(12),
            "bookmarks" to recording.bookmarks.take(100).map {
                mapOf("id" to it.id, "timeSec" to it.timeSec, "label" to it.label.take(80))
            },
            "soundEvents" to recording.soundEvents.take(100).map {
                mapOf("id" to it.id, "type" to it.type.take(32), "startSec" to it.startSec, "endSec" to it.endSec)
            },
            "folder" to recording.folder.take(64),
            "locationLabel" to recording.locationLabel.take(120),
            "searchText" to buildSearchText(
                recording.title,
                recording.speakers,
                recording.segments,
                recording.summaryBullets,
                recording.tags,
                recording.bookmarks,
                recording.soundEvents,
                recording.folder,
                recording.locationLabel,
            ),
            "status" to recording.status,
            "updatedAt" to FieldValue.serverTimestamp(),
        )
        ref.update(updates).await()
    }

    suspend fun toggleStar(uid: String, recordingId: String, nextStarred: Boolean) {
        db.collection("users")
            .document(uid)
            .collection("recordings")
            .document(recordingId)
            .update(
                mapOf(
                    "isStarred" to nextStarred,
                    "updatedAt" to FieldValue.serverTimestamp(),
                )
            )
            .await()
    }

    suspend fun deleteRecording(uid: String, recordingId: String) {
        val recRef = db.collection("users").document(uid).collection("recordings").document(recordingId)
        val chunks = recRef.collection("audioChunks").get().await()
        for (chunk in chunks.documents) {
            chunk.reference.delete().await()
        }
        recRef.delete().await()
        localAudioFile(recordingId).delete()
    }

    suspend fun syncAudioFileToCloud(uid: String, recordingId: String, wavFile: File) = withContext(Dispatchers.IO) {
        val cached = localAudioFile(recordingId)
        if (wavFile.absolutePath != cached.absolutePath) {
            wavFile.copyTo(cached, overwrite = true)
        }

        val bytes = cached.readBytes()
        val base64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
        val chunkSize = 300_000
        val chunks = base64.chunked(chunkSize)
        if (chunks.size > 30) {
            // Exceeds Firestore chunk budget (~7MB WAV); keep locally on device
            return@withContext
        }

        val recRef = db.collection("users").document(uid).collection("recordings").document(recordingId)
        chunks.forEachIndexed { idx, chunkStr ->
            recRef.collection("audioChunks")
                .document("chunk_$idx")
                .set(
                    mapOf(
                        "ownerId" to uid,
                        "recordingId" to recordingId,
                        "chunkIndex" to idx,
                        "data" to chunkStr,
                        "createdAt" to FieldValue.serverTimestamp(),
                    )
                )
                .await()
        }

        recRef.update(
            mapOf(
                "hasCloudAudio" to true,
                "audioChunkCount" to chunks.size,
                "audioMimeType" to "audio/wav",
                "updatedAt" to FieldValue.serverTimestamp(),
            )
        ).await()
    }

    suspend fun ensureLocalAudioFile(uid: String, recording: RecordingDoc): File? = withContext(Dispatchers.IO) {
        val cached = localAudioFile(recording.id)
        if (cached.exists() && cached.length() > 64) return@withContext cached
        if (!recording.hasCloudAudio || recording.audioChunkCount <= 0) return@withContext null

        val snap = db.collection("users")
            .document(uid)
            .collection("recordings")
            .document(recording.id)
            .collection("audioChunks")
            .orderBy("chunkIndex", Query.Direction.ASCENDING)
            .get()
            .await()

        val joined = snap.documents.joinToString("") { it.getString("data").orEmpty() }
        if (joined.isBlank()) return@withContext null

        val rawBytes = Base64.decode(joined, Base64.DEFAULT)
        cached.writeBytes(rawBytes)
        cached
    }

    @Suppress("UNCHECKED_CAST")
    private fun parseRecordingDoc(id: String, data: Map<String, Any>): RecordingDoc {
        val waveform = (data["waveform"] as? List<*>)
            ?.mapNotNull { (it as? Number)?.toFloat() }
            .orEmpty()

        val speakers = (data["speakers"] as? List<*>)
            ?.mapNotNull { raw ->
                val map = raw as? Map<*, *> ?: return@mapNotNull null
                Speaker(
                    id = map["id"]?.toString() ?: return@mapNotNull null,
                    label = map["label"]?.toString() ?: "Speaker",
                    colorIndex = (map["colorIndex"] as? Number)?.toInt() ?: 0,
                )
            }
            .orEmpty()

        val segments = (data["segments"] as? List<*>)
            ?.mapNotNull { raw ->
                val map = raw as? Map<*, *> ?: return@mapNotNull null
                TranscriptSegment(
                    id = map["id"]?.toString() ?: return@mapNotNull null,
                    speakerId = map["speakerId"]?.toString() ?: "speaker_1",
                    startSec = (map["startSec"] as? Number)?.toDouble() ?: 0.0,
                    endSec = (map["endSec"] as? Number)?.toDouble() ?: 0.0,
                    text = map["text"]?.toString() ?: "",
                    language = map["language"]?.toString() ?: "mixed",
                )
            }
            .orEmpty()

        val bookmarks = (data["bookmarks"] as? List<*>)
            ?.mapNotNull { raw ->
                val map = raw as? Map<*, *> ?: return@mapNotNull null
                Bookmark(
                    id = map["id"]?.toString() ?: return@mapNotNull null,
                    timeSec = (map["timeSec"] as? Number)?.toDouble() ?: 0.0,
                    label = map["label"]?.toString() ?: "Bookmark",
                )
            }
            .orEmpty()

        val soundEvents = (data["soundEvents"] as? List<*>)
            ?.mapNotNull { raw ->
                val map = raw as? Map<*, *> ?: return@mapNotNull null
                SoundEvent(
                    id = map["id"]?.toString() ?: return@mapNotNull null,
                    type = map["type"]?.toString() ?: "Sound",
                    startSec = (map["startSec"] as? Number)?.toDouble() ?: 0.0,
                    endSec = (map["endSec"] as? Number)?.toDouble() ?: 0.0,
                )
            }
            .orEmpty()

        return RecordingDoc(
            id = data["id"]?.toString() ?: id,
            ownerId = data["ownerId"]?.toString() ?: "",
            title = data["title"]?.toString() ?: "Untitled Recording",
            languageMode = LanguageMode.fromWire(data["languageMode"]?.toString()),
            detectedLanguage = data["detectedLanguage"]?.toString() ?: "unknown",
            durationSec = (data["durationSec"] as? Number)?.toDouble() ?: 0.0,
            audioMimeType = data["audioMimeType"]?.toString() ?: "audio/wav",
            hasCloudAudio = data["hasCloudAudio"] as? Boolean ?: false,
            audioChunkCount = (data["audioChunkCount"] as? Number)?.toInt() ?: 0,
            waveform = waveform,
            speakers = speakers,
            segments = segments,
            summaryBullets = (data["summaryBullets"] as? List<*>)?.mapNotNull { it?.toString() }.orEmpty(),
            tags = (data["tags"] as? List<*>)?.mapNotNull { it?.toString() }.orEmpty(),
            bookmarks = bookmarks,
            soundEvents = soundEvents,
            folder = data["folder"]?.toString() ?: "",
            locationLabel = data["locationLabel"]?.toString() ?: "",
            shareId = data["shareId"]?.toString() ?: "",
            searchText = data["searchText"]?.toString() ?: "",
            status = data["status"]?.toString() ?: "ready",
            deviceLabel = data["deviceLabel"]?.toString() ?: "Android",
            isStarred = data["isStarred"] as? Boolean ?: false,
            createdAt = (data["createdAt"] as? Timestamp)?.toDate() ?: Date(),
            updatedAt = (data["updatedAt"] as? Timestamp)?.toDate() ?: Date(),
        )
    }
}
