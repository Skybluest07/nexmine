package com.example.ui.screens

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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.BarChart
import androidx.compose.material.icons.outlined.Bolt
import androidx.compose.material.icons.outlined.Checklist
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.SwapVert
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.data.MainTab
import com.example.data.NexmineUiState
import com.example.data.TasksSubTab
import com.example.domain.NexmineEconomy
import com.example.ui.components.ButtonStyle
import com.example.ui.components.CardAccent
import com.example.ui.components.MiningCoreOrb
import com.example.ui.components.NexButton
import com.example.ui.components.NexCard
import com.example.ui.components.NexCardTitle
import com.example.ui.components.NexProgressBar
import com.example.ui.components.NexStatBox
import com.example.ui.components.NexStatusPill
import com.example.ui.components.StatusKind
import com.example.ui.theme.JetBrainsMonoFamily
import com.example.ui.theme.NexBorder
import com.example.ui.theme.NexBorderGold
import com.example.ui.theme.NexCard
import com.example.ui.theme.NexGold
import com.example.ui.theme.NexGreen
import com.example.ui.theme.NexText
import com.example.ui.theme.NexTextMuted
import com.example.ui.theme.OrbitronFamily
import com.example.ui.theme.RajdhaniFamily
import com.example.util.Formatters

@Composable
fun HomeScreen(
    state: NexmineUiState,
    onStartMining: () -> Unit,
    onClaimMining: () -> Unit,
    onOpenGift: () -> Unit,
    onOpenStreak: () -> Unit,
    onOpenSwap: () -> Unit,
    onOpenNotifications: () -> Unit,
    onNavigate: (MainTab, TasksSubTab?) -> Unit
) {
    val u = state.data.user
    val tier = NexmineEconomy.tierFromNova(u.nova)
    val nextTier = NexmineEconomy.nextTierInfo(u.nova)
    val metrics = NexmineEconomy.calculateMiningMetrics(
        basePower = maxOf(u.baseMiningPower, tier.power),
        purchasedPower = u.purchasedMiningPower,
        bonusPower = u.bonusMiningPower
    )
    val active = state.data.activeMining
    val timing = if (active != null) {
        NexmineEconomy.computeSessionProgress(
            startedAtMs = active.startedAtMs,
            claimReadyAtMs = active.claimReadyAtMs,
            targetHashes = active.estimatedHashes,
            nowMs = state.nowMs
        )
    } else {
        NexmineEconomy.SessionProgress(false, false, 0f, 0L, 0.0, 0.0)
    }
    val estTotalTon = u.tonBalance + u.hashes * NexmineEconomy.HASH_TO_TON_RATE
    val todayDay = Formatters.utcDayOfMonth(state.nowMs)
    val streakCanClaim = todayDay !in state.data.streakClaimedDays
    val qualified = state.qualifiedFriends

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        // Welcome gift banner if unclaimed
        if (!u.giftClaimed) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("home_gift_banner")
                    .clip(RoundedCornerShape(14.dp))
                    .background(
                        Brush.horizontalGradient(
                            listOf(NexGold.copy(alpha = 0.2f), NexGreen.copy(alpha = 0.09f))
                        )
                    )
                    .border(1.dp, NexBorderGold, RoundedCornerShape(14.dp))
                    .clickable(onClick = onOpenGift)
                    .padding(12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.weight(1f)
                ) {
                    Text("\uD83C\uDF81", fontSize = 26.sp)
                    Spacer(Modifier.width(10.dp))
                    Column {
                        Text(
                            text = "WELCOME GIFT READY",
                            fontFamily = OrbitronFamily,
                            fontWeight = FontWeight.Bold,
                            fontSize = 11.sp,
                            color = NexGold
                        )
                        Text(
                            text = "Tap to open your ${Formatters.fmtDec(NexmineEconomy.WELCOME_TON, 2)} TON starter gift!",
                            fontFamily = RajdhaniFamily,
                            fontSize = 13.sp,
                            color = NexTextMuted,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
                Spacer(Modifier.width(8.dp))
                NexStatusPill(text = "Open \u203A", kind = StatusKind.WARN)
            }
        }

        // 1. Wallet balance 3-cell summary
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            WalletCell("Wallet TON", Formatters.fmtDec(u.tonBalance, 4), NexGold, Modifier.weight(1f))
            WalletCell("Wallet H", Formatters.fmtDec(u.hashes, 5), NexGreen, Modifier.weight(1f))
            WalletCell("NXP Points", Formatters.fmtInt(u.nova), NexText, Modifier.weight(1f))
        }

        // 2. Dominant 270dp Rotating Circular NEX Mining Core
        Box(
            modifier = Modifier.fillMaxWidth(),
            contentAlignment = Alignment.Center
        ) {
            MiningCoreOrb(
                tier = tier,
                active = timing.active,
                claimable = timing.claimable,
                progress = timing.progress,
                liveHashes = timing.accruedHashes,
                tonBalance = u.tonBalance,
                hashesPerSession = metrics.hashesPerSession,
                sessionHours = NexmineEconomy.DEFAULT_SESSION_HOURS,
                totalPower = metrics.totalPower
            )
        }

        // 3. Mining Session Status & Primary Actions
        NexCard(accent = CardAccent.GREEN) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                NexCardTitle("Mining Status", color = NexGreen)
                NexStatusPill(
                    text = when {
                        timing.claimable -> "Ready to Claim"
                        timing.active -> "Active · ${Formatters.fmtCountdown(timing.remainingMs)}"
                        else -> "Idle"
                    },
                    kind = when {
                        timing.claimable -> StatusKind.WARN
                        timing.active -> StatusKind.OK
                        else -> StatusKind.PENDING
                    }
                )
            }

            if (active != null) {
                Spacer(Modifier.height(6.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        text = "Est. completion: ${Formatters.fmtShortDate(active.claimReadyAtMs)}",
                        fontFamily = RajdhaniFamily,
                        fontSize = 12.sp,
                        color = NexTextMuted
                    )
                    Text(
                        text = "${(timing.progress * 100f).toInt()}% · ${Formatters.fmtDec(active.estimatedHashes, 5)} H",
                        fontFamily = JetBrainsMonoFamily,
                        fontSize = 10.5.sp,
                        color = NexTextMuted
                    )
                }
            }

            Spacer(Modifier.height(8.dp))
            NexProgressBar(progress = if (timing.active) timing.progress else 0f)
            Spacer(Modifier.height(12.dp))

            when {
                !timing.active -> NexButton(
                    text = "Start ${NexmineEconomy.DEFAULT_SESSION_HOURS}h Mining Session",
                    style = ButtonStyle.GREEN,
                    onClick = onStartMining,
                    testTag = "home_start_mining_btn",
                    modifier = Modifier.fillMaxWidth()
                )
                timing.claimable -> NexButton(
                    text = "Claim +${Formatters.fmtDec(active?.estimatedHashes ?: 0.0, 5)} H & +${NexmineEconomy.NOVA_PER_CLAIM} NXP",
                    style = ButtonStyle.GOLD,
                    onClick = onClaimMining,
                    testTag = "home_claim_mining_btn",
                    modifier = Modifier.fillMaxWidth()
                )
                else -> NexButton(
                    text = "Mining Active · ${Formatters.fmtCountdown(timing.remainingMs)} Left",
                    style = ButtonStyle.SURFACE,
                    enabled = false,
                    onClick = {},
                    testTag = "home_active_mining_btn",
                    modifier = Modifier.fillMaxWidth()
                )
            }

            Spacer(Modifier.height(8.dp))
            NexButton(
                text = "Swap Wallet Hashes \u2192 TON",
                style = ButtonStyle.SWAP,
                onClick = onOpenSwap,
                testTag = "home_swap_btn",
                leading = {
                    Icon(
                        imageVector = Icons.Outlined.SwapVert,
                        contentDescription = null,
                        tint = NexGreen,
                        modifier = Modifier.size(18.dp)
                    )
                },
                modifier = Modifier.fillMaxWidth()
            )
        }

        // 4. Verified Mining Power Breakdown & Rates
        NexCard(accent = CardAccent.GOLD) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column {
                    Text(
                        text = "VERIFIED MINING POWER",
                        fontFamily = OrbitronFamily,
                        fontSize = 9.sp,
                        letterSpacing = 0.8.sp,
                        color = NexTextMuted
                    )
                    Text(
                        text = "${Formatters.fmtInt(metrics.totalPower)} PWR",
                        fontFamily = JetBrainsMonoFamily,
                        fontWeight = FontWeight.Bold,
                        fontSize = 20.sp,
                        color = NexGold
                    )
                }
                Column(horizontalAlignment = Alignment.End) {
                    Text(
                        text = "EST. TOTAL VALUE",
                        fontFamily = OrbitronFamily,
                        fontSize = 9.sp,
                        letterSpacing = 0.8.sp,
                        color = NexTextMuted
                    )
                    Text(
                        text = "\u2248 ${Formatters.fmtDec(estTotalTon, 4)} TON",
                        fontFamily = JetBrainsMonoFamily,
                        fontWeight = FontWeight.Bold,
                        fontSize = 13.sp,
                        color = NexGreen
                    )
                }
            }

            Spacer(Modifier.height(10.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                NexStatBox("Base Power", Formatters.fmtInt(metrics.basePower), NexText, modifier = Modifier.weight(1f))
                NexStatBox("Shop Power", Formatters.fmtInt(metrics.purchasedPower), NexGold, modifier = Modifier.weight(1f))
                NexStatBox("Bonus Power", Formatters.fmtInt(metrics.bonusPower), NexGreen, modifier = Modifier.weight(1f))
            }

            Spacer(Modifier.height(8.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                NexStatBox("1H Rate", "+${Formatters.fmtDec(metrics.tonPerHour, 5)}", NexGreen, modifier = Modifier.weight(1f))
                NexStatBox("1D Rate", "+${Formatters.fmtDec(metrics.tonPerDay, 4)}", NexGold, modifier = Modifier.weight(1f))
                NexStatBox("30D Est", "+${Formatters.fmtDec(metrics.tonPerMonth, 3)}", NexText, modifier = Modifier.weight(1f))
            }

            Spacer(Modifier.height(12.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text(
                    text = "${tier.emoji} ${tier.label} Tier",
                    fontFamily = RajdhaniFamily,
                    fontWeight = FontWeight.Bold,
                    fontSize = 13.sp,
                    color = NexGold
                )
                Text(
                    text = if (nextTier.nextTier != null) {
                        "${Formatters.fmtInt(nextTier.remainingNova)} NXP \u2192 ${nextTier.nextTier.label}"
                    } else {
                        "Max Tier Unlocked"
                    },
                    fontFamily = JetBrainsMonoFamily,
                    fontSize = 10.sp,
                    color = NexTextMuted
                )
            }
            Spacer(Modifier.height(6.dp))
            NexProgressBar(progress = nextTier.progressPct / 100f)
            Spacer(Modifier.height(8.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text(
                    text = "Withdrawal Unlock Referrals",
                    fontFamily = RajdhaniFamily,
                    fontSize = 12.sp,
                    color = NexTextMuted
                )
                Text(
                    text = if (qualified >= NexmineEconomy.REQUIRED_ACTIVE_REFERRALS) {
                        "\u2713 $qualified/${NexmineEconomy.REQUIRED_ACTIVE_REFERRALS} Active"
                    } else {
                        "$qualified/${NexmineEconomy.REQUIRED_ACTIVE_REFERRALS} Active Friends"
                    },
                    fontFamily = JetBrainsMonoFamily,
                    fontSize = 10.5.sp,
                    color = if (qualified >= NexmineEconomy.REQUIRED_ACTIVE_REFERRALS) NexGreen else NexGold
                )
            }
        }

        // 5. Daily Check-In & Personal Rewards
        NexCard {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    NexCardTitle("\uD83D\uDD25 Daily Check-In & Rewards")
                    Spacer(Modifier.height(3.dp))
                    Text(
                        text = if (streakCanClaim) {
                            "Today's personal check-in reward is ready to claim."
                        } else {
                            "${state.data.streakClaimedDays.size}/30 claimed this month · Keep mining daily."
                        },
                        fontFamily = RajdhaniFamily,
                        fontSize = 13.sp,
                        color = NexTextMuted
                    )
                }
                Spacer(Modifier.width(10.dp))
                NexButton(
                    text = if (streakCanClaim) "Claim" else "View",
                    style = ButtonStyle.OUTLINE_GOLD,
                    compact = true,
                    onClick = onOpenStreak,
                    testTag = "home_streak_btn"
                )
            }
        }

        // 6. Unread Notifications Alert
        if (state.unreadCount > 0) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("home_unread_banner")
                    .heightIn(min = 48.dp)
                    .clip(RoundedCornerShape(14.dp))
                    .background(NexGold.copy(alpha = 0.1f))
                    .border(1.dp, NexBorderGold, RoundedCornerShape(14.dp))
                    .clickable(onClick = onOpenNotifications)
                    .padding(horizontal = 13.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                    Icon(
                        imageVector = Icons.Outlined.Notifications,
                        contentDescription = null,
                        tint = NexGold,
                        modifier = Modifier.size(16.dp)
                    )
                    Spacer(Modifier.width(8.dp))
                    Text(
                        text = "You have ${state.unreadCount} unread account ${if (state.unreadCount == 1) "notification" else "notifications"}",
                        fontFamily = RajdhaniFamily,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 13.5.sp,
                        color = NexText,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
                Text(
                    text = "Open \u2192",
                    fontFamily = JetBrainsMonoFamily,
                    fontSize = 11.sp,
                    color = NexGold
                )
            }
        }

        // 7. Quick Shortcuts Strip
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            ShortcutTile("Private Stats", Icons.Outlined.BarChart, "shortcut_stats", {
                onNavigate(MainTab.STATS, null)
            }, Modifier.weight(1f))
            ShortcutTile("Add Power", Icons.Outlined.Bolt, "shortcut_shop", {
                onNavigate(MainTab.SHOP, null)
            }, Modifier.weight(1f))
            ShortcutTile("Free NXP", Icons.Outlined.Checklist, "shortcut_games", {
                onNavigate(MainTab.TASKS, TasksSubTab.GAMES)
            }, Modifier.weight(1f))
        }
    }
}

