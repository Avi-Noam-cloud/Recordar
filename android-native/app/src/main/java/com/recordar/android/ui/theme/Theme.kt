package com.recordar.android.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

val RecordRed = Color(0xFFD93025)
val RecordRedDark = Color(0xFFF28B82)
val PixelBlue = Color(0xFF0B57D0)
val PixelBlueDark = Color(0xFF8AB4F8)
val MeetGreen = Color(0xFF1E8E3E)
val MeetGreenDark = Color(0xFF81C995)

val SpeakerColorsLight = listOf(
    Color(0xFF1A73E8),
    Color(0xFF00796B),
    Color(0xFFC55A11),
    Color(0xFF7B1FA2),
    Color(0xFF1E8E3E),
    Color(0xFFC5221F),
)

val SpeakerColorsDark = listOf(
    Color(0xFF8AB4F8),
    Color(0xFF80CBC4),
    Color(0xFFFFB784),
    Color(0xFFD7AEFB),
    Color(0xFF81C995),
    Color(0xFFF28B82),
)

private val LightColors = lightColorScheme(
    primary = PixelBlue,
    onPrimary = Color.White,
    primaryContainer = Color(0xFFD3E3FD),
    onPrimaryContainer = Color(0xFF041E49),
    secondary = Color(0xFF5B615D),
    background = Color(0xFFF6F7F4),
    onBackground = Color(0xFF1F2220),
    surface = Color(0xFFFFFFFF),
    onSurface = Color(0xFF1F2220),
    surfaceVariant = Color(0xFFECEFE9),
    onSurfaceVariant = Color(0xFF5B615D),
    outline = Color(0xFFDCE1D9),
    error = RecordRed,
)

private val DarkColors = darkColorScheme(
    primary = PixelBlueDark,
    onPrimary = Color(0xFF062E6F),
    primaryContainer = Color(0xFF0842A0),
    onPrimaryContainer = Color(0xFFD3E3FD),
    secondary = Color(0xFFA3AAA5),
    background = Color(0xFF111312),
    onBackground = Color(0xFFE6EAE7),
    surface = Color(0xFF191C1A),
    onSurface = Color(0xFFE6EAE7),
    surfaceVariant = Color(0xFF232724),
    onSurfaceVariant = Color(0xFFA3AAA5),
    outline = Color(0xFF2C312E),
    error = RecordRedDark,
)

@Composable
fun RecordarTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit,
) {
    MaterialTheme(
        colorScheme = if (darkTheme) DarkColors else LightColors,
        content = content,
    )
}
