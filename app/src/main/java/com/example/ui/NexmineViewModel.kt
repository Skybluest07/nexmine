package com.example.ui

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.example.data.ActiveMiningSession
import com.example.data.AppNotification
import com.example.data.GameRecord
import com.example.data.HistorySubTab
import com.example.data.LedgerEntry
import com.example.data.MainTab
import com.example.data.MiningSessionRecord
import com.example.data.NexmineRepository
import com.example.data.NexmineUiState
import com.example.data.PersistedState
import com.example.data.ShopOrder
import com.example.data.TasksSubTab
import com.example.data.ToastMessage
import com.example.data.WithdrawalRecord
import com.example.domain.NexmineEconomy
import com.example.util.AudioHaptics
import com.example.util.Formatters
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import java.util.UUID
import kotlin.random.Random

class NexmineViewModel(application: Application) : AndroidViewModel(application) {
    private val repo = NexmineRepository(application)
    private val feedback = AudioHaptics(application)

    private val _state = MutableStateFlow(NexmineUiState())
    val state: StateFlow<NexmineUiState> = _state.asStateFlow()

    private var toastSeq = 0L

    init {
        viewModelScope.launch {
            val loaded = normalizeMonth(repo.loadState())
            _state.update {
                it.copy(
                    loaded = true,
                    data = loaded,
                    displayReels = loaded.lastSlotReels,
                    displayDiceValue = loaded.diceTodayValue,
                    nowMs = System.currentTimeMillis()
                )
            }
            // Auto-prompt daily streak check-in or welcome gift on launch like the web app
            delay(850)
            val current = _state.value.data
            val today = Formatters.utcDayOfMonth()
            val canClaimStreak = today !in current.streakClaimedDays
            if (canClaimStreak) {
                _state.update { it.copy(showStreak = true) }
            } else if (!current.user.giftClaimed) {
                _state.update { it.copy(showGift = true) }
            }
        }
        // 1-second live wall-clock ticker for mining countdown & slot cooldown
        viewModelScope.launch {
            while (true) {
                delay(1_000)
                _state.update { it.copy(nowMs = System.currentTimeMillis()) }
            }
        }
    }

    private fun normalizeMonth(state: PersistedState): PersistedState {
        val month = Formatters.utcMonthKey()
        return if (state.streakMonth != month) {
            state.copy(streakMonth = month, streakClaimedDays = emptySet())
        } else state
    }

    private fun persist(transform: (PersistedState) -> PersistedState) {
        val next = transform(_state.value.data)
        _state.update { it.copy(data = next) }
        viewModelScope.launch { repo.saveState(next) }
    }

    fun showToast(message: String, kind: String = "ok") {
        val id = ++toastSeq
        _state.update { it.copy(toast = ToastMessage(id, message, kind)) }
        viewModelScope.launch {
            delay(3_200)
            _state.update { cur -> if (cur.toast?.id == id) cur.copy(toast = null) else cur }
        }
    }

    fun selectTab(tab: MainTab) {
        feedback.vibrate(_state.value.data.hapticsEnabled)
        _state.update { it.copy(tab = tab) }
    }

    fun selectTasksSub(sub: TasksSubTab) {
        _state.update { it.copy(tasksSub = sub) }
    }

    fun selectHistSub(sub: HistorySubTab) {
        _state.update { it.copy(histSub = sub) }
    }

    fun setStatsRange(range: String) {
        _state.update { it.copy(statsRange = range) }
    }

    fun setStatsCategory(category: String) {
        _state.update { it.copy(statsCategory = category, statsPage = 0) }
    }

    fun setStatsPage(page: Int) {
        _state.update { it.copy(statsPage = page.coerceAtLeast(0)) }
    }

    // ── Modals & Sheets ────────────────────────────────────────────────────────
    fun openGift() = _state.update { it.copy(showGift = true) }
    fun closeGift() = _state.update { it.copy(showGift = false) }
    fun openStreak() = _state.update { it.copy(showStreak = true) }
    fun closeStreak() {
        val giftPending = !_state.value.data.user.giftClaimed
        _state.update { it.copy(showStreak = false) }
        if (giftPending) {
            viewModelScope.launch {
                delay(250)
                _state.update { it.copy(showGift = true) }
            }
        }
    }

