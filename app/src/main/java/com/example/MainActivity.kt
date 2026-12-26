package com.example

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.example.data.HistorySubTab
import com.example.data.MainTab
import com.example.data.TasksSubTab
import com.example.domain.NexmineEconomy
import com.example.ui.NexmineViewModel
import com.example.ui.components.CyberBackground
import com.example.ui.components.NexBottomNav
import com.example.ui.components.NexToastBanner
import com.example.ui.components.NexTopHeader
import com.example.ui.screens.GiftPopupDialog
import com.example.ui.screens.HomeScreen
import com.example.ui.screens.NotificationsSheet
import com.example.ui.screens.SettingsSheet
import com.example.ui.screens.ShopScreen
import com.example.ui.screens.StatsScreen
import com.example.ui.screens.StreakPopupDialog
import com.example.ui.screens.SwapSheet
import com.example.ui.screens.TasksScreen
import com.example.ui.screens.TeamScreen
import com.example.ui.screens.WalletConnectDialog
import com.example.ui.screens.WithdrawSheet
import com.example.ui.theme.NexBg
import com.example.ui.theme.NexmineTheme
import com.example.util.Formatters

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(NexBg.toArgb()),
            navigationBarStyle = SystemBarStyle.dark(NexBg.toArgb())
        )
        setContent {
            NexmineTheme {
                NexmineApp()
            }
        }
    }
}

