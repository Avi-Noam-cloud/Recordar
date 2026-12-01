package com.recordar.android.ui.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.BookmarkAdd
import androidx.compose.material.icons.filled.DeleteOutline
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.VideoCall
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.recordar.android.model.MeetCallInfo
import com.recordar.android.model.Speaker
import com.recordar.android.model.TranscriptSegment
import com.recordar.android.model.formatLiveClock
import com.recordar.android.model.formatTimestamp
import com.recordar.android.model.isRtlText
import com.recordar.android.model.safeColorIndex
import com.recordar.android.service.LiveRecordingServiceState
import com.recordar.android.ui.theme.MeetGreen
import com.recordar.android.ui.theme.MeetGreenDark
import com.recordar.android.ui.theme.RecordRed
import com.recordar.android.ui.theme.RecordRedDark
import com.recordar.android.ui.theme.SpeakerColorsDark
import com.recordar.android.ui.theme.SpeakerColorsLight

@Composable
fun LiveRecordingScreen(
    serviceState: LiveRecordingServiceState,
    liveSegments: List<TranscriptSegment>,
    liveSpeakers: List<Speaker>,
    isLiveTranscribing: Boolean,
    activeMeetCall: MeetCallInfo?,
    onTogglePause: () -> Unit,
    onAddBookmark: () -> Unit,
    onStopAndSave: () -> Unit,
    onDiscard: () -> Unit,
) {
    val dark = isSystemInDarkTheme()
    val speakerColors = if (dark) SpeakerColorsDark else SpeakerColorsLight
    val speakerMap = liveSpeakers.associateBy { it.id }
    val listState = rememberLazyListState()

    LaunchedEffect(liveSegments.size) {
        if (liveSegments.isNotEmpty()) {
            listState.animateScrollToItem(liveSegments.lastIndex)
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .statusBarsPadding()
            .navigationBarsPadding()
            .padding(horizontal = 20.dp, vertical = 12.dp),
    ) {
        // Header status & clock
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Box(
                    modifier = Modifier
                        .size(10.dp)
                        .clip(CircleShape)
                        .background(
                            if (serviceState.isPaused) MaterialTheme.colorScheme.onSurfaceVariant
                            else if (dark) RecordRedDark else RecordRed
                        )
                )
                Spacer(Modifier.width(8.dp))
                Text(
                    text = if (serviceState.isPaused) "Paused" else "Recording · Lock-screen safe",
                    style = MaterialTheme.typography.labelLarge,
                    fontWeight = FontWeight.SemiBold,
                )
            }
            Text(
                text = formatLiveClock(serviceState.elapsedSec),
                style = MaterialTheme.typography.titleMedium,
                fontFamily = FontFamily.Monospace,
                fontWeight = FontWeight.Bold,
            )
        }

        if (activeMeetCall != null) {
            Spacer(Modifier.height(10.dp))
            Surface(
                shape = RoundedCornerShape(16.dp),
                color = (if (dark) MeetGreenDark else MeetGreen).copy(alpha = 0.12f),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                ) {
                    Icon(
                        imageVector = Icons.Default.VideoCall,
                        contentDescription = null,
                        tint = if (dark) MeetGreenDark else MeetGreen,
                        modifier = Modifier.size(18.dp),
                    )
                    Spacer(Modifier.width(8.dp))
                    Text(
                        text = "${activeMeetCall.title} · ${activeMeetCall.participants.size} participants",
                        style = MaterialTheme.typography.labelMedium,
                        color = if (dark) MeetGreenDark else MeetGreen,
                        maxLines = 1,
                    )
                }
            }
        }

        Spacer(Modifier.height(14.dp))

        // Live reactive PCM waveform
        Surface(
            shape = RoundedCornerShape(24.dp),
            color = MaterialTheme.colorScheme.surface,
            modifier = Modifier
                .fillMaxWidth()
                .height(84.dp),
        ) {
            val barColor = if (serviceState.isPaused) {
                MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.45f)
            } else if (dark) RecordRedDark else RecordRed

            Canvas(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(horizontal = 16.dp, vertical = 14.dp)
            ) {
                val bars = serviceState.liveBars
                if (bars.isEmpty()) return@Canvas
                val gap = 4.dp.toPx()
                val barW = ((size.width - gap * (bars.size - 1)) / bars.size).coerceAtLeast(2f)
                bars.forEachIndexed { idx, amp ->
                    val h = (size.height * amp.coerceIn(0.08f, 1f)).coerceAtLeast(6f)
                    val x = idx * (barW + gap)
                    val y = (size.height - h) / 2f
                    drawRoundRect(
                        color = barColor,
                        topLeft = Offset(x, y),
                        size = Size(barW, h),
                        cornerRadius = CornerRadius(barW / 2f, barW / 2f),
                    )
                }
            }
        }

        Spacer(Modifier.height(14.dp))

        // Simultaneous Bilingual Live Transcript
        Surface(
            shape = RoundedCornerShape(24.dp),
            color = MaterialTheme.colorScheme.surface,
            modifier = Modifier
                .fillMaxWidth()
                .weight(1f),
        ) {
            if (liveSegments.isEmpty()) {
                Box(
                    modifier = Modifier.fillMaxSize().padding(24.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = if (isLiveTranscribing) "Transcribing speech…" else "Listening… live English & עברית transcript appears every few seconds.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            } else {
                LazyColumn(
                    state = listState,
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                    modifier = Modifier.fillMaxSize(),
                ) {
                    items(liveSegments, key = { it.id }) { seg ->
                        val sp = speakerMap[seg.speakerId]
                        val spColor = speakerColors[safeColorIndex(sp?.colorIndex ?: 0)]
                        val rtl = isRtlText(seg.text, seg.language)

                        Column(modifier = Modifier.fillMaxWidth()) {
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(
                                    text = sp?.label ?: "Speaker",
                                    style = MaterialTheme.typography.labelMedium,
                                    fontWeight = FontWeight.SemiBold,
                                    color = spColor,
                                )
                                Spacer(Modifier.width(8.dp))
                                Text(
                                    text = formatTimestamp(seg.startSec),
                                    style = MaterialTheme.typography.labelSmall,
                                    fontFamily = FontFamily.Monospace,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                            Spacer(Modifier.height(3.dp))
                            CompositionLocalProvider(
                                LocalLayoutDirection provides if (rtl) LayoutDirection.Rtl else LayoutDirection.Ltr
                            ) {
                                Text(
                                    text = seg.text,
                                    style = MaterialTheme.typography.bodyLarge,
                                    modifier = Modifier.fillMaxWidth(),
                                )
                            }
                        }
                    }
                }
            }
        }

        Spacer(Modifier.height(18.dp))

        // Bottom Transport Controls
        Row(
            horizontalArrangement = Arrangement.SpaceEvenly,
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.fillMaxWidth(),
        ) {
            FilledTonalIconButton(
                onClick = onDiscard,
                modifier = Modifier.size(52.dp),
            ) {
                Icon(Icons.Default.DeleteOutline, contentDescription = "Discard")
            }

            FilledTonalIconButton(
                onClick = onAddBookmark,
                modifier = Modifier.size(52.dp),
            ) {
                Icon(Icons.Default.BookmarkAdd, contentDescription = "Bookmark (${serviceState.bookmarks.size})")
            }

            FilledTonalIconButton(
                onClick = onTogglePause,
                modifier = Modifier.size(56.dp),
            ) {
                Icon(
                    imageVector = if (serviceState.isPaused) Icons.Default.PlayArrow else Icons.Default.Pause,
                    contentDescription = if (serviceState.isPaused) "Resume" else "Pause",
                )
            }

            Surface(
                onClick = onStopAndSave,
                shape = CircleShape,
                color = if (dark) RecordRedDark else RecordRed,
                contentColor = if (dark) Color(0xFF410E0B) else Color.White,
                modifier = Modifier.size(68.dp),
            ) {
                Box(contentAlignment = Alignment.Center) {
                    Icon(
                        imageVector = Icons.Default.Stop,
                        contentDescription = "Stop and save",
                        modifier = Modifier.size(30.dp),
                    )
                }
            }
        }
    }
}