    fun openSwap() = _state.update { it.copy(showSwap = true) }
    fun closeSwap() = _state.update { it.copy(showSwap = false) }
    fun openWithdraw() = _state.update { it.copy(showWithdraw = true) }
    fun closeWithdraw() = _state.update { it.copy(showWithdraw = false) }
    fun openNotifications() = _state.update { it.copy(showNotifications = true) }
    fun closeNotifications() = _state.update { it.copy(showNotifications = false) }
    fun openSettings() = _state.update { it.copy(showSettings = true) }
    fun closeSettings() = _state.update { it.copy(showSettings = false) }
    fun openWalletDialog() = _state.update { it.copy(showWalletDialog = true) }
    fun closeWalletDialog() = _state.update { it.copy(showWalletDialog = false) }

    fun dismissAnyModalOrGoHome(): Boolean {
        val s = _state.value
        return when {
            s.showWalletDialog -> { closeWalletDialog(); true }
            s.showSettings -> { closeSettings(); true }
            s.showNotifications -> { closeNotifications(); true }
            s.showWithdraw -> { closeWithdraw(); true }
            s.showSwap -> { closeSwap(); true }
            s.showStreak -> { closeStreak(); true }
            s.showGift -> { closeGift(); true }
            s.tab != MainTab.HOME -> { selectTab(MainTab.HOME); true }
            else -> false
        }
    }

    // ── Mining Actions ─────────────────────────────────────────────────────────
    fun startMining() {
        val cur = _state.value.data
        if (cur.activeMining != null) {
            showToast("Mining session already active.", "err")
            return
        }
        val u = cur.user
        val basePower = maxOf(u.baseMiningPower, NexmineEconomy.miningPowerFromNova(u.nova))
        val metrics = NexmineEconomy.calculateMiningMetrics(
            basePower = basePower,
            purchasedPower = u.purchasedMiningPower,
            bonusPower = u.bonusMiningPower
        )
        val now = System.currentTimeMillis()
        val session = ActiveMiningSession(
            id = UUID.randomUUID().toString(),
            startedAtMs = now,
            claimReadyAtMs = now + NexmineEconomy.DEFAULT_SESSION_HOURS * 3_600_000L,
            sessionHours = NexmineEconomy.DEFAULT_SESSION_HOURS,
            powerSnapshot = metrics.totalPower,
            estimatedHashes = metrics.hashesPerSession
        )
        persist { it.copy(activeMining = session) }
        feedback.vibrate(cur.hapticsEnabled, heavy = true)
        feedback.playTone("tap", cur.soundEnabled)
        showToast("Mining session started!", "ok")
    }

