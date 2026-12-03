package com.recordar.android.ui

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseUser
import com.recordar.android.BuildConfig
import com.recordar.android.audio.AacEncoder
import com.recordar.android.audio.FinishedRecordingAudio
import com.recordar.android.audio.PlaybackController
import com.recordar.android.audio.PlaybackState
import com.recordar.android.data.GoogleMeetRepository
import com.recordar.android.data.RecordarApiClient
import com.recordar.android.data.RecordarRepository
import com.recordar.android.model.ActionItemsBundle
import com.recordar.android.model.Bookmark
import com.recordar.android.model.LanguageMode
import com.recordar.android.model.MeetCallInfo
import com.recordar.android.model.RecordingDoc
import com.recordar.android.model.Speaker
import com.recordar.android.model.TranscriptSegment
import com.recordar.android.model.safeColorIndex
import com.recordar.android.service.LiveRecordingServiceState
import com.recordar.android.service.RecordingForegroundService
import java.io.File
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

data class RecordarUiState(
    val user: FirebaseUser? = null,
    val authReady: Boolean = false,
    val recordings: List<RecordingDoc> = emptyList(),
    val selectedRecordingId: String? = null,
    val searchQuery: String = "",
    val selectedFolder: String = "",
    val starredOnly: Boolean = false,
    val languageMode: LanguageMode = LanguageMode.AUTO,
    val liveSegments: List<TranscriptSegment> = emptyList(),
    val liveSpeakers: List<Speaker> = emptyList(),
    val isLiveTranscribing: Boolean = false,
    val activeMeetCall: MeetCallInfo? = null,
    val meetCalls: List<MeetCallInfo> = emptyList(),
    val meetConnected: Boolean = false,
    val loadingMeet: Boolean = false,
    val identifyingSpeakers: Boolean = false,
    val regeneratingSummary: Boolean = false,
    val extractingActionItems: Boolean = false,
    val actionBundlesByRecordingId: Map<String, ActionItemsBundle> = emptyMap(),
    val bannerMessage: String? = null,
) {
    val selectedRecording: RecordingDoc?
        get() = recordings.firstOrNull { it.id == selectedRecordingId }

    val selectedActionBundle: ActionItemsBundle?
        get() = selectedRecordingId?.let { actionBundlesByRecordingId[it] }

    val filteredRecordings: List<RecordingDoc>
        get() {
            val q = searchQuery.trim().lowercase(Locale.ROOT)
            return recordings.filter { rec ->
                if (starredOnly && !rec.isStarred) return@filter false
                if (selectedFolder.isNotBlank() && rec.folder != selectedFolder) return@filter false
                if (q.isNotBlank() && !rec.searchText.contains(q) && !rec.title.lowercase(Locale.ROOT).contains(q)) {
                    return@filter false
                }
                true
            }
        }
}

/** Kept as a switch so the live preview can come back if the server ever has room for it. */
private const val LIVE_TRANSCRIPTION_ENABLED = false

class RecordarViewModel(application: Application) : AndroidViewModel(application) {
    private val auth = FirebaseAuth.getInstance()
    private val repository = RecordarRepository(application)
    private val apiClient = RecordarApiClient()
    val meetRepository = GoogleMeetRepository()
    val playback = PlaybackController()

    private val _uiState = MutableStateFlow(RecordarUiState())
    val uiState: StateFlow<RecordarUiState> = _uiState.asStateFlow()

    val serviceState: StateFlow<LiveRecordingServiceState> = RecordingForegroundService.state
    val playbackState: StateFlow<PlaybackState> = playback.state

    private var recordingsJob: Job? = null

    private val authListener = FirebaseAuth.AuthStateListener { firebaseAuth ->
        val user = firebaseAuth.currentUser
        _uiState.update { it.copy(user = user, authReady = true) }
        recordingsJob?.cancel()
        if (user != null) {
            viewModelScope.launch {
                runCatching { repository.ensureUserProfile(user) }
                observeUserRecordings(user.uid)
            }
        } else {
            meetRepository.setAccessToken(null)
            _uiState.update {
                it.copy(recordings = emptyList(), selectedRecordingId = null, meetConnected = false, meetCalls = emptyList())
            }
        }
    }

