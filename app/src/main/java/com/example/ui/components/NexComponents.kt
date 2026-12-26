package com.example.ui.components

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.ui.theme.JetBrainsMonoFamily
import com.example.ui.theme.NexBg
import com.example.ui.theme.NexBlue
import com.example.ui.theme.NexBorder
import com.example.ui.theme.NexBorderGold
import com.example.ui.theme.NexBorderGreen
import com.example.ui.theme.NexBorderSubtle
import com.example.ui.theme.NexCard
import com.example.ui.theme.NexCard2
import com.example.ui.theme.NexCardElev
import com.example.ui.theme.NexGold
import com.example.ui.theme.NexGoldDark
import com.example.ui.theme.NexGoldInk
import com.example.ui.theme.NexGoldLight
import com.example.ui.theme.NexGreen
import com.example.ui.theme.NexGreenDark
import com.example.ui.theme.NexGreenDim
import com.example.ui.theme.NexGreenInk
import com.example.ui.theme.NexGreenLight
import com.example.ui.theme.NexRed
import com.example.ui.theme.NexRedText
import com.example.ui.theme.NexText
import com.example.ui.theme.NexTextMuted
import com.example.ui.theme.OrbitronFamily
import com.example.ui.theme.RajdhaniFamily

/**
 * Full-bleed cyber-obsidian grid background with a subtle drifting green scanline.
 */
@Composable
fun CyberBackground(modifier: Modifier = Modifier) {
    val transition = rememberInfiniteTransition(label = "scanline")
    val scanProgress by transition.animateFloat(
        initialValue = -0.1f,
        targetValue = 1.1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 7000, easing = LinearEasing),
            repeatMode = RepeatMode.Restart
        ),
        label = "scanY"
    )

    Canvas(modifier = modifier.fillMaxSize().background(NexBg)) {
        // Subtle ambient radial glows
        drawCircle(
            brush = Brush.radialGradient(
                colors = listOf(NexGreen.copy(alpha = 0.08f), Color.Transparent),
                center = Offset(size.width * 0.5f, 0f),
                radius = size.width * 0.9f
            ),
            radius = size.width * 0.9f,
            center = Offset(size.width * 0.5f, 0f)
        )
        drawCircle(
            brush = Brush.radialGradient(
                colors = listOf(NexGold.copy(alpha = 0.06f), Color.Transparent),
                center = Offset(size.width * 0.92f, size.height * 0.25f),
                radius = size.width * 0.7f
            ),
            radius = size.width * 0.7f,
            center = Offset(size.width * 0.92f, size.height * 0.25f)
        )
        drawGrid(28.dp.toPx())
        // Drifting scanline band
        val bandH = 80.dp.toPx()
        val topY = scanProgress * size.height
        drawRect(
            brush = Brush.verticalGradient(
                colors = listOf(Color.Transparent, NexGreen.copy(alpha = 0.04f), Color.Transparent),
                startY = topY,
                endY = topY + bandH
            ),
            topLeft = Offset(0f, topY),
            size = androidx.compose.ui.geometry.Size(size.width, bandH)
        )
    }
}

private fun DrawScope.drawGrid(stepPx: Float) {
    val lineColor = NexGreen.copy(alpha = 0.032f)
    var x = 0f
    while (x <= size.width) {
        drawLine(lineColor, Offset(x, 0f), Offset(x, size.height), strokeWidth = 1f)
        x += stepPx
    }
    var y = 0f
    while (y <= size.height) {
        drawLine(lineColor, Offset(0f, y), Offset(size.width, y), strokeWidth = 1f)
        y += stepPx
    }
}

enum class CardAccent { NONE, GOLD, GREEN, RED }

