package com.recordar.android

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Snackbar
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import com.google.android.gms.auth.api.identity.AuthorizationRequest
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.api.Scope
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.GoogleAuthProvider
import com.recordar.android.data.GoogleMeetRepository
import com.recordar.android.model.LanguageMode
import com.recordar.android.model.MeetCallInfo
import com.recordar.android.ui.RecordarViewModel
import com.recordar.android.ui.screens.GoogleMeetSheet
import com.recordar.android.ui.screens.LibraryScreen
import com.recordar.android.ui.screens.LiveRecordingScreen
import com.recordar.android.ui.screens.RecordingDetailScreen
import com.recordar.android.ui.theme.RecordarTheme
import com.recordar.android.util.ShareHelper
import kotlinx.coroutines.launch
import kotlinx.coroutines.tasks.await

class MainActivity : ComponentActivity() {
    private val viewModel: RecordarViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            RecordarTheme {
                RecordarAppHost(
                    activity = this,
                    viewModel = viewModel,
                )
            }
        }
    }
}

@Composable
private fun RecordarAppHost(
    activity: ComponentActivity,
    viewModel: RecordarViewModel,
) {
    val uiState by viewModel.uiState.collectAsState()
    val serviceState by viewModel.serviceState.collectAsState()
    val playbackState by viewModel.playbackState.collectAsState()
    val scope = rememberCoroutineScope()

    var pendingStartMeetCall by remember { mutableStateOf<MeetCallInfo?>(null) }
    var showMeetSheetForRecord by remember { mutableStateOf(false) }
    var showCallRecordingDialog by remember { mutableStateOf(false) }
    if (showCallRecordingDialog) {
        com.recordar.android.ui.screens.CallRecordingDialog(onDismiss = { showCallRecordingDialog = false })
    }
    var showMeetSheetForLink by remember { mutableStateOf(false) }
    var authError by remember { mutableStateOf<String?>(null) }

    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { results ->
        val micGranted = results[Manifest.permission.RECORD_AUDIO] == true
        if (micGranted) {
            viewModel.startRecording(pendingStartMeetCall)
            pendingStartMeetCall = null
        }
    }

    val meetConsentLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.StartIntentSenderForResult()
    ) { result ->
        val data = result.data ?: return@rememberLauncherForActivityResult
        runCatching {
            val authResult = Identity.getAuthorizationClient(activity).getAuthorizationResultFromIntent(data)
            authResult.accessToken?.let { viewModel.onWorkspaceTokenObtained(it) }
        }
    }

    fun requestPermissionsAndStart(meetCall: MeetCallInfo? = null) {
        val required = buildList {
            add(Manifest.permission.RECORD_AUDIO)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                add(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
        val missing = required.filter {
            ContextCompat.checkSelfPermission(activity, it) != PackageManager.PERMISSION_GRANTED
        }
        if (missing.isEmpty()) {
            viewModel.startRecording(meetCall)
        } else {
            pendingStartMeetCall = meetCall
            permissionLauncher.launch(missing.toTypedArray())
        }
    }

    fun authorizeGoogleMeet() {
        val authReq = AuthorizationRequest.builder()
            .setRequestedScopes(GoogleMeetRepository.WORKSPACE_SCOPES.map { Scope(it) })
            .build()
        Identity.getAuthorizationClient(activity)
            .authorize(authReq)
            .addOnSuccessListener { res ->
                if (res.hasResolution()) {
                    res.pendingIntent?.let { pi ->
                        meetConsentLauncher.launch(IntentSenderRequest.Builder(pi.intentSender).build())
                    }
                } else {
                    res.accessToken?.let { viewModel.onWorkspaceTokenObtained(it) }
                }
            }
    }

    fun signInWithGoogle() {
        val webClientId = BuildConfig.FIREBASE_WEB_CLIENT_ID
        if (webClientId.isBlank()) {
            authError = "Set FIREBASE_WEB_CLIENT_ID in android-native/local.properties first."
            return
        }
        scope.launch {
            authError = null
            try {
                val cm = CredentialManager.create(activity)
                val option = GetGoogleIdOption.Builder()
                    .setFilterByAuthorizedAccounts(false)
                    .setServerClientId(webClientId)
                    .build()
                val req = GetCredentialRequest.Builder().addCredentialOption(option).build()
                val res = cm.getCredential(activity, req)
                val googleCred = GoogleIdTokenCredential.createFrom(res.credential.data)
                val firebaseCred = GoogleAuthProvider.getCredential(googleCred.idToken, null)
                FirebaseAuth.getInstance().signInWithCredential(firebaseCred).await()
            } catch (err: Exception) {
                authError = err.message ?: "Google Sign-In failed."
            }
        }
    }

    Box(modifier = Modifier.fillMaxSize()) {
        when {
            !uiState.authReady -> {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator()
                }
            }

            uiState.user == null -> {
                Column(
                    verticalArrangement = Arrangement.Center,
                    horizontalAlignment = Alignment.CenterHorizontally,
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(32.dp),
                ) {
                    Text("Recordar", style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
                    Spacer(Modifier.height(10.dp))
                    Text(
                        text = "Native Android voice recorder with simultaneous English & עברית transcription, lock-screen recording, Google Meet participant sync, and cloud sync.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Spacer(Modifier.height(24.dp))
                    Button(onClick = { signInWithGoogle() }) {
                        Text("Sign in with Google")
                    }
                    authError?.let { msg ->
                        Spacer(Modifier.height(12.dp))
                        Text(msg, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                    }
                }
            }

            serviceState.isRecording -> {
                LiveRecordingScreen(
                    serviceState = serviceState,
                    liveSegments = uiState.liveSegments,
                    liveSpeakers = uiState.liveSpeakers,
                    isLiveTranscribing = uiState.isLiveTranscribing,
                    activeMeetCall = uiState.activeMeetCall,
                    onTogglePause = { viewModel.togglePause() },
                    onAddBookmark = { viewModel.addBookmark() },
                    onStopAndSave = { viewModel.stopAndSaveRecording() },
                    onDiscard = { viewModel.discardRecording() },
                )
            }

            uiState.selectedRecording != null -> {
                val rec = uiState.selectedRecording!!
                RecordingDetailScreen(
                    recording = rec,
                    playbackState = playbackState,
                    actionBundle = uiState.selectedActionBundle,
                    identifyingSpeakers = uiState.identifyingSpeakers,
                    regeneratingSummary = uiState.regeneratingSummary,
                    extractingActionItems = uiState.extractingActionItems,
                    onBack = { viewModel.selectRecording(null) },
                    onToggleStar = { viewModel.toggleStar(rec) },
                    onDelete = { viewModel.deleteRecording(rec) },
                    onRetryTranscription = { viewModel.retryTranscription(rec) },
                    onTogglePlay = { viewModel.playback.togglePlayPause() },
                    onSeekTo = { viewModel.playback.seekTo(it) },
                    onSeekBy = { viewModel.playback.seekBy(it) },
                    onCycleSpeed = { viewModel.playback.cycleSpeed() },
                    onToggleClearVoice = { viewModel.playback.toggleClearVoice() },
                    onToggleSkipSilence = { viewModel.playback.toggleSkipSilence() },
                    onRenameSpeaker = { id, name -> viewModel.renameSpeaker(rec, id, name) },
                    onDetectSpeakerNames = { viewModel.detectSpeakerNames(rec) },
                    onLinkMeetCall = { showMeetSheetForLink = true },
                    onRegenerateSummary = { lang -> viewModel.regenerateSummary(rec, lang) },
                    onExtractActionItems = { lang -> viewModel.extractActionItems(rec, lang) },
                    onToggleActionItem = { itemId -> viewModel.toggleActionItemDone(rec.id, itemId) },
                    onShareAudio = {
                        scope.launch {
                            val audio = viewModel.resolveAudioFileForSharing(rec)
                            if (audio != null) {
                                ShareHelper.shareAudioFile(activity, audio.first, rec.title, audio.second)
                            }
                        }
                    },
                    onShareLink = {
                        scope.launch {
                            val url = viewModel.resolveShareLink(rec)
                            if (url != null) {
                                ShareHelper.shareText(activity, rec.title, url)
                            }
                        }
                    },
                    onRevokeLink = { viewModel.revokeShareLink(rec) },
                    onShareText = { subject, text ->
                        ShareHelper.shareText(activity, subject, text)
                    },
                    onShareMarkdownFile = { title, md ->
                        ShareHelper.shareMarkdownDocument(activity, title, md)
                    },
                )
            }

            else -> {
                LibraryScreen(
                    state = uiState,
                    onSearchChange = { viewModel.setSearchQuery(it) },
                    onSelectFolder = { viewModel.setFolderFilter(it) },
                    onToggleStarredFilter = { viewModel.toggleStarredFilter() },
                    onCycleLanguage = {
                        val modes = LanguageMode.entries
                        val next = modes[(modes.indexOf(uiState.languageMode) + 1) % modes.size]
                        viewModel.setLanguageMode(next)
                    },
                    onStartRecording = { requestPermissionsAndStart(null) },
                    onOpenMeetPicker = { showMeetSheetForRecord = true },
                    onSelectRecording = { viewModel.selectRecording(it) },
                    onToggleStar = { viewModel.toggleStar(it) },
                    onSignOut = { viewModel.signOut() },
                    onOpenCallRecording = { showCallRecordingDialog = true },
                )
            }
        }

        if (showMeetSheetForRecord || showMeetSheetForLink) {
            val isLink = showMeetSheetForLink
            GoogleMeetSheet(
                connected = uiState.meetConnected,
                loading = uiState.loadingMeet,
                calls = uiState.meetCalls,
                modeLabel = if (isLink) "Tap to match speakers" else "Tap to record",
                onConnectGoogleMeet = { authorizeGoogleMeet() },
                onRefresh = { viewModel.refreshMeetCalls() },
                onLookupCode = { viewModel.lookupMeetCode(it) },
                onSelectCall = { call ->
                    showMeetSheetForRecord = false
                    showMeetSheetForLink = false
                    if (isLink) {
                        uiState.selectedRecording?.let { rec ->
                            viewModel.detectSpeakerNames(rec, call.participants.map { it.name })
                        }
                    } else {
                        requestPermissionsAndStart(call)
                    }
                },
                onDismiss = {
                    showMeetSheetForRecord = false
                    showMeetSheetForLink = false
                }
            )
        }

        uiState.bannerMessage?.let { msg ->
            Snackbar(
                action = {
                    TextButton(onClick = { viewModel.dismissBanner() }) { Text("Dismiss") }
                },
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .padding(16.dp)
            ) {
                Text(msg)
            }
        }
    }
}