    init {
        auth.addAuthStateListener(authListener)
        observeLiveChunks()
        observeFinishedRecordings()
        processPendingCallRecordings()
    }

    /** Saves any call recordings that could not be processed in the background. */
    private fun processPendingCallRecordings() {
        val app = getApplication<Application>()
        com.recordar.android.calls.CallWatchService.sync(app)
        viewModelScope.launch {
            runCatching { com.recordar.android.calls.CallRecordingProcessor.processPending(app) }
            // Pick up recordings whose transcript failed earlier
            com.recordar.android.calls.TranscriptionRecovery.kick(app)
        }
    }

    private fun observeUserRecordings(uid: String) {
        recordingsJob?.cancel()
        recordingsJob = viewModelScope.launch {
            repository.observeRecordings(uid)
                .catch { err ->
                    _uiState.update { it.copy(bannerMessage = err.message ?: "Sync error") }
                }
                .collect { docs ->
                    _uiState.update { it.copy(recordings = docs) }
                }
        }
    }

    private fun observeLiveChunks() {
        viewModelScope.launch {
            RecordingForegroundService.liveChunks.collect { chunk ->
                // Live transcription is off: it sent a request every six seconds of recording and
                // used up the server's AI allowance. The full transcript is made once, on stop.
                if (!LIVE_TRANSCRIPTION_ENABLED) return@collect
                val state = _uiState.value
                _uiState.update { it.copy(isLiveTranscribing = true) }
                try {
                    val recentContext = state.liveSegments.takeLast(5).joinToString(" ") { it.text }.takeLast(450)
                    val res = apiClient.transcribeLiveChunk(
                        wavBytes = chunk.wavBytes,
                        languageMode = state.languageMode,
                        startSec = chunk.startSec,
                        endSec = chunk.endSec,
                        recentContext = recentContext,
                        knownSpeakers = state.liveSpeakers,
                        recorderUserName = state.user?.displayName.orEmpty(),
                        expectedParticipants = state.activeMeetCall?.participants?.map { it.name }.orEmpty(),
                    )
                    _uiState.update { cur ->
                        val speakerMap = cur.liveSpeakers.associateBy { it.id }.toMutableMap()
                        res.segments.forEach { seg ->
                            if (!speakerMap.containsKey(seg.speakerId)) {
                                val nextIdx = speakerMap.size
                                speakerMap[seg.speakerId] = Speaker(
                                    id = seg.speakerId,
                                    label = "Speaker ${nextIdx + 1}",
                                    colorIndex = safeColorIndex(nextIdx),
                                )
                            }
                        }
                        res.speakerNameUpdates.forEach { upd ->
                            val existing = speakerMap[upd.speakerId]
                            if (existing != null && upd.name.isNotBlank()) {
                                speakerMap[upd.speakerId] = existing.copy(label = upd.name.trim())
                            }
                        }
                        cur.copy(
                            liveSegments = cur.liveSegments + res.segments,
                            liveSpeakers = speakerMap.values.toList(),
                            isLiveTranscribing = false,
                        )
                    }
                } catch (_: Exception) {
                    _uiState.update { it.copy(isLiveTranscribing = false) }
                }
            }
        }
    }

    private fun observeFinishedRecordings() {
        viewModelScope.launch {
            RecordingForegroundService.finishedRecordings.collect { (audio, bookmarks) ->
                finalizeRecording(audio, bookmarks)
            }
        }
    }

    fun startRecording(meetCall: MeetCallInfo? = null) {
        _uiState.update {
            it.copy(
                liveSegments = emptyList(),
                liveSpeakers = emptyList(),
                activeMeetCall = meetCall,
                bannerMessage = null,
            )
        }
        RecordingForegroundService.sendAction(getApplication(), RecordingForegroundService.ACTION_START)
    }

    fun togglePause() {
        RecordingForegroundService.sendAction(getApplication(), RecordingForegroundService.ACTION_TOGGLE_PAUSE)
    }

    fun addBookmark() {
        RecordingForegroundService.sendAction(getApplication(), RecordingForegroundService.ACTION_BOOKMARK)
    }

