package com.recordar.android.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.Call
import androidx.compose.material.icons.filled.VideoCall
import androidx.compose.material.icons.outlined.StarBorder
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.recordar.android.model.LanguageMode
import com.recordar.android.model.RecordingDoc
import com.recordar.android.model.formatRecordingDate
import com.recordar.android.model.formatTimestamp
import com.recordar.android.model.isRtlText
import com.recordar.android.ui.RecordarUiState
import com.recordar.android.ui.theme.MeetGreen
import com.recordar.android.ui.theme.MeetGreenDark
import com.recordar.android.ui.theme.RecordRed
import com.recordar.android.ui.theme.RecordRedDark

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LibraryScreen(
    state: RecordarUiState,
    onSearchChange: (String) -> Unit,
    onSelectFolder: (String) -> Unit,
    onToggleStarredFilter: () -> Unit,
    onCycleLanguage: () -> Unit,
    onStartRecording: () -> Unit,
    onOpenMeetPicker: () -> Unit,
    onSelectRecording: (RecordingDoc) -> Unit,
    onToggleStar: (RecordingDoc) -> Unit,
    onSignOut: () -> Unit,
    onOpenCallRecording: () -> Unit = {},
) {
    val dark = isSystemInDarkTheme()
    val folders = listOf("Meetings", "Calls", "Work", "Personal", "Ideas")

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                title = {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Box(
                            modifier = Modifier
                                .size(28.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .background(if (dark) RecordRedDark else RecordRed),
                            contentAlignment = Alignment.Center
                        ) {
                            Icon(
                                imageVector = Icons.Default.Mic,
                                contentDescription = null,
                                tint = if (dark) Color(0xFF410E0B) else Color.White,
                                modifier = Modifier.size(16.dp)
                            )
                        }
                        Spacer(Modifier.width(10.dp))
                        Text("Recordar", fontWeight = FontWeight.Bold)
                    }
                },
                actions = {
                    Surface(
                        onClick = onOpenMeetPicker,
                        shape = RoundedCornerShape(999.dp),
                        color = (if (dark) MeetGreenDark else MeetGreen).copy(alpha = 0.14f),
                        modifier = Modifier.padding(end = 6.dp)
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Default.VideoCall,
                                contentDescription = "Google Meet",
                                tint = if (dark) MeetGreenDark else MeetGreen,
                                modifier = Modifier.size(18.dp)
                            )
                            Spacer(Modifier.width(5.dp))
                            Text(
                                text = "Meet",
                                style = MaterialTheme.typography.labelMedium,
                                fontWeight = FontWeight.SemiBold,
                                color = if (dark) MeetGreenDark else MeetGreen,
                            )
                        }
                    }
                    IconButton(onClick = onOpenCallRecording) {
                        Icon(imageVector = Icons.Default.Call, contentDescription = "Call recording")
                    }
                    IconButton(onClick = onSignOut) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Filled.Logout,
                            contentDescription = "Sign out",
                            tint = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = MaterialTheme.colorScheme.background,
                )
            )
        },
        floatingActionButton = {
            FloatingActionButton(
                onClick = onStartRecording,
                shape = CircleShape,
                containerColor = if (dark) RecordRedDark else RecordRed,
                contentColor = if (dark) Color(0xFF410E0B) else Color.White,
                modifier = Modifier.size(68.dp),
            ) {
                Icon(
                    imageVector = Icons.Default.Mic,
                    contentDescription = "Start recording",
                    modifier = Modifier.size(30.dp),
                )
            }
        }
    ) { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .padding(horizontal = 16.dp)
        ) {
            OutlinedTextField(
                value = state.searchQuery,
                onValueChange = onSearchChange,
                placeholder = { Text("Search English & עברית transcripts…") },
                leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                singleLine = true,
                shape = RoundedCornerShape(999.dp),
                modifier = Modifier.fillMaxWidth(),
            )

            Spacer(Modifier.height(10.dp))

            LazyRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                contentPadding = PaddingValues(vertical = 2.dp),
            ) {
                item {
                    FilterChip(
                        selected = false,
                        onClick = onCycleLanguage,
                        label = { Text(state.languageMode.shortLabel) },
                    )
                }
                item {
                    FilterChip(
                        selected = !state.starredOnly && state.selectedFolder.isEmpty(),
                        onClick = { onSelectFolder("") },
                        label = { Text("All") },
                    )
                }
                item {
                    FilterChip(
                        selected = state.starredOnly,
                        onClick = onToggleStarredFilter,
                        label = { Text("Starred") },
                    )
                }
                items(folders) { folder ->
                    FilterChip(
                        selected = state.selectedFolder == folder,
                        onClick = { onSelectFolder(if (state.selectedFolder == folder) "" else folder) },
                        label = { Text(folder) },
                    )
                }
            }

            Spacer(Modifier.height(8.dp))

            if (state.filteredRecordings.isEmpty()) {
                Box(
                    modifier = Modifier.fillMaxSize(),
                    contentAlignment = Alignment.Center,
                ) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        Text(
                            text = "No recordings yet",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.SemiBold,
                        )
                        Spacer(Modifier.height(6.dp))
                        Text(
                            text = "Tap the red mic to record with live English & עברית transcription.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            } else {
                LazyColumn(
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                    contentPadding = PaddingValues(bottom = 104.dp, top = 4.dp),
                    modifier = Modifier.fillMaxSize(),
                ) {
                    items(state.filteredRecordings, key = { it.id }) { rec ->
                        RecordingCard(
                            recording = rec,
                            onClick = { onSelectRecording(rec) },
                            onToggleStar = { onToggleStar(rec) },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun RecordingCard(
    recording: RecordingDoc,
    onClick: () -> Unit,
    onToggleStar: () -> Unit,
) {
    val rtl = isRtlText(recording.title, recording.detectedLanguage)
    val preview = recording.segments.firstOrNull()?.text.orEmpty()
    val previewRtl = isRtlText(preview, recording.detectedLanguage)

    Surface(
        shape = RoundedCornerShape(22.dp),
        color = MaterialTheme.colorScheme.surface,
        tonalElevation = 1.dp,
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick),
    ) {
        Column(modifier = Modifier.padding(16.dp)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.fillMaxWidth(),
            ) {
                CompositionLocalProvider(
                    LocalLayoutDirection provides if (rtl) LayoutDirection.Rtl else LayoutDirection.Ltr
                ) {
                    Text(
                        text = recording.title,
                        style = MaterialTheme.typography.titleSmall,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                }
                IconButton(onClick = onToggleStar, modifier = Modifier.size(32.dp)) {
                    Icon(
                        imageVector = if (recording.isStarred) Icons.Filled.Star else Icons.Outlined.StarBorder,
                        contentDescription = "Star",
                        tint = if (recording.isStarred) Color(0xFFF9AB00) else MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.size(18.dp),
                    )
                }
            }

            Spacer(Modifier.height(4.dp))

            Text(
                text = buildString {
                    append(formatRecordingDate(recording.createdAt))
                    append(" · ")
                    append(formatTimestamp(recording.durationSec))
                    if (recording.folder.isNotBlank()) {
                        append(" · ")
                        append(recording.folder)
                    }
                    if (recording.status == "transcribing") {
                        append(" · Transcribing…")
                    }
                    if (recording.status == "error") {
                        append(" · Transcript pending")
                    }
                },
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )

            if (preview.isNotBlank()) {
                Spacer(Modifier.height(8.dp))
                CompositionLocalProvider(
                    LocalLayoutDirection provides if (previewRtl) LayoutDirection.Rtl else LayoutDirection.Ltr
                ) {
                    Text(
                        text = preview,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        }
    }
}