    fun claimMining() {
        val cur = _state.value.data
        val active = cur.activeMining ?: return
        val now = System.currentTimeMillis()
        if (active.claimReadyAtMs > now) {
            showToast("Session not claimable yet.", "err")
            return
        }
        val u = cur.user
        val prevTier = NexmineEconomy.tierFromNova(u.nova)
        val newHashes = NexmineEconomy.round(u.hashes + active.estimatedHashes, 8)
        val newNova = u.nova + NexmineEconomy.NOVA_PER_CLAIM
        val newBasePower = maxOf(u.baseMiningPower, NexmineEconomy.miningPowerFromNova(newNova))
        val nextTier = NexmineEconomy.tierFromNova(newNova)

        val record = MiningSessionRecord(
            id = active.id,
            startedAtMs = active.startedAtMs,
            claimedAtMs = now,
            hashesEarned = active.estimatedHashes,
            novaEarned = NexmineEconomy.NOVA_PER_CLAIM,
            powerSnapshot = active.powerSnapshot,
            sessionHours = active.sessionHours
        )
        val hashEntry = LedgerEntry(
            id = UUID.randomUUID().toString(),
            txType = "mining_claim",
            asset = "HASHES",
            amount = active.estimatedHashes,
            balanceAfter = newHashes,
            description = "Mining claim (${Formatters.fmtInt(active.powerSnapshot)} power · ${active.sessionHours}h)",
            createdAtMs = now
        )
        val novaEntry = LedgerEntry(
            id = UUID.randomUUID().toString(),
            txType = "mining_claim",
            asset = "NOVA",
            amount = NexmineEconomy.NOVA_PER_CLAIM.toDouble(),
            balanceAfter = newNova.toDouble(),
            description = "Mining session NXP reward",
            createdAtMs = now
        )
        val newNotifs = buildList {
            add(
                AppNotification(
                    id = UUID.randomUUID().toString(),
                    category = "mining",
                    title = "Mining Claimed",
                    body = "Claimed +${Formatters.fmtDec(active.estimatedHashes, 6)} H and +${Formatters.fmtInt(NexmineEconomy.NOVA_PER_CLAIM)} NXP.",
                    createdAtMs = now
                )
            )
            if (nextTier.power > prevTier.power) {
                add(
                    AppNotification(
                        id = UUID.randomUUID().toString(),
                        category = "rank",
                        title = "Tier Upgraded: ${nextTier.label}",
                        body = "Your base mining power increased to ${Formatters.fmtInt(nextTier.power)} PWR.",
                        createdAtMs = now
                    )
                )
            }
        }

        persist {
            it.copy(
                user = u.copy(hashes = newHashes, nova = newNova, baseMiningPower = newBasePower),
                activeMining = null,
                miningHistory = listOf(record) + it.miningHistory,
                ledger = listOf(hashEntry, novaEntry) + it.ledger,
                notifications = newNotifs + it.notifications
            )
        }
        _state.update { it.copy(claimBurstKey = it.claimBurstKey + 1) }
        feedback.vibrate(cur.hapticsEnabled, heavy = true)
        feedback.playTone(if (nextTier.power > prevTier.power) "achievement" else "claim", cur.soundEnabled)
        showToast(
            if (nextTier.power > prevTier.power) {
                "Tier upgraded: ${nextTier.label}! +${Formatters.fmtDec(active.estimatedHashes, 6)} H"
            } else {
                "Claimed +${Formatters.fmtDec(active.estimatedHashes, 6)} H & +${NexmineEconomy.NOVA_PER_CLAIM} NXP!"
            },
            "gold"
        )
    }

    // ── Welcome Gift & Daily Streak ────────────────────────────────────────────
    fun claimWelcomeGift(): Result<Double> {
        val cur = _state.value.data
        if (cur.user.giftClaimed) return Result.success(NexmineEconomy.WELCOME_TON)
        val now = System.currentTimeMillis()
        val u = cur.user
        val newTon = NexmineEconomy.round(u.tonBalance + NexmineEconomy.WELCOME_TON, 8)
        persist {
            it.copy(
                user = u.copy(tonBalance = newTon, giftClaimed = true),
                ledger = listOf(
                    LedgerEntry(
                        id = UUID.randomUUID().toString(),
                        txType = "welcome_bonus",
                        asset = "TON",
                        amount = NexmineEconomy.WELCOME_TON,
                        balanceAfter = newTon,
                        description = "Welcome starter gift bonus",
                        createdAtMs = now
                    )
                ) + it.ledger,
                notifications = listOf(
                    AppNotification(
                        id = UUID.randomUUID().toString(),
                        category = "system",
                        title = "Welcome Gift Unlocked",
                        body = "+${Formatters.fmtDec(NexmineEconomy.WELCOME_TON, 2)} TON credited to your balance.",
                        createdAtMs = now
                    )
                ) + it.notifications
            )
        }
        feedback.vibrate(cur.hapticsEnabled, heavy = true)
        feedback.playTone("achievement", cur.soundEnabled)
        return Result.success(NexmineEconomy.WELCOME_TON)
    }

    fun claimStreak(day: Int): Pair<Long, Double>? {
        val cur = normalizeMonth(_state.value.data)
        val today = Formatters.utcDayOfMonth()
        if (day != today || day in cur.streakClaimedDays) {
            showToast("You can only claim today's reward once.", "err")
            return null
        }
        val reward = NexmineEconomy.STREAK_SCHEDULE.firstOrNull { it.day == day } ?: return null
        val now = System.currentTimeMillis()
        val u = cur.user
        val newNova = u.nova + reward.nova
        val newTon = NexmineEconomy.round(u.tonBalance + reward.ton, 8)
        val newBase = maxOf(u.baseMiningPower, NexmineEconomy.miningPowerFromNova(newNova))
        val newEntries = buildList {
            if (reward.nova > 0L) {
                add(
                    LedgerEntry(
                        id = UUID.randomUUID().toString(),
                        txType = "streak_reward",
                        asset = "NOVA",
                        amount = reward.nova.toDouble(),
                        balanceAfter = newNova.toDouble(),
                        description = "Daily check-in Day $day",
                        createdAtMs = now
                    )
                )
            }
            if (reward.ton > 0.0) {
                add(
                    LedgerEntry(
                        id = UUID.randomUUID().toString(),
                        txType = "streak_reward",
                        asset = "TON",
                        amount = reward.ton,
                        balanceAfter = newTon,
                        description = "Daily check-in Day $day",
                        createdAtMs = now
                    )
                )
            }
        }
        persist {
            it.copy(
                user = u.copy(nova = newNova, tonBalance = newTon, baseMiningPower = newBase),
                streakMonth = Formatters.utcMonthKey(),
                streakClaimedDays = it.streakClaimedDays + day,
                ledger = newEntries + it.ledger
            )
        }
        feedback.vibrate(cur.hapticsEnabled)
        feedback.playTone("reward", cur.soundEnabled)
        return reward.nova to reward.ton
    }

