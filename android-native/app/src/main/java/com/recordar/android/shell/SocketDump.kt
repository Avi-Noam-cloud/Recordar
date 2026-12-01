package com.recordar.android.shell

import android.net.LocalSocket
import android.net.LocalSocketAddress
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Runs OUTSIDE the app, as the shell user, started with app_process through Shizuku:
 *
 *   CLASSPATH=<apk> app_process / com.recordar.android.shell.SocketDump <socket> <out.wav>
 *
 * It connects to the capture server's local socket, reads raw 48 kHz stereo 16-bit PCM,
 * and writes it as 16 kHz mono WAV (what the rest of Recordar expects). It stops when the
 * capture server closes the socket. It must not touch any app classes or Android Context.
 */
object SocketDump {
    private const val IN_RATE = 48_000
    private const val OUT_RATE = 16_000
    private const val DECIMATE = IN_RATE / OUT_RATE // 3
    private const val FRAME_BYTES = 4 // 2 channels x 16 bit
    private const val HEADER_BYTES = 44

    @JvmStatic
    fun main(args: Array<String>) {
        if (args.size < 2) {
            System.err.println("usage: SocketDump <abstract-socket-name> <out.wav>")
            return
        }
        val socketName = args[0]
        val outFile = File(args[1])
        outFile.parentFile?.mkdirs()

        val socket = connectWithRetry(socketName) ?: run {
            System.err.println("SocketDump: could not connect to $socketName")
            return
        }

        var dataBytes = 0L
        RandomAccessFile(outFile, "rw").use { out ->
            out.setLength(0)
            out.write(wavHeader(0))
            try {
                val input = socket.inputStream
                val inBuf = ByteArray(FRAME_BYTES * DECIMATE * 2048)
                val outBuf = ByteArray(2 * 2048)
                var carry = 0 // bytes left over from an incomplete group of frames
                var lastHeaderAt = 0L
                while (true) {
                    val read = input.read(inBuf, carry, inBuf.size - carry)
                    if (read < 0) break
                    val available = carry + read
                    val groupBytes = FRAME_BYTES * DECIMATE
                    val groups = available / groupBytes
                    var o = 0
                    for (g in 0 until groups) {
                        var sum = 0
                        val base = g * groupBytes
                        // average 3 stereo frames (6 samples) into one mono sample
                        for (s in 0 until DECIMATE * 2) {
                            val i = base + s * 2
                            sum += ((inBuf[i + 1].toInt() shl 8) or (inBuf[i].toInt() and 0xFF)).toShort().toInt()
                        }
                        val v = sum / (DECIMATE * 2)
                        outBuf[o++] = (v and 0xFF).toByte()
                        outBuf[o++] = ((v shr 8) and 0xFF).toByte()
                    }
                    if (o > 0) {
                        out.write(outBuf, 0, o)
                        dataBytes += o
                    }
                    carry = available - groups * groupBytes
                    if (carry > 0) System.arraycopy(inBuf, groups * groupBytes, inBuf, 0, carry)

                    // Keep the header roughly right so a killed process still leaves a usable file
                    if (dataBytes - lastHeaderAt > OUT_RATE * 2L * 10) {
                        val pos = out.filePointer
                        out.seek(0)
                        out.write(wavHeader(dataBytes))
                        out.seek(pos)
                        lastHeaderAt = dataBytes
                    }
                }
            } catch (_: Exception) {
                // socket closed or server gone: finish the file below
            } finally {
                runCatching { socket.close() }
                out.seek(0)
                out.write(wavHeader(dataBytes))
            }
        }
    }

    private fun connectWithRetry(name: String): LocalSocket? {
        repeat(50) {
            try {
                val socket = LocalSocket()
                socket.connect(LocalSocketAddress(name, LocalSocketAddress.Namespace.ABSTRACT))
                return socket
            } catch (_: Exception) {
                Thread.sleep(200)
            }
        }
        return null
    }

    private fun wavHeader(dataBytes: Long): ByteArray {
        val size = dataBytes.coerceAtMost(Int.MAX_VALUE.toLong() - HEADER_BYTES).toInt()
        val buf = ByteBuffer.allocate(HEADER_BYTES).order(ByteOrder.LITTLE_ENDIAN)
        buf.put("RIFF".toByteArray(Charsets.US_ASCII))
        buf.putInt(36 + size)
        buf.put("WAVE".toByteArray(Charsets.US_ASCII))
        buf.put("fmt ".toByteArray(Charsets.US_ASCII))
        buf.putInt(16)
        buf.putShort(1) // PCM
        buf.putShort(1) // mono
        buf.putInt(OUT_RATE)
        buf.putInt(OUT_RATE * 2)
        buf.putShort(2)
        buf.putShort(16)
        buf.put("data".toByteArray(Charsets.US_ASCII))
        buf.putInt(size)
        return buf.array()
    }
}