    fun stopAndSaveRecording() {
        RecordingForegroundService.sendAction(getApplication(), RecordingForegroundService.ACTION_STOP)
    }

    fun discardRecording() {
        RecordingForegroundService.sendAction(getApplication(), RecordingForegroundService.ACTION_DISCARD)
        _uiState.update { it.copy(liveSegments = emptyList(), liveSpeakers = emptyList(), activeMeetCall = null) }
    }

    private fun finalizeRecording(audio: FinishedRecordingAudio, bookmarks: List<Bookmark>) {
        val user = _uiState.value.user ?: return
        val meetCall = _uiState.value.activeMeetCall
        val langMode = _uiState.value.languageMode
        val liveFallbackSegments = _uiState.value.liveSegments
        val liveFallbackSpeakers = _uiState.value.liveSpeakers
        val recId = "rec_${System.currentTimeMillis()}"
        val timeLabel = SimpleDateFormat("h:mm a", Locale.getDefault()).format(Date())
        val initialTitle = meetCall?.title?.takeIf { !it.startsWith("Google Meet ·") }
            ?: "Recording · $timeLabel"

        val draft = RecordingDoc(
            id = recId,
            ownerId = user.uid,
            title = initialTitle,
            languageMode = langMode,
            durationSec = audio.durationSec,
            audioMimeType = "audio/wav",
            waveform = audio.waveform,
            speakers = liveFallbackSpeakers,
            segments = liveFallbackSegments,
            bookmarks = bookmarks,
            folder = if (meetCall != null) "Meetings" else "",
            status = "transcribing",
            deviceLabel = "Android",
        )

        _uiState.update { it.copy(selectedRecordingId = recId, activeMeetCall = null) }

        viewModelScope.launch {
            try {
                repository.createRecording(draft)
                repository.cacheLocalAudio(recId, audio.wavFile)
                // Compress once, then use the small file for both cloud sync and transcription
                val compressed = repository.compressForUpload(recId, audio.wavFile)
                val uploadFile = compressed ?: audio.wavFile
                val uploadMime = if (compressed != null) AacEncoder.MIME_TYPE else "audio/wav"

                // Upload cloud audio in background
                launch {
                    runCatching { repository.syncAudioFileToCloud(user.uid, recId, uploadFile, uploadMime) }
                        .onSuccess { synced ->
                            if (!synced) {
                                _uiState.update {
                                    it.copy(bannerMessage = "This recording is too long to sync its audio. It stays on this phone.")
                                }
                            }
                        }
                        .onFailure { err ->
                            _uiState.update { it.copy(bannerMessage = "Audio sync failed: ${err.message}") }
                        }
                }

                val result = apiClient.transcribeFile(
                    audioFile = uploadFile,
                    mimeType = uploadMime,
                    languageMode = langMode,
                    durationSec = audio.durationSec,
                    recorderUserName = user.displayName.orEmpty(),
                    expectedParticipants = meetCall?.participants?.map { it.name }.orEmpty(),
                )

                val finalTitle = if (meetCall != null && !meetCall.title.startsWith("Google Meet ·")) {
                    meetCall.title
                } else {
                    result.title.ifBlank { initialTitle }
                }

                val readyDoc = draft.copy(
                    title = finalTitle,
                    detectedLanguage = result.detectedLanguage,
                    speakers = result.speakers,
                    segments = result.segments,
                    summaryBullets = result.summaryBullets,
                    tags = result.tags,
                    soundEvents = result.soundEvents,
                    status = "ready",
                )
                repository.updateRecordingContent(readyDoc)
                playback.load(recId, repository.localAudioFile(recId), readyDoc.waveform, readyDoc.durationSec)
            } catch (err: Exception) {
                android.util.Log.e("RecordarRetry", "transcription failed for $recId", err)
                runCatching { repository.updateRecordingContent(draft.copy(status = "error")) }
                val busy = (err as? com.recordar.android.data.RecordarApiException)?.isRateLimited == true
                _uiState.update {
                    it.copy(
                        bannerMessage = if (busy) {
                            "The transcription server is over its limit right now. Your audio is saved and the transcript will be retried automatically."
                        } else {
                            "Transcription failed (${err.message}). Your audio is saved and it will be retried automatically."
                        }
                    )
                }
                com.recordar.android.calls.TranscriptionRecovery.kick(getApplication())
            }
        }
    }