    // ── Swap & Withdraw ────────────────────────────────────────────────────────
    fun swapHashes(amountHashes: Double): Double? {
        val cur = _state.value.data
        val u = cur.user
        if (!amountHashes.isFinite() || amountHashes <= 0.0 || amountHashes > u.hashes + 1e-12) {
            return null
        }
        val safeAmt = minOf(amountHashes, u.hashes)
        val tonOut = NexmineEconomy.hashesToTon(safeAmt)
        val newHashes = NexmineEconomy.round((u.hashes - safeAmt).coerceAtLeast(0.0), 8)
        val newTon = NexmineEconomy.round(u.tonBalance + tonOut, 8)
        val now = System.currentTimeMillis()
        persist {
            it.copy(
                user = u.copy(hashes = newHashes, tonBalance = newTon),
                ledger = listOf(
                    LedgerEntry(
                        id = UUID.randomUUID().toString(),
                        txType = "swap_credit",
                        asset = "TON",
                        amount = tonOut,
                        balanceAfter = newTon,
                        description = "Swapped ${Formatters.fmtDec(safeAmt, 6)} H to TON",
                        createdAtMs = now
                    ),
                    LedgerEntry(
                        id = UUID.randomUUID().toString(),
                        txType = "swap_debit",
                        asset = "HASHES",
                        amount = -safeAmt,
                        balanceAfter = newHashes,
                        description = "Swap to TON",
                        createdAtMs = now
                    )
                ) + it.ledger
            )
        }
        feedback.vibrate(cur.hapticsEnabled)
        feedback.playTone("reward", cur.soundEnabled)
        showToast("Swapped for +${Formatters.fmtDec(tonOut, 6)} TON!", "ok")
        return tonOut
    }

    fun requestWithdraw(amountTon: Double, walletAddress: String): String? {
        val cur = _state.value.data
        val u = cur.user
        val qualified = cur.referrals.count { it.status == "active" }
        if (qualified < NexmineEconomy.REQUIRED_ACTIVE_REFERRALS) {
            return "Need ${NexmineEconomy.REQUIRED_ACTIVE_REFERRALS} active referrals to unlock payouts."
        }
        if (!amountTon.isFinite() || amountTon < NexmineEconomy.MIN_WITHDRAW_TON) {
            return "Minimum withdrawal is ${NexmineEconomy.MIN_WITHDRAW_TON} TON."
        }
        if (amountTon > u.tonBalance + 1e-12) {
            return "Amount exceeds your TON balance."
        }
        if (!NexmineEconomy.isValidTonAddress(walletAddress)) {
            return "Enter a valid TON wallet address (UQ..., EQ..., or raw 0:...)."
        }
        val safeAmt = minOf(amountTon, u.tonBalance)
        val newTon = NexmineEconomy.round((u.tonBalance - safeAmt).coerceAtLeast(0.0), 8)
        val now = System.currentTimeMillis()
        val req = WithdrawalRecord(
            id = UUID.randomUUID().toString(),
            amountTon = safeAmt,
            walletAddress = walletAddress.trim(),
            status = "pending",
            requestedAtMs = now
        )
        persist {
            it.copy(
                user = u.copy(tonBalance = newTon),
                withdrawals = listOf(req) + it.withdrawals,
                ledger = listOf(
                    LedgerEntry(
                        id = UUID.randomUUID().toString(),
                        txType = "withdraw_debit",
                        asset = "TON",
                        amount = -safeAmt,
                        balanceAfter = newTon,
                        description = "Withdrawal queued (${walletAddress.trim().take(10)}...)",
                        createdAtMs = now
                    )
                ) + it.ledger,
                notifications = listOf(
                    AppNotification(
                        id = UUID.randomUUID().toString(),
                        category = "payment",
                        title = "Withdrawal Queued",
                        body = "${Formatters.fmtDec(safeAmt, 4)} TON payout request is pending review.",
                        createdAtMs = now
                    )
                ) + it.notifications
            )
        }
        feedback.vibrate(cur.hapticsEnabled, heavy = true)
        feedback.playTone("reward", cur.soundEnabled)
        showToast("Withdrawal request submitted for review.", "gold")
        return null
    }

