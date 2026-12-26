package com.example.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AccountBalanceWallet
import androidx.compose.material.icons.outlined.Bolt
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.data.NexmineUiState
import com.example.data.ShopOrder
import com.example.domain.NexmineEconomy
import com.example.ui.components.ButtonStyle
import com.example.ui.components.CardAccent
import com.example.ui.components.NexButton
import com.example.ui.components.NexCard
import com.example.ui.components.NexCardTitle
import com.example.ui.components.NexStatBox
import com.example.ui.components.NexStatusPill
import com.example.ui.components.statusKindFor
import com.example.ui.theme.JetBrainsMonoFamily
import com.example.ui.theme.NexBorder
import com.example.ui.theme.NexBorderSubtle
import com.example.ui.theme.NexGold
import com.example.ui.theme.NexGoldInk
import com.example.ui.theme.NexGoldLight
import com.example.ui.theme.NexGreen
import com.example.ui.theme.NexText
import com.example.ui.theme.NexTextDim
import com.example.ui.theme.NexTextMuted
import com.example.ui.theme.OrbitronFamily
import com.example.ui.theme.RajdhaniFamily
import com.example.util.Formatters

private val ORDER_STEPS = listOf(
    "Waiting for TON network confirmation",
    "Payment detected",
    "Verifying payment",
    "Payment confirmed",
    "Upgrade activated"
)

