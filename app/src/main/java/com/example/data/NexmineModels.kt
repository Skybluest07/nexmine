package com.example.data

import com.example.domain.NexmineEconomy

enum class MainTab { SHOP, STATS, HOME, TEAM, TASKS }
enum class TasksSubTab { GAMES, TASKS, MILESTONES, HISTORY }
enum class HistorySubTab { LEDGER, MINING, GAMES, WITHDRAWALS, PURCHASES }

data class UserProfile(
    val accountId: String = "10042819",
    val displayName: String = "NEXMINE Miner",
    val username: String = "miner",
    val tonBalance: Double = 0.0,
    val hashes: Double = 0.0,
    val nova: Long = 0L,
    val baseMiningPower: Long = NexmineEconomy.DEFAULT_POWER,
    val purchasedMiningPower: Long = 0L,
    val bonusMiningPower: Long = 0L,
    val giftClaimed: Boolean = false,
    val connectedWallet: String = "",
    val notificationsMuted: Boolean = false,
    val notifyMiningReady: Boolean = true,
    val notifyReferrals: Boolean = true,
    val notifyTasks: Boolean = true,
    val notifyPayments: Boolean = true,
    val notifyAnnouncements: Boolean = true
)

data class ActiveMiningSession(
    val id: String,
    val startedAtMs: Long,
    val claimReadyAtMs: Long,
    val sessionHours: Int = NexmineEconomy.DEFAULT_SESSION_HOURS,
    val powerSnapshot: Long = NexmineEconomy.DEFAULT_POWER,
    val estimatedHashes: Double = 0.0
)

data class MiningSessionRecord(
    val id: String,
    val startedAtMs: Long,
    val claimedAtMs: Long,
    val hashesEarned: Double,
    val novaEarned: Long,
    val powerSnapshot: Long,
    val sessionHours: Int
)

data class LedgerEntry(
    val id: String,
    val txType: String,
    val asset: String, // "TON" | "HASHES" | "NOVA"
    val amount: Double,
    val balanceAfter: Double,
    val description: String,
    val createdAtMs: Long
)

data class GameRecord(
    val id: String,
    val game: String, // "slots" | "dice"
    val result: String,
    val reward: Long,
    val playedAtMs: Long
)

data class WithdrawalRecord(
    val id: String,
    val amountTon: Double,
    val walletAddress: String,
    val status: String, // "pending" | "approved" | "rejected"
    val requestedAtMs: Long
)

data class ShopOrder(
    val orderId: String,
    val tierId: String,
    val tierLabel: String,
    val novaPower: Long,
    val expectedAmountTon: Double,
    val paymentReference: String,
    val paymentStatus: String, // "waiting_confirmation" | "payment_detected" | "verifying" | "confirmed" | "failed" | "expired"
    val createdAtMs: Long,
    val expiresAtMs: Long,
    val bocPayload: String = "",
    val failureReason: String = ""
)

data class ReferralMember(
    val id: String,
    val name: String,
    val activeDaysThisMonth: Int,
    val status: String // "active" | "pending"
)

data class AppNotification(
    val id: String,
    val category: String, // "mining" | "referral" | "task" | "rank" | "payment" | "announcement" | "system"
    val title: String,
    val body: String,
    val createdAtMs: Long,
    val readAtMs: Long? = null
)

data class PersistedState(
    val user: UserProfile = UserProfile(),
    val activeMining: ActiveMiningSession? = null,
    val miningHistory: List<MiningSessionRecord> = emptyList(),
    val ledger: List<LedgerEntry> = emptyList(),
    val gamesHistory: List<GameRecord> = emptyList(),
    val withdrawals: List<WithdrawalRecord> = emptyList(),
    val orders: List<ShopOrder> = emptyList(),
    val activeOrderId: String? = null,
    val referrals: List<ReferralMember> = emptyList(),
    val milestonesClaimed: Set<Int> = emptySet(),
    val completedTasks: Set<String> = emptySet(),
    val streakMonth: String = "",
    val streakClaimedDays: Set<Int> = emptySet(),
    val slotNextAvailableAtMs: Long = 0L,
    val slotSpinsTodayDay: String = "",
    val slotSpinsTodayCount: Int = 0,
    val lastSlotReels: List<String> = listOf("N", "X", "M"),
    val diceLastRolledDay: String = "",
    val diceTodayValue: Int = 6,
    val diceTodayReward: Long = 0L,
    val notifications: List<AppNotification> = emptyList(),
    val soundEnabled: Boolean = false,
    val hapticsEnabled: Boolean = true
)

data class ToastMessage(
    val id: Long,
    val message: String,
    val kind: String = "ok" // "ok" | "gold" | "err"
)

data class StatsChartPoint(
    val dateKey: String,
    val hashes: Double,
    val sessions: Int
)

data class NexmineUiState(
    val loaded: Boolean = false,
    val data: PersistedState = PersistedState(),
    val tab: MainTab = MainTab.HOME,
    val tasksSub: TasksSubTab = TasksSubTab.GAMES,
    val histSub: HistorySubTab = HistorySubTab.LEDGER,
    val nowMs: Long = System.currentTimeMillis(),
    val showGift: Boolean = false,
    val showStreak: Boolean = false,
    val showSwap: Boolean = false,
    val showWithdraw: Boolean = false,
    val showNotifications: Boolean = false,
    val showSettings: Boolean = false,
    val showWalletDialog: Boolean = false,
    val spinningSlots: Boolean = false,
    val displayReels: List<String> = listOf("N", "X", "M"),
    val lastSlotWin: Long? = null,
    val rollingDice: Boolean = false,
    val displayDiceValue: Int = 6,
    val lastDiceWin: Long? = null,
    val claimBurstKey: Int = 0,
    val statsRange: String = "30d", // "7d" | "30d" | "90d" | "all"
    val statsCategory: String = "all",
    val statsPage: Int = 0,
    val toast: ToastMessage? = null
) {
    val activeOrder: ShopOrder?
        get() = data.activeOrderId?.let { id -> data.orders.firstOrNull { it.orderId == id } }

    val unreadCount: Int
        get() = data.notifications.count { it.readAtMs == null }

    val qualifiedFriends: Int
        get() = data.referrals.count { it.status == "active" }

    val pendingFriends: Int
        get() = data.referrals.count { it.status != "active" }
}
