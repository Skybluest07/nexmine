package com.example.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.OpenInNew
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.data.HistorySubTab
import com.example.data.NexmineUiState
import com.example.data.TasksSubTab
import com.example.domain.NexmineEconomy
import com.example.ui.components.ButtonStyle
import com.example.ui.components.CardAccent
import com.example.ui.components.NexButton
import com.example.ui.components.NexCard
import com.example.ui.components.NexCardTitle
import com.example.ui.components.NexProgressBar
import com.example.ui.components.NexStatusPill
import com.example.ui.components.StatusKind
import com.example.ui.components.statusKindFor
import com.example.ui.theme.JetBrainsMonoFamily
import com.example.ui.theme.NexBorder
import com.example.ui.theme.NexBorderGold
import com.example.ui.theme.NexBorderGreen
import com.example.ui.theme.NexBorderSubtle
import com.example.ui.theme.NexCard
import com.example.ui.theme.NexGold
import com.example.ui.theme.NexGreen
import com.example.ui.theme.NexRed
import com.example.ui.theme.NexText
import com.example.ui.theme.NexTextDim
import com.example.ui.theme.NexTextMuted
import com.example.ui.theme.OrbitronFamily
import com.example.ui.theme.RajdhaniFamily
import com.example.util.Formatters

@Composable
fun TasksScreen(
    state: NexmineUiState,
    onSelectSub: (TasksSubTab) -> Unit,
    onSelectHistSub: (HistorySubTab) -> Unit,
    onSpinSlots: () -> Unit,
    onRollDice: () -> Unit,
    onClaimTask: (NexmineEconomy.TaskDefinition) -> Unit,
    onClaimMilestone: (NexmineEconomy.ReferralMilestone) -> Unit,
    onOpenSettings: () -> Unit
) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        // 4 sub-tabs
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(NexCard)
                .border(1.dp, NexBorder, RoundedCornerShape(12.dp))
                .padding(4.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            listOf(
                TasksSubTab.GAMES to "Games",
                TasksSubTab.TASKS to "Tasks",
                TasksSubTab.MILESTONES to "Goals",
                TasksSubTab.HISTORY to "History"
            ).forEach { (sub, label) ->
                val active = state.tasksSub == sub
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .heightIn(min = 42.dp)
                        .clip(RoundedCornerShape(9.dp))
                        .background(
                            if (active) Brush.linearGradient(listOf(NexGold.copy(0.22f), NexGreen.copy(0.14f)))
                            else Brush.linearGradient(listOf(Color.Transparent, Color.Transparent))
                        )
                        .then(if (active) Modifier.border(1.dp, NexBorderGold, RoundedCornerShape(9.dp)) else Modifier)
                        .clickable { onSelectSub(sub) },
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = label.uppercase(),
                        fontFamily = OrbitronFamily,
                        fontWeight = FontWeight.Bold,
                        fontSize = 9.5.sp,
                        letterSpacing = 0.5.sp,
                        color = if (active) NexGold else NexTextMuted
                    )
                }
            }
        }

        when (state.tasksSub) {
            TasksSubTab.GAMES -> GamesSubSection(state, onSpinSlots, onRollDice)
            TasksSubTab.TASKS -> TasksSubSection(state, onClaimTask)
            TasksSubTab.MILESTONES -> MilestonesSubSection(state, onClaimMilestone)
            TasksSubTab.HISTORY -> HistorySubSection(state, onSelectHistSub, onOpenSettings)
        }
    }
}

