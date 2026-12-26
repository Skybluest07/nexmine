package com.example.ui.components

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.BarChart
import androidx.compose.material.icons.outlined.Checklist
import androidx.compose.material.icons.outlined.Group
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.Storefront
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.R
import com.example.data.MainTab
import com.example.domain.NexmineEconomy
import com.example.ui.theme.JetBrainsMonoFamily
import com.example.ui.theme.NexBg
import com.example.ui.theme.NexBorder
import com.example.ui.theme.NexBorderGold
import com.example.ui.theme.NexBorderGreen
import com.example.ui.theme.NexCard
import com.example.ui.theme.NexCard2
import com.example.ui.theme.NexGold
import com.example.ui.theme.NexGoldInk
import com.example.ui.theme.NexGoldLight
import com.example.ui.theme.NexGreen
import com.example.ui.theme.NexRed
import com.example.ui.theme.NexTextDim
import com.example.ui.theme.NexTextMuted
import com.example.ui.theme.OrbitronFamily
import com.example.ui.theme.RajdhaniFamily
import com.example.util.Formatters

@Composable
fun NexTopHeader(
    nova: Long,
    unreadCount: Int,
    onWithdrawClick: () -> Unit,
    onNotificationsClick: () -> Unit,
    onSettingsClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    Row(
        modifier = modifier
            .fillMaxWidth()
            .background(NexBg.copy(alpha = 0.9f))
            .windowInsetsPadding(WindowInsets.statusBars)
            .padding(horizontal = 12.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.weight(1f, fill = false)
        ) {
            Image(
                painter = painterResource(id = R.drawable.nexmine_emblem),
                contentDescription = "NEXMINE emblem",
                contentScale = ContentScale.Crop,
                modifier = Modifier
                    .size(30.dp)
                    .clip(CircleShape)
                    .border(1.5.dp, NexGold, CircleShape)
            )
            Spacer(Modifier.width(8.dp))
            Column {
                Text(
                    text = NexmineEconomy.BRAND_NAME,
                    fontFamily = OrbitronFamily,
                    fontWeight = FontWeight.ExtraBold,
                    fontSize = 12.5.sp,
                    letterSpacing = 1.2.sp,
                    color = NexGold,
                    maxLines = 1
                )
                Text(
                    text = NexmineEconomy.TAGLINE.uppercase(),
                    fontFamily = RajdhaniFamily,
                    fontWeight = FontWeight.SemiBold,
                    fontSize = 9.5.sp,
                    letterSpacing = 0.8.sp,
                    color = NexGreen,
                    maxLines = 1
                )
            }
        }

        Row(verticalAlignment = Alignment.CenterVertically) {
            // NXP balance pill
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .background(NexGold.copy(alpha = 0.1f))
                    .border(1.dp, NexBorderGold, RoundedCornerShape(999.dp))
                    .padding(horizontal = 8.dp, vertical = 4.dp)
            ) {
                Text(
                    text = "\u26A1 ${Formatters.fmtInt(nova)}",
                    fontFamily = JetBrainsMonoFamily,
                    fontWeight = FontWeight.Bold,
                    fontSize = 10.sp,
                    color = NexGold,
                    maxLines = 1
                )
            }
            Spacer(Modifier.width(4.dp))
            // Withdraw pill button (48dp touch height)
            Box(
                modifier = Modifier
                    .testTag("header_withdraw_btn")
                    .heightIn(min = 48.dp)
                    .clickable(onClick = onWithdrawClick),
                contentAlignment = Alignment.Center
            ) {
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .background(NexGreen.copy(alpha = 0.16f))
                        .border(1.dp, NexBorderGreen, RoundedCornerShape(999.dp))
                        .padding(horizontal = 9.dp, vertical = 5.dp)
                ) {
                    Text(
                        text = "Withdraw",
                        fontFamily = RajdhaniFamily,
                        fontWeight = FontWeight.Bold,
                        fontSize = 11.5.sp,
                        color = NexGreen,
                        maxLines = 1
                    )
                }
            }
            Box {
                IconButton(
                    onClick = onNotificationsClick,
                    modifier = Modifier.testTag("header_notifications_btn")
                ) {
                    Box(
                        modifier = Modifier
                            .size(30.dp)
                            .clip(CircleShape)
                            .background(NexCard2)
                            .border(1.dp, NexBorder, CircleShape),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Notifications,
                            contentDescription = "Notifications",
                            tint = NexTextMuted,
                            modifier = Modifier.size(16.dp)
                        )
                    }
                }
                if (unreadCount > 0) {
                    Box(
                        modifier = Modifier
                            .align(Alignment.TopEnd)
                            .offset(x = (-6).dp, y = 6.dp)
                            .clip(CircleShape)
                            .background(NexRed)
                            .border(1.dp, NexBg, CircleShape)
                            .padding(horizontal = 4.dp, vertical = 1.dp)
                    ) {
                        Text(
                            text = if (unreadCount > 99) "99+" else unreadCount.toString(),
                            fontFamily = JetBrainsMonoFamily,
                            fontWeight = FontWeight.Bold,
                            fontSize = 8.5.sp,
                            color = Color.White
                        )
                    }
                }
            }
            IconButton(
                onClick = onSettingsClick,
                modifier = Modifier.testTag("header_settings_btn")
            ) {
                Box(
                    modifier = Modifier
                        .size(30.dp)
                        .clip(CircleShape)
                        .background(NexCard2)
                        .border(1.dp, NexBorder, CircleShape),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Settings,
                        contentDescription = "Settings",
                        tint = NexTextMuted,
                        modifier = Modifier.size(16.dp)
                    )
                }
            }
        }
    }
}

