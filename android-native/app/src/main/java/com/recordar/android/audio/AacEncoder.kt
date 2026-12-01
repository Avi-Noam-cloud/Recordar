package com.recordar.android.audio

import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import java.io.File
import java.io.RandomAccessFile

/**
 * Compresses the recorder's 16 kHz mono 16-bit PCM WAV into AAC (.m4a).
 * WAV is ~1.9 MB per minute; AAC at 32 kbps is ~0.24 MB per minute, which is what
 * makes long recordings small enough to transcribe and sync.
 */
object AacEncoder {
    const val MIME_TYPE = "audio/mp4"
    private const val BIT_RATE = 32_000
    private const val WAV_HEADER_BYTES = 44L
    private const val TIMEOUT_US = 10_000L

    fun encodeWavToM4a(
        wavFile: File,
        outFile: File,
        sampleRate: Int = AudioCaptureEngine.SAMPLE_RATE,
    ): File {
        require(wavFile.exists() && wavFile.length() > WAV_HEADER_BYTES) { "Recording file is empty." }
        outFile.parentFile?.mkdirs()
        if (outFile.exists()) outFile.delete()

        val format = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, sampleRate, 1).apply {
            setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
            setInteger(MediaFormat.KEY_BIT_RATE, BIT_RATE)
            setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 16 * 1024)
        }
        val codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC)
        val muxer = MediaMuxer(outFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
        val input = RandomAccessFile(wavFile, "r")
        var muxerStarted = false
        var success = false

        try {
            codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            codec.start()
            input.seek(WAV_HEADER_BYTES)

            val bufferInfo = MediaCodec.BufferInfo()
            val bytesPerSec = sampleRate * 2L
            var trackIndex = -1
            var totalBytesRead = 0L
            var inputDone = false
            var outputDone = false
            val scratch = ByteArray(8 * 1024)

            while (!outputDone) {
                if (!inputDone) {
                    val inIndex = codec.dequeueInputBuffer(TIMEOUT_US)
                    if (inIndex >= 0) {
                        val inBuf = codec.getInputBuffer(inIndex)!!
                        inBuf.clear()
                        // Keep whole 16-bit samples only
                        val want = minOf(inBuf.remaining(), scratch.size) and 1.inv()
                        val read = input.read(scratch, 0, want)
                        val ptsUs = totalBytesRead * 1_000_000L / bytesPerSec
                        if (read <= 0) {
                            codec.queueInputBuffer(inIndex, 0, 0, ptsUs, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                            inputDone = true
                        } else {
                            inBuf.put(scratch, 0, read)
                            codec.queueInputBuffer(inIndex, 0, read, ptsUs, 0)
                            totalBytesRead += read
                        }
                    }
                }

                var draining = true
                while (draining) {
                    val outIndex = codec.dequeueOutputBuffer(bufferInfo, TIMEOUT_US)
                    when {
                        outIndex == MediaCodec.INFO_TRY_AGAIN_LATER -> draining = false
                        outIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                            trackIndex = muxer.addTrack(codec.outputFormat)
                            muxer.start()
                            muxerStarted = true
                        }
                        outIndex >= 0 -> {
                            val outBuf = codec.getOutputBuffer(outIndex)!!
                            val isConfig = bufferInfo.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0
                            if (!isConfig && bufferInfo.size > 0 && muxerStarted) {
                                outBuf.position(bufferInfo.offset)
                                outBuf.limit(bufferInfo.offset + bufferInfo.size)
                                muxer.writeSampleData(trackIndex, outBuf, bufferInfo)
                            }
                            codec.releaseOutputBuffer(outIndex, false)
                            if (bufferInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) {
                                outputDone = true
                                draining = false
                            }
                        }
                    }
                }
            }
            success = true
        } finally {
            runCatching { input.close() }
            runCatching { codec.stop() }
            runCatching { codec.release() }
            runCatching { if (muxerStarted) muxer.stop() }
            runCatching { muxer.release() }
            if (!success) outFile.delete()
        }
        return outFile
    }
}
