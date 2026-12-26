package com.example.ui.screens

import androidx.compose.animation.core.animateFloatAsState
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import com.example.domain.NexmineEconomy
import com.example.ui.components.ButtonStyle
import com.example.ui.components.CardAccent
import com.example.ui.components.NexButton
import com.example.ui.components.NexCard
import com.example.ui.components.NexCardTitle
import com.example.ui.components.NexProgressBar
import com.example.ui.theme.JetBrainsMonoFamily
import com.example.ui.theme.NexBlue
import com.example.ui.theme.NexBlueSoft
import com.example.ui.theme.NexBorder
import com.example.ui.theme.NexBorderGold
import com.example.ui.theme.NexBorderGreen
import com.example.ui.theme.NexCard
import com.example.ui.theme.NexCard2
import com.example.ui.theme.NexGold
import com.example.ui.theme.NexGreen
import com.example.ui.theme.NexRed
import com.example.ui.theme.NexRedText
import com.example.ui.theme.NexText
import com.example.ui.theme.NexTextDim
import com.example.ui.theme.NexTextMuted
import com.example.ui.theme.OrbitronFamily
import com.example.ui.theme.RajdhaniFamily
import com.example.util.Formatters
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

private val CONFETTI_COLORS = listOf(NexGold, NexGreen, NexBlue, Color(0xFFF97316), Color(0xFFA855F7), Color.White)

@Composable
fun GiftPopupDialog(
    welcomeTon: Double,
    alreadyClaimed: Boolean,
    onClaim: () -> Unit,
    onDismiss: () -> Unit
) {
    var opened by remember { mutableStateOf(alreadyClaimed) }
    var confettiTarget by remember { mutableStateOf(0f) }
    val confettiProgress by animateFloatAsState(confettiTarget, tween(900), label = "confetti")
    LaunchedEffect(opened) { if (opened) confettiTarget = 1f }

    Dialog(onDismissRequest = onDismiss) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(22.dp))
                .background(NexCard2)
                .border(1.5.dp, NexBorderGold, RoundedCornerShape(22.dp))
                .padding(20.dp)
        ) {
            IconButton(
                onClick = onDismiss,
                modifier = Modifier.align(Alignment.TopEnd)
            ) {
                Icon(Icons.Outlined.Close, "Close", tint = NexTextMuted, modifier = Modifier.size(18.dp))
            }
            Column(
                modifier = Modifier.fillMaxWidth(),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                if (!opened) {
                    Text(
                        text = "WELCOME GIFT",
                        fontFamily = OrbitronFamily,
                        fontWeight = FontWeight.ExtraBold,
                        fontSize = 10.sp,
                        color = NexGold
                    )
                    Spacer(Modifier.height(10.dp))
                    Text("\uD83C\uDF81", fontSize = 68.sp)
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = "Welcome to NEXMINE",
                        fontFamily = OrbitronFamily,
                        fontWeight = FontWeight.Bold,
                        fontSize = 17.sp,
                        color = NexGold
                    )
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = "Tap to open your starter gift box and reveal your ${Formatters.fmtDec(welcomeTon, 2)} TON welcome bonus.",
                        fontFamily = RajdhaniFamily,
                        fontSize = 14.5.sp,
                        color = NexTextMuted,
                        textAlign = TextAlign.Center
                    )
                    Spacer(Modifier.height(16.dp))
                    NexButton(
                        text = "Open Welcome Gift",
                        style = ButtonStyle.GOLD,
                        onClick = {
                            onClaim()
                            opened = true
                        },
                        testTag = "gift_open_btn",
                        modifier = Modifier.fillMaxWidth()
                    )
                } else {
                    Box(contentAlignment = Alignment.Center, modifier = Modifier.height(110.dp).fillMaxWidth()) {
                        Canvas(modifier = Modifier.size(180.dp)) {
                            val center = Offset(size.width / 2f, size.height / 2f)
                            for (i in 0 until 24) {
                                val angle = (2 * PI * i) / 24.0
                                val dist = (32.dp.toPx() + ((i * 23) % 52).dp.toPx()) * confettiProgress
                                val px = center.x + (cos(angle) * dist).toFloat()
                                val py = center.y + (sin(angle) * dist).toFloat()
                                drawCircle(
                                    color = CONFETTI_COLORS[i % CONFETTI_COLORS.size].copy(alpha = (1f - confettiProgress * 0.7f)),
                                    radius = 4.dp.toPx(),
                                    center = Offset(px, py)
                                )
                            }
                        }
                        Text("\uD83C\uDF89", fontSize = 58.sp)
                    }
                    Text(
                        text = "Congratulations!",
                        fontFamily = OrbitronFamily,
                        fontWeight = FontWeight.Bold,
                        fontSize = 18.sp,
                        color = NexGreen
                    )
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = "+${Formatters.fmtDec(welcomeTon, 2)} TON",
                        fontFamily = JetBrainsMonoFamily,
                        fontWeight = FontWeight.Bold,
                        fontSize = 26.sp,
                        color = NexGold
                    )
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = "Start your daily mining sessions and invite friends to grow your earnings.",
                        fontFamily = RajdhaniFamily,
                        fontSize = 14.sp,
                        color = NexTextMuted,
                        textAlign = TextAlign.Center
                    )
                    Spacer(Modifier.height(16.dp))
                    NexButton("Start Mining", onDismiss, ButtonStyle.GREEN, testTag = "gift_done_btn", modifier = Modifier.fillMaxWidth())
                }
            }
        }
    }
}