@Composable
fun NexCard(
    modifier: Modifier = Modifier,
    accent: CardAccent = CardAccent.NONE,
    padding: Dp = 14.dp,
    content: @Composable ColumnScope.() -> Unit
) {
    val shape = RoundedCornerShape(16.dp)
    val borderColor = when (accent) {
        CardAccent.GOLD -> NexBorderGold
        CardAccent.GREEN -> NexBorderGreen
        CardAccent.RED -> NexRed.copy(alpha = 0.45f)
        CardAccent.NONE -> NexBorder
    }
    val brush = when (accent) {
        CardAccent.GOLD -> Brush.verticalGradient(listOf(Color(0xFF141B23), NexCard))
        CardAccent.GREEN -> Brush.verticalGradient(listOf(Color(0xFF101B1B), NexCard))
        CardAccent.RED -> Brush.verticalGradient(listOf(Color(0xFF1E1319), NexCard))
        CardAccent.NONE -> Brush.verticalGradient(listOf(NexCard2, NexCard))
    }
    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(shape)
            .background(brush)
            .border(1.dp, borderColor, shape)
            .padding(padding),
        content = content
    )
}

@Composable
fun NexCardTitle(
    text: String,
    color: Color = NexGold,
    modifier: Modifier = Modifier
) {
    Text(
        text = text.uppercase(),
        fontFamily = OrbitronFamily,
        fontWeight = FontWeight.Bold,
        fontSize = 11.5.sp,
        letterSpacing = 1.sp,
        color = color,
        modifier = modifier
    )
}