    fun selectRecording(recording: RecordingDoc?) {
        _uiState.update { it.copy(selectedRecordingId = recording?.id) }
        if (recording == null) {
            playback.releasePlayer()
            return
        }
        val uid = _uiState.value.user?.uid ?: return
        viewModelScope.launch {
            val file = runCatching { repository.ensureLocalAudioFile(uid, recording) }
                .onFailure { err ->
                    _uiState.update { it.copy(bannerMessage = "Could not download audio: ${err.message}") }
                }
                .getOrNull()
            if (file != null) {
                runCatching { playback.load(recording.id, file, recording.waveform, recording.durationSec) }
                    .onFailure { err ->
                        _uiState.update { it.copy(bannerMessage = "Could not play this audio: ${err.message}") }
                    }
            } else if (!recording.hasCloudAudio || recording.audioChunkCount <= 0) {
                playback.releasePlayer()
                _uiState.update {
                    it.copy(
                        bannerMessage = "No audio to play here. This recording's audio was never uploaded " +
                            "(it is still only on the device that recorded it)."
                    )
                }
            }
        }
    }

    fun setSearchQuery(query: String) {
        _uiState.update { it.copy(searchQuery = query) }
    }

    fun setFolderFilter(folder: String) {
        _uiState.update { it.copy(selectedFolder = folder, starredOnly = false) }
    }

    fun toggleStarredFilter() {
        _uiState.update { it.copy(starredOnly = !it.starredOnly, selectedFolder = "") }
    }

    fun setLanguageMode(mode: LanguageMode) {
        _uiState.update { it.copy(languageMode = mode) }
    }

    fun toggleStar(recording: RecordingDoc) {
        val uid = _uiState.value.user?.uid ?: return
        viewModelScope.launch {
            runCatching { repository.toggleStar(uid, recording.id, !recording.isStarred) }
        }
    }

    fun renameSpeaker(recording: RecordingDoc, speakerId: String, newName: String) {
        val trimmed = newName.trim().take(48)
        if (trimmed.isEmpty()) return
        val updatedSpeakers = recording.speakers.map {
            if (it.id == speakerId) it.copy(label = trimmed) else it
        }
        viewModelScope.launch {
            runCatching { repository.updateRecordingContent(recording.copy(speakers = updatedSpeakers)) }
        }
    }

    fun detectSpeakerNames(recording: RecordingDoc, expectedParticipants: List<String> = emptyList()) {
        val user = _uiState.value.user ?: return
        if (_uiState.value.identifyingSpeakers) return
        _uiState.update { it.copy(identifyingSpeakers = true, bannerMessage = null) }
        viewModelScope.launch {
            try {
                val res = apiClient.identifySpeakers(
                    segments = recording.segments,
                    speakers = recording.speakers,
                    title = recording.title,
                    recorderUserName = user.displayName.orEmpty(),
                    expectedParticipants = expectedParticipants,
                    overwriteCustom = expectedParticipants.isNotEmpty(),
                )
                if (res.matches.isNotEmpty()) {
                    repository.updateRecordingContent(recording.copy(speakers = res.speakers))
                    _uiState.update {
                        it.copy(bannerMessage = "Updated ${res.matches.size} speaker name(s) from context.")
                    }
                } else {
                    _uiState.update {
                        it.copy(bannerMessage = "No new speaker names could be confirmed from context.")
                    }
                }
            } catch (err: Exception) {
                _uiState.update { it.copy(bannerMessage = err.message ?: "Speaker detection failed.") }
            } finally {
                _uiState.update { it.copy(identifyingSpeakers = false) }
            }
        }
    }

