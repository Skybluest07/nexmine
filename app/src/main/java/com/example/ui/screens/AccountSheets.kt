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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.VolumeOff
import androidx.compose.material.icons.outlined.VolumeUp
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import com.example.data.AppNotification
import com.example.data.UserProfile
import com.example.ui.components.ButtonStyle
import com.example.ui.components.NexButton
import com.example.ui.components.NexCard
import com.example.ui.components.NexCardTitle
import com.example.ui.components.NexStatusPill
import com.example.ui.components.StatusKind
import com.example.ui.theme.JetBrainsMonoFamily
import com.example.ui.theme.NexBorderGold
import com.example.ui.theme.NexBorderSubtle
import com.example.ui.theme.NexCard2
import com.example.ui.theme.NexGold
import com.example.ui.theme.NexGreen
import com.example.ui.theme.NexRedText
import com.example.ui.theme.NexText
import com.example.ui.theme.NexTextDim
import com.example.ui.theme.NexTextMuted
import com.example.ui.theme.RajdhaniFamily
import com.example.util.Formatters

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NotificationsSheet(
    items: List<AppNotification>,
    unreadCount: Int,
    onMarkRead: (String) -> Unit,
    onMarkAllRead: () -> Unit,
    onOpenSettings: () -> Unit,
    onDismiss: () -> Unit
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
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
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    NexCardTitle("Notifications${if (unreadCount > 0) " ($unreadCount)" else ""}")
                    Text("Mining updates, rewards, referrals, and payout alerts.", fontFamily = RajdhaniFamily, fontSize = 12.5.sp, color = NexTextMuted)
                }
                Row {
                    IconButton(onClick = { onDismiss(); onOpenSettings() }) {
                        Icon(Icons.Outlined.Settings, "Notification settings", tint = NexTextMuted, modifier = Modifier.size(18.dp))
                    }
                    IconButton(onClick = onDismiss) {
                        Icon(Icons.Outlined.Close, "Close", tint = NexTextMuted, modifier = Modifier.size(18.dp))
                    }
                }
            }
            if (unreadCount > 0) {
                NexButton("Mark All as Read", onMarkAllRead, ButtonStyle.OUTLINE_GOLD, compact = true, modifier = Modifier.fillMaxWidth())
            }
            if (items.isEmpty()) {
                NexCard {
                    Text(
                        text = "You're all caught up! New alerts will appear here.",
                        fontFamily = RajdhaniFamily,
                        fontSize = 14.sp,
                        color = NexTextMuted,
                        modifier = Modifier.padding(vertical = 12.dp).align(Alignment.CenterHorizontally)
                    )
                }
            } else {
                items.forEach { n ->
                    val unread = n.readAtMs == null
                    val kind = when (n.category) {
                        "mining", "task" -> StatusKind.OK
                        "rank", "payment" -> StatusKind.WARN
                        "referral", "announcement" -> StatusKind.INFO
                        else -> StatusKind.PENDING
                    }
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(if (unread) NexGold.copy(alpha = 0.08f) else Color.White.copy(alpha = 0.025f))
                            .border(1.dp, if (unread) NexBorderGold else NexBorderSubtle, RoundedCornerShape(12.dp))
                            .clickable(enabled = unread) { onMarkRead(n.id) }
                            .padding(11.dp)
                    ) {
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            NexStatusPill(n.category, kind)
                            Text(
                                text = (if (unread) "\u25CF " else "") + Formatters.fmtShortDate(n.createdAtMs),
                                fontFamily = JetBrainsMonoFamily,
                                fontSize = 9.5.sp,
                                color = NexTextDim
                            )
                        }
                        Spacer(Modifier.height(4.dp))
                        Text(n.title, fontFamily = RajdhaniFamily, fontWeight = FontWeight.Bold, fontSize = 14.5.sp, color = NexText)
                        Text(n.body, fontFamily = RajdhaniFamily, fontSize = 13.sp, color = NexTextMuted)
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsSheet(
    user: UserProfile,
    soundEnabled: Boolean,
    hapticsEnabled: Boolean,
    onToggleSound: (Boolean) -> Unit,
    onTestSound: () -> Unit,
    onToggleHaptics: (Boolean) -> Unit,
    onUpdatePrefs: (Boolean?, Boolean?, Boolean?, Boolean?, Boolean?, Boolean?) -> Unit,
    onDismiss: () -> Unit
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val muted = user.notificationsMuted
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
                    NexCardTitle("Settings & Preferences")
                    Text("Control sound, vibration, and alert categories.", fontFamily = RajdhaniFamily, fontSize = 12.5.sp, color = NexTextMuted)
                }
                IconButton(onClick = onDismiss) { Icon(Icons.Outlined.Close, "Close", tint = NexTextMuted) }
            }

            NexCard {
                NexCardTitle("Audio & Feedback")
                Spacer(Modifier.height(6.dp))
                SettingToggleRow("Sound Effects", "Optional subtle sounds (off by default)", soundEnabled, true, onToggleSound)
                SettingToggleRow("Vibration / Haptics", "Tactile feedback on taps and rewards", hapticsEnabled, true, onToggleHaptics)
                Spacer(Modifier.height(8.dp))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    NexButton(
                        text = "Test Sound",
                        style = ButtonStyle.OUTLINE_GOLD,
                        compact = true,
                        onClick = onTestSound,
                        leading = { Icon(Icons.Outlined.VolumeUp, null, tint = NexGold, modifier = Modifier.size(14.dp)) },
                        modifier = Modifier.weight(1f)
                    )
                    NexButton(
                        text = "Mute Now",
                        style = ButtonStyle.SURFACE,
                        compact = true,
                        enabled = soundEnabled,
                        onClick = { onToggleSound(false) },
                        leading = { Icon(Icons.Outlined.VolumeOff, null, tint = NexText, modifier = Modifier.size(14.dp)) },
                        modifier = Modifier.weight(1f)
                    )
                }
            }

            NexCard {
                NexCardTitle("Alert Categories")
                Spacer(Modifier.height(6.dp))
                SettingToggleRow("All Alerts", if (muted) "Muted" else "Receive account updates", !muted, true) {
                    onUpdatePrefs(!it, null, null, null, null, null)
                }
                SettingToggleRow("Mining Session Ready", "Notify when a session completes", user.notifyMiningReady, !muted) {
                    onUpdatePrefs(null, it, null, null, null, null)
                }
                SettingToggleRow("Referrals & Milestones", "New signups and milestone unlocks", user.notifyReferrals, !muted) {
                    onUpdatePrefs(null, null, it, null, null, null)
                }
                SettingToggleRow("Tasks & Achievements", "Verifications and tier upgrades", user.notifyTasks, !muted) {
                    onUpdatePrefs(null, null, null, it, null, null)
                }
                SettingToggleRow("Payments & Withdrawals", "Order confirmations and payout statuses", user.notifyPayments, !muted) {
                    onUpdatePrefs(null, null, null, null, it, null)
                }
                SettingToggleRow("Announcements", "Platform news and updates", user.notifyAnnouncements, !muted) {
                    onUpdatePrefs(null, null, null, null, null, it)
                }
            }

            NexCard(padding = 12.dp) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("Account ID", fontFamily = RajdhaniFamily, fontSize = 13.sp, color = NexTextMuted)
                    Text("#${user.accountId}", fontFamily = JetBrainsMonoFamily, fontSize = 12.sp, color = NexGold)
                }
                Spacer(Modifier.height(4.dp))
                Text(
                    text = "Local offline mode active — connect a live NEXMINE API backend for cloud sync and on-chain TON verification.",
                    fontFamily = RajdhaniFamily,
                    fontSize = 12.sp,
                    color = NexTextDim
                )
            }
        }
    }
}

