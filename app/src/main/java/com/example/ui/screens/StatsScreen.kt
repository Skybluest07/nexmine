package com.example.ui.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.data.NexmineUiState
import com.example.data.StatsChartPoint
import com.example.domain.NexmineEconomy
import com.example.ui.components.ButtonStyle
import com.example.ui.components.CardAccent
import com.example.ui.components.NexButton
import com.example.ui.components.NexCard
import com.example.ui.components.NexCardTitle
import com.example.ui.components.NexStatBox
import com.example.ui.components.NexStatusPill
import com.example.ui.components.StatusKind
import com.example.ui.theme.JetBrainsMonoFamily
import com.example.ui.theme.NexBorder
import com.example.ui.theme.NexBorderGold
import com.example.ui.theme.NexBorderSubtle
import com.example.ui.theme.NexGold
import com.example.ui.theme.NexGreen
import com.example.ui.theme.NexRed
import com.example.ui.theme.NexText
import com.example.ui.theme.NexTextDim
import com.example.ui.theme.NexTextMuted
import com.example.ui.theme.OrbitronFamily
import com.example.ui.theme.RajdhaniFamily
import com.example.util.Formatters
import kotlin.math.max

private val RANGE_OPTIONS = listOf("7d" to "7D", "30d" to "30D", "90d" to "90D", "all" to "ALL")
private val CATEGORY_OPTIONS = listOf(
    "all" to "All",
    "mining" to "Mining",
    "purchases" to "Purchases",
    "rewards" to "Rewards",
    "tasks" to "Tasks",
    "swaps" to "Swaps",
    "withdrawals" to "Withdrawals"
)

