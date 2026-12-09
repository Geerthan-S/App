package com.geerthan.healthcareworkforce

import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import android.os.Bundle
import io.flutter.embedding.android.FlutterActivity

class MainActivity: FlutterActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // SOS pushes use this channel (functions/src/notifications/outboxWorker.ts).
        // High importance: sound and a heads-up banner instead of a silent entry.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel("safety_alerts", "Safety alerts", NotificationManager.IMPORTANCE_HIGH)
            channel.description = "SOS alerts from doctors on shift and responses to your SOS"
            channel.enableVibration(true)
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }
    }
}