@Composable
private fun GamesSubSection(
    state: NexmineUiState,
    onSpinSlots: () -> Unit,
    onRollDice: () -> Unit
) {
    val slotCooldownMs = (state.data.slotNextAvailableAtMs - state.nowMs).coerceAtLeast(0L)
    val todayKey = Formatters.utcDayKey(state.nowMs)
    val diceRolledToday = state.data.diceLastRolledDay == todayKey

    val inf = rememberInfiniteTransition(label = "diceRot")
    val spinAngle by inf.animateFloat(
        initialValue = 0f,
        targetValue = 360f,
        animationSpec = infiniteRepeatable(tween(450, easing = LinearEasing), RepeatMode.Restart),
        label = "roll"
    )

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        // NEX Fruit Slots
        NexCard(accent = CardAccent.GOLD) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Column {
                    NexCardTitle("NEX Fruit Slots")
                    Text("Spin · Win NXP · Cooldown 25s–2h", fontFamily = RajdhaniFamily, fontSize = 12.sp, color = NexTextDim)
                }
                Text(
                    text = if (slotCooldownMs > 0L) "Next: ${Formatters.fmtCountdown(slotCooldownMs)}" else "READY",
                    fontFamily = JetBrainsMonoFamily,
                    fontSize = 10.5.sp,
                    color = if (slotCooldownMs > 0L) NexTextDim else NexGreen
                )
            }
            Spacer(Modifier.height(12.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                state.displayReels.forEach { sym ->
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .height(78.dp)
                            .clip(RoundedCornerShape(14.dp))
                            .background(Brush.verticalGradient(listOf(Color(0xFF070A0F), Color(0xFF131C24), Color(0xFF070A0F))))
                            .border(1.5.dp, NexBorderGold, RoundedCornerShape(14.dp)),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(text = NexmineEconomy.slotEmoji(sym), fontSize = 34.sp)
                    }
                }
            }
            if (state.lastSlotWin != null) {
                Spacer(Modifier.height(10.dp))
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(NexGold.copy(alpha = 0.1f))
                        .border(1.dp, NexBorderGold, RoundedCornerShape(10.dp))
                        .padding(vertical = 8.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = if (state.lastSlotWin > 0) "You won +${state.lastSlotWin} NXP!" else "No match this round.",
                        fontFamily = RajdhaniFamily,
                        fontWeight = FontWeight.Bold,
                        fontSize = 14.sp,
                        color = if (state.lastSlotWin > 0) NexGreen else NexTextMuted
                    )
                }
            }
            Spacer(Modifier.height(10.dp))
            NexButton(
                text = when {
                    state.spinningSlots -> "Spinning..."
                    slotCooldownMs > 0L -> "Cooldown ${Formatters.fmtCountdown(slotCooldownMs)}"
                    else -> "Spin Slots"
                },
                style = ButtonStyle.GOLD,
                enabled = !state.spinningSlots && slotCooldownMs == 0L,
                onClick = onSpinSlots,
                testTag = "slots_spin_btn",
                modifier = Modifier.fillMaxWidth()
            )
            Spacer(Modifier.height(10.dp))
            val entries = NexmineEconomy.SLOT_META.values.toList()
            Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                entries.chunked(2).forEach { pair ->
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        pair.forEach { meta ->
                            Row(
                                modifier = Modifier
                                    .weight(1f)
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(Color.White.copy(alpha = 0.03f))
                                    .border(1.dp, NexBorderSubtle, RoundedCornerShape(8.dp))
                                    .padding(horizontal = 8.dp, vertical = 5.dp),
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Text("${meta.emoji}${meta.emoji}${meta.emoji}", fontSize = 11.sp)
                                Text("+${meta.triple} NXP", fontFamily = JetBrainsMonoFamily, fontSize = 10.5.sp, color = NexGold)
                            }
                        }
                    }
                }
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(8.dp))
                        .background(Color.White.copy(alpha = 0.03f))
                        .border(1.dp, NexBorderSubtle, RoundedCornerShape(8.dp))
                        .padding(horizontal = 8.dp, vertical = 5.dp),
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text("Any 2 Matching", fontFamily = JetBrainsMonoFamily, fontSize = 10.5.sp, color = NexTextMuted)
                    Text("+${NexmineEconomy.TWO_MATCH_REWARD} NXP", fontFamily = JetBrainsMonoFamily, fontSize = 10.5.sp, color = NexGreen)
                }
            }
        }

        // Daily Roll Dice
        NexCard(accent = CardAccent.GREEN) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Column {
                    NexCardTitle("Daily Roll Dice", color = NexGreen)
                    Text("Roll once every UTC day · Win NXP", fontFamily = RajdhaniFamily, fontSize = 12.sp, color = NexTextDim)
                }
                Text(
                    text = if (diceRolledToday) "CLAIMED TODAY" else "1 ROLL / DAY",
                    fontFamily = JetBrainsMonoFamily,
                    fontSize = 10.sp,
                    color = NexTextDim
                )
            }
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(vertical = 16.dp),
                contentAlignment = Alignment.Center
            ) {
                DiceFace(
                    value = state.displayDiceValue,
                    size = 84.dp,
                    modifier = if (state.rollingDice) Modifier.rotate(spinAngle) else Modifier
                )
            }
            if (diceRolledToday || state.lastDiceWin != null) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(NexGreen.copy(alpha = 0.1f))
                        .border(1.dp, NexBorderGreen, RoundedCornerShape(10.dp))
                        .padding(vertical = 8.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = "Today's Roll: ${state.data.diceTodayValue} · Reward: +${state.lastDiceWin ?: state.data.diceTodayReward} NXP",
                        fontFamily = RajdhaniFamily,
                        fontWeight = FontWeight.Bold,
                        fontSize = 14.sp,
                        color = NexGold
                    )
                }
                Spacer(Modifier.height(10.dp))
            }
            NexButton(
                text = when {
                    state.rollingDice -> "Rolling..."
                    diceRolledToday -> "Come Back Tomorrow"
                    else -> "Roll Daily Die"
                },
                style = ButtonStyle.GREEN,
                enabled = !state.rollingDice && !diceRolledToday,
                onClick = onRollDice,
                testTag = "dice_roll_btn",
                modifier = Modifier.fillMaxWidth()
            )
            Spacer(Modifier.height(10.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                (1..6).forEach { v ->
                    val highlighted = diceRolledToday && state.data.diceTodayValue == v
                    Column(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(10.dp))
                            .background(if (highlighted) NexGreen.copy(alpha = 0.14f) else Color.White.copy(alpha = 0.03f))
                            .border(1.dp, if (highlighted) NexGreen else NexBorderSubtle, RoundedCornerShape(10.dp))
                            .padding(vertical = 6.dp),
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        DiceFace(value = v, size = 24.dp)
                        Spacer(Modifier.height(3.dp))
                        Text(
                            text = "+${NexmineEconomy.diceReward(v)}",
                            fontFamily = JetBrainsMonoFamily,
                            fontWeight = FontWeight.Bold,
                            fontSize = 9.5.sp,
                            color = if (highlighted) NexGreen else NexGold
                        )
                    }
                }
            }
        }
    }
}

