package com.recordar.android.audio

import android.media.MediaPlayer
import android.media.PlaybackParams
import android.media.audiofx.LoudnessEnhancer
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.io.File

data class PlaybackState(
    val recordingId: String? = null,
    val isPlaying: Boolean = false,
    val currentSec: Double = 0.0,
    val durationSec: Double = 0.0,
    val speed: Float = 1.0f,
    val clearVoice: Boolean = true,
    val skipSilence: Boolean = false,
    val isLoading: Boolean = false,
)

class PlaybackController {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var mediaPlayer: MediaPlayer? = null
    private var loudnessEnhancer: LoudnessEnhancer? = null
    private var tickerJob: Job? = null
    private var currentWaveform: List<Float> = emptyList()

    private val _state = MutableStateFlow(PlaybackState())
    val state: StateFlow<PlaybackState> = _state.asStateFlow()

    fun load(recordingId: String, file: File, waveform: List<Float>, fallbackDurationSec: Double) {
        releasePlayer()
        currentWaveform = waveform
        if (!file.exists()) {
            _state.value = PlaybackState(recordingId = recordingId, durationSec = fallbackDurationSec)
            return
        }

        val player = MediaPlayer().apply {
            setDataSource(file.absolutePath)
            prepare()
            setOnCompletionListener {
                _state.update { it.copy(isPlaying = false, currentSec = it.durationSec) }
            }
        }
        mediaPlayer = player

        loudnessEnhancer = runCatching {
            LoudnessEnhancer(player.audioSessionId).apply {
                setTargetGain(if (_state.value.clearVoice) 450 else 0)
                enabled = _state.value.clearVoice
            }
        }.getOrNull()

        val durSec = (player.duration / 1000.0).takeIf { it > 0 } ?: fallbackDurationSec
        _state.update {
            it.copy(
                recordingId = recordingId,
                isPlaying = false,
                currentSec = 0.0,
                durationSec = durSec,
                isLoading = false,
            )
        }
        applySpeed(_state.value.speed)
    }

    fun togglePlayPause() {
        val player = mediaPlayer ?: return
        if (player.isPlaying) {
            player.pause()
            tickerJob?.cancel()
            _state.update { it.copy(isPlaying = false) }
        } else {
            player.start()
            _state.update { it.copy(isPlaying = true) }
            startTicker()
        }
    }

    fun seekTo(seconds: Double) {
        val player = mediaPlayer ?: return
        val clampedMs = (seconds.coerceIn(0.0, _state.value.durationSec) * 1000.0).toInt()
        player.seekTo(clampedMs)
        _state.update { it.copy(currentSec = clampedMs / 1000.0) }
    }

    fun seekBy(deltaSec: Double) {
        seekTo(_state.value.currentSec + deltaSec)
    }

    fun cycleSpeed() {
        val speeds = listOf(1.0f, 1.25f, 1.5f, 2.0f, 0.75f)
        val idx = speeds.indexOfFirst { it == _state.value.speed }
        val next = speeds[(idx + 1) % speeds.size]
        _state.update { it.copy(speed = next) }
        applySpeed(next)
    }

    fun toggleClearVoice() {
        val next = !_state.value.clearVoice
        _state.update { it.copy(clearVoice = next) }
        runCatching {
            loudnessEnhancer?.setTargetGain(if (next) 450 else 0)
            loudnessEnhancer?.enabled = next
        }
    }

    fun toggleSkipSilence() {
        _state.update { it.copy(skipSilence = !it.skipSilence) }
    }

    private fun applySpeed(speed: Float) {
        val player = mediaPlayer ?: return
        runCatching {
            val wasPlaying = player.isPlaying
            val params: PlaybackParams = player.playbackParams
            params.speed = speed
            player.playbackParams = params
            if (!wasPlaying && player.isPlaying) {
                player.pause()
            }
        }
    }

    private fun startTicker() {
        tickerJob?.cancel()
        tickerJob = scope.launch {
            while (isActive) {
                val player = mediaPlayer ?: break
                if (!player.isPlaying) break
                val curSec = player.currentPosition / 1000.0
                val dur = _state.value.durationSec
                _state.update { it.copy(currentSec = curSec) }

                // Skip Silence: jump across quiet waveform valleys
                if (_state.value.skipSilence && dur > 2.0 && currentWaveform.size >= 20) {
                    val idx = ((curSec / dur) * currentWaveform.size)
                        .toInt()
                        .coerceIn(0, currentWaveform.lastIndex)
                    if (currentWaveform[idx] < 0.085f) {
                        var nextSpeechIdx = idx + 1
                        while (nextSpeechIdx < currentWaveform.size && currentWaveform[nextSpeechIdx] < 0.095f) {
                            nextSpeechIdx++
                        }
                        if (nextSpeechIdx - idx >= 2 && nextSpeechIdx < currentWaveform.size) {
                            val jumpSec = (nextSpeechIdx.toDouble() / currentWaveform.size) * dur
                            player.seekTo((jumpSec * 1000.0).toInt())
                        }
                    }
                }
                delay(120L)
            }
        }
    }

    fun releasePlayer() {
        tickerJob?.cancel()
        loudnessEnhancer?.release()
        loudnessEnhancer = null
        mediaPlayer?.release()
        mediaPlayer = null
    }
}
