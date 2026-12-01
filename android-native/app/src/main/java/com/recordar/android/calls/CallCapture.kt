package com.recordar.android.calls

import android.content.Context
import android.content.pm.PackageManager
import android.util.Log
import rikka.shizuku.Shizuku
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.random.Random

/**
 * Starts both-sides call capture on the phone itself.
 *
 * A normal app cannot record the far side of a call. Shizuku lets Recordar start two
 * processes as the shell user (the same privilege adb has):
 *   1. the bundled scrcpy capture server, recording the "voice-call" audio source, and
 *   2. [com.recordar.android.shell.SocketDump], which saves that audio as a WAV file
 *      inside this app's external files folder.
 * The shell script stops both by itself once the call is over.
 */
object CallCapture {
    private const val TAG = "RecordarCalls"
    private const val PREFS = "call_recording"
    private const val KEY_ENABLED = "enabled"
    private const val KEY_LAST_STATE = "last_state"
    const val SHIZUKU_PACKAGE = "moe.shizuku.privileged.api"
    const val SERVER_VERSION = "5.0.1"
    private const val SERVER_ASSET = "capture-server.jar"
    private const val SERVER_TMP_PATH = "/data/local/tmp/recordar-capture-server.jar"

    enum class ShizukuState { NOT_INSTALLED, NOT_RUNNING, NO_PERMISSION, READY }