    // ── Wallet & Shop Order Intent ─────────────────────────────────────────────
    fun connectWallet(address: String): String? {
        val trimmed = address.trim()
        if (trimmed.isNotEmpty() && !NexmineEconomy.isValidTonAddress(trimmed)) {
            return "Enter a valid TON address (UQ..., EQ..., kQ..., 0Q..., or 0:...)."
        }
        persist { it.copy(user = it.user.copy(connectedWallet = trimmed)) }
        closeWalletDialog()
        showToast(if (trimmed.isNotEmpty()) "TON wallet linked locally." else "Wallet disconnected.", "ok")
        return null
    }

    fun startShopOrder(tier: NexmineEconomy.ShopTier) {
        val wallet = _state.value.data.user.connectedWallet
        if (wallet.isBlank()) {
            showToast("Connect your TON wallet first.", "gold")
            openWalletDialog()
            return
        }
        val now = System.currentTimeMillis()
        val ref = "NXM-${UUID.randomUUID().toString().take(8).uppercase()}"
        val boc = NexmineEconomy.buildTextCommentPayload(ref)
        val order = ShopOrder(
            orderId = UUID.randomUUID().toString(),
            tierId = tier.id,
            tierLabel = tier.label,
            novaPower = tier.novaPower,
            expectedAmountTon = tier.priceTon,
            paymentReference = ref,
            paymentStatus = "waiting_confirmation",
            createdAtMs = now,
            expiresAtMs = now + NexmineEconomy.ORDER_TTL_MINUTES * 60_000L,
            bocPayload = boc
        )
        persist {
            it.copy(
                orders = listOf(order) + it.orders,
                activeOrderId = order.orderId
            )
        }
        feedback.vibrate(_state.value.data.hapticsEnabled)
        // TODO: Integrate TonConnect Android wallet signing and server-side TON Center verification.
        showToast("Order $ref created — awaiting on-chain TON verification.", "gold")
    }

    fun dismissActiveOrder() {
        persist { it.copy(activeOrderId = null) }
    }