@Composable
fun NexmineApp(vm: NexmineViewModel = viewModel()) {
    val state by vm.state.collectAsStateWithLifecycle()
    val scrollState = rememberScrollState()

    // Scroll back to top on tab switch
    LaunchedEffect(state.tab) {
        scrollState.scrollTo(0)
    }

    val hasSecondaryState = state.tab != MainTab.HOME ||
        state.showGift || state.showStreak || state.showSwap ||
        state.showWithdraw || state.showNotifications || state.showSettings || state.showWalletDialog

    BackHandler(enabled = hasSecondaryState) {
        vm.dismissAnyModalOrGoHome()
    }

    Box(modifier = Modifier.fillMaxSize()) {
        CyberBackground()

        Column(modifier = Modifier.fillMaxSize()) {
            NexTopHeader(
                nova = state.data.user.nova,
                unreadCount = state.unreadCount,
                onWithdrawClick = vm::openWithdraw,
                onNotificationsClick = vm::openNotifications,
                onSettingsClick = vm::openSettings
            )

            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth(),
                contentAlignment = Alignment.TopCenter
            ) {
                Column(
                    modifier = Modifier
                        .widthIn(max = 600.dp)
                        .fillMaxWidth()
                        .verticalScroll(scrollState)
                        .padding(horizontal = 14.dp, vertical = 12.dp)
                ) {
                    when (state.tab) {
                        MainTab.HOME -> HomeScreen(
                            state = state,
                            onStartMining = vm::startMining,
                            onClaimMining = vm::claimMining,
                            onOpenGift = vm::openGift,
                            onOpenStreak = vm::openStreak,
                            onOpenSwap = vm::openSwap,
                            onOpenNotifications = vm::openNotifications,
                            onNavigate = { tab, sub ->
                                vm.selectTab(tab)
                                if (sub != null) vm.selectTasksSub(sub)
                            }
                        )
                        MainTab.SHOP -> ShopScreen(
                            state = state,
                            onOpenWalletDialog = vm::openWalletDialog,
                            onBuyTier = vm::startShopOrder,
                            onDismissOrder = vm::dismissActiveOrder
                        )
                        MainTab.STATS -> StatsScreen(
                            state = state,
                            onRangeChange = vm::setStatsRange,
                            onCategoryChange = vm::setStatsCategory,
                            onPageChange = vm::setStatsPage,
                            onGoHome = { vm.selectTab(MainTab.HOME) }
                        )
                        MainTab.TEAM -> TeamScreen(
                            state = state,
                            onCopyToast = { vm.showToast("Invite link copied!", "ok") },
                            onClaimMilestone = vm::claimMilestone,
                            onOpenAllMilestones = {
                                vm.selectTab(MainTab.TASKS)
                                vm.selectTasksSub(TasksSubTab.MILESTONES)
                            }
                        )
                        MainTab.TASKS -> TasksScreen(
                            state = state,
                            onSelectSub = vm::selectTasksSub,
                            onSelectHistSub = vm::selectHistSub,
                            onSpinSlots = vm::spinSlots,
                            onRollDice = vm::rollDice,
                            onClaimTask = vm::claimTask,
                            onClaimMilestone = vm::claimMilestone,
                            onOpenSettings = vm::openSettings
                        )
                    }
                    // Reserve generous space above floating bottom navigation bar & NEX orb
                    Spacer(Modifier.height(104.dp))
                }
            }
        }

        // Floating 5-item bottom navigation with elevated center NEX orb
        NexBottomNav(
            activeTab = state.tab,
            onSelect = vm::selectTab,
            modifier = Modifier.align(Alignment.BottomCenter)
        )

        // Toast overlay
        AnimatedVisibility(
            visible = state.toast != null,
            enter = slideInVertically { -it } + fadeIn(),
            exit = slideOutVertically { -it } + fadeOut(),
            modifier = Modifier
                .align(Alignment.TopCenter)
                .padding(top = 74.dp)
                .widthIn(max = 460.dp)
        ) {
            state.toast?.let { NexToastBanner(it.message, it.kind) }
        }

        // Dialogs & bottom sheets
        if (state.showGift) {
            GiftPopupDialog(
                welcomeTon = NexmineEconomy.WELCOME_TON,
                alreadyClaimed = state.data.user.giftClaimed,
                onClaim = { vm.claimWelcomeGift() },
                onDismiss = vm::closeGift
            )
        }

        if (state.showStreak) {
            StreakPopupDialog(
                claimedDays = state.data.streakClaimedDays,
                monthKey = state.data.streakMonth.ifBlank { Formatters.utcMonthKey(state.nowMs) },
                todayDay = Formatters.utcDayOfMonth(state.nowMs),
                onClaim = vm::claimStreak,
                onDismiss = vm::closeStreak
            )
        }

        if (state.showSwap) {
            SwapSheet(
                hashes = state.data.user.hashes,
                onSwap = vm::swapHashes,
                onDismiss = vm::closeSwap
            )
        }

        if (state.showWithdraw) {
            WithdrawSheet(
                tonBalance = state.data.user.tonBalance,
                qualifiedFriends = state.qualifiedFriends,
                connectedWallet = state.data.user.connectedWallet,
                onWithdraw = vm::requestWithdraw,
                onGoSwap = vm::openSwap,
                onGoTeam = { vm.selectTab(MainTab.TEAM) },
                onViewHistory = {
                    vm.selectTab(MainTab.TASKS)
                    vm.selectTasksSub(TasksSubTab.HISTORY)
                    vm.selectHistSub(HistorySubTab.WITHDRAWALS)
                },
                onDismiss = vm::closeWithdraw
            )
        }

        if (state.showNotifications) {
            NotificationsSheet(
                items = state.data.notifications,
                unreadCount = state.unreadCount,
                onMarkRead = vm::markNotificationRead,
                onMarkAllRead = vm::markAllNotificationsRead,
                onOpenSettings = vm::openSettings,
                onDismiss = vm::closeNotifications
            )
        }

        if (state.showSettings) {
            SettingsSheet(
                user = state.data.user,
                soundEnabled = state.data.soundEnabled,
                hapticsEnabled = state.data.hapticsEnabled,
                onToggleSound = vm::toggleSound,
                onTestSound = vm::testSound,
                onToggleHaptics = vm::toggleHaptics,
                onUpdatePrefs = vm::updateNotificationPrefs,
                onDismiss = vm::closeSettings
            )
        }

        if (state.showWalletDialog) {
            WalletConnectDialog(
                currentAddress = state.data.user.connectedWallet,
                onSave = vm::connectWallet,
                onDismiss = vm::closeWalletDialog
            )
        }
    }
}