@Composable
fun StatsScreen(
    state: NexmineUiState,
    onRangeChange: (String) -> Unit,
    onCategoryChange: (String) -> Unit,
    onPageChange: (Int) -> Unit,
    onGoHome: () -> Unit
) {
    val u = state.data.user
    val tier = NexmineEconomy.tierFromNova(u.nova)
    val basePower = maxOf(u.baseMiningPower, tier.power)
    val metrics = NexmineEconomy.calculateMiningMetrics(
        basePower = basePower,
        purchasedPower = u.purchasedMiningPower,
        bonusPower = u.bonusMiningPower
    )
    val active = state.data.activeMining
    val timing = if (active != null) {
        NexmineEconomy.computeSessionProgress(
            active.startedAtMs, active.claimReadyAtMs, active.estimatedHashes, state.nowMs
        )
    } else null

    val now = state.nowMs
    val dayMs = 86_400_000L
    val sessions = state.data.miningHistory
    val todayH = sessions.filter { now - it.claimedAtMs < dayMs }.sumOf { it.hashesEarned }
    val todayN = sessions.filter { now - it.claimedAtMs < dayMs }.sumOf { it.novaEarned }
    val weekH = sessions.filter { now - it.claimedAtMs < 7 * dayMs }.sumOf { it.hashesEarned }
    val weekN = sessions.filter { now - it.claimedAtMs < 7 * dayMs }.sumOf { it.novaEarned }
    val monthH = sessions.filter { now - it.claimedAtMs < 30 * dayMs }.sumOf { it.hashesEarned }
    val monthN = sessions.filter { now - it.claimedAtMs < 30 * dayMs }.sumOf { it.novaEarned }
    val avgRate = if (sessions.isNotEmpty()) sessions.map { it.hashesEarned }.average() else 0.0

    val totalNovaEarned = state.data.ledger
        .filter { it.asset == "NOVA" && it.amount > 0 }
        .sumOf { it.amount.toLong() }
    val totalTonEarned = state.data.ledger
        .filter { it.asset == "TON" && it.amount > 0 && it.txType != "withdraw_refund" }
        .sumOf { it.amount }

    val rangeCutoffMs = when (state.statsRange) {
        "7d" -> now - 7 * dayMs
        "30d" -> now - 30 * dayMs
        "90d" -> now - 90 * dayMs
        else -> 0L
    }
    val chartPoints = remember(sessions, state.statsRange) {
        sessions
            .filter { it.claimedAtMs >= rangeCutoffMs }
            .groupBy { Formatters.utcDayKey(it.claimedAtMs) }
            .toSortedMap()
            .map { (dateKey, recs) ->
                StatsChartPoint(
                    dateKey = dateKey,
                    hashes = recs.sumOf { it.hashesEarned },
                    sessions = recs.size
                )
            }
            .takeLast(21)
    }

    val filteredLedger = remember(state.data.ledger, state.statsCategory) {
        state.data.ledger.filter { Formatters.matchesCategory(it.txType, state.statsCategory) }
    }
    val pageSize = 15
    val totalPages = max(1, (filteredLedger.size + pageSize - 1) / pageSize)
    val safePage = state.statsPage.coerceIn(0, totalPages - 1)
    val pageItems = filteredLedger.drop(safePage * pageSize).take(pageSize)

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        // Privacy header
        NexCard(accent = CardAccent.GOLD) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.Top
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(
                            imageVector = Icons.Outlined.Lock,
                            contentDescription = null,
                            tint = NexGold,
                            modifier = Modifier.size(14.dp)
                        )
                        Spacer(Modifier.width(6.dp))
                        NexCardTitle("Private Mining Stats")
                    }
                    Spacer(Modifier.height(4.dp))
                    Text(
                        text = "Personal performance, verified earnings, and private account history. Only visible to you.",
                        fontFamily = RajdhaniFamily,
                        fontSize = 13.sp,
                        color = NexTextMuted
                    )
                }
                Spacer(Modifier.width(8.dp))
                NexStatusPill("Private", StatusKind.OK)
            }
        }

        // Personal Overview 2x3 KPI Grid
        NexCard {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                NexCardTitle("Personal Overview")
                NexStatusPill(
                    text = when {
                        timing?.claimable == true -> "Ready to Claim"
                        timing?.active == true -> "Active · ${Formatters.fmtCountdown(timing.remainingMs)}"
                        else -> "Idle"
                    },
                    kind = when {
                        timing?.claimable == true -> StatusKind.WARN
                        timing?.active == true -> StatusKind.OK
                        else -> StatusKind.PENDING
                    }
                )
            }
            Spacer(Modifier.height(10.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                KpiCell("Verified Power", Formatters.fmtInt(metrics.totalPower), NexGold, "Base ${Formatters.fmtInt(metrics.basePower)} · Shop ${Formatters.fmtInt(metrics.purchasedPower)}", Modifier.weight(1f))
                KpiCell("Daily Rate", "${Formatters.fmtDec(metrics.hashesPerDay, 5)} H", NexGreen, "+${Formatters.fmtDec(metrics.hashesPerSession, 5)} H / 24h", Modifier.weight(1f))
            }
            Spacer(Modifier.height(8.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                KpiCell("Available Wallet", "${Formatters.fmtDec(u.tonBalance, 4)} TON", NexText, "${Formatters.fmtDec(u.hashes, 4)} H · ${Formatters.fmtInt(u.nova)} NXP", Modifier.weight(1f))
                KpiCell("Total NXP Earned", Formatters.fmtInt(totalNovaEarned), NexGold, "Verified ledger total", Modifier.weight(1f))
            }
            Spacer(Modifier.height(8.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                KpiCell("Total TON Earned", Formatters.fmtDec(totalTonEarned, 5), NexGreen, "Excludes refunds", Modifier.weight(1f))
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(12.dp))
                        .background(Color.White.copy(alpha = 0.028f))
                        .border(1.dp, NexBorderSubtle, RoundedCornerShape(12.dp))
                        .clickable(onClick = onGoHome)
                        .padding(10.dp)
                ) {
                    Text("SESSION PROGRESS", fontFamily = OrbitronFamily, fontSize = 8.5.sp, color = NexTextMuted, maxLines = 1)
                    Spacer(Modifier.height(2.dp))
                    Text(
                        text = if (timing?.active == true) "${(timing.progress * 100f).toInt()}%" else "—",
                        fontFamily = JetBrainsMonoFamily,
                        fontWeight = FontWeight.Bold,
                        fontSize = 15.sp,
                        color = if (timing?.claimable == true) NexGold else NexGreen
                    )
                    Text("Open Core \u2192", fontFamily = OrbitronFamily, fontSize = 9.sp, color = NexGold)
                }
            }
        }

        // Mining Performance + Interactive Compose Canvas Bar Chart
        NexCard(accent = CardAccent.GREEN) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                NexCardTitle("Mining Performance", color = NexGreen)
                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(9.dp))
                        .background(Color.White.copy(alpha = 0.04f))
                        .border(1.dp, NexBorder, RoundedCornerShape(9.dp))
                        .padding(2.dp)
                ) {
                    RANGE_OPTIONS.forEach { (key, label) ->
                        val activeRange = state.statsRange == key
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(7.dp))
                                .background(if (activeRange) NexGold.copy(alpha = 0.2f) else Color.Transparent)
                                .clickable { onRangeChange(key) }
                                .padding(horizontal = 8.dp, vertical = 5.dp)
                        ) {
                            Text(
                                text = label,
                                fontFamily = JetBrainsMonoFamily,
                                fontWeight = FontWeight.Bold,
                                fontSize = 10.sp,
                                color = if (activeRange) NexGold else NexTextDim
                            )
                        }
                    }
                }
            }
            Spacer(Modifier.height(10.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                NexStatBox("Today", "${Formatters.fmtDec(todayH, 4)} H", NexGreen, "+${Formatters.fmtInt(todayN)} NXP", Modifier.weight(1f))
                NexStatBox("7 Days", "${Formatters.fmtDec(weekH, 4)} H", NexGold, "+${Formatters.fmtInt(weekN)} NXP", Modifier.weight(1f))
                NexStatBox("30 Days", "${Formatters.fmtDec(monthH, 4)} H", NexText, "+${Formatters.fmtInt(monthN)} NXP", Modifier.weight(1f))
            }
            Spacer(Modifier.height(8.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                NexStatBox("Completed", Formatters.fmtInt(sessions.size.toLong()), NexText, "Sessions", Modifier.weight(1f))
                NexStatBox("Avg Rate", "${Formatters.fmtDec(avgRate, 5)} H", NexGreen, "Per session", Modifier.weight(1f))
            }
            Spacer(Modifier.height(12.dp))
            MiningPerformanceChart(points = chartPoints)
        }

        // Personal History with Category Filter Chips & Pagination
        NexCard {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                NexCardTitle("Personal History")
                Text(
                    text = "${Formatters.fmtInt(filteredLedger.size.toLong())} records",
                    fontFamily = JetBrainsMonoFamily,
                    fontSize = 10.5.sp,
                    color = NexTextDim
                )
            }
            Spacer(Modifier.height(10.dp))
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp)
            ) {
                CATEGORY_OPTIONS.forEach { (key, label) ->
                    val selected = state.statsCategory == key
                    Box(
                        modifier = Modifier
                            .heightIn(min = 40.dp)
                            .clip(RoundedCornerShape(999.dp))
                            .background(if (selected) NexGold.copy(alpha = 0.16f) else Color.White.copy(alpha = 0.04f))
                            .border(1.dp, if (selected) NexBorderGold else NexBorderSubtle, RoundedCornerShape(999.dp))
                            .clickable { onCategoryChange(key) }
                            .padding(horizontal = 12.dp, vertical = 7.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = label,
                            fontFamily = RajdhaniFamily,
                            fontWeight = FontWeight.Bold,
                            fontSize = 12.5.sp,
                            color = if (selected) NexGold else NexTextMuted
                        )
                    }
                }
            }

            Spacer(Modifier.height(10.dp))
            if (pageItems.isEmpty()) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(Color.White.copy(alpha = 0.025f))
                        .padding(vertical = 22.dp, horizontal = 12.dp),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Text(
                        text = "No matching records found.",
                        fontFamily = RajdhaniFamily,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 14.sp,
                        color = NexTextMuted
                    )
                    Text(
                        text = "Claim a mining session, streak, or task to populate your ledger.",
                        fontFamily = RajdhaniFamily,
                        fontSize = 12.sp,
                        color = NexTextDim
                    )
                }
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
                    pageItems.forEach { item ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(12.dp))
                                .background(Color.White.copy(alpha = 0.025f))
                                .border(1.dp, NexBorderSubtle, RoundedCornerShape(12.dp))
                                .padding(horizontal = 11.dp, vertical = 9.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = Formatters.txLabel(item.txType),
                                    fontFamily = RajdhaniFamily,
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 14.sp,
                                    color = NexText,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                                Text(
                                    text = "${Formatters.fmtShortDate(item.createdAtMs)} · ${item.description}",
                                    fontFamily = JetBrainsMonoFamily,
                                    fontSize = 10.sp,
                                    color = NexTextDim,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                            Spacer(Modifier.width(8.dp))
                            Column(horizontalAlignment = Alignment.End) {
                                Text(
                                    text = Formatters.signedAssetAmount(item.amount, item.asset),
                                    fontFamily = JetBrainsMonoFamily,
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 11.5.sp,
                                    color = if (item.amount >= 0) NexGreen else NexRed
                                )
                                Text(
                                    text = "Bal: ${Formatters.fmtDec(item.balanceAfter, if (item.asset == "NOVA") 0 else 4)}",
                                    fontFamily = JetBrainsMonoFamily,
                                    fontSize = 9.5.sp,
                                    color = NexTextDim
                                )
                            }
                        }
                    }
                }
            }

            if (totalPages > 1) {
                Spacer(Modifier.height(10.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    NexButton("Prev", { onPageChange(safePage - 1) }, enabled = safePage > 0, compact = true)
                    Text(
                        text = "Page ${safePage + 1} / $totalPages",
                        fontFamily = JetBrainsMonoFamily,
                        fontSize = 11.sp,
                        color = NexTextMuted
                    )
                    NexButton("Next", { onPageChange(safePage + 1) }, enabled = safePage < totalPages - 1, compact = true)
                }
            }
        }
    }
}