    // ── Mini-Games (Slots & Daily Dice) ────────────────────────────────────────
    fun spinSlots() {
        val snap = _state.value
        val cur = snap.data
        if (snap.spinningSlots) return
        val now = System.currentTimeMillis()
        if (cur.slotNextAvailableAtMs > now) {
            showToast("Slots cooling down.", "err")
            return
        }
        val todayKey = Formatters.utcDayKey(now)
        val spinsToday = if (cur.slotSpinsTodayDay == todayKey) cur.slotSpinsTodayCount else 0
        if (spinsToday >= NexmineEconomy.MAX_DAILY_SLOT_SPINS) {
            showToast("Daily spin limit reached (${NexmineEconomy.MAX_DAILY_SLOT_SPINS}/day).", "err")
            return
        }

        _state.update { it.copy(spinningSlots = true, lastSlotWin = null) }
        feedback.vibrate(cur.hapticsEnabled)

        viewModelScope.launch {
            repeat(8) {
                val randomReels = List(3) {
                    NexmineEconomy.SLOT_SYMBOLS[Random.nextInt(NexmineEconomy.SLOT_SYMBOLS.size)]
                }
                _state.update { it.copy(displayReels = randomReels) }
                delay(105)
            }
            val outcome = NexmineEconomy.rollSlots()
            val cooldownSec = Random.nextInt(
                NexmineEconomy.SLOT_COOLDOWN_MIN_SEC,
                NexmineEconomy.SLOT_COOLDOWN_MAX_SEC + 1
            )
            val finishMs = System.currentTimeMillis()
            val nextAvail = finishMs + cooldownSec * 1_000L
            val u = _state.value.data.user
            val newNova = u.nova + outcome.reward
            val newBase = maxOf(u.baseMiningPower, NexmineEconomy.miningPowerFromNova(newNova))
            val gameRec = GameRecord(
                id = UUID.randomUUID().toString(),
                game = "slots",
                result = outcome.reels.joinToString(" · "),
                reward = outcome.reward,
                playedAtMs = finishMs
            )
            persist {
                it.copy(
                    user = u.copy(nova = newNova, baseMiningPower = newBase),
                    slotNextAvailableAtMs = nextAvail,
                    slotSpinsTodayDay = todayKey,
                    slotSpinsTodayCount = spinsToday + 1,
                    lastSlotReels = outcome.reels,
                    gamesHistory = listOf(gameRec) + it.gamesHistory,
                    ledger = if (outcome.reward > 0L) {
                        listOf(
                            LedgerEntry(
                                id = UUID.randomUUID().toString(),
                                txType = "slot_win",
                                asset = "NOVA",
                                amount = outcome.reward.toDouble(),
                                balanceAfter = newNova.toDouble(),
                                description = "Slot win (${outcome.reels.joinToString(" ")})",
                                createdAtMs = finishMs
                            )
                        ) + it.ledger
                    } else it.ledger
                )
            }
            _state.update {
                it.copy(
                    spinningSlots = false,
                    displayReels = outcome.reels,
                    lastSlotWin = outcome.reward
                )
            }
            if (outcome.reward > 0L) {
                feedback.vibrate(_state.value.data.hapticsEnabled, heavy = true)
                feedback.playTone("reward", _state.value.data.soundEnabled)
                showToast("Slots win: +${outcome.reward} NXP!", "gold")
            } else {
                showToast("No match this spin. Try again after cooldown!", "ok")
            }
        }
    }

    fun rollDice() {
        val snap = _state.value
        val cur = snap.data
        val todayKey = Formatters.utcDayKey()
        if (snap.rollingDice || cur.diceLastRolledDay == todayKey) return

        _state.update { it.copy(rollingDice = true, lastDiceWin = null) }
        feedback.vibrate(cur.hapticsEnabled)

        viewModelScope.launch {
            repeat(7) {
                _state.update { it.copy(displayDiceValue = Random.nextInt(1, 7)) }
                delay(115)
            }
            val rolled = Random.nextInt(1, 7)
            val reward = NexmineEconomy.diceReward(rolled)
            val now = System.currentTimeMillis()
            val u = _state.value.data.user
            val newNova = u.nova + reward
            val newBase = maxOf(u.baseMiningPower, NexmineEconomy.miningPowerFromNova(newNova))
            persist {
                it.copy(
                    user = u.copy(nova = newNova, baseMiningPower = newBase),
                    diceLastRolledDay = todayKey,
                    diceTodayValue = rolled,
                    diceTodayReward = reward,
                    gamesHistory = listOf(
                        GameRecord(
                            id = UUID.randomUUID().toString(),
                            game = "dice",
                            result = "Rolled $rolled",
                            reward = reward,
                            playedAtMs = now
                        )
                    ) + it.gamesHistory,
                    ledger = listOf(
                        LedgerEntry(
                            id = UUID.randomUUID().toString(),
                            txType = "dice_roll",
                            asset = "NOVA",
                            amount = reward.toDouble(),
                            balanceAfter = newNova.toDouble(),
                            description = "Daily dice roll ($rolled)",
                            createdAtMs = now
                        )
                    ) + it.ledger
                )
            }
            _state.update {
                it.copy(
                    rollingDice = false,
                    displayDiceValue = rolled,
                    lastDiceWin = reward
                )
            }
            feedback.vibrate(_state.value.data.hapticsEnabled, heavy = true)
            feedback.playTone("reward", _state.value.data.soundEnabled)
            showToast("Rolled $rolled! +$reward NXP", "gold")
        }
    }

