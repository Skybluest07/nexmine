package com.example.ui.theme

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.unit.dp

private val NexDarkColorScheme = darkColorScheme(
    primary = NexGold,
    onPrimary = NexGoldInk,
    primaryContainer = NexCard2,
    onPrimaryContainer = NexGold,
    secondary = NexGreen,
    onSecondary = NexGreenInk,
    secondaryContainer = NexCard2,
    onSecondaryContainer = NexGreen,
    tertiary = NexBlue,
    background = NexBg,
    onBackground = NexText,
    surface = NexCard,
    onSurface = NexText,
    surfaceVariant = NexCardElev,
    onSurfaceVariant = NexTextMuted,
    error = NexRed,
    onError = NexText,
    outline = NexBorder
)

val NexShapes = Shapes(
    small = RoundedCornerShape(10.dp),
    medium = RoundedCornerShape(14.dp),
    large = RoundedCornerShape(20.dp)
)

@Composable
fun NexmineTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = NexDarkColorScheme,
        typography = NexTypography,
        shapes = NexShapes,
        content = content
    )
}