@Composable
fun DiceFace(value: Int, size: Dp, modifier: Modifier = Modifier) {
    Canvas(modifier = modifier.size(size)) {
        val corner = CornerRadius(this.size.width * 0.18f, this.size.width * 0.18f)
        drawRoundRect(
            brush = Brush.linearGradient(listOf(Color(0xFF1D2835), Color(0xFF0E141C))),
            cornerRadius = corner
        )
        drawRoundRect(
            color = NexGold.copy(alpha = 0.65f),
            cornerRadius = corner,
            style = androidx.compose.ui.graphics.drawscope.Stroke(width = (this.size.width * 0.045f).coerceAtLeast(1.5f))
        )
        val w = this.size.width
        val r = w * 0.09f
        val pips = when (value.coerceIn(1, 6)) {
            1 -> listOf(Offset(0.5f, 0.5f))
            2 -> listOf(Offset(0.28f, 0.28f), Offset(0.72f, 0.72f))
            3 -> listOf(Offset(0.28f, 0.28f), Offset(0.5f, 0.5f), Offset(0.72f, 0.72f))
            4 -> listOf(Offset(0.28f, 0.28f), Offset(0.72f, 0.28f), Offset(0.28f, 0.72f), Offset(0.72f, 0.72f))
            5 -> listOf(Offset(0.28f, 0.28f), Offset(0.72f, 0.28f), Offset(0.5f, 0.5f), Offset(0.28f, 0.72f), Offset(0.72f, 0.72f))
            else -> listOf(Offset(0.28f, 0.25f), Offset(0.72f, 0.25f), Offset(0.28f, 0.5f), Offset(0.72f, 0.5f), Offset(0.28f, 0.75f), Offset(0.72f, 0.75f))
        }
        pips.forEach { p ->
            drawCircle(color = NexGold, radius = r, center = Offset(p.x * w, p.y * w))
        }
    }
}