    // ── Tasks & Milestones ─────────────────────────────────────────────────────
    fun claimTask(task: NexmineEconomy.TaskDefinition) {
        val cur = _state.value.data
        if (task.id in cur.completedTasks) return
        val now = System.currentTimeMillis()
        val u = cur.user
        val newNova = u.nova + task.reward
        val newBase = maxOf(u.baseMiningPower, NexmineEconomy.miningPowerFromNova(newNova))
        persist {
            it.copy(
                user = u.copy(nova = newNova, baseMiningPower = newBase),
                completedTasks = it.completedTasks + task.id,
                ledger = listOf(
                    LedgerEntry(
                        id = UUID.randomUUID().toString(),
                        txType = "task_reward",
                        asset = "NOVA",
                        amount = task.reward.toDouble(),
                        balanceAfter = newNova.toDouble(),
                        description = "Task completed: ${task.label}",
                        createdAtMs = now
                    )
                ) + it.ledger
            )
        }
        feedback.vibrate(cur.hapticsEnabled)
        feedback.playTone("reward", cur.soundEnabled)
        showToast("Task completed: +${Formatters.fmtInt(task.reward)} NXP!", "gold")
    }

    fun claimMilestone(milestone: NexmineEconomy.ReferralMilestone) {
        val cur = _state.value.data
        val qualified = cur.referrals.count { it.status == "active" }
        if (milestone.count in cur.milestonesClaimed || qualified < milestone.count) return
        val now = System.currentTimeMillis()
        val u = cur.user
        val newNova = u.nova + milestone.reward
        val newBase = maxOf(u.baseMiningPower, NexmineEconomy.miningPowerFromNova(newNova))
        persist {
            it.copy(
                user = u.copy(nova = newNova, baseMiningPower = newBase),
                milestonesClaimed = it.milestonesClaimed + milestone.count,
                ledger = listOf(
                    LedgerEntry(
                        id = UUID.randomUUID().toString(),
                        txType = "referral_milestone",
                        asset = "NOVA",
                        amount = milestone.reward.toDouble(),
                        balanceAfter = newNova.toDouble(),
                        description = "Referral milestone (${milestone.count} active)",
                        createdAtMs = now
                    )
                ) + it.ledger
            )
        }
        feedback.vibrate(cur.hapticsEnabled, heavy = true)
        feedback.playTone("achievement", cur.soundEnabled)
        showToast("Milestone claimed: +${Formatters.fmtInt(milestone.reward)} NXP!", "gold")
    }

    // ── Notifications & Settings ───────────────────────────────────────────────
    fun markNotificationRead(id: String) {
        val now = System.currentTimeMillis()
        persist { cur ->
            cur.copy(notifications = cur.notifications.map {
                if (it.id == id && it.readAtMs == null) it.copy(readAtMs = now) else it
            })
        }
    }

    fun markAllNotificationsRead() {
        val now = System.currentTimeMillis()
        persist { cur ->
            cur.copy(notifications = cur.notifications.map {
                if (it.readAtMs == null) it.copy(readAtMs = now) else it
            })
        }
        showToast("All notifications marked read.", "ok")
    }

    fun toggleSound(enabled: Boolean) {
        persist { it.copy(soundEnabled = enabled) }
        if (enabled) feedback.playTone("tap", enabled = true, force = true)
        showToast(if (enabled) "Sound effects enabled." else "Sound effects muted.", "ok")
    }

    fun testSound() {
        feedback.playTone("reward", enabled = true, force = true)
    }

    fun toggleHaptics(enabled: Boolean) {
        persist { it.copy(hapticsEnabled = enabled) }
        if (enabled) feedback.vibrate(true)
        showToast(if (enabled) "Vibration enabled." else "Vibration disabled.", "ok")
    }

    fun updateNotificationPrefs(
        muted: Boolean? = null,
        miningReady: Boolean? = null,
        referrals: Boolean? = null,
        tasks: Boolean? = null,
        payments: Boolean? = null,
        announcements: Boolean? = null
    ) {
        persist { s ->
            val u = s.user
            s.copy(
                user = u.copy(
                    notificationsMuted = muted ?: u.notificationsMuted,
                    notifyMiningReady = miningReady ?: u.notifyMiningReady,
                    notifyReferrals = referrals ?: u.notifyReferrals,
                    notifyTasks = tasks ?: u.notifyTasks,
                    notifyPayments = payments ?: u.notifyPayments,
                    notifyAnnouncements = announcements ?: u.notifyAnnouncements
                )
            )
        }
        showToast("Preferences saved.", "ok")
    }
}