@Composable
private fun WalletCell(
    label: String,
    value: String,
    valueColor: Color,
    modifier: Modifier = Modifier
) {
    Column(
        modifier = modifier
            .clip(RoundedCornerShape(12.dp))
            .background(Color.White.copy(alpha = 0.03f))
            .border(1.dp, NexBorder, RoundedCornerShape(12.dp))
            .padding(horizontal = 10.dp, vertical = 9.dp)
    ) {
        Text(
            text = label.uppercase(),
            fontFamily = OrbitronFamily,
            fontSize = 8.5.sp,
            letterSpacing = 0.6.sp,
            color = NexTextMuted,
            maxLines = 1
        )
        Spacer(Modifier.height(2.dp))
        Text(
            text = value,
            fontFamily = JetBrainsMonoFamily,
            fontWeight = FontWeight.Bold,
            fontSize = 12.5.sp,
            color = valueColor,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

@Composable
private fun ShortcutTile(
    label: String,
    icon: ImageVector,
    testTag: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    Column(
        modifier = modifier
            .testTag(testTag)
            .heightIn(min = 60.dp)
            .clip(RoundedCornerShape(13.dp))
            .background(NexCard)
            .border(1.dp, NexBorder, RoundedCornerShape(13.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 6.dp, vertical = 10.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        Icon(
            imageVector = icon,
            contentDescription = label,
            tint = NexTextMuted,
            modifier = Modifier.size(18.dp)
        )
        Spacer(Modifier.height(5.dp))
        Text(
            text = label.uppercase(),
            fontFamily = OrbitronFamily,
            fontWeight = FontWeight.Bold,
            fontSize = 8.5.sp,
            letterSpacing = 0.4.sp,
            color = NexTextMuted,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}