@Composable
fun ShopScreen(
    state: NexmineUiState,
    onOpenWalletDialog: () -> Unit,
    onBuyTier: (NexmineEconomy.ShopTier) -> Unit,
    onDismissOrder: () -> Unit
) {
    val u = state.data.user
    val basePower = maxOf(u.baseMiningPower, NexmineEconomy.miningPowerFromNova(u.nova))
    val currentTotal = basePower + u.purchasedMiningPower + u.bonusMiningPower
    val activeOrder = state.activeOrder

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        // Header card with TON wallet binding
        NexCard(accent = CardAccent.GOLD) {
            Column(
                modifier = Modifier.fillMaxWidth(),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                NexCardTitle("Mining Power Upgrades")
                Spacer(Modifier.height(6.dp))
                Text(
                    text = "Boost your daily hash rate permanently with verified TON upgrades. Shop power stacks on top of your base NXP tier.",
                    fontFamily = RajdhaniFamily,
                    fontSize = 14.sp,
                    color = NexTextMuted,
                    textAlign = TextAlign.Center
                )
                Spacer(Modifier.height(12.dp))
                NexButton(
                    text = if (u.connectedWallet.isNotBlank()) "Manage TON Wallet" else "Connect TON Wallet",
                    style = if (u.connectedWallet.isNotBlank()) ButtonStyle.OUTLINE_GOLD else ButtonStyle.GOLD,
                    onClick = onOpenWalletDialog,
                    testTag = "shop_connect_wallet_btn",
                    leading = {
                        Icon(
                            imageVector = Icons.Outlined.AccountBalanceWallet,
                            contentDescription = null,
                            tint = if (u.connectedWallet.isNotBlank()) NexGold else NexGoldInk,
                            modifier = Modifier.size(16.dp)
                        )
                    }
                )
                if (u.connectedWallet.isNotBlank()) {
                    Spacer(Modifier.height(8.dp))
                    Text(
                        text = "Connected: ${u.connectedWallet.take(8)}...${u.connectedWallet.takeLast(6)}",
                        fontFamily = JetBrainsMonoFamily,
                        fontSize = 11.sp,
                        color = NexGreen
                    )
                }
                Spacer(Modifier.height(8.dp))
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp)
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Check,
                        contentDescription = null,
                        tint = NexGreen,
                        modifier = Modifier.size(13.dp)
                    )
                    Text(
                        text = "Automatic on-chain TON verification (BOC ref)",
                        fontFamily = RajdhaniFamily,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 12.sp,
                        color = NexTextMuted
                    )
                }
            }
        }

        // Active order tracker if present
        if (activeOrder != null) {
            ActiveOrderCard(
                order = activeOrder,
                nowMs = state.nowMs,
                onDismiss = onDismissOrder
            )
        }

        // All 6 exact shop tiers
        NexmineEconomy.SHOP_TIERS.forEach { tier ->
            val projectedTotal = currentTotal + tier.novaPower
            val projected = NexmineEconomy.calculateMiningMetrics(
                basePower = basePower,
                purchasedPower = u.purchasedMiningPower + tier.novaPower,
                bonusPower = u.bonusMiningPower
            )
            Box(modifier = Modifier.fillMaxWidth()) {
                NexCard(accent = if (tier.hot) CardAccent.GOLD else CardAccent.NONE) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Box(
                                modifier = Modifier
                                    .size(38.dp)
                                    .clip(RoundedCornerShape(11.dp))
                                    .background(NexGold.copy(alpha = 0.14f))
                                    .border(1.dp, NexGold.copy(alpha = 0.35f), RoundedCornerShape(11.dp)),
                                contentAlignment = Alignment.Center
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.Bolt,
                                    contentDescription = null,
                                    tint = NexGold,
                                    modifier = Modifier.size(20.dp)
                                )
                            }
                            Spacer(Modifier.width(10.dp))
                            Column {
                                Text(
                                    text = tier.label,
                                    fontFamily = OrbitronFamily,
                                    fontWeight = FontWeight.ExtraBold,
                                    fontSize = 15.sp,
                                    color = NexText
                                )
                                Text(
                                    text = "+${Formatters.fmtInt(tier.novaPower)} Power & NXP",
                                    fontFamily = JetBrainsMonoFamily,
                                    fontSize = 11.5.sp,
                                    color = NexGold
                                )
                            }
                        }
                        Text(
                            text = "${tier.priceTon} TON",
                            fontFamily = JetBrainsMonoFamily,
                            fontWeight = FontWeight.Bold,
                            fontSize = 16.sp,
                            color = NexGreen
                        )
                    }

                    Spacer(Modifier.height(10.dp))
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(10.dp))
                            .background(Color.White.copy(alpha = 0.025f))
                            .border(1.dp, NexBorderSubtle, RoundedCornerShape(10.dp))
                            .padding(horizontal = 10.dp, vertical = 8.dp),
                        verticalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text("Your Power", fontFamily = RajdhaniFamily, fontSize = 12.5.sp, color = NexTextMuted)
                            Text(
                                text = "${Formatters.fmtInt(currentTotal)} \u2192 ${Formatters.fmtInt(projectedTotal)} PWR",
                                fontFamily = JetBrainsMonoFamily,
                                fontSize = 11.sp,
                                color = NexGreen
                            )
                        }
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text("New Daily Rate", fontFamily = RajdhaniFamily, fontSize = 12.5.sp, color = NexTextMuted)
                            Text(
                                text = "${Formatters.fmtDec(projected.tonPerDay, 5)} TON/day",
                                fontFamily = JetBrainsMonoFamily,
                                fontSize = 11.sp,
                                color = NexGold
                            )
                        }
                    }

                    Spacer(Modifier.height(10.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        NexStatBox("Est. Daily", "+${Formatters.fmtDec(tier.dailyTon, 5)} TON", NexGreen, modifier = Modifier.weight(1f))
                        NexStatBox("Est. 30 Days", "+${Formatters.fmtDec(tier.monthTon, 4)} TON", NexGold, modifier = Modifier.weight(1f))
                    }

                    Spacer(Modifier.height(10.dp))
                    NexButton(
                        text = "Buy for ${tier.priceTon} TON",
                        style = if (tier.hot) ButtonStyle.GOLD else ButtonStyle.GREEN,
                        onClick = { onBuyTier(tier) },
                        testTag = "buy_${tier.id}",
                        modifier = Modifier.fillMaxWidth()
                    )
                }

                if (tier.hot) {
                    Box(
                        modifier = Modifier
                            .align(Alignment.TopEnd)
                            .padding(top = 8.dp, end = 10.dp)
                            .clip(RoundedCornerShape(999.dp))
                            .background(Brush.horizontalGradient(listOf(NexGoldLight, NexGold)))
                            .padding(horizontal = 8.dp, vertical = 3.dp)
                    ) {
                        Text(
                            text = "BEST VALUE",
                            fontFamily = OrbitronFamily,
                            fontWeight = FontWeight.ExtraBold,
                            fontSize = 8.5.sp,
                            color = NexGoldInk
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun ActiveOrderCard(
    order: ShopOrder,
    nowMs: Long,
    onDismiss: () -> Unit
) {
    val activeIdx = when (order.paymentStatus) {
        "confirmed" -> 5
        "verifying" -> 2
        "payment_detected" -> 1
        else -> 0
    }
    NexCard(
        accent = if (order.paymentStatus == "confirmed") CardAccent.GREEN else CardAccent.GOLD
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.Top
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "${order.tierLabel} · ${order.expectedAmountTon} TON",
                    fontFamily = OrbitronFamily,
                    fontWeight = FontWeight.Bold,
                    fontSize = 12.5.sp,
                    color = NexText
                )
                Spacer(Modifier.height(4.dp))
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(6.dp))
                        .background(Color.White.copy(alpha = 0.05f))
                        .border(1.dp, NexBorder, RoundedCornerShape(6.dp))
                        .padding(horizontal = 8.dp, vertical = 3.dp)
                ) {
                    Text(
                        text = "Ref: ${order.paymentReference}",
                        fontFamily = JetBrainsMonoFamily,
                        fontSize = 10.5.sp,
                        color = NexGold
                    )
                }
            }
            NexStatusPill(
                text = Formatters.orderStatusLabel(order.paymentStatus),
                kind = statusKindFor(order.paymentStatus)
            )
        }
        Spacer(Modifier.height(10.dp))
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            ORDER_STEPS.forEachIndexed { idx, label ->
                val done = idx < activeIdx
                val active = !done && idx == activeIdx
                val dotColor = when {
                    done -> NexGreen
                    active -> NexGold
                    else -> NexTextDim
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(
                        modifier = Modifier
                            .size(9.dp)
                            .clip(CircleShape)
                            .background(if (done || active) dotColor else Color.Transparent)
                            .border(1.5.dp, dotColor, CircleShape)
                    )
                    Spacer(Modifier.width(9.dp))
                    Text(
                        text = label,
                        fontFamily = RajdhaniFamily,
                        fontWeight = if (active) FontWeight.Bold else FontWeight.Medium,
                        fontSize = 12.5.sp,
                        color = when {
                            done -> NexGreen
                            active -> NexGold
                            else -> NexTextDim
                        }
                    )
                }
            }
        }
        Spacer(Modifier.height(8.dp))
        Text(
            text = "Order intent recorded locally with TON BOC comment payload. Connect a live backend + TON Center verifier to settle on-chain.",
            fontFamily = RajdhaniFamily,
            fontSize = 12.sp,
            color = NexTextMuted
        )
        if (order.expiresAtMs > nowMs) {
            Spacer(Modifier.height(3.dp))
            Text(
                text = "Expires in ${Formatters.fmtCountdown(order.expiresAtMs - nowMs)}",
                fontFamily = JetBrainsMonoFamily,
                fontSize = 10.sp,
                color = NexTextDim
            )
        }
        Spacer(Modifier.height(10.dp))
        NexButton(
            text = "Dismiss Order",
            style = ButtonStyle.OUTLINE_GOLD,
            compact = true,
            onClick = onDismiss,
            testTag = "shop_dismiss_order_btn"
        )
    }
}