@Composable
fun NexStatBox(
    label: String,
    value: String,
    valueColor: Color = NexText,
    subtitle: String? = null,
    modifier: Modifier = Modifier
) {
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(12.dp))
            .background(Color.White.copy(alpha = 0.025f))
            .border(1.dp, NexBorderSubtle, RoundedCornerShape(12.dp))
            .padding(horizontal = 8.dp, vertical = 9.dp),
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        Text(
            text = label.uppercase(),
            fontFamily = OrbitronFamily,
            fontSize = 8.5.sp,
            letterSpacing = 0.6.sp,
            color = NexTextMuted,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
        Spacer(Modifier.height(3.dp))
        Text(
            text = value,
            fontFamily = JetBrainsMonoFamily,
            fontWeight = FontWeight.Bold,
            fontSize = 12.sp,
            color = valueColor,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
        if (subtitle != null) {
            Spacer(Modifier.height(1.dp))
            Text(
                text = subtitle,
                fontFamily = JetBrainsMonoFamily,
                fontSize = 9.sp,
                color = NexTextMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

enum class StatusKind { OK, WARN, ERR, INFO, PENDING }

@Composable
fun NexStatusPill(
    text: String,
    kind: StatusKind = StatusKind.PENDING,
    modifier: Modifier = Modifier
) {
    val (bg, border, fg) = when (kind) {
        StatusKind.OK -> Triple(NexGreen.copy(alpha = 0.12f), NexBorderGreen, NexGreen)
        StatusKind.WARN -> Triple(NexGold.copy(alpha = 0.12f), NexBorderGold, NexGold)
        StatusKind.ERR -> Triple(NexRed.copy(alpha = 0.12f), NexRed.copy(alpha = 0.45f), NexRedText)
        StatusKind.INFO -> Triple(NexBlue.copy(alpha = 0.12f), NexBlue.copy(alpha = 0.4f), NexBlue)
        StatusKind.PENDING -> Triple(Color.White.copy(alpha = 0.05f), Color.White.copy(alpha = 0.18f), NexTextMuted)
    }
    Box(
        modifier = modifier
            .clip(RoundedCornerShape(999.dp))
            .background(bg)
            .border(1.dp, border, RoundedCornerShape(999.dp))
            .padding(horizontal = 8.dp, vertical = 3.dp)
    ) {
        Text(
            text = text.uppercase(),
            fontFamily = OrbitronFamily,
            fontWeight = FontWeight.Bold,
            fontSize = 8.5.sp,
            letterSpacing = 0.6.sp,
            color = fg,
            maxLines = 1
        )
    }
}

enum class ButtonStyle { GOLD, GREEN, OUTLINE_GOLD, SWAP, SURFACE }

@Composable
fun NexButton(
    text: String,
    onClick: () -> Unit,
    style: ButtonStyle = ButtonStyle.SURFACE,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    compact: Boolean = false,
    testTag: String? = null,
    leading: (@Composable () -> Unit)? = null
) {
    val shape = RoundedCornerShape(if (compact) 10.dp else 12.dp)
    val bgBrush = when (style) {
        ButtonStyle.GOLD -> Brush.linearGradient(listOf(NexGoldLight, NexGold, NexGoldDark))
        ButtonStyle.GREEN -> Brush.linearGradient(listOf(NexGreenLight, NexGreen, NexGreenDark))
        ButtonStyle.OUTLINE_GOLD -> Brush.linearGradient(listOf(NexGold.copy(0.11f), NexGold.copy(0.06f)))
        ButtonStyle.SWAP -> Brush.linearGradient(listOf(NexGreen.copy(0.18f), NexGreen.copy(0.07f)))
        ButtonStyle.SURFACE -> Brush.linearGradient(listOf(NexCardElev, NexCard2))
    }
    val border = when (style) {
        ButtonStyle.GOLD, ButtonStyle.GREEN -> null
        ButtonStyle.OUTLINE_GOLD -> BorderStroke(1.dp, NexBorderGold)
        ButtonStyle.SWAP -> BorderStroke(1.dp, NexGreen)
        ButtonStyle.SURFACE -> BorderStroke(1.dp, NexBorder)
    }
    val fg = when (style) {
        ButtonStyle.GOLD -> NexGoldInk
        ButtonStyle.GREEN -> NexGreenInk
        ButtonStyle.OUTLINE_GOLD -> NexGold
        ButtonStyle.SWAP -> NexGreen
        ButtonStyle.SURFACE -> NexText
    }
    val tagMod = if (testTag != null) Modifier.testTag(testTag) else Modifier
    Box(
        modifier = modifier
            .then(tagMod)
            .heightIn(min = 48.dp)
            .alpha(if (enabled) 1f else 0.52f)
            .clip(shape)
            .background(bgBrush)
            .then(if (border != null) Modifier.border(border, shape) else Modifier)
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = if (compact) 12.dp else 16.dp, vertical = if (compact) 10.dp else 12.dp),
        contentAlignment = Alignment.Center
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.Center
        ) {
            if (leading != null) {
                leading()
                Spacer(Modifier.width(7.dp))
            }
            Text(
                text = text.uppercase(),
                fontFamily = OrbitronFamily,
                fontWeight = FontWeight.Bold,
                fontSize = if (compact) 10.5.sp else 11.5.sp,
                letterSpacing = 0.7.sp,
                color = fg,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

@Composable
fun NexProgressBar(
    progress: Float,
    modifier: Modifier = Modifier,
    height: Dp = 8.dp
) {
    val clamped = progress.coerceIn(0f, 1f)
    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(height)
            .clip(RoundedCornerShape(999.dp))
            .background(Color.White.copy(alpha = 0.08f))
    ) {
        if (clamped > 0f) {
            Box(
                modifier = Modifier
                    .fillMaxWidth(clamped)
                    .height(height)
                    .clip(RoundedCornerShape(999.dp))
                    .background(Brush.horizontalGradient(listOf(NexGreenDim, NexGreen, NexGold)))
            )
        }
    }
}

@Composable
fun NexToastBanner(
    message: String,
    kind: String,
    modifier: Modifier = Modifier
) {
    val (border, fg) = when (kind) {
        "err" -> NexRed.copy(alpha = 0.6f) to NexRedText
        "gold" -> NexBorderGold to NexGold
        else -> NexBorderGreen to NexGreen
    }
    Surface(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = 14.dp),
        shape = RoundedCornerShape(12.dp),
        color = NexCard.copy(alpha = 0.96f),
        border = BorderStroke(1.dp, border),
        shadowElevation = 10.dp
    ) {
        Text(
            text = message,
            fontFamily = RajdhaniFamily,
            fontWeight = FontWeight.Bold,
            fontSize = 14.sp,
            color = fg,
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp)
        )
    }
}

fun statusKindFor(status: String): StatusKind = when (status.lowercase()) {
    "confirmed", "verified", "sent", "active", "completed", "ready", "approved" -> StatusKind.OK
    "pending", "waiting_confirmation", "payment_detected", "verifying" -> StatusKind.WARN
    "rejected", "failed", "expired", "banned" -> StatusKind.ERR
    else -> StatusKind.INFO
}
