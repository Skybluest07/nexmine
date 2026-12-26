package com.example.ui.screens

import android.content.Intent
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
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.data.NexmineUiState
import com.example.domain.NexmineEconomy
import com.example.ui.components.ButtonStyle
import com.example.ui.components.CardAccent
import com.example.ui.components.NexButton
import com.example.ui.components.NexCard
import com.example.ui.components.NexCardTitle
import com.example.ui.components.NexProgressBar
import com.example.ui.components.NexStatBox
import com.example.ui.components.NexStatusPill
import com.example.ui.components.StatusKind
import com.example.ui.theme.JetBrainsMonoFamily
import com.example.ui.theme.NexBorder
import com.example.ui.theme.NexBorderGreen
import com.example.ui.theme.NexBorderSubtle
import com.example.ui.theme.NexGold
import com.example.ui.theme.NexGoldInk
import com.example.ui.theme.NexGreen
import com.example.ui.theme.NexText
import com.example.ui.theme.NexTextDim
import com.example.ui.theme.NexTextMuted
import com.example.ui.theme.OrbitronFamily
import com.example.ui.theme.RajdhaniFamily
import com.example.util.Formatters

@Composable
fun TeamScreen(
    state: NexmineUiState,
    onCopyToast: () -> Unit,
    onClaimMilestone: (NexmineEconomy.ReferralMilestone) -> Unit,
    onOpenAllMilestones: () -> Unit
) {
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    val u = state.data.user
    val inviteLink = "https://t.me/${NexmineEconomy.BOT_USERNAME}/app?startapp=ref_${u.accountId}"
    val totalReferred = state.data.referrals.size
    val qualified = state.qualifiedFriends
    val pending = state.pendingFriends
    val totalTonEarned = state.data.ledger
        .filter { it.txType == "referral_bonus" && it.asset == "TON" && it.amount > 0 }
        .sumOf { it.amount }
    val reqRefs = NexmineEconomy.REQUIRED_ACTIVE_REFERRALS
    val reqDays = NexmineEconomy.REFERRAL_ACTIVE_DAYS_REQUIRED

    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        NexCard(accent = CardAccent.GOLD) {
            NexCardTitle("Invite Friends & Earn")
            Spacer(Modifier.height(6.dp))
            Text(
                text = "Earn ${NexmineEconomy.REFERRAL_TON} TON per friend who joins with your link. Friends qualify as active after mining $reqDays days this month.",
                fontFamily = RajdhaniFamily,
                fontSize = 14.sp,
                color = NexTextMuted
            )
            Spacer(Modifier.height(12.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                NexStatBox("Referred", totalReferred.toString(), NexText, modifier = Modifier.weight(1f))
                NexStatBox("Valid", qualified.toString(), NexGreen, modifier = Modifier.weight(1f))
                NexStatBox("Pending", pending.toString(), NexGold, modifier = Modifier.weight(1f))
                NexStatBox("Earned", Formatters.fmtDec(totalTonEarned, 3), NexGreen, modifier = Modifier.weight(1f))
            }
            Spacer(Modifier.height(12.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                NexButton(
                    text = "Share Link",
                    style = ButtonStyle.GOLD,
                    compact = true,
                    onClick = {
                        val intent = Intent(Intent.ACTION_SEND).apply {
                            type = "text/plain"
                            putExtra(
                                Intent.EXTRA_TEXT,
                                "Join me on NEXMINE — Mine. Earn. Grow. Start your daily mining session now! $inviteLink"
                            )
                        }
                        context.startActivity(Intent.createChooser(intent, "Share NEXMINE invite"))
                    },
                    testTag = "team_share_btn",
                    leading = {
                        Icon(Icons.Outlined.Share, null, tint = NexGoldInk, modifier = Modifier.size(14.dp))
                    },
                    modifier = Modifier.weight(1f)
                )
                NexButton(
                    text = "Copy Link",
                    style = ButtonStyle.OUTLINE_GOLD,
                    compact = true,
                    onClick = {
                        clipboard.setText(AnnotatedString(inviteLink))
                        onCopyToast()
                    },
                    testTag = "team_copy_btn",
                    leading = {
                        Icon(Icons.Outlined.ContentCopy, null, tint = NexGold, modifier = Modifier.size(14.dp))
                    },
                    modifier = Modifier.weight(1f)
                )
            }
            Spacer(Modifier.height(10.dp))
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(Color.White.copy(alpha = 0.04f))
                    .border(1.dp, NexBorderSubtle, RoundedCornerShape(10.dp))
                    .padding(horizontal = 10.dp, vertical = 8.dp)
            ) {
                Text(
                    text = inviteLink,
                    fontFamily = JetBrainsMonoFamily,
                    fontSize = 10.5.sp,
                    color = NexGold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            Spacer(Modifier.height(12.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text("Withdrawal Unlock Progress", fontFamily = RajdhaniFamily, fontSize = 12.5.sp, color = NexTextMuted)
                Text(
                    text = if (qualified >= reqRefs) "\u2713 Unlocked ($qualified/$reqRefs)" else "$qualified / $reqRefs Active",
                    fontFamily = JetBrainsMonoFamily,
                    fontSize = 11.sp,
                    color = if (qualified >= reqRefs) NexGreen else NexGold
                )
            }
            Spacer(Modifier.height(6.dp))
            NexProgressBar(progress = (qualified.toFloat() / reqRefs.toFloat()).coerceIn(0f, 1f))
            Spacer(Modifier.height(10.dp))
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(Color.White.copy(alpha = 0.025f))
                    .border(1.dp, NexBorderSubtle, RoundedCornerShape(10.dp))
                    .padding(10.dp),
                verticalArrangement = Arrangement.spacedBy(3.dp)
            ) {
                Text("ACTIVE FRIEND MEANS:", fontFamily = OrbitronFamily, fontSize = 8.5.sp, color = NexTextMuted)
                Text("\u2705 Joined via your referral link", fontFamily = RajdhaniFamily, fontSize = 12.5.sp, color = NexText)
                Text("\u2705 Has logged in at least once", fontFamily = RajdhaniFamily, fontSize = 12.5.sp, color = NexText)
                Text("\u2705 Mined for $reqDays+ days this month", fontFamily = RajdhaniFamily, fontSize = 12.5.sp, color = NexGold)
            }
        }

        // Next milestone highlight
        val claimedSet = state.data.milestonesClaimed
        val claimable = NexmineEconomy.REFERRAL_MILESTONES.firstOrNull { qualified >= it.count && it.count !in claimedSet }
        val nextMs = claimable
            ?: NexmineEconomy.REFERRAL_MILESTONES.firstOrNull { it.count !in claimedSet }
            ?: NexmineEconomy.REFERRAL_MILESTONES.last()
        val unlocked = qualified >= nextMs.count
        val claimed = nextMs.count in claimedSet
        NexCard(accent = if (unlocked && !claimed) CardAccent.GOLD else CardAccent.NONE) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    NexCardTitle("Invite Milestones")
                    Spacer(Modifier.height(2.dp))
                    Text(
                        text = if (claimed) "All invite milestones claimed!"
                        else "${nextMs.count} Active Friend${if (nextMs.count == 1) "" else "s"} \u2192 +${Formatters.fmtInt(nextMs.reward)} NXP",
                        fontFamily = RajdhaniFamily,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 13.5.sp,
                        color = NexTextMuted
                    )
                }
                if (unlocked && !claimed) {
                    NexButton("Claim", { onClaimMilestone(nextMs) }, ButtonStyle.GOLD, compact = true, testTag = "team_claim_ms_btn")
                } else {
                    NexButton("All Goals \u2192", onOpenAllMilestones, ButtonStyle.OUTLINE_GOLD, compact = true, testTag = "team_all_goals_btn")
                }
            }
            Spacer(Modifier.height(8.dp))
            NexProgressBar(progress = (qualified.toFloat() / nextMs.count.toFloat()).coerceIn(0f, 1f))
        }

        // Team list
        NexCard {
            NexCardTitle("Your Team (${state.data.referrals.size})")
            Spacer(Modifier.height(8.dp))
            if (state.data.referrals.isEmpty()) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 20.dp, horizontal = 10.dp),
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Text("\uD83D\uDC65", fontSize = 34.sp)
                    Spacer(Modifier.height(8.dp))
                    Text(
                        text = "No team members yet",
                        fontFamily = RajdhaniFamily,
                        fontWeight = FontWeight.Bold,
                        fontSize = 15.sp,
                        color = NexTextMuted
                    )
                    Spacer(Modifier.height(4.dp))
                    Text(
                        text = "Share your link to grow your team and unlock TON withdrawals ($qualified/$reqRefs).",
                        fontFamily = RajdhaniFamily,
                        fontSize = 12.5.sp,
                        color = NexTextDim
                    )
                }
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    state.data.referrals.forEach { member ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(12.dp))
                                .background(Color.White.copy(alpha = 0.025f))
                                .border(1.dp, NexBorderSubtle, RoundedCornerShape(12.dp))
                                .padding(10.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Box(
                                modifier = Modifier
                                    .size(36.dp)
                                    .clip(CircleShape)
                                    .background(Brush.linearGradient(listOf(Color(0xFF1B2833), Color(0xFF0F161E))))
                                    .border(1.5.dp, NexBorderGreen, CircleShape),
                                contentAlignment = Alignment.Center
                            ) {
                                Text(
                                    text = member.name.take(1).uppercase(),
                                    fontFamily = OrbitronFamily,
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 13.sp,
                                    color = NexGold
                                )
                            }
                            Spacer(Modifier.width(10.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(member.name, fontFamily = RajdhaniFamily, fontWeight = FontWeight.Bold, fontSize = 14.5.sp, color = NexText)
                                Text("${member.activeDaysThisMonth} / $reqDays active days", fontFamily = JetBrainsMonoFamily, fontSize = 10.sp, color = NexTextDim)
                                Spacer(Modifier.height(4.dp))
                                NexProgressBar(progress = (member.activeDaysThisMonth.toFloat() / reqDays.toFloat()).coerceIn(0f, 1f), height = 5.dp)
                            }
                            Spacer(Modifier.width(8.dp))
                            NexStatusPill(
                                text = member.status,
                                kind = if (member.status == "active") StatusKind.OK else StatusKind.WARN
                            )
                        }
                    }
                }
            }
        }
    }
}