@Composable
private fun TasksSubSection(
    state: NexmineUiState,
    onClaimTask: (NexmineEconomy.TaskDefinition) -> Unit
) {
    val context = LocalContext.current
    val done = state.data.completedTasks
    val list = NexmineEconomy.TASKS_LIST
    val doneCount = list.count { it.id in done }
    val remaining = list.filter { it.id !in done }.sumOf { it.reward }

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        NexCard(padding = 12.dp) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text("Completed: $doneCount/${list.size}", fontFamily = RajdhaniFamily, fontWeight = FontWeight.Bold, fontSize = 13.sp, color = NexGreen)
                Text(
                    text = if (remaining > 0L) "${Formatters.fmtInt(remaining)} NXP left" else "All Complete!",
                    fontFamily = JetBrainsMonoFamily,
                    fontSize = 11.sp,
                    color = NexGold
                )
            }
            Spacer(Modifier.height(6.dp))
            NexProgressBar(progress = doneCount.toFloat() / list.size.toFloat())
        }

        list.forEach { task ->
            val isDone = task.id in done
            NexCard(padding = 12.dp) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text(task.label, fontFamily = RajdhaniFamily, fontWeight = FontWeight.Bold, fontSize = 15.sp, color = NexText, modifier = Modifier.weight(1f, fill = false), maxLines = 1, overflow = TextOverflow.Ellipsis)
                            NexStatusPill(if (isDone) "Completed" else "Ready", if (isDone) StatusKind.OK else StatusKind.INFO)
                        }
                        Spacer(Modifier.height(2.dp))
                        Text(task.description, fontFamily = RajdhaniFamily, fontSize = 12.5.sp, color = NexTextMuted)
                        Spacer(Modifier.height(4.dp))
                        Text("+${Formatters.fmtInt(task.reward)} NXP", fontFamily = JetBrainsMonoFamily, fontWeight = FontWeight.Bold, fontSize = 11.5.sp, color = NexGold)
                    }
                    Spacer(Modifier.width(8.dp))
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp), horizontalAlignment = Alignment.End) {
                        if (!isDone) {
                            NexButton(
                                text = task.action,
                                style = ButtonStyle.GREEN,
                                compact = true,
                                onClick = {
                                    runCatching {
                                        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(task.url)))
                                    }
                                    onClaimTask(task)
                                },
                                testTag = "task_${task.id}",
                                leading = {
                                    Icon(Icons.Outlined.OpenInNew, null, tint = Color(0xFF04180D), modifier = Modifier.size(13.dp))
                                }
                            )
                        } else {
                            NexButton("Done \u2713", {}, ButtonStyle.SURFACE, enabled = false, compact = true)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun MilestonesSubSection(
    state: NexmineUiState,
    onClaimMilestone: (NexmineEconomy.ReferralMilestone) -> Unit
) {
    val qualified = state.qualifiedFriends
    val claimed = state.data.milestonesClaimed
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        NexmineEconomy.REFERRAL_MILESTONES.forEach { ms ->
            val isClaimed = ms.count in claimed
            val unlocked = qualified >= ms.count
            NexCard(accent = if (unlocked && !isClaimed) CardAccent.GOLD else CardAccent.NONE) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Column {
                        Text(
                            text = "${ms.count} Active Friend${if (ms.count == 1) "" else "s"}",
                            fontFamily = OrbitronFamily,
                            fontWeight = FontWeight.Bold,
                            fontSize = 12.sp,
                            color = NexText
                        )
                        Text(
                            text = "Reward: +${Formatters.fmtInt(ms.reward)} NXP",
                            fontFamily = JetBrainsMonoFamily,
                            fontSize = 11.5.sp,
                            color = NexGold
                        )
                    }
                    when {
                        isClaimed -> NexButton("Claimed \u2713", {}, ButtonStyle.SURFACE, enabled = false, compact = true)
                        unlocked -> NexButton("Claim", { onClaimMilestone(ms) }, ButtonStyle.GOLD, compact = true, testTag = "ms_${ms.count}")
                        else -> NexButton(
                            text = "$qualified/${ms.count}",
                            onClick = {},
                            enabled = false,
                            compact = true,
                            leading = { Icon(Icons.Outlined.Lock, null, tint = NexTextMuted, modifier = Modifier.size(12.dp)) }
                        )
                    }
                }
                Spacer(Modifier.height(8.dp))
                NexProgressBar(progress = (qualified.toFloat() / ms.count.toFloat()).coerceIn(0f, 1f))
            }
        }
    }
}