@Composable
private fun SettingToggleRow(
    label: String,
    hint: String,
    checked: Boolean,
    enabled: Boolean,
    onCheckedChange: (Boolean) -> Unit
) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(modifier = Modifier.weight(1f).padding(end = 10.dp)) {
            Text(label, fontFamily = RajdhaniFamily, fontWeight = FontWeight.Bold, fontSize = 14.5.sp, color = NexText)
            Text(hint, fontFamily = RajdhaniFamily, fontSize = 12.sp, color = NexTextMuted)
        }
        Switch(
            checked = checked,
            enabled = enabled,
            onCheckedChange = onCheckedChange,
            colors = SwitchDefaults.colors(
                checkedThumbColor = NexGreen,
                checkedTrackColor = NexGreen.copy(alpha = 0.25f),
                checkedBorderColor = NexGreen
            )
        )
    }
}

@Composable
fun WalletConnectDialog(
    currentAddress: String,
    onSave: (String) -> String?,
    onDismiss: () -> Unit
) {
    var address by remember { mutableStateOf(currentAddress) }
    var error by remember { mutableStateOf("") }

    Dialog(onDismissRequest = onDismiss) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(22.dp))
                .background(NexCard2)
                .border(1.5.dp, NexBorderGold, RoundedCornerShape(22.dp))
                .padding(18.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                NexCardTitle("TON Wallet Address")
                IconButton(onClick = onDismiss) { Icon(Icons.Outlined.Close, "Close", tint = NexTextMuted) }
            }
            Text(
                text = "Link your TON address (UQ..., EQ..., or raw 0:...) for shop order references and payout prefill.",
                fontFamily = RajdhaniFamily,
                fontSize = 13.5.sp,
                color = NexTextMuted
            )
            OutlinedTextField(
                value = address,
                onValueChange = { address = it; error = "" },
                label = { Text("TON Address") },
                singleLine = true,
                colors = nexTextFieldColors(),
                modifier = Modifier.fillMaxWidth()
            )
            if (error.isNotEmpty()) {
                Text(error, fontFamily = RajdhaniFamily, fontSize = 13.sp, color = NexRedText)
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (currentAddress.isNotBlank()) {
                    NexButton("Disconnect", { onSave("") }, ButtonStyle.SURFACE, compact = true, modifier = Modifier.weight(1f))
                }
                NexButton(
                    text = "Save Wallet",
                    style = ButtonStyle.GOLD,
                    compact = true,
                    onClick = {
                        val err = onSave(address)
                        if (err != null) error = err
                    },
                    testTag = "wallet_save_btn",
                    modifier = Modifier.weight(1f)
                )
            }
        }
    }
}
