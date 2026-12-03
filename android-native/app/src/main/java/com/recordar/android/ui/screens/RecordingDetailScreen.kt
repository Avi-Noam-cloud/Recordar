package com.recordar.android.ui.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.AudioFile
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.CheckBox
import androidx.compose.material.icons.filled.CheckBoxOutlineBlank
import androidx.compose.material.icons.filled.DeleteOutline
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.Email
import androidx.compose.material.icons.filled.FastForward
import androidx.compose.material.icons.filled.Forward10
import androidx.compose.material.icons.filled.GraphicEq
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Replay10
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.VideoCall
import androidx.compose.material.icons.outlined.StarBorder
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.AssistChip
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.recordar.android.audio.PlaybackState
import com.recordar.android.model.ActionItemsBundle
import com.recordar.android.model.RecordingDoc
import com.recordar.android.model.Speaker
import com.recordar.android.model.buildAndroidShareText
import com.recordar.android.model.formatRecordingDate
import com.recordar.android.model.formatTimestamp
import com.recordar.android.model.isRtlText
import com.recordar.android.model.safeColorIndex
import com.recordar.android.ui.theme.PixelBlue
import com.recordar.android.ui.theme.PixelBlueDark
import com.recordar.android.ui.theme.SpeakerColorsDark
import com.recordar.android.ui.theme.SpeakerColorsLight

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun RecordingDetailScreen(
    recording: RecordingDoc,
    playbackState: PlaybackState,
    actionBundle: ActionItemsBundle?,
    identifyingSpeakers: Boolean,
    regeneratingSummary: Boolean,
    extractingActionItems: Boolean,
    onBack: () -> Unit,
    onToggleStar: () -> Unit,
    onDelete: () -> Unit,
    onRetryTranscription: () -> Unit = {},
    onTogglePlay: () -> Unit,
    onSeekTo: (Double) -> Unit,
    onSeekBy: (Double) -> Unit,
    onCycleSpeed: () -> Unit,
    onToggleClearVoice: () -> Unit,
    onToggleSkipSilence: () -> Unit,
    onRenameSpeaker: (String, String) -> Unit,
    onDetectSpeakerNames: () -> Unit,
    onLinkMeetCall: () -> Unit,
    onRegenerateSummary: (String) -> Unit,
    onExtractActionItems: (String) -> Unit,
    onToggleActionItem: (String) -> Unit,
    onShareAudio: () -> Unit,
    onShareText: (subject: String, text: String) -> Unit,
    onShareMarkdownFile: (title: String, markdown: String) -> Unit,
    onShareLink: () -> Unit = {},
    onRevokeLink: () -> Unit = {},
) {
    val dark = isSystemInDarkTheme()
    val speakerColors = if (dark) SpeakerColorsDark else SpeakerColorsLight
    val speakerMap = recording.speakers.associateBy { it.id }
    var editingSpeaker by remember { mutableStateOf<Speaker?>(null) }
    var renameDraft by remember { mutableStateOf("") }
    var showShareSheet by remember { mutableStateOf(false) }

    val durationSec = playbackState.durationSec.takeIf { it > 0 } ?: recording.durationSec
    val progress = if (durationSec > 0) (playbackState.currentSec / durationSec).toFloat().coerceIn(0f, 1f) else 0f

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        topBar = {
            TopAppBar(
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
                    }
                },
                title = {
                    Text(
                        text = recording.title,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        fontWeight = FontWeight.SemiBold,
                    )
                },
                actions = {
                    if (recording.status == "error") {
                        IconButton(onClick = onRetryTranscription) {
                            Icon(Icons.Default.Refresh, contentDescription = "Retry transcription")
                        }
                    }
                    IconButton(onClick = { showShareSheet = true }) {
                        Icon(Icons.Default.Share, contentDescription = "Share recording & notes")
                    }
                    IconButton(onClick = onToggleStar) {
                        Icon(
                            imageVector = if (recording.isStarred) Icons.Filled.Star else Icons.Outlined.StarBorder,
                            contentDescription = "Star",
                            tint = if (recording.isStarred) Color(0xFFF9AB00) else MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    IconButton(onClick = onDelete) {
                        Icon(Icons.Default.DeleteOutline, contentDescription = "Delete")
                    }
                }
            )
        },
        bottomBar = {
            // Persistent prominent mobile Play/Pause + ±10s + Speed bar
            Surface(
                tonalElevation = 3.dp,
                color = MaterialTheme.colorScheme.surface,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceEvenly,
                    modifier = Modifier
                        .fillMaxWidth()
                        .navigationBarsPadding()
                        .padding(horizontal = 16.dp, vertical = 10.dp),
                ) {
                    TextButton(onClick = onCycleSpeed) {
                        Text(
                            text = "${playbackState.speed}x",
                            fontFamily = FontFamily.Monospace,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }

                    IconButton(onClick = { onSeekBy(-10.0) }) {
                        Icon(Icons.Default.Replay10, contentDescription = "Rewind 10 seconds")
                    }

                    Surface(
                        onClick = onTogglePlay,
                        shape = CircleShape,
                        color = if (dark) PixelBlueDark else PixelBlue,
                        contentColor = if (dark) Color(0xFF062E6F) else Color.White,
                        modifier = Modifier.size(56.dp),
                    ) {
                        Box(contentAlignment = Alignment.Center) {
                            Icon(
                                imageVector = if (playbackState.isPlaying) Icons.Default.Pause else Icons.Default.PlayArrow,
                                contentDescription = if (playbackState.isPlaying) "Pause" else "Play",
                                modifier = Modifier.size(30.dp),
                            )
                        }
                    }

                    IconButton(onClick = { onSeekBy(10.0) }) {
                        Icon(Icons.Default.Forward10, contentDescription = "Forward 10 seconds")
                    }

                    Text(
                        text = formatTimestamp(playbackState.currentSec),
                        style = MaterialTheme.typography.labelMedium,
                        fontFamily = FontFamily.Monospace,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
    ) { innerPadding ->
        LazyColumn(
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding),
        ) {
            // Metadata subtitle
            item {
                Text(
                    text = "${formatRecordingDate(recording.createdAt)} · ${formatTimestamp(durationSec)} · ${recording.deviceLabel}",
                    style = MaterialTheme.typography.labelMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }

            // Interactive Scrubber Waveform
            item {
                Surface(
                    shape = RoundedCornerShape(22.dp),
                    color = MaterialTheme.colorScheme.surface,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(modifier = Modifier.padding(14.dp)) {
                        val playedColor = if (dark) PixelBlueDark else PixelBlue
                        val idleColor = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.28f)
                        val peaks = recording.waveform.ifEmpty { List(48) { 0.25f } }

                        Canvas(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(64.dp)
                                .pointerInput(durationSec) {
                                    detectTapGestures { offset ->
                                        if (durationSec > 0 && size.width > 0) {
                                            val ratio = (offset.x / size.width).coerceIn(0f, 1f)
                                            onSeekTo(ratio * durationSec)
                                        }
                                    }
                                }
                        ) {
                            val gap = 3.dp.toPx()
                            val barW = ((size.width - gap * (peaks.size - 1)) / peaks.size).coerceAtLeast(2f)
                            peaks.forEachIndexed { idx, amp ->
                                val h = (size.height * amp.coerceIn(0.1f, 1f)).coerceAtLeast(6f)
                                val x = idx * (barW + gap)
                                val y = (size.height - h) / 2f
                                val barProgress = idx.toFloat() / peaks.size
                                drawRoundRect(
                                    color = if (barProgress <= progress) playedColor else idleColor,
                                    topLeft = Offset(x, y),
                                    size = Size(barW, h),
                                    cornerRadius = CornerRadius(barW / 2f, barW / 2f),
                                )
                            }
                        }

                        Spacer(Modifier.height(8.dp))
                        Row(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            FilterChip(
                                selected = playbackState.clearVoice,
                                onClick = onToggleClearVoice,
                                leadingIcon = { Icon(Icons.Default.GraphicEq, null, Modifier.size(16.dp)) },
                                label = { Text("Clear Voice") },
                            )
                            FilterChip(
                                selected = playbackState.skipSilence,
                                onClick = onToggleSkipSilence,
                                leadingIcon = { Icon(Icons.Default.FastForward, null, Modifier.size(16.dp)) },
                                label = { Text("Skip Silence") },
                            )
                        }
                    }
                }
            }

            // AI Summary Card
            if (recording.summaryBullets.isNotEmpty() || recording.segments.isNotEmpty()) {
                item {
                    Surface(
                        shape = RoundedCornerShape(22.dp),
                        color = MaterialTheme.colorScheme.surface,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(modifier = Modifier.padding(16.dp)) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Text("Summary", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                    TextButton(enabled = !regeneratingSummary, onClick = { onRegenerateSummary("en") }) {
                                        Text("EN", style = MaterialTheme.typography.labelMedium)
                                    }
                                    TextButton(enabled = !regeneratingSummary, onClick = { onRegenerateSummary("he") }) {
                                        Text("עברית", style = MaterialTheme.typography.labelMedium)
                                    }
                                }
                            }
                            if (regeneratingSummary) {
                                CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                            } else {
                                recording.summaryBullets.forEach { bullet ->
                                    val rtl = isRtlText(bullet)
                                    CompositionLocalProvider(
                                        LocalLayoutDirection provides if (rtl) LayoutDirection.Rtl else LayoutDirection.Ltr
                                    ) {
                                        Text(
                                            text = "• $bullet",
                                            style = MaterialTheme.typography.bodyMedium,
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .padding(vertical = 3.dp),
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }

            // AI Action Items & Decisions Card
            if (recording.segments.isNotEmpty()) {
                item {
                    Surface(
                        shape = RoundedCornerShape(22.dp),
                        color = MaterialTheme.colorScheme.surface,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(modifier = Modifier.padding(16.dp)) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Text(
                                    text = if (actionBundle != null && actionBundle.actionItems.isNotEmpty()) {
                                        "Action Items (${actionBundle.actionItems.size})"
                                    } else {
                                        "Action Items"
                                    },
                                    style = MaterialTheme.typography.titleSmall,
                                    fontWeight = FontWeight.SemiBold,
                                )
                                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                    TextButton(
                                        enabled = !extractingActionItems,
                                        onClick = { onExtractActionItems("same") },
                                    ) {
                                        Text(
                                            text = if (actionBundle == null) "Extract" else "Refresh",
                                            style = MaterialTheme.typography.labelMedium,
                                        )
                                    }
                                    if (actionBundle != null && actionBundle.actionItems.isNotEmpty()) {
                                        TextButton(
                                            onClick = {
                                                val txt = buildAndroidShareText(
                                                    recording = recording,
                                                    actionBundle = actionBundle,
                                                    includeSummary = false,
                                                    includeActionItems = true,
                                                    includeDecisions = true,
                                                    includeTranscript = false,
                                                )
                                                onShareText("${recording.title} — Action Items", txt)
                                            }
                                        ) {
                                            Text("Share", style = MaterialTheme.typography.labelMedium)
                                        }
                                    }
                                }
                            }
                            if (extractingActionItems) {
                                CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp)
                            } else if (actionBundle != null) {
                                actionBundle.actionItems.forEach { item ->
                                    val rtl = isRtlText(item.task)
                                    Row(
                                        verticalAlignment = Alignment.Top,
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .clickable { onToggleActionItem(item.id) }
                                            .padding(vertical = 4.dp),
                                    ) {
                                        Icon(
                                            imageVector = if (item.done) Icons.Default.CheckBox else Icons.Default.CheckBoxOutlineBlank,
                                            contentDescription = null,
                                            tint = if (item.done) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                                            modifier = Modifier.size(20.dp),
                                        )
                                        Spacer(Modifier.width(8.dp))
                                        Column(modifier = Modifier.weight(1f)) {
                                            CompositionLocalProvider(
                                                LocalLayoutDirection provides if (rtl) LayoutDirection.Rtl else LayoutDirection.Ltr
                                            ) {
                                                Text(
                                                    text = item.task,
                                                    style = MaterialTheme.typography.bodyMedium,
                                                    textDecoration = if (item.done) TextDecoration.LineThrough else TextDecoration.None,
                                                )
                                            }
                                            val meta = listOfNotNull(
                                                item.owner.takeIf { it.isNotBlank() && !it.equals("Unassigned", true) },
                                                item.dueHint.takeIf { it.isNotBlank() },
                                            ).joinToString(" · ")
                                            if (meta.isNotBlank()) {
                                                Text(
                                                    text = meta,
                                                    style = MaterialTheme.typography.labelSmall,
                                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                                )
                                            }
                                        }
                                    }
                                }
                                if (actionBundle.decisions.isNotEmpty()) {
                                    Spacer(Modifier.height(8.dp))
                                    Text(
                                        text = "Key Decisions",
                                        style = MaterialTheme.typography.labelMedium,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                    actionBundle.decisions.forEach { dec ->
                                        Text(
                                            text = "• $dec",
                                            style = MaterialTheme.typography.bodyMedium,
                                            modifier = Modifier.padding(vertical = 2.dp),
                                        )
                                    }
                                }
                            } else {
                                Text(
                                    text = "Tap Extract to pull action items with owners, decisions & a follow-up email.",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                    }
                }
            }

            // Speakers & Context Detection Strip
            if (recording.speakers.isNotEmpty()) {
                item {
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        recording.speakers.forEach { sp ->
                            AssistChip(
                                onClick = {
                                    editingSpeaker = sp
                                    renameDraft = sp.label
                                },
                                label = { Text(sp.label) },
                            )
                        }
                        AssistChip(
                            enabled = !identifyingSpeakers,
                            onClick = onDetectSpeakerNames,
                            leadingIcon = { Icon(Icons.Default.AutoAwesome, null, Modifier.size(16.dp)) },
                            label = { Text(if (identifyingSpeakers) "Detecting…" else "Detect names") },
                        )
                        AssistChip(
                            onClick = onLinkMeetCall,
                            leadingIcon = { Icon(Icons.Default.VideoCall, null, Modifier.size(16.dp)) },
                            label = { Text("From Meet") },
                        )
                    }
                }
            }

            // Bilingual Transcript Segments (tap to seek)
            items(recording.segments, key = { it.id }) { seg ->
                val sp = speakerMap[seg.speakerId]
                val spColor = speakerColors[safeColorIndex(sp?.colorIndex ?: 0)]
                val isCurrent = playbackState.currentSec in seg.startSec..seg.endSec
                val rtl = isRtlText(seg.text, seg.language)

                Surface(
                    shape = RoundedCornerShape(18.dp),
                    color = if (isCurrent) {
                        MaterialTheme.colorScheme.primaryContainer.copy(alpha = 0.45f)
                    } else {
                        MaterialTheme.colorScheme.surface
                    },
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { onSeekTo(seg.startSec) },
                ) {
                    Column(modifier = Modifier.padding(14.dp)) {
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
                        Spacer(Modifier.height(4.dp))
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

    // Native Android Share Bottom Sheet
    if (showShareSheet) {
        ModalBottomSheet(onDismissRequest = { showShareSheet = false }) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(bottom = 20.dp),
            ) {
                Text(
                    text = "Share & Export",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp),
                )
                HorizontalDivider()
                ListItem(
                    headlineContent = { Text(if (recording.shareId.isBlank()) "Create public web link" else "Share public web link") },
                    supportingContent = { Text("Anyone with the link can listen and read the transcript") },
                    leadingContent = { Icon(Icons.Default.Share, null) },
                    modifier = Modifier.clickable {
                        showShareSheet = false
                        onShareLink()
                    },
                )
                if (recording.shareId.isNotBlank()) {
                    ListItem(
                        headlineContent = { Text("Remove public web link") },
                        supportingContent = { Text("The link stops working for everyone") },
                        leadingContent = { Icon(Icons.Default.DeleteOutline, null) },
                        modifier = Modifier.clickable {
                            showShareSheet = false
                            onRevokeLink()
                        },
                    )
                }
                ListItem(
                    headlineContent = { Text("Share recording audio") },
                    supportingContent = { Text("Send audio file to WhatsApp, Drive, Mail, etc.") },
                    leadingContent = { Icon(Icons.Default.AudioFile, null) },
                    modifier = Modifier.clickable {
                        showShareSheet = false
                        onShareAudio()
                    },
                )
                ListItem(
                    headlineContent = { Text("Share speaker-labeled transcript") },
                    supportingContent = { Text("Full transcript with speaker names & timestamps") },
                    leadingContent = { Icon(Icons.Default.Description, null) },
                    modifier = Modifier.clickable {
                        showShareSheet = false
                        val txt = buildAndroidShareText(
                            recording = recording,
                            includeSummary = false,
                            includeActionItems = false,
                            includeDecisions = false,
                            includeTranscript = true,
                            includeSpeakerLabels = true,
                            includeTimestamps = true,
                        )
                        onShareText(recording.title, txt)
                    },
                )
                if (recording.summaryBullets.isNotEmpty()) {
                    ListItem(
                        headlineContent = { Text("Share summary & takeaways") },
                        leadingContent = { Icon(Icons.Default.AutoAwesome, null) },
                        modifier = Modifier.clickable {
                            showShareSheet = false
                            val txt = buildAndroidShareText(
                                recording = recording,
                                includeSummary = true,
                                includeActionItems = false,
                                includeDecisions = false,
                                includeTranscript = false,
                            )
                            onShareText("${recording.title} — Summary", txt)
                        },
                    )
                }
                if (actionBundle != null && actionBundle.actionItems.isNotEmpty()) {
                    ListItem(
                        headlineContent = { Text("Share action items & decisions") },
                        supportingContent = { Text("${actionBundle.actionItems.size} tasks with owners") },
                        leadingContent = { Icon(Icons.Default.CheckBox, null) },
                        modifier = Modifier.clickable {
                            showShareSheet = false
                            val txt = buildAndroidShareText(
                                recording = recording,
                                actionBundle = actionBundle,
                                includeSummary = false,
                                includeActionItems = true,
                                includeDecisions = true,
                                includeTranscript = false,
                            )
                            onShareText("${recording.title} — Action Items", txt)
                        },
                    )
                }
                if (actionBundle != null && actionBundle.followUpEmail.body.isNotBlank()) {
                    ListItem(
                        headlineContent = { Text("Share follow-up email draft") },
                        supportingContent = { Text(actionBundle.followUpEmail.subject) },
                        leadingContent = { Icon(Icons.Default.Email, null) },
                        modifier = Modifier.clickable {
                            showShareSheet = false
                            onShareText(actionBundle.followUpEmail.subject, actionBundle.followUpEmail.body)
                        },
                    )
                }
                ListItem(
                    headlineContent = { Text("Share full package (.md document)") },
                    supportingContent = { Text("Summary, action items, decisions & speaker transcript") },
                    leadingContent = { Icon(Icons.Default.Share, null) },
                    modifier = Modifier.clickable {
                        showShareSheet = false
                        val md = buildAndroidShareText(
                            recording = recording,
                            actionBundle = actionBundle,
                            includeSummary = true,
                            includeActionItems = true,
                            includeDecisions = true,
                            includeTranscript = true,
                            includeSpeakerLabels = true,
                            includeTimestamps = true,
                            markdown = true,
                        )
                        onShareMarkdownFile(recording.title, md)
                    },
                )
            }
        }
    }

    // Speaker Rename Dialog
    val speakerToEdit = editingSpeaker
    if (speakerToEdit != null) {
        AlertDialog(
            onDismissRequest = { editingSpeaker = null },
            title = { Text("Rename speaker") },
            text = {
                OutlinedTextField(
                    value = renameDraft,
                    onValueChange = { renameDraft = it },
                    singleLine = true,
                    placeholder = { Text("Enter name (English or עברית)") },
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        onRenameSpeaker(speakerToEdit.id, renameDraft)
                        editingSpeaker = null
                    }
                ) { Text("Save") }
            },
            dismissButton = {
                TextButton(onClick = { editingSpeaker = null }) { Text("Cancel") }
            }
        )
    }
}
