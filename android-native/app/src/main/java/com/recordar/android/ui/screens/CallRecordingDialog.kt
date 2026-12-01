package com.recordar.android.ui.screens

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.recordar.android.calls.CallCapture
import kotlinx.coroutines.delay
import rikka.shizuku.Shizuku

private fun hasPhonePermission(context: Context): Boolean =
    ContextCompat.checkSelfPermission(context, Manifest.permission.READ_PHONE_STATE) == PackageManager.PERMISSION_GRANTED

private fun ignoresBatteryOptimizations(context: Context): Boolean =
    context.getSystemService(PowerManager::class.java)?.isIgnoringBatteryOptimizations(context.packageName) == true

/** Setup and on/off switch for automatic both-sides call recording. */
@SuppressLint("BatteryLife")
@Composable
fun CallRecordingDialog(onDismiss: () -> Unit) {
    val context = LocalContext.current
    var refresh by remember { mutableIntStateOf(0) }
    var enabled by remember { mutableStateOf(CallCapture.isEnabled(context)) }

    // Re-read status every second while the dialog is open (Shizuku and permissions change outside the app)
    LaunchedEffect(Unit) {
        while (true) {
            delay(1000)
            refresh++
        }
    }
    DisposableEffect(Unit) {
        val listener = Shizuku.OnRequestPermissionResultListener { _, _ -> refresh++ }
        Shizuku.addRequestPermissionResultListener(listener)
        onDispose { Shizuku.removeRequestPermissionResultListener(listener) }
    }
    val phonePermissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { refresh++ }

    @Suppress("UNUSED_EXPRESSION") refresh
    val shizuku = CallCapture.shizukuState(context)
    val phoneOk = hasPhonePermission(context)
    val batteryOk = ignoresBatteryOptimizations(context)
    val pending = CallCapture.pendingRecordings(context).size

    AlertDialog(
        onDismissRequest = onDismiss,
        confirmButton = { TextButton(onClick = onDismiss) { Text("Done") } },
        title = { Text("Call recording") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                    Text("Record calls automatically", modifier = Modifier.weight(1f))
                    Switch(
                        checked = enabled,
                        onCheckedChange = {
                            enabled = it
                            CallCapture.setEnabled(context, it)
                            com.recordar.android.calls.CallWatchService.sync(context)
                        },
                    )
                }
                Text(
                    "Records both sides of phone calls, then transcribes and syncs them like any recording. " +
                        "Needs the Shizuku helper app running.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )

                val shizukuLine = when (shizuku) {
                    CallCapture.ShizukuState.READY -> "Shizuku: ready"
                    CallCapture.ShizukuState.NO_PERMISSION -> "Shizuku: running, access not granted yet"
                    CallCapture.ShizukuState.NOT_RUNNING -> "Shizuku: installed but not running (start it in the Shizuku app; needed again after every restart of the phone)"
                    CallCapture.ShizukuState.NOT_INSTALLED -> "Shizuku: not installed"
                }
                Text(shizukuLine, style = MaterialTheme.typography.bodyMedium)
                when (shizuku) {
                    CallCapture.ShizukuState.NO_PERMISSION ->
                        OutlinedButton(onClick = { runCatching { Shizuku.requestPermission(4201) } }) { Text("Grant Shizuku access") }
                    CallCapture.ShizukuState.NOT_RUNNING ->
                        OutlinedButton(onClick = {
                            context.packageManager.getLaunchIntentForPackage(CallCapture.SHIZUKU_PACKAGE)
                                ?.let { context.startActivity(it) }
                        }) { Text("Open Shizuku") }
                    CallCapture.ShizukuState.NOT_INSTALLED ->
                        OutlinedButton(onClick = {
                            runCatching {
                                context.startActivity(
                                    Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + CallCapture.SHIZUKU_PACKAGE))
                                )
                            }
                        }) { Text("Get Shizuku") }
                    else -> {}
                }

                Text(if (phoneOk) "Call detection: allowed" else "Call detection: permission needed", style = MaterialTheme.typography.bodyMedium)
                if (!phoneOk) {
                    OutlinedButton(onClick = { phonePermissionLauncher.launch(Manifest.permission.READ_PHONE_STATE) }) {
                        Text("Allow call detection")
                    }
                }

                Text(
                    if (batteryOk) "Background saving: allowed" else "Background saving: restricted (calls are saved when you next open Recordar)",
                    style = MaterialTheme.typography.bodyMedium,
                )
                if (!batteryOk) {
                    OutlinedButton(onClick = {
                        runCatching {
                            context.startActivity(
                                Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + context.packageName))
                            )
                        }
                    }) { Text("Allow background saving") }
                }

                if (pending > 0) {
                    Text("$pending call recording(s) waiting to be saved", style = MaterialTheme.typography.bodySmall)
                }
            }
        },
    )
}