@Composable
private fun HistorySubSection(
    state: NexmineUiState,
    onSelectHistSub: (HistorySubTab) -> Unit,
    onOpenSettings: () -> Unit
) {
    val u = state.data.user
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        NexCard {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(
                        modifier = Modifier
                            .size(38.dp)
                            .clip(CircleShape)
                            .background(NexCard)
                            .border(1.5.dp, NexBorderGreen, CircleShape),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(u.displayName.take(1).uppercase(), fontFamily = OrbitronFamily, fontWeight = FontWeight.Bold, color = NexGold)
                    }
                    Spacer(Modifier.width(10.dp))
                    Column {
                        Text(u.displayName, fontFamily = RajdhaniFamily, fontWeight = FontWeight.Bold, fontSize = 15.sp, color = NexText)
                        Text("ID #${u.accountId} · @${u.username}", fontFamily = JetBrainsMonoFamily, fontSize = 10.5.sp, color = NexTextDim)
                    }
                }
                NexButton(
                    text = "Settings",
                    style = ButtonStyle.OUTLINE_GOLD,
                    compact = true,
                    onClick = onOpenSettings,
                    leading = { Icon(Icons.Outlined.Settings, null, tint = NexGold, modifier = Modifier.size(13.dp)) }
                )
            }
        }

        // 5-tab History switcher
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(12.dp))
                .background(NexCard)
                .border(1.dp, NexBorder, RoundedCornerShape(12.dp))
                .padding(4.dp),
            horizontalArrangement = Arrangement.spacedBy(3.dp)
        ) {
            listOf(
                HistorySubTab.LEDGER to "Ledger",
                HistorySubTab.MINING to "Mining",
                HistorySubTab.GAMES to "Games",
                HistorySubTab.WITHDRAWALS to "Payouts",
                HistorySubTab.PURCHASES to "Orders"
            ).forEach { (h, label) ->
                val active = state.histSub == h
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .heightIn(min = 38.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .background(if (active) NexGold.copy(alpha = 0.2f) else Color.Transparent)
                        .clickable { onSelectHistSub(h) },
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = label.uppercase(),
                        fontFamily = OrbitronFamily,
                        fontWeight = FontWeight.Bold,
                        fontSize = 8.sp,
                        color = if (active) NexGold else NexTextMuted,
                        maxLines = 1
                    )
                }
            }
        }

        when (state.histSub) {
            HistorySubTab.LEDGER -> {
                if (state.data.ledger.isEmpty()) EmptyHistoryCard("No ledger entries yet.")
                else state.data.ledger.forEach { l ->
                    HistoryRow(
                        title = l.description.ifBlank { Formatters.txLabel(l.txType) },
                        sub = Formatters.fmtShortDate(l.createdAtMs),
                        trailing = Formatters.signedAssetAmount(l.amount, l.asset),
                        trailingColor = if (l.amount >= 0) NexGreen else NexRed
                    )
                }
            }
            HistorySubTab.MINING -> {
                if (state.data.miningHistory.isEmpty()) EmptyHistoryCard("No completed mining sessions yet.")
                else state.data.miningHistory.forEach { s ->
                    HistoryRow(
                        title = "Claimed Session (${s.sessionHours}h)",
                        sub = "${Formatters.fmtShortDate(s.claimedAtMs)} · ${Formatters.fmtInt(s.powerSnapshot)} PWR",
                        trailing = "+${Formatters.fmtDec(s.hashesEarned, 5)} H",
                        trailingColor = NexGreen
                    )
                }
            }
            HistorySubTab.GAMES -> {
                if (state.data.gamesHistory.isEmpty()) EmptyHistoryCard("No game rounds played yet.")
                else state.data.gamesHistory.forEach { g ->
                    HistoryRow(
                        title = if (g.game == "dice") "\uD83C\uDFB2 Daily Dice (${g.result})" else "\uD83C\uDFB0 Slots (${g.result})",
                        sub = Formatters.fmtShortDate(g.playedAtMs),
                        trailing = if (g.reward > 0) "+${Formatters.fmtInt(g.reward)} NXP" else "0 NXP",
                        trailingColor = if (g.reward > 0) NexGold else NexTextDim
                    )
                }
            }
            HistorySubTab.WITHDRAWALS -> {
                if (state.data.withdrawals.isEmpty()) EmptyHistoryCard("No withdrawal requests yet.")
                else state.data.withdrawals.forEach { w ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(Color.White.copy(alpha = 0.025f))
                            .border(1.dp, NexBorderSubtle, RoundedCornerShape(12.dp))
                            .padding(11.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column {
                            Text("${Formatters.fmtDec(w.amountTon, 4)} TON", fontFamily = JetBrainsMonoFamily, fontWeight = FontWeight.Bold, fontSize = 13.sp, color = NexText)
                            Text("${w.walletAddress.take(12)}... · ${Formatters.fmtShortDate(w.requestedAtMs)}", fontFamily = JetBrainsMonoFamily, fontSize = 10.sp, color = NexTextDim)
                        }
                        NexStatusPill(w.status, statusKindFor(w.status))
                    }
                }
            }
            HistorySubTab.PURCHASES -> {
                if (state.data.orders.isEmpty()) EmptyHistoryCard("No shop orders yet.")
                else state.data.orders.forEach { o ->
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(Color.White.copy(alpha = 0.025f))
                            .border(1.dp, NexBorderSubtle, RoundedCornerShape(12.dp))
                            .padding(11.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(o.tierLabel, fontFamily = RajdhaniFamily, fontWeight = FontWeight.Bold, fontSize = 14.sp, color = NexText)
                            Text("${o.expectedAmountTon} TON · ${o.paymentReference}", fontFamily = JetBrainsMonoFamily, fontSize = 10.sp, color = NexTextDim)
                        }
                        NexStatusPill(Formatters.orderStatusLabel(o.paymentStatus), statusKindFor(o.paymentStatus))
                    }
                }
            }
        }
    }
}

@Composable
private fun HistoryRow(title: String, sub: String, trailing: String, trailingColor: Color) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(Color.White.copy(alpha = 0.025f))
            .border(1.dp, NexBorderSubtle, RoundedCornerShape(12.dp))
            .padding(11.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(title, fontFamily = RajdhaniFamily, fontWeight = FontWeight.Bold, fontSize = 13.5.sp, color = NexText, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(sub, fontFamily = JetBrainsMonoFamily, fontSize = 10.sp, color = NexTextDim)
        }
        Spacer(Modifier.width(8.dp))
        Text(trailing, fontFamily = JetBrainsMonoFamily, fontWeight = FontWeight.Bold, fontSize = 12.sp, color = trailingColor)
    }
}

@Composable
private fun EmptyHistoryCard(message: String) {
    NexCard {
        Text(
            text = message,
            fontFamily = RajdhaniFamily,
            fontSize = 14.sp,
            color = NexTextMuted,
            modifier = Modifier.padding(vertical = 8.dp).align(Alignment.CenterHorizontally)
        )
    }
}