    fun regenerateSummary(recording: RecordingDoc, targetLanguage: String) {
        if (_uiState.value.regeneratingSummary) return
        _uiState.update { it.copy(regeneratingSummary = true) }
        viewModelScope.launch {
            try {
                val res = apiClient.regenerateSummary(recording.segments, recording.speakers, targetLanguage)
                repository.updateRecordingContent(
                    recording.copy(
                        summaryBullets = res.summaryBullets,
                        tags = res.tags.ifEmpty { recording.tags },
                    )
                )
            } catch (err: Exception) {
                _uiState.update { it.copy(bannerMessage = err.message ?: "Summary failed.") }
            } finally {
                _uiState.update { it.copy(regeneratingSummary = false) }
            }
        }
    }

    fun extractActionItems(recording: RecordingDoc, targetLanguage: String = "same") {
        if (_uiState.value.extractingActionItems || recording.segments.isEmpty()) return
        _uiState.update { it.copy(extractingActionItems = true) }
        viewModelScope.launch {
            try {
                val bundle = apiClient.extractActionItems(
                    title = recording.title,
                    segments = recording.segments,
                    speakers = recording.speakers,
                    summaryBullets = recording.summaryBullets,
                    targetLanguage = targetLanguage,
                )
                _uiState.update { cur ->
                    cur.copy(actionBundlesByRecordingId = cur.actionBundlesByRecordingId + (recording.id to bundle))
                }
            } catch (err: Exception) {
                _uiState.update { it.copy(bannerMessage = err.message ?: "Action item extraction failed.") }
            } finally {
                _uiState.update { it.copy(extractingActionItems = false) }
            }
        }
    }

    fun toggleActionItemDone(recordingId: String, itemId: String) {
        _uiState.update { cur ->
            val bundle = cur.actionBundlesByRecordingId[recordingId] ?: return@update cur
            val updated = bundle.copy(
                actionItems = bundle.actionItems.map { if (it.id == itemId) it.copy(done = !it.done) else it }
            )
            cur.copy(actionBundlesByRecordingId = cur.actionBundlesByRecordingId + (recordingId to updated))
        }
    }

    private fun shareBaseName(title: String): String =
        title.replace(Regex("[\\\\/:*?\"<>|\\n\\r\\t]"), " ").trim().take(60).ifBlank { "Recordar recording" }

    /** Compressed, correctly named audio file plus its MIME type, or null (with a banner) if there is none. */
    suspend fun resolveAudioFileForSharing(recording: RecordingDoc): Pair<File, String>? {
        val uid = _uiState.value.user?.uid ?: return null
        val audio = runCatching { repository.shareableAudioFile(uid, recording, shareBaseName(recording.title)) }
            .onFailure { err ->
                _uiState.update { it.copy(bannerMessage = "Could not prepare the audio: ${err.message}") }
            }
            .getOrNull()
        if (audio == null && _uiState.value.bannerMessage == null) {
            _uiState.update { it.copy(bannerMessage = "This recording has no audio on this phone or in the cloud to share.") }
        }
        return audio
    }

    fun shareLinkUrl(shareId: String): String =
        BuildConfig.RECORDAR_API_BASE_URL.trimEnd('/') + "/?share=" + shareId

    /** Returns the public web link for a recording, creating it (with audio when available) on first use. */
    suspend fun resolveShareLink(recording: RecordingDoc): String? {
        val uid = _uiState.value.user?.uid ?: return null
        if (recording.shareId.isNotBlank()) return shareLinkUrl(recording.shareId)
        return try {
            val audio = runCatching {
                repository.shareableAudioFile(uid, recording, shareBaseName(recording.title))
            }.getOrNull()
            val shareId = repository.publishSharedRecording(uid, recording, audio)
            if (audio == null) {
                _uiState.update { it.copy(bannerMessage = "Link created without audio: no audio was available for this recording.") }
            }
            shareLinkUrl(shareId)
        } catch (err: Exception) {
            _uiState.update { it.copy(bannerMessage = "Could not create the link: ${err.message}") }
            null
        }
    }

    fun revokeShareLink(recording: RecordingDoc) {
        val uid = _uiState.value.user?.uid ?: return
        if (recording.shareId.isBlank()) return
        viewModelScope.launch {
            runCatching { repository.revokeSharedRecording(uid, recording.id, recording.shareId) }
                .onSuccess { _uiState.update { it.copy(bannerMessage = "Public link removed.") } }
                .onFailure { err -> _uiState.update { it.copy(bannerMessage = "Could not remove the link: ${err.message}") } }
        }
    }

