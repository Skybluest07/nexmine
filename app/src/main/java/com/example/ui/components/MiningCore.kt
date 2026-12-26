package com.example.ui.components

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.domain.NexmineEconomy
import com.example.ui.theme.JetBrainsMonoFamily
import com.example.ui.theme.NexBorderGold
import com.example.ui.theme.NexGold
import com.example.ui.theme.NexGoldLight
import com.example.ui.theme.NexGreen
import com.example.ui.theme.NexText
import com.example.ui.theme.NexTextDim
import com.example.ui.theme.NexTextMuted
import com.example.ui.theme.OrbitronFamily
import com.example.util.Formatters
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

/**
 * 270dp rotating circular NEX Mining Core with conic glowing ring, SVG-style
 * progress arc, dashed inner pulse ring, and orbiting energy particles.
 */
@Composable
fun MiningCoreOrb(
    tier: NexmineEconomy.PowerTier,
    active: Boolean,
    claimable: Boolean,
    progress: Float,
    liveHashes: Double,
    tonBalance: Double,
    hashesPerSession: Double,
    sessionHours: Int,
    totalPower: Long,
    modifier: Modifier = Modifier
) {
    val inf = rememberInfiniteTransition(label = "core")
    val ringRotation by inf.animateFloat(
        initialValue = 0f,
        targetValue = 360f,
        animationSpec = infiniteRepeatable(
            animation = tween(
                durationMillis = when {
                    claimable -> 4000
                    active -> 9000
                    else -> 24000
                },
                easing = LinearEasing
            ),
            repeatMode = RepeatMode.Restart
        ),
        label = "ringRot"
    )
    val pulse by inf.animateFloat(
        initialValue = 0.48f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 2200, easing = LinearEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "pulse"
    )
    val orbitAngle by inf.animateFloat(
        initialValue = 0f,
        targetValue = 360f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 8000, easing = LinearEasing),
            repeatMode = RepeatMode.Restart
        ),
        label = "orbit"
    )

    Box(
        modifier = modifier
            .size(276.dp)
            .semantics { contentDescription = "NEX mining core" },
        contentAlignment = Alignment.Center
    ) {
        Canvas(modifier = Modifier.fillMaxSize()) {
            val center = Offset(size.width / 2f, size.height / 2f)
            val outerR = size.minDimension / 2f - 4.dp.toPx()

            // Outer ambient halo
            drawCircle(
                brush = Brush.radialGradient(
                    colors = listOf(
                        (if (claimable) NexGold else NexGreen).copy(alpha = if (active) 0.2f * pulse else 0.06f),
                        Color.Transparent
                    ),
                    center = center,
                    radius = outerR + 6.dp.toPx()
                ),
                radius = outerR + 6.dp.toPx(),
                center = center
            )

            // Rotating conic ring
            rotate(degrees = ringRotation, pivot = center) {
                val sweepBrush = if (claimable) {
                    Brush.sweepGradient(
                        0f to NexGoldLight,
                        0.33f to NexGreen,
                        0.66f to NexGoldLight,
                        1f to NexGreen
                    )
                } else {
                    val alphaScale = if (active) 1f else 0.45f
                    Brush.sweepGradient(
                        0f to NexGreen.copy(alpha = 0.95f * alphaScale),
                        0.22f to NexGold.copy(alpha = 0.9f * alphaScale),
                        0.45f to NexGreen.copy(alpha = 0.14f * alphaScale),
                        0.72f to NexGold.copy(alpha = 0.09f * alphaScale),
                        1f to NexGreen.copy(alpha = 0.95f * alphaScale)
                    )
                }
                drawCircle(
                    brush = sweepBrush,
                    radius = outerR - 3.dp.toPx(),
                    center = center
                )
            }

            // Inner dark masked core disc
            drawCircle(
                brush = Brush.radialGradient(
                    colors = listOf(Color(0xFF16202A), Color(0xFF090D12)),
                    center = Offset(center.x, center.y - 26.dp.toPx()),
                    radius = outerR * 1.1f
                ),
                radius = outerR - 10.dp.toPx(),
                center = center
            )
            drawCircle(
                color = NexGreen.copy(alpha = 0.24f),
                radius = outerR - 10.dp.toPx(),
                center = center,
                style = Stroke(width = 1.dp.toPx())
            )

            // Dashed pulsing inner ring
            drawCircle(
                color = NexGold.copy(alpha = 0.34f * pulse),
                radius = outerR - 18.dp.toPx(),
                center = center,
                style = Stroke(
                    width = 1.2.dp.toPx(),
                    pathEffect = PathEffect.dashPathEffect(floatArrayOf(12f, 9f), 0f)
                )
            )

            // Progress track arc
            val arcSize = Size((outerR - 0.5.dp.toPx()) * 2f, (outerR - 0.5.dp.toPx()) * 2f)
            val arcTopLeft = Offset(center.x - arcSize.width / 2f, center.y - arcSize.height / 2f)
            drawArc(
                color = Color.White.copy(alpha = 0.07f),
                startAngle = -90f,
                sweepAngle = 360f,
                useCenter = false,
                topLeft = arcTopLeft,
                size = arcSize,
                style = Stroke(width = 4.dp.toPx(), cap = StrokeCap.Round)
            )
            if (active && progress > 0f) {
                drawArc(
                    color = if (claimable) NexGold else NexGreen,
                    startAngle = -90f,
                    sweepAngle = 360f * progress.coerceIn(0f, 1f),
                    useCenter = false,
                    topLeft = arcTopLeft,
                    size = arcSize,
                    style = Stroke(width = 4.5.dp.toPx(), cap = StrokeCap.Round)
                )
            }

            // Orbiting energy particles when active
            if (active) {
                val r = outerR - 1.dp.toPx()
                val angles = listOf(orbitAngle, orbitAngle * 0.72f + 130f, orbitAngle * 0.58f + 245f)
                val colors = listOf(NexGreen, NexGold, NexGreen)
                val radii = listOf(4.dp.toPx(), 3.2.dp.toPx(), 2.8.dp.toPx())
                angles.forEachIndexed { idx, deg ->
                    val rad = deg * PI / 180.0
                    val px = center.x + (cos(rad) * r).toFloat()
                    val py = center.y + (sin(rad) * r).toFloat()
                    drawCircle(color = colors[idx].copy(alpha = 0.35f), radius = radii[idx] * 2.2f, center = Offset(px, py))
                    drawCircle(color = colors[idx], radius = radii[idx], center = Offset(px, py))
                }
            }
        }

        // Center content overlay
        Column(
            modifier = Modifier
                .size(220.dp)
                .clip(CircleShape)
                .padding(16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center
        ) {
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .background(NexGold.copy(alpha = 0.14f))
                    .border(1.dp, NexBorderGold, RoundedCornerShape(999.dp))
                    .padding(horizontal = 10.dp, vertical = 3.dp)
            ) {
                Text(
                    text = "${tier.emoji} ${tier.label.uppercase()}",
                    fontFamily = OrbitronFamily,
                    fontWeight = FontWeight.Bold,
                    fontSize = 9.5.sp,
                    letterSpacing = 0.8.sp,
                    color = NexGold,
                    maxLines = 1
                )
            }
            Spacer(Modifier.height(7.dp))
            Text(
                text = when {
                    claimable -> "READY TO CLAIM"
                    active -> "MINING ACTIVE"
                    else -> "CORE STANDBY"
                },
                fontFamily = OrbitronFamily,
                fontSize = 9.sp,
                letterSpacing = 1.sp,
                color = NexTextDim
            )
            Spacer(Modifier.height(3.dp))
            Text(
                text = if (active) "+${Formatters.fmtDec(liveHashes, 5)}" else Formatters.fmtDec(tonBalance, 5),
                fontFamily = OrbitronFamily,
                fontWeight = FontWeight.ExtraBold,
                fontSize = 21.sp,
                color = NexText,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
            Spacer(Modifier.height(3.dp))
            Text(
                text = "+${Formatters.fmtDec(hashesPerSession, 6)} H / ${sessionHours}h",
                fontFamily = JetBrainsMonoFamily,
                fontSize = 10.5.sp,
                color = NexGreen,
                maxLines = 1
            )
            Spacer(Modifier.height(9.dp))
            Box(
                modifier = Modifier
                    .width(146.dp)
                    .height(1.dp)
                    .background(Color.White.copy(alpha = 0.08f))
            )
            Spacer(Modifier.height(8.dp))
            Row(
                horizontalArrangement = Arrangement.spacedBy(18.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("Power", fontFamily = JetBrainsMonoFamily, fontSize = 9.5.sp, color = NexTextMuted)
                    Text(
                        text = Formatters.fmtInt(totalPower),
                        fontFamily = JetBrainsMonoFamily,
                        fontWeight = FontWeight.Bold,
                        fontSize = 11.5.sp,
                        color = NexGold
                    )
                }
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("Progress", fontFamily = JetBrainsMonoFamily, fontSize = 9.5.sp, color = NexTextMuted)
                    Text(
                        text = if (active) "${(progress * 100f).toInt()}%" else "Idle",
                        fontFamily = JetBrainsMonoFamily,
                        fontWeight = FontWeight.Bold,
                        fontSize = 11.5.sp,
                        color = if (claimable) NexGold else NexGreen
                    )
                }
            }
        }
    }
}
