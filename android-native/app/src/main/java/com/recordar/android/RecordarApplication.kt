package com.recordar.android

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import com.google.firebase.FirebaseApp

class RecordarApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        FirebaseApp.initializeApp(this)
        createNotificationChannels()
    }

    private fun createNotificationChannels() {
        val manager = getSystemService(NotificationManager::class.java) ?: return
        val recordingChannel = NotificationChannel(
            CHANNEL_RECORDING,
            "Active Recordings",
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = "Keeps Recordar recording reliably when your screen is locked or during calls."
            setShowBadge(false)
        }
        manager.createNotificationChannel(recordingChannel)
    }

    companion object {
        const val CHANNEL_RECORDING = "recordar_active_recording"
    }
}