    fun isEnabled(context: Context): Boolean =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_ENABLED, false)

    fun setEnabled(context: Context, enabled: Boolean) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(KEY_ENABLED, enabled).apply()
    }

    /** Returns true when [state] differs from the last one seen (the system sends duplicates). */
    fun markState(context: Context, state: String): Boolean {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        if (prefs.getString(KEY_LAST_STATE, "") == state) return false
        prefs.edit().putString(KEY_LAST_STATE, state).apply()
        return true
    }

    /**
     * Single entry point for call state changes, from the always-on watcher service or the
     * phone-state broadcast. Duplicate notifications of the same state are ignored.
     */
    fun onPhoneState(context: Context, state: String, source: String) {
        val enabled = isEnabled(context)
        Log.i(TAG, "phone state $state via $source (recording enabled=$enabled)")
        if (!enabled) return
        if (!markState(context, state)) return
        when (state) {
            android.telephony.TelephonyManager.EXTRA_STATE_OFFHOOK -> Thread {
                waitForShizuku()
                Log.i(TAG, startCapture(context))
            }.start()
            android.telephony.TelephonyManager.EXTRA_STATE_IDLE -> CallProcessingService.start(context)
        }
    }

    fun callsDir(context: Context): File =
        File(context.getExternalFilesDir(null), "calls").apply { mkdirs() }

    fun shizukuState(context: Context): ShizukuState {
        val installed = runCatching {
            context.packageManager.getPackageInfo(SHIZUKU_PACKAGE, 0)
            true
        }.getOrDefault(false)
        if (!runCatching { Shizuku.pingBinder() }.getOrDefault(false)) {
            return if (installed) ShizukuState.NOT_RUNNING else ShizukuState.NOT_INSTALLED
        }
        val granted = runCatching {
            Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED
        }.getOrDefault(false)
        return if (granted) ShizukuState.READY else ShizukuState.NO_PERMISSION
    }

    /** Blocks up to [timeoutMs] for Shizuku's binder, which arrives shortly after process start. */
    fun waitForShizuku(timeoutMs: Long = 5_000): Boolean {
        val deadline = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < deadline) {
            if (runCatching { Shizuku.pingBinder() }.getOrDefault(false)) return true
            Thread.sleep(100)
        }
        return false
    }

    /** Runs a shell command as the shell user through Shizuku. Shizuku keeps this API non-public. */
    private fun shizukuExec(script: String): Process {
        val method = Shizuku::class.java.getDeclaredMethod(
            "newProcess",
            Array<String>::class.java,
            Array<String>::class.java,
            String::class.java,
        )
        method.isAccessible = true
        return method.invoke(null, arrayOf("sh", "-c", script), null, null) as Process
    }

    private fun ensureServerJar(context: Context): File {
        // Versioned name: a new bundled server gets a new file, so no size or hash check is needed
        val jar = File(context.getExternalFilesDir(null), "capture-server-$SERVER_VERSION.jar")
        if (!jar.exists() || jar.length() == 0L) {
            val tmp = File(jar.parentFile, jar.name + ".tmp")
            context.assets.open(SERVER_ASSET).use { input ->
                tmp.outputStream().use { input.copyTo(it) }
            }
            tmp.renameTo(jar)
        }
        return jar
    }

    /**
     * Starts capturing the current call. Returns a short status string for logs and the UI.
     * Safe to call twice: the script exits if a capture is already running.
     */
    fun startCapture(context: Context): String {
        val state = shizukuState(context)
        if (state != ShizukuState.READY) return "Shizuku is not ready ($state)"
        return try {
            val jar = ensureServerJar(context)
            val apkPath = context.applicationInfo.sourceDir
            val stamp = SimpleDateFormat("yyyy-MM-dd_HH-mm-ss", Locale.US).format(Date())
            val out = File(callsDir(context), "call_$stamp.wav").absolutePath
            val scid = "%08x".format(Random.nextInt(1, Int.MAX_VALUE))
            val script = """
                PIDFILE=/data/local/tmp/recordar-capture.pid
                if [ -f ${'$'}PIDFILE ] && kill -0 ${'$'}(cat ${'$'}PIDFILE) 2>/dev/null; then exit 0; fi
                echo ${'$'}${'$'} > ${'$'}PIDFILE
                cp '${jar.absolutePath}' $SERVER_TMP_PATH && chmod 644 $SERVER_TMP_PATH || exit 1
                CLASSPATH=$SERVER_TMP_PATH app_process / com.genymobile.scrcpy.Server $SERVER_VERSION scid=$scid log_level=warn video=false control=false audio=true audio_source=voice-call audio_codec=raw raw_stream=true tunnel_forward=true cleanup=false >/dev/null 2>&1 &
                SRV=${'$'}!
                CLASSPATH='$apkPath' app_process / com.recordar.android.shell.SocketDump scrcpy_$scid '$out.part' >/dev/null 2>&1 &
                DUMP=${'$'}!
                sleep 2
                while dumpsys telephony.registry | grep -q 'mCallState=2'; do sleep 1; done
                kill ${'$'}SRV 2>/dev/null
                i=0; while kill -0 ${'$'}DUMP 2>/dev/null && [ ${'$'}i -lt 10 ]; do sleep 0.5; i=${'$'}((i+1)); done
                kill ${'$'}DUMP 2>/dev/null
                mv '$out.part' '$out'
                rm -f ${'$'}PIDFILE
            """.trimIndent()
            shizukuExec(script)
            Log.i(TAG, "capture started -> $out")
            "Recording call"
        } catch (err: Throwable) {
            Log.e(TAG, "capture start failed", err)
            "Could not start call capture: ${err.message}"
        }
    }

    /** Where recordings sent from the watch land before they are processed. */
    fun watchInbox(context: Context): File = File(context.filesDir, "watch_inbox").apply { mkdirs() }

    fun pendingWatchRecordings(context: Context): List<File> =
        watchInbox(context).listFiles { f -> f.isFile && f.name.endsWith(".wav") && f.length() > 44 }
            ?.sortedBy { it.name }
            .orEmpty()

    /** Finished call recordings waiting to be transcribed and synced. */
    fun pendingRecordings(context: Context): List<File> =
        callsDir(context).listFiles { f -> f.isFile && f.name.endsWith(".wav") && f.length() > 44 }
            ?.sortedBy { it.name }
            .orEmpty()
}
