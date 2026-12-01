package com.recordar.android.audio

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.AutomaticGainControl
import android.media.audiofx.NoiseSuppressor
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.sqrt

data class LiveAudioChunk(
    val wavBytes: ByteArray,
    val startSec: Double,
    val endSec: Double,
)

data class FinishedRecordingAudio(
    val wavFile: File,
    val durationSec: Double,
    val waveform: List<Float>,
)

/**
 * Native 16kHz mono 16-bit PCM AudioRecord capture engine with hardware Clear Voice DSP
 * (NoiseSuppressor, AcousticEchoCanceler, AutomaticGainControl) and 6-second live WAV slicing
 * for simultaneous English/Hebrew transcription.
 */
class AudioCaptureEngine(
    private val outputDir: File,
    private val onLiveAmplitude: (amplitude: Float, elapsedSec: Double) -> Unit,
    private val onLiveChunkReady: (LiveAudioChunk) -> Unit,
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var captureJob: Job? = null
    private var audioRecord: AudioRecord? = null
    private var noiseSuppressor: NoiseSuppressor? = null
    private var echoCanceler: AcousticEchoCanceler? = null
    private var gainControl: AutomaticGainControl? = null

    @Volatile
    private var paused = false

    @Volatile
    private var recording = false

    private var currentFile: File? = null
    private var totalPcmBytes: Long = 0L
    private val allPeaks = mutableListOf<Float>()

    @SuppressLint("MissingPermission")
    fun start(clearVoiceEnabled: Boolean = true): Boolean {
        if (recording) return true
        val minBuf = AudioRecord.getMinBufferSize(
            SAMPLE_RATE,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT
        ).coerceAtLeast(SAMPLE_RATE / 2)

        val record = AudioRecord(
            MediaRecorder.AudioSource.VOICE_RECOGNITION,
            SAMPLE_RATE,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
            minBuf * 2
        )

        if (record.state != AudioRecord.STATE_INITIALIZED) {
            record.release()
            return false
        }

        val sessionId = record.audioSessionId
        if (clearVoiceEnabled) {
            if (NoiseSuppressor.isAvailable()) {
                noiseSuppressor = NoiseSuppressor.create(sessionId)?.apply { enabled = true }
            }
            if (AcousticEchoCanceler.isAvailable()) {
                echoCanceler = AcousticEchoCanceler.create(sessionId)?.apply { enabled = true }
            }
            if (AutomaticGainControl.isAvailable()) {
                gainControl = AutomaticGainControl.create(sessionId)?.apply { enabled = true }
            }
        }

        outputDir.mkdirs()
        val wavFile = File(outputDir, "recordar_${System.currentTimeMillis()}.wav")
        currentFile = wavFile
        totalPcmBytes = 0L
        allPeaks.clear()
        paused = false
        recording = true
        audioRecord = record

        record.startRecording()

        captureJob = scope.launch {
            val fileOut = FileOutputStream(wavFile)
            // Reserve 44-byte WAV header
            fileOut.write(ByteArray(44))

            val chunkBuffer = ByteArrayOutputStream()
            var chunkStartSec = 0.0
            val readBuffer = ShortArray(1600) // 100ms @ 16kHz
            val byteScratch = ByteArray(readBuffer.size * 2)

            try {
                while (isActive && recording) {
                    val read = record.read(readBuffer, 0, readBuffer.size)
                    if (read <= 0) continue
                    if (paused) continue

                    var sumSq = 0.0
                    for (i in 0 until read) {
                        val s = readBuffer[i].toInt()
                        sumSq += s * s
                        byteScratch[i * 2] = (s and 0xFF).toByte()
                        byteScratch[i * 2 + 1] = ((s shr 8) and 0xFF).toByte()
                    }

                    val byteLen = read * 2
                    fileOut.write(byteScratch, 0, byteLen)
                    chunkBuffer.write(byteScratch, 0, byteLen)
                    totalPcmBytes += byteLen

                    val rms = sqrt(sumSq / read) / 32768.0
                    val normalized = (rms * 4.2).coerceIn(0.04, 1.0).toFloat()
                    synchronized(allPeaks) {
                        allPeaks.add(normalized)
                    }

                    val elapsedSec = totalPcmBytes.toDouble() / BYTES_PER_SEC
                    onLiveAmplitude(normalized, elapsedSec)

                    // Emit a 6-second WAV slice for simultaneous live transcription
                    val chunkDurationSec = chunkBuffer.size().toDouble() / BYTES_PER_SEC
                    if (chunkDurationSec >= LIVE_CHUNK_SECONDS) {
                        val pcmBytes = chunkBuffer.toByteArray()
                        chunkBuffer.reset()
                        val endSec = elapsedSec
                        onLiveChunkReady(
                            LiveAudioChunk(
                                wavBytes = wrapPcmAsWav(pcmBytes),
                                startSec = chunkStartSec,
                                endSec = endSec
                            )
                        )
                        chunkStartSec = endSec
                    }
                }
            } finally {
                fileOut.flush()
                fileOut.close()
                patchWavHeader(wavFile, totalPcmBytes)
            }
        }

        return true
    }

    fun setPaused(isPaused: Boolean) {
        paused = isPaused
    }

    fun stop(): FinishedRecordingAudio? {
        if (!recording) return null
        recording = false
        try {
            audioRecord?.stop()
        } catch (_: IllegalStateException) {
        }
        captureJob?.cancel()
        releaseHardware()

        val wavFile = currentFile ?: return null
        patchWavHeader(wavFile, totalPcmBytes)
        val durationSec = totalPcmBytes.toDouble() / BYTES_PER_SEC
        val peaks = synchronized(allPeaks) { downsamplePeaks(allPeaks, 120) }
        return FinishedRecordingAudio(
            wavFile = wavFile,
            durationSec = durationSec,
            waveform = peaks
        )
    }

    fun discard() {
        recording = false
        try {
            audioRecord?.stop()
        } catch (_: IllegalStateException) {
        }
        captureJob?.cancel()
        releaseHardware()
        currentFile?.delete()
        currentFile = null
    }

    private fun releaseHardware() {
        noiseSuppressor?.release(); noiseSuppressor = null
        echoCanceler?.release(); echoCanceler = null
        gainControl?.release(); gainControl = null
        audioRecord?.release(); audioRecord = null
    }

    private fun downsamplePeaks(source: List<Float>, targetCount: Int): List<Float> {
        if (source.isEmpty()) return List(32) { 0.12f }
        if (source.size <= targetCount) return source.toList()
        val bucketSize = source.size.toFloat() / targetCount
        return List(targetCount) { idx ->
            val start = (idx * bucketSize).toInt().coerceIn(0, source.lastIndex)
            val end = ((idx + 1) * bucketSize).toInt().coerceIn(start + 1, source.size)
            var peak = 0.08f
            for (j in start until end) {
                if (source[j] > peak) peak = source[j]
            }
            peak.coerceIn(0.06f, 1.0f)
        }
    }

    private fun wrapPcmAsWav(pcm: ByteArray): ByteArray {
        val header = buildWavHeader(pcm.size.toLong())
        val out = ByteArray(header.size + pcm.size)
        System.arraycopy(header, 0, out, 0, header.size)
        System.arraycopy(pcm, 0, out, header.size, pcm.size)
        return out
    }

    private fun patchWavHeader(file: File, pcmByteLength: Long) {
        if (!file.exists()) return
        RandomAccessFile(file, "rw").use { raf ->
            raf.seek(0)
            raf.write(buildWavHeader(pcmByteLength))
        }
    }

    private fun buildWavHeader(pcmByteLength: Long): ByteArray {
        val totalDataLen = pcmByteLength + 36
        val buf = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
        buf.put("RIFF".toByteArray())
        buf.putInt(totalDataLen.toInt())
        buf.put("WAVE".toByteArray())
        buf.put("fmt ".toByteArray())
        buf.putInt(16) // PCM chunk size
        buf.putShort(1) // PCM format
        buf.putShort(1) // Mono
        buf.putInt(SAMPLE_RATE)
        buf.putInt(BYTES_PER_SEC)
        buf.putShort(2) // Block align
        buf.putShort(16) // Bits per sample
        buf.put("data".toByteArray())
        buf.putInt(pcmByteLength.toInt())
        return buf.array()
    }

    companion object {
        const val SAMPLE_RATE = 16_000
        const val BYTES_PER_SEC = SAMPLE_RATE * 2
        const val LIVE_CHUNK_SECONDS = 6.0
    }
}