@Composable
private fun KpiCell(
    label: String,
    value: String,
    valueColor: Color,
    sub: String,
    modifier: Modifier = Modifier
) {
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(12.dp))
            .background(Color.White.copy(alpha = 0.028f))
            .border(1.dp, NexBorderSubtle, RoundedCornerShape(12.dp))
            .padding(10.dp)
    ) {
        Text(
            text = label.uppercase(),
            fontFamily = OrbitronFamily,
            fontSize = 8.5.sp,
            color = NexTextMuted,
            maxLines = 1
        )
        Spacer(Modifier.height(2.dp))
        Text(
            text = value,
            fontFamily = JetBrainsMonoFamily,
            fontWeight = FontWeight.Bold,
            fontSize = 14.5.sp,
            color = valueColor,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
        Text(
            text = sub,
            fontFamily = RajdhaniFamily,
            fontSize = 11.sp,
            color = NexTextDim,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

@Composable
private fun MiningPerformanceChart(points: List<StatsChartPoint>) {
    if (points.isEmpty()) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(Color.White.copy(alpha = 0.025f))
                .border(1.dp, NexBorderSubtle, RoundedCornerShape(12.dp))
                .padding(vertical = 22.dp, horizontal = 14.dp),
            horizontalAlignment = Alignment.CenterHorizontally
        ) {
            Text(
                text = "NO MINING HISTORY IN THIS RANGE",
                fontFamily = OrbitronFamily,
                fontSize = 10.sp,
                color = NexTextMuted
            )
            Spacer(Modifier.height(4.dp))
            Text(
                text = "Complete and claim a mining session to populate your verified daily chart.",
                fontFamily = RajdhaniFamily,
                fontSize = 12.5.sp,
                color = NexTextDim
            )
        }
        return
    }

    var selectedIdx by remember(points) { mutableStateOf(points.lastIndex) }
    val activePoint = points.getOrNull(selectedIdx) ?: points.last()
    val maxVal = max(0.000001, points.maxOf { it.hashes })

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(Color.White.copy(alpha = 0.025f))
            .border(1.dp, NexBorderSubtle, RoundedCornerShape(12.dp))
            .padding(10.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Text(activePoint.dateKey, fontFamily = JetBrainsMonoFamily, fontSize = 11.sp, color = NexTextMuted)
            Text(
                text = "+${Formatters.fmtDec(activePoint.hashes, 6)} H · ${activePoint.sessions} sess",
                fontFamily = JetBrainsMonoFamily,
                fontWeight = FontWeight.Bold,
                fontSize = 11.sp,
                color = NexGreen
            )
        }
        Spacer(Modifier.height(8.dp))
        Canvas(
            modifier = Modifier
                .fillMaxWidth()
                .height(116.dp)
                .pointerInput(points) {
                    detectTapGestures { offset ->
                        val slot = size.width.toFloat() / max(1, points.size)
                        val idx = (offset.x / slot).toInt().coerceIn(0, points.lastIndex)
                        selectedIdx = idx
                    }
                }
        ) {
            val baseY = size.height - 6.dp.toPx()
            val usableH = baseY - 6.dp.toPx()
            drawLine(
                color = Color.White.copy(alpha = 0.14f),
                start = Offset(0f, baseY),
                end = Offset(size.width, baseY),
                strokeWidth = 1.dp.toPx()
            )
            drawLine(
                color = Color.White.copy(alpha = 0.06f),
                start = Offset(0f, baseY - usableH / 2f),
                end = Offset(size.width, baseY - usableH / 2f),
                strokeWidth = 1.dp.toPx(),
                pathEffect = PathEffect.dashPathEffect(floatArrayOf(8f, 8f), 0f)
            )
            val slotW = size.width / max(1, points.size)
            val barW = (slotW * 0.62f).coerceIn(6.dp.toPx(), 24.dp.toPx())
            points.forEachIndexed { idx, pt ->
                val ratio = (pt.hashes / maxVal).toFloat().coerceIn(0f, 1f)
                val barH = if (pt.hashes > 0) (ratio * usableH).coerceAtLeast(4.dp.toPx()) else 2.dp.toPx()
                val x = idx * slotW + (slotW - barW) / 2f
                val y = baseY - barH
                drawRoundRect(
                    color = if (idx == selectedIdx) NexGold else NexGreen.copy(alpha = 0.82f),
                    topLeft = Offset(x, y),
                    size = Size(barW, barH),
                    cornerRadius = CornerRadius(4.dp.toPx(), 4.dp.toPx())
                )
            }
        }
    }
}
