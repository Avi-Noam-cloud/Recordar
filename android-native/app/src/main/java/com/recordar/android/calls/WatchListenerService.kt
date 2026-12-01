package com.recordar.android.calls

import android.net.Uri
import android.util.Log
import com.google.android.gms.wearable.ChannelClient
import com.google.android.gms.wearable.Wearable
import com.google.android.gms.wearable.WearableListenerService
import java.io.File

/**
 * Receives finished recordings from the Recordar watch app over the Wear OS data layer,
 * then hands them to the same pipeline that saves, transcribes and syncs call recordings.
 */
class WatchListenerService : WearableListenerService() {

    override fun onChannelOpened(channel: ChannelClient.Channel) {
        if (!channel.path.startsWith(PATH_PREFIX)) return
        val name = channel.path.removePrefix(PATH_PREFIX).replace(Regex("[^A-Za-z0-9_.-]"), "_")
        val part = File(CallCapture.watchInbox(this), "$name.part")
        Log.i(TAG, "watch recording incoming: $name")
        Wearable.getChannelClient(this).receiveFile(channel, Uri.fromFile(part), false)
            .addOnFailureListener { Log.e(TAG, "could not start receiving $name", it) }
    }

    override fun onInputClosed(channel: ChannelClient.Channel, closeReason: Int, appSpecificErrorCode: Int) {
        if (!channel.path.startsWith(PATH_PREFIX)) return
        val name = channel.path.removePrefix(PATH_PREFIX).replace(Regex("[^A-Za-z0-9_.-]"), "_")
        val part = File(CallCapture.watchInbox(this), "$name.part")
        if (closeReason == ChannelClient.ChannelCallback.CLOSE_REASON_NORMAL && part.length() > 44) {
            part.renameTo(File(part.parentFile, name))
            Log.i(TAG, "watch recording received: $name (${part.length()} bytes)")
            // Closing our side tells the watch the file arrived, so it can delete its copy
            Wearable.getChannelClient(this).close(channel)
            CallProcessingService.start(applicationContext)
        } else {
            Log.w(TAG, "watch transfer of $name ended early (reason $closeReason)")
            part.delete()
            Wearable.getChannelClient(this).close(channel, 1)
        }
    }

    companion object {
        private const val TAG = "RecordarCalls"
        const val PATH_PREFIX = "/recordar/recording/"
    }
}