    /** Manual retry from the recording screen. */
    fun retryTranscription(recording: RecordingDoc) {
        val app = getApplication<Application>()
        _uiState.update { it.copy(bannerMessage = "Retrying transcription…") }
        viewModelScope.launch {
            val outcome = com.recordar.android.calls.TranscriptionRecovery.retryOne(app, recording)
            val message = when (outcome) {
                com.recordar.android.calls.TranscriptionRecovery.Outcome.DONE -> "Transcript ready."
                com.recordar.android.calls.TranscriptionRecovery.Outcome.RATE_LIMITED ->
                    "The transcription server is over its limit right now. It will keep retrying automatically."
                com.recordar.android.calls.TranscriptionRecovery.Outcome.NO_AUDIO ->
                    "This recording has no audio on this phone or in the cloud to transcribe."
                com.recordar.android.calls.TranscriptionRecovery.Outcome.FAILED ->
                    "Transcription failed again. It will keep retrying automatically."
            }
            _uiState.update { it.copy(bannerMessage = message) }
            com.recordar.android.calls.TranscriptionRecovery.kick(app)
        }
    }

    fun deleteRecording(recording: RecordingDoc) {
        val uid = _uiState.value.user?.uid ?: return
        viewModelScope.launch {
            playback.releasePlayer()
            if (recording.shareId.isNotBlank()) {
                // Take the public link down too, so a deleted recording is not still reachable
                runCatching { repository.revokeSharedRecording(uid, recording.id, recording.shareId) }
            }
            android.util.Log.i("RecordarDelete", "delete requested: ${recording.id}")
            runCatching { repository.deleteRecording(uid, recording.id) }
                .onSuccess { android.util.Log.i("RecordarDelete", "deleted: ${recording.id}") }
                .onFailure { android.util.Log.e("RecordarDelete", "delete failed: ${recording.id}", it) }
                .onSuccess { _uiState.update { it.copy(selectedRecordingId = null, bannerMessage = "Recording deleted.") } }
                .onFailure { err ->
                    _uiState.update { it.copy(selectedRecordingId = null, bannerMessage = "Could not delete the recording: ${err.message}") }
                }
        }
    }

    fun onWorkspaceTokenObtained(token: String) {
        meetRepository.setAccessToken(token)
        _uiState.update { it.copy(meetConnected = true) }
        refreshMeetCalls()
    }

    fun refreshMeetCalls() {
        val token = meetRepository.getAccessToken() ?: return
        _uiState.update { it.copy(loadingMeet = true) }
        viewModelScope.launch {
            try {
                val calls = meetRepository.fetchDashboard(token)
                _uiState.update { it.copy(meetCalls = calls, loadingMeet = false) }
            } catch (err: Exception) {
                _uiState.update {
                    it.copy(loadingMeet = false, bannerMessage = err.message ?: "Could not load Meet calls.")
                }
            }
        }
    }

    fun lookupMeetCode(codeOrUrl: String) {
        val token = meetRepository.getAccessToken() ?: return
        _uiState.update { it.copy(loadingMeet = true) }
        viewModelScope.launch {
            try {
                val found = meetRepository.lookupByCode(token, codeOrUrl)
                _uiState.update { cur ->
                    val rest = cur.meetCalls.filterNot { it.meetingCode == found.meetingCode }
                    cur.copy(meetCalls = listOf(found) + rest, loadingMeet = false)
                }
            } catch (err: Exception) {
                _uiState.update { it.copy(loadingMeet = false, bannerMessage = err.message) }
            }
        }
    }

    fun dismissBanner() {
        _uiState.update { it.copy(bannerMessage = null) }
    }

    fun signOut() {
        playback.releasePlayer()
        meetRepository.setAccessToken(null)
        auth.signOut()
    }

    override fun onCleared() {
        auth.removeAuthStateListener(authListener)
        playback.releasePlayer()
        super.onCleared()
    }
}