/**
 * 5-item floating bottom navigation bar with the signature elevated glowing NEX center orb.
 */
@Composable
fun NexBottomNav(
    activeTab: MainTab,
    onSelect: (MainTab) -> Unit,
    modifier: Modifier = Modifier
) {
    Box(
        modifier = modifier
            .fillMaxWidth()
            .background(
                Brush.verticalGradient(
                    listOf(Color.Transparent, NexBg.copy(alpha = 0.94f), NexBg)
                )
            )
            .navigationBarsPadding()
            .padding(horizontal = 10.dp, vertical = 8.dp),
        contentAlignment = Alignment.Center
    ) {
        Box(modifier = Modifier.widthIn(max = 520.dp).fillMaxWidth()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(22.dp))
                    .background(NexCard.copy(alpha = 0.97f))
                    .border(1.dp, NexBorder, RoundedCornerShape(22.dp))
                    .padding(horizontal = 6.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                NavItem(
                    label = "Shop",
                    icon = Icons.Outlined.Storefront,
                    active = activeTab == MainTab.SHOP,
                    onClick = { onSelect(MainTab.SHOP) },
                    testTag = "nav_shop",
                    modifier = Modifier.weight(1f)
                )
                NavItem(
                    label = "Stats",
                    icon = Icons.Outlined.BarChart,
                    active = activeTab == MainTab.STATS,
                    onClick = { onSelect(MainTab.STATS) },
                    testTag = "nav_stats",
                    modifier = Modifier.weight(1f)
                )
                Spacer(modifier = Modifier.weight(1f))
                NavItem(
                    label = "Team",
                    icon = Icons.Outlined.Group,
                    active = activeTab == MainTab.TEAM,
                    onClick = { onSelect(MainTab.TEAM) },
                    testTag = "nav_team",
                    modifier = Modifier.weight(1f)
                )
                NavItem(
                    label = "Tasks",
                    icon = Icons.Outlined.Checklist,
                    active = activeTab == MainTab.TASKS,
                    onClick = { onSelect(MainTab.TASKS) },
                    testTag = "nav_tasks",
                    modifier = Modifier.weight(1f)
                )
            }

            // Elevated center NEX orb button
            Box(
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .offset(y = (-20).dp)
                    .testTag("nav_home")
                    .size(60.dp)
                    .shadow(
                        elevation = if (activeTab == MainTab.HOME) 16.dp else 10.dp,
                        shape = CircleShape,
                        ambientColor = if (activeTab == MainTab.HOME) NexGold else NexGreen,
                        spotColor = if (activeTab == MainTab.HOME) NexGold else NexGreen
                    )
                    .clip(CircleShape)
                    .background(Brush.linearGradient(listOf(NexGoldLight, NexGold, NexGreen)))
                    .border(3.dp, NexBg, CircleShape)
                    .clickable { onSelect(MainTab.HOME) },
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = "NEX",
                    fontFamily = OrbitronFamily,
                    fontWeight = FontWeight.ExtraBold,
                    fontSize = 11.5.sp,
                    letterSpacing = 0.8.sp,
                    color = NexGoldInk
                )
            }
        }
    }
}

@Composable
private fun NavItem(
    label: String,
    icon: ImageVector,
    active: Boolean,
    onClick: () -> Unit,
    testTag: String,
    modifier: Modifier = Modifier
) {
    val color = if (active) NexGreen else NexTextDim
    Column(
        modifier = modifier
            .testTag(testTag)
            .heightIn(min = 48.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(if (active) NexGreen.copy(alpha = 0.09f) else Color.Transparent)
            .clickable(onClick = onClick)
            .padding(vertical = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center
    ) {
        Icon(
            imageVector = icon,
            contentDescription = label,
            tint = color,
            modifier = Modifier.size(19.dp)
        )
        Spacer(Modifier.height(2.dp))
        Text(
            text = label.uppercase(),
            fontFamily = OrbitronFamily,
            fontWeight = FontWeight.Bold,
            fontSize = 8.5.sp,
            letterSpacing = 0.5.sp,
            color = color,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
        if (active) {
            Spacer(Modifier.height(2.dp))
            Box(
                modifier = Modifier
                    .width(14.dp)
                    .height(2.dp)
                    .clip(RoundedCornerShape(999.dp))
                    .background(NexGreen)
            )
        }
    }
}
