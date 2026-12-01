# Recordar — Native Android & Wear OS App (Kotlin + Jetpack Compose)

This folder contains the native **Android phone (`:app`)** and **Wear OS (`:wear`)** Kotlin/Jetpack Compose project for **Recordar**. It connects directly to your existing Recordar Firestore database (`ai-studio-9703fbd4-d69b-4af5-bd9b-8ce15553f616`) and Recordar transcription backend so recordings sync seamlessly between Android, Wear OS, and Mac.

## Native Capabilities Included
- **Lock-Screen & Background Recording (`RecordingForegroundService`)**: Runs a real Android `FOREGROUND_SERVICE_MICROPHONE` service with a partial `WakeLock` and persistent notification controls (Pause, Bookmark, Stop) so recording never drops when your screen locks or when you switch to Google Meet.
- **Hardware Clear Voice DSP (`AudioCaptureEngine`)**: Captures 16 kHz mono 16-bit PCM WAV with hardware `NoiseSuppressor`, `AcousticEchoCanceler`, and `AutomaticGainControl`.
- **Simultaneous Bilingual Transcription**: Slices 6-second live WAV chunks while recording and streams live English, Hebrew (`עברית`), and mixed Heblish segments with automatic RTL/LTR layout per line.
- **Contextual Speaker Naming & Google Meet Sync (`GoogleMeetRepository`)**: Pulls active/upcoming Google Meet calls and live attendee lists to auto-name speakers.
- **Native Playback (`PlaybackController`)**: Persistent bottom Play/Pause bar, interactive waveform scrubber, ±10s skip, playback speed, Clear Voice (`LoudnessEnhancer`), and Skip Silence.
- **Native Wear OS App (`:wear`)**: Circular OLED true-black Compose interface for wrist recording.

## Build & Install on Your Android Phone (4 Steps)

1. **Download the project & open in Android Studio**
   - Download this project to your computer and open the `android-native/` folder in **Android Studio** (Ladybug or newer).

2. **Add `google-services.json` from your Firebase project**
   - In the [Firebase Console](https://console.firebase.google.com), open your Recordar Firebase project (`gen-lang-client-0621842289`).
   - Add an Android app with package name `com.recordar.android` (add your debug SHA-1 from Android Studio's Gradle `signingReport` task so Google Sign-In works).
   - Download `google-services.json` and place it in `android-native/app/google-services.json` (and `android-native/wear/google-services.json`).

3. **Configure `android-native/local.properties`**
   - Copy the values from `android-native/local.properties.example` into `android-native/local.properties`:
     - `RECORDAR_API_BASE_URL`: Your deployed Recordar server URL.
     - `FIREBASE_WEB_CLIENT_ID`: Your Firebase project's Web OAuth Client ID (from Firebase Console → Authentication → Sign-in method → Google → Web SDK configuration).
     - `FIRESTORE_DATABASE_ID`: `ai-studio-9703fbd4-d69b-4af5-bd9b-8ce15553f616`

4. **Run on your phone or build an `.apk`**
   - Connect your Android phone via USB (with USB Debugging enabled), select the `:app` run configuration, and click **Run ▶** — or choose **Build → Build Bundle(s) / APK(s) → Build APK(s)** to generate an installable `.apk`.
   - Select the `:wear` run configuration to install on a Wear OS watch.
