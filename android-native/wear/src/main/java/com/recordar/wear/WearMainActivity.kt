package com.recordar.wear

import android.Manifest
import android.annotation.SuppressLint
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Stop
import androidx.compose.runtime.Composable
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.wear.compose.material.Button
import androidx.wear.compose.material.ButtonDefaults
import androidx.wear.compose.material.Icon
import androidx.wear.compose.material.MaterialTheme
import androidx.wear.compose.material.Scaffold
import androidx.wear.compose.material.Text
import androidx.wear.compose.material.TimeText
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.io.File
import java.io.FileOutputStream
import java.util.Locale
import kotlin.math.sqrt

/**
 * Native Wear OS circular OLED voice recorder for Recordar.
 * Captures 16kHz PCM wrist audio with a live reactive ring visualizer.
 */
class WearMainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme {
                WearRecordarScreen(activity = this)
            }
        }
    }
}

@SuppressLint("MissingPermission")
@Composable
private fun WearRecordarScreen(activity: ComponentActivity) {
    val state by WearRecorder.state.collectAsStateWithLifecycle()
    val isRecording = state.isRecording
    val isPaused = state.isPaused
    val elapsedSec = state.elapsedSec
    val level = state.level
    val statusText = state.status

    fun startCapture() = WearRecordingService.send(activity, WearRecordingService.ACTION_START)
    fun stopCapture() = WearRecordingService.send(activity, WearRecordingService.ACTION_STOP)

    // Retry sending anything left on the watch whenever the app is opened
    androidx.compose.runtime.LaunchedEffect(Unit) { WearRecorder.syncInBackground(activity) }

    val permLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) startCapture() else WearRecorder.update { it.copy(status = "Mic permission denied") }
    }

    Scaffold(
        timeText = { if (!isRecording) TimeText() },
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black),
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black)
                .padding(14.dp),
        ) {
            // Circular reactive OLED audio ring
            Canvas(modifier = Modifier.fillMaxSize()) {
                val stroke = (4f + level * 10f).dp.toPx()
                drawArc(
                    color = if (isRecording && !isPaused) Color(0xFFF28B82) else Color(0xFF2C312E),
                    startAngle = -90f,
                    sweepAngle = if (isRecording) (360f * level).coerceAtLeast(32f) else 360f,
                    useCenter = false,
                    style = Stroke(width = stroke, cap = StrokeCap.Round),
                    topLeft = Offset(stroke / 2f, stroke / 2f),
                    size = androidx.compose.ui.geometry.Size(size.width - stroke, size.height - stroke),
                )
            }

            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                Text(
                    text = if (isRecording) formatWatchTime(elapsedSec) else "Recordar",
                    fontFamily = if (isRecording) FontFamily.Monospace else FontFamily.Default,
                    fontWeight = FontWeight.Bold,
                    fontSize = if (isRecording) 20.sp else 16.sp,
                    color = Color.White,
                )
                Spacer(Modifier.height(4.dp))
                Text(
                    text = statusText,
                    fontSize = 11.sp,
                    color = Color(0xFFA3AAA5),
                    textAlign = TextAlign.Center,
                )
                Spacer(Modifier.height(14.dp))

                if (!isRecording) {
                    Button(
                        onClick = {
                            if (ContextCompat.checkSelfPermission(activity, Manifest.permission.RECORD_AUDIO) ==
                                PackageManager.PERMISSION_GRANTED
                            ) {
                                startCapture()
                            } else {
                                permLauncher.launch(Manifest.permission.RECORD_AUDIO)
                            }
                        },
                        shape = CircleShape,
                        colors = ButtonDefaults.buttonColors(
                            backgroundColor = Color(0xFFF28B82),
                            contentColor = Color(0xFF410E0B),
                        ),
                        modifier = Modifier.size(62.dp),
                    ) {
                        Icon(Icons.Default.Mic, contentDescription = "Record", modifier = Modifier.size(28.dp))
                    }
                } else {
                    Row(horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                        Button(
                            onClick = {
                                WearRecordingService.send(activity, WearRecordingService.ACTION_TOGGLE_PAUSE)
                            },
                            shape = CircleShape,
                            colors = ButtonDefaults.buttonColors(backgroundColor = Color(0xFF232724)),
                            modifier = Modifier.size(48.dp),
                        ) {
                            Icon(
                                imageVector = if (isPaused) Icons.Default.PlayArrow else Icons.Default.Pause,
                                contentDescription = if (isPaused) "Resume" else "Pause",
                            )
                        }
                        Spacer(Modifier.width(12.dp))
                        Button(
                            onClick = { stopCapture() },
                            shape = CircleShape,
                            colors = ButtonDefaults.buttonColors(
                                backgroundColor = Color(0xFFF28B82),
                                contentColor = Color(0xFF410E0B),
                            ),
                            modifier = Modifier.size(54.dp),
                        ) {
                            Icon(Icons.Default.Stop, contentDescription = "Stop")
                        }
                    }
                }
            }
        }
    }
}