@Composable
fun StreakPopupDialog(
    claimedDays: Set<Int>,
    monthKey: String,
    todayDay: Int,
    onClaim: (Int) -> Pair<Long, Double>?,
    onDismiss: () -> Unit
) {
    var justClaimed by remember { mutableStateOf<Pair<Long, Double>?>(null) }
    val effectiveClaimed = if (justClaimed != null) claimedDays + todayDay else claimedDays
    val canClaim = todayDay !in effectiveClaimed
    val todayItem = NexmineEconomy.STREAK_SCHEDULE.firstOrNull { it.day == todayDay }

    Dialog(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(22.dp))
                .background(NexCard2)
                .border(1.5.dp, NexBorderGold, RoundedCornerShape(22.dp))
                .padding(16.dp)
                .verticalScroll(rememberScrollState())
        ) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Column {
                    NexCardTitle("Daily Check-In Streak")
                    Text("Month: $monthKey · Day $todayDay", fontFamily = JetBrainsMonoFamily, fontSize = 10.5.sp, color = NexTextMuted)
                }
                IconButton(onClick = onDismiss) {
                    Icon(Icons.Outlined.Close, "Close", tint = NexTextMuted, modifier = Modifier.size(18.dp))
                }
            }
            Spacer(Modifier.height(6.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text("Claimed: ${effectiveClaimed.size}/30", fontFamily = JetBrainsMonoFamily, fontSize = 11.sp, color = NexGreen)
                val nextTon = NexmineEconomy.STREAK_SCHEDULE.firstOrNull { it.ton > 0 && it.day >= todayDay && it.day !in effectiveClaimed }
                Text(
                    text = if (nextTon != null) "Next TON: D${nextTon.day} (+${nextTon.ton})" else "${(effectiveClaimed.size * 100) / 30}% Complete",
                    fontFamily = JetBrainsMonoFamily,
                    fontSize = 10.5.sp,
                    color = NexBlueSoft
                )
            }
            Spacer(Modifier.height(6.dp))
            NexProgressBar(progress = effectiveClaimed.size / 30f, height = 6.dp)
            Spacer(Modifier.height(10.dp))

            // 30-day calendar grid (5 columns x 6 rows)
            Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                NexmineEconomy.STREAK_SCHEDULE.chunked(5).forEach { row ->
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                        row.forEach { item ->
                            val isClaimed = item.day in effectiveClaimed
                            val isToday = !isClaimed && item.day == todayDay
                            val isTon = item.ton > 0.0
                            val bg = when {
                                isClaimed -> NexGreen.copy(alpha = 0.14f)
                                isToday -> NexGold.copy(alpha = 0.2f)
                                else -> Color.White.copy(alpha = 0.03f)
                            }
                            val border = when {
                                isClaimed -> NexBorderGreen
                                isToday -> NexGold
                                isTon -> NexBlue.copy(alpha = 0.35f)
                                else -> Color.White.copy(alpha = 0.08f)
                            }
                            val label = when {
                                isClaimed -> "\u2713"
                                isTon -> "${item.ton}T"
                                item.nova >= 1000 -> "${item.nova / 1000}K"
                                else -> "${item.nova}"
                            }
                            Column(
                                modifier = Modifier
                                    .weight(1f)
                                    .clip(RoundedCornerShape(9.dp))
                                    .background(bg)
                                    .border(1.dp, border, RoundedCornerShape(9.dp))
                                    .clickable(enabled = isToday) {
                                        onClaim(todayDay)?.let { justClaimed = it }
                                    }
                                    .padding(vertical = 6.dp),
                                horizontalAlignment = Alignment.CenterHorizontally
                            ) {
                                Text("D${item.day}", fontFamily = JetBrainsMonoFamily, fontWeight = FontWeight.Bold, fontSize = 9.sp, color = if (isToday) NexGold else if (isClaimed) NexGreen else NexText)
                                Text(label, fontFamily = JetBrainsMonoFamily, fontSize = 8.5.sp, color = if (isClaimed) NexGreen else if (isTon) NexBlueSoft else NexGold)
                            }
                        }
                    }
                }
            }

            justClaimed?.let { (novaWon, tonWon) ->
                Spacer(Modifier.height(10.dp))
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(NexGreen.copy(alpha = 0.12f))
                        .border(1.dp, NexBorderGreen, RoundedCornerShape(10.dp))
                        .padding(vertical = 8.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Text(
                        text = "Claimed Day $todayDay: ${if (tonWon > 0) "+$tonWon TON" else "+${Formatters.fmtInt(novaWon)} NXP"}",
                        fontFamily = RajdhaniFamily,
                        fontWeight = FontWeight.Bold,
                        fontSize = 14.sp,
                        color = NexGreen
                    )
                }
            }

            Spacer(Modifier.height(12.dp))
            if (canClaim) {
                val rText = todayItem?.let { if (it.ton > 0) "+${it.ton} TON" else "+${Formatters.fmtInt(it.nova)} NXP" } ?: ""
                NexButton(
                    text = "Claim Day $todayDay ($rText)",
                    style = ButtonStyle.GOLD,
                    onClick = { onClaim(todayDay)?.let { justClaimed = it } },
                    testTag = "streak_claim_btn",
                    modifier = Modifier.fillMaxWidth()
                )
            } else {
                NexButton(
                    text = if (justClaimed != null) "Awesome!" else "Come Back Tomorrow",
                    style = ButtonStyle.SURFACE,
                    onClick = onDismiss,
                    testTag = "streak_close_btn",
                    modifier = Modifier.fillMaxWidth()
                )
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SwapSheet(
    hashes: Double,
    onSwap: (Double) -> Double?,
    onDismiss: () -> Unit
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var amountText by remember { mutableStateOf("") }
    var swappedTon by remember { mutableStateOf<Double?>(null) }
    var error by remember { mutableStateOf("") }
    val numeric = amountText.toDoubleOrNull() ?: 0.0
    val valid = numeric > 0.0 && numeric <= hashes + 1e-12
    val tonPreview = if (valid) NexmineEconomy.hashesToTon(numeric) else 0.0

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = NexCard2,
        contentColor = NexText
    ) {
        Column(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 24.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Column {
                    NexCardTitle("Swap Hashes to TON")
                    Text("Available: ${Formatters.fmtDec(hashes, 8)} H", fontFamily = JetBrainsMonoFamily, fontSize = 11.sp, color = NexGreen)
                }
                IconButton(onClick = onDismiss) { Icon(Icons.Outlined.Close, "Close", tint = NexTextMuted) }
            }
            Spacer(Modifier.height(12.dp))
            if (swappedTon != null) {
                NexCard(accent = CardAccent.GREEN) {
                    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                        Text("\u2705", fontSize = 36.sp)
                        Spacer(Modifier.height(6.dp))
                        Text("Swapped +${Formatters.fmtDec(swappedTon!!, 6)} TON!", fontFamily = OrbitronFamily, fontWeight = FontWeight.Bold, fontSize = 14.sp, color = NexGreen)
                        Spacer(Modifier.height(12.dp))
                        NexButton("Done", onDismiss, ButtonStyle.GREEN, modifier = Modifier.fillMaxWidth())
                    }
                }
            } else {
                NexCard(padding = 11.dp) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("Conversion Rate", fontFamily = RajdhaniFamily, fontSize = 13.sp, color = NexTextMuted)
                        Text("1 H = ${NexmineEconomy.HASH_TO_TON_RATE} TON", fontFamily = JetBrainsMonoFamily, fontSize = 11.5.sp, color = NexGold)
                    }
                }
                Spacer(Modifier.height(10.dp))
                OutlinedTextField(
                    value = amountText,
                    onValueChange = { amountText = it; error = "" },
                    label = { Text("Hashes amount") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    colors = nexTextFieldColors(),
                    modifier = Modifier.fillMaxWidth()
                )
                Spacer(Modifier.height(8.dp))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf(0.25 to "25%", 0.5 to "50%", 0.75 to "75%", 1.0 to "MAX").forEach { (pct, label) ->
                        NexButton(label, {
                            amountText = Formatters.fmtDec(NexmineEconomy.round(hashes * pct, 8), 8)
                            error = ""
                        }, ButtonStyle.OUTLINE_GOLD, compact = true, modifier = Modifier.weight(1f))
                    }
                }
                Spacer(Modifier.height(10.dp))
                NexCard(accent = CardAccent.GREEN, padding = 12.dp) {
                    Text("YOU RECEIVE (TON)", fontFamily = OrbitronFamily, fontSize = 9.sp, color = NexTextMuted)
                    Text("${Formatters.fmtDec(tonPreview, 6)} TON", fontFamily = JetBrainsMonoFamily, fontWeight = FontWeight.Bold, fontSize = 20.sp, color = NexGreen)
                    Text("Instant internal wallet credit", fontFamily = RajdhaniFamily, fontSize = 12.sp, color = NexTextDim)
                }
                if (error.isNotEmpty()) {
                    Spacer(Modifier.height(8.dp))
                    Text(error, fontFamily = RajdhaniFamily, fontSize = 13.sp, color = NexRedText)
                }
                Spacer(Modifier.height(12.dp))
                NexButton(
                    text = "Confirm Swap to TON",
                    style = ButtonStyle.GREEN,
                    enabled = valid,
                    onClick = {
                        val res = onSwap(numeric)
                        if (res != null) swappedTon = res else error = "Enter a valid hash amount within your balance."
                    },
                    testTag = "swap_confirm_btn",
                    modifier = Modifier.fillMaxWidth()
                )
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WithdrawSheet(
    tonBalance: Double,
    qualifiedFriends: Int,
    connectedWallet: String,
    onWithdraw: (Double, String) -> String?,
    onGoSwap: () -> Unit,
    onGoTeam: () -> Unit,
    onViewHistory: () -> Unit,
    onDismiss: () -> Unit
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var amountText by remember { mutableStateOf(Formatters.fmtDec(tonBalance, 4)) }
    var walletText by remember { mutableStateOf(connectedWallet) }
    var error by remember { mutableStateOf("") }
    var submitted by remember { mutableStateOf<Double?>(null) }

    val minTon = NexmineEconomy.MIN_WITHDRAW_TON
    val reqRefs = NexmineEconomy.REQUIRED_ACTIVE_REFERRALS
    val minMet = tonBalance >= minTon
    val refsMet = qualifiedFriends >= reqRefs

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = NexCard2,
        contentColor = NexText
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp)
                .padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Column {
                    NexCardTitle("Withdraw TON")
                    Text("Balance: ${Formatters.fmtDec(tonBalance, 5)} TON", fontFamily = JetBrainsMonoFamily, fontSize = 11.sp, color = NexGold)
                }
                IconButton(onClick = onDismiss) { Icon(Icons.Outlined.Close, "Close", tint = NexTextMuted) }
            }

            if (submitted != null) {
                NexCard(accent = CardAccent.GREEN) {
                    Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                        Text("\u2705", fontSize = 36.sp)
                        Spacer(Modifier.height(6.dp))
                        Text("Request Submitted!", fontFamily = OrbitronFamily, fontWeight = FontWeight.Bold, fontSize = 15.sp, color = NexGreen)
                        Text(
                            text = "Your payout request for ${Formatters.fmtDec(submitted!!, 4)} TON is queued for review.",
                            fontFamily = RajdhaniFamily,
                            fontSize = 14.sp,
                            color = NexTextMuted,
                            textAlign = TextAlign.Center
                        )
                        Spacer(Modifier.height(12.dp))
                        NexButton("View Payout History \u2192", { onDismiss(); onViewHistory() }, ButtonStyle.GOLD, modifier = Modifier.fillMaxWidth())
                    }
                }
            } else {
                NexCard(padding = 11.dp) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("Minimum balance ($minTon TON)", fontFamily = RajdhaniFamily, fontSize = 13.sp, color = NexTextMuted)
                        Text(if (minMet) "\u2713 Met" else "${Formatters.fmtDec(tonBalance, 3)} / $minTon", fontFamily = JetBrainsMonoFamily, fontSize = 11.sp, color = if (minMet) NexGreen else NexGold)
                    }
                    Spacer(Modifier.height(5.dp))
                    NexProgressBar(progress = (tonBalance / minTon).toFloat().coerceIn(0f, 1f))
                }
                NexCard(padding = 11.dp) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("Active referrals ($reqRefs required)", fontFamily = RajdhaniFamily, fontSize = 13.sp, color = NexTextMuted)
                        Text(if (refsMet) "\u2713 Met" else "$qualifiedFriends / $reqRefs", fontFamily = JetBrainsMonoFamily, fontSize = 11.sp, color = if (refsMet) NexGreen else NexRed)
                    }
                    Spacer(Modifier.height(5.dp))
                    NexProgressBar(progress = (qualifiedFriends.toFloat() / reqRefs.toFloat()).coerceIn(0f, 1f))
                    if (!refsMet) {
                        Spacer(Modifier.height(8.dp))
                        NexButton("Invite Friends to Unlock", { onDismiss(); onGoTeam() }, ButtonStyle.OUTLINE_GOLD, compact = true, modifier = Modifier.fillMaxWidth())
                    }
                }
                OutlinedTextField(
                    value = amountText,
                    onValueChange = { amountText = it; error = "" },
                    label = { Text("Amount (TON)") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                    colors = nexTextFieldColors(),
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = walletText,
                    onValueChange = { walletText = it; error = "" },
                    label = { Text("TON Wallet Address (UQ... / EQ... / 0:...)") },
                    singleLine = true,
                    colors = nexTextFieldColors(),
                    modifier = Modifier.fillMaxWidth()
                )
                if (error.isNotEmpty()) {
                    Text(error, fontFamily = RajdhaniFamily, fontSize = 13.sp, color = NexRedText)
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    NexButton("Swap Hashes", { onDismiss(); onGoSwap() }, ButtonStyle.SURFACE, compact = true, modifier = Modifier.weight(1f))
                    NexButton(
                        text = "Request Payout",
                        style = ButtonStyle.GOLD,
                        compact = true,
                        enabled = minMet && refsMet,
                        onClick = {
                            val amt = amountText.toDoubleOrNull() ?: 0.0
                            val err = onWithdraw(amt, walletText)
                            if (err == null) submitted = amt else error = err
                        },
                        testTag = "withdraw_submit_btn",
                        modifier = Modifier.weight(1f)
                    )
                }
            }
        }
    }
}

@Composable
fun nexTextFieldColors() = OutlinedTextFieldDefaults.colors(
    focusedBorderColor = NexGold,
    unfocusedBorderColor = NexBorder,
    focusedTextColor = NexText,
    unfocusedTextColor = NexText,
    focusedLabelColor = NexGold,
    unfocusedLabelColor = NexTextMuted,
    cursorColor = NexGold,
    focusedContainerColor = Color(0xFF080D13),
    unfocusedContainerColor = Color(0xFF080D13)
)
