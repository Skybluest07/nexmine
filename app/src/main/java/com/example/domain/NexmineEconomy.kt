package com.example.domain

import android.util.Base64
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToLong
import kotlin.random.Random

/**
 * Exact Kotlin port of NEXMINE's shared economy constants & calculation rules
 * (`packages/shared/index.js`) and TON utilities (`apps/web/src/lib/ton.js`).
 */
object NexmineEconomy {
    const val BRAND_NAME = "NEXMINE"
    const val TAGLINE = "Mine. Earn. Grow."
    const val BOT_USERNAME = "GetNexMineBot"
    const val UNIT_POINTS = "NXP"

    const val DEFAULT_SESSION_HOURS = 24
    const val DEFAULT_POWER = 1_000L
    const val NOVA_PER_CLAIM = 1_300L
    const val HASH_TO_TON_RATE = 11.5054
    const val WELCOME_TON = 1.5
    const val REFERRAL_TON = 0.005
    const val REFERRAL_ACTIVE_DAYS_REQUIRED = 10
    const val MIN_WITHDRAW_TON = 2.0
    const val REQUIRED_ACTIVE_REFERRALS = 5
    const val MAX_DAILY_SLOT_SPINS = 20
    const val SLOT_COOLDOWN_MIN_SEC = 25
    const val SLOT_COOLDOWN_MAX_SEC = 7_200
    const val TWO_MATCH_REWARD = 3L
    const val ORDER_TTL_MINUTES = 30L

    data class PowerTier(
        val minNova: Long,
        val power: Long,
        val label: String,
        val emoji: String
    )

    val NOVA_POWER_TIERS = listOf(
        PowerTier(1_000_000L, 50_000L, "Apex", "\u26A1"),
        PowerTier(500_000L, 25_000L, "Elite", "\uD83D\uDC8E"),
        PowerTier(100_000L, 10_000L, "Master", "\uD83D\uDD2E"),
        PowerTier(10_000L, 5_000L, "Advanced", "\uD83C\uDF1F"),
        PowerTier(1_000L, 2_000L, "Rising", "\uD83D\uDD25"),
        PowerTier(0L, 1_000L, "Starter", "\uD83E\uDE99")
    )

    val BASE_RATES = mapOf(
        1_000L to 0.00043458,
        2_000L to 0.00049666,
        5_000L to 0.00057944,
        10_000L to 0.00086916,
        25_000L to 0.00115888,
        50_000L to 0.00173832
    )

    data class ShopTier(
        val id: String,
        val label: String,
        val novaPower: Long,
        val priceTon: Double,
        val dailyTon: Double,
        val monthTon: Double,
        val hot: Boolean = false
    )

    val SHOP_TIERS = listOf(
        ShopTier("tier_1k", "1K Power", 1_000L, 0.5, 0.00200, 0.06000),
        ShopTier("tier_10k", "10K Power", 10_000L, 1.0, 0.00231, 0.06930),
        ShopTier("tier_100k", "100K Power", 100_000L, 3.0, 0.00347, 0.10410, hot = true),
        ShopTier("tier_500k", "500K Power", 500_000L, 8.0, 0.00463, 0.13890),
        ShopTier("tier_1_25m", "1.25M Power", 1_250_000L, 20.0, 0.00694, 0.20820),
        ShopTier("tier_8_75m", "8.75M Power", 8_750_000L, 80.0, 0.04861, 1.45830)
    )

    data class SlotSymbolMeta(val symbol: String, val emoji: String, val label: String, val triple: Long)

    val SLOT_SYMBOLS = listOf("N", "X", "M", "Au", "Ti", "Hz")

    val SLOT_META = mapOf(
        "N" to SlotSymbolMeta("N", "\u26A1", "Bolt", 25L),
        "X" to SlotSymbolMeta("X", "\uD83D\uDC8E", "Diamond", 25L),
        "M" to SlotSymbolMeta("M", "\uD83D\uDD2E", "Orb", 10L),
        "Au" to SlotSymbolMeta("Au", "\uD83C\uDF1F", "Star", 10L),
        "Ti" to SlotSymbolMeta("Ti", "\uD83D\uDD25", "Flame", 10L),
        "Hz" to SlotSymbolMeta("Hz", "\uD83E\uDE99", "Coin", 10L)
    )

    val DICE_REWARDS = mapOf(
        1 to 5L, 2 to 10L, 3 to 15L, 4 to 20L, 5 to 30L, 6 to 50L
    )

    data class TaskDefinition(
        val id: String,
        val label: String,
        val description: String,
        val reward: Long,
        val action: String,
        val url: String,
        val category: String
    )

    val TASKS_LIST = listOf(
        TaskDefinition(
            id = "join_channel",
            label = "Join NEXMINE Announcements",
            description = "Stay updated on mining boosts and platform news.",
            reward = 500L,
            action = "Join",
            url = "https://t.me/GetNexMineBot",
            category = "community"
        ),
        TaskDefinition(
            id = "join_chat",
            label = "Join Community Group",
            description = "Connect with active NEXMINE miners.",
            reward = 500L,
            action = "Join",
            url = "https://t.me/GetNexMineBot",
            category = "community"
        ),
        TaskDefinition(
            id = "start_partner_alpha",
            label = "Explore Partner Channel",
            description = "Check out our ecosystem partner update.",
            reward = 1_000L,
            action = "Open",
            url = "https://t.me/GetNexMineBot",
            category = "partner"
        ),
        TaskDefinition(
            id = "start_partner_beta",
            label = "Share Your Invite Link",
            description = "Invite friends using your referral link in Team.",
            reward = 500L,
            action = "Claim",
            url = "https://t.me/GetNexMineBot",
            category = "growth"
        )
    )

    data class ReferralMilestone(val count: Int, val reward: Long)

    val REFERRAL_MILESTONES = listOf(
        ReferralMilestone(1, 1_200L),
        ReferralMilestone(5, 2_400L),
        ReferralMilestone(25, 6_000L),
        ReferralMilestone(50, 12_000L),
        ReferralMilestone(100, 24_000L)
    )

    data class StreakDay(val day: Int, val nova: Long, val ton: Double)

    val STREAK_SCHEDULE = listOf(
        StreakDay(1, 10L, 0.0),
        StreakDay(2, 0L, 0.005),
        StreakDay(3, 20L, 0.0),
        StreakDay(4, 0L, 0.006),
        StreakDay(5, 40L, 0.0),
        StreakDay(6, 0L, 0.09),
        StreakDay(7, 80L, 0.0),
        StreakDay(8, 0L, 0.003),
        StreakDay(9, 200L, 0.0),
        StreakDay(10, 0L, 0.004),
        StreakDay(11, 400L, 0.0),
        StreakDay(12, 0L, 0.006),
        StreakDay(13, 500L, 0.0),
        StreakDay(14, 0L, 0.009),
        StreakDay(15, 750L, 0.0),
        StreakDay(16, 0L, 0.002),
        StreakDay(17, 1_200L, 0.0),
        StreakDay(18, 0L, 0.01),
        StreakDay(19, 2_000L, 0.0),
        StreakDay(20, 0L, 0.03),
        StreakDay(21, 3_000L, 0.0),
        StreakDay(22, 0L, 0.05),
        StreakDay(23, 4_000L, 0.0),
        StreakDay(24, 0L, 0.005),
        StreakDay(25, 5_000L, 0.0),
        StreakDay(26, 0L, 0.009),
        StreakDay(27, 10_000L, 0.0),
        StreakDay(28, 0L, 0.09),
        StreakDay(29, 0L, 0.1),
        StreakDay(30, 20_000L, 0.0)
    )

    fun round(value: Double, decimals: Int = 8): Double {
        if (!value.isFinite()) return 0.0
        val factor = 10.0.pow(decimals.toDouble())
        return (value * factor).roundToLong().toDouble() / factor
    }

    fun miningPowerFromNova(nova: Long): Long {
        for (tier in NOVA_POWER_TIERS) {
            if (nova >= tier.minNova) return tier.power
        }
        return DEFAULT_POWER
    }

    fun tierFromNova(nova: Long): PowerTier {
        for (tier in NOVA_POWER_TIERS) {
            if (nova >= tier.minNova) return tier
        }
        return NOVA_POWER_TIERS.last()
    }

    data class NextTierInfo(
        val nextTier: PowerTier?,
        val remainingNova: Long,
        val progressPct: Int
    )

    fun nextTierInfo(nova: Long): NextTierInfo {
        val current = tierFromNova(nova)
        val ascending = NOVA_POWER_TIERS.sortedBy { it.minNova }
        val next = ascending.firstOrNull { it.minNova > nova } ?: return NextTierInfo(null, 0L, 100)
        val span = max(1L, next.minNova - current.minNova)
        val pct = min(100, max(0, (((nova - current.minNova).toDouble() / span.toDouble()) * 100.0).toInt()))
        return NextTierInfo(next, max(0L, next.minNova - nova), pct)
    }

    fun baseHashesPerSession(basePower: Long, multiplier: Double = 1.0): Double {
        val p = max(DEFAULT_POWER, basePower)
        val tiers = listOf(1_000L, 2_000L, 5_000L, 10_000L, 25_000L, 50_000L)
        var matched = 1_000L
        for (t in tiers) {
            if (p >= t) matched = t
        }
        val base = BASE_RATES[matched] ?: BASE_RATES.getValue(1_000L)
        return round(base * max(0.0, multiplier), 8)
    }

    fun purchasedBonusDailyTon(purchasedPower: Long, tiers: List<ShopTier> = SHOP_TIERS): Double {
        val p = max(0L, purchasedPower)
        if (p <= 0L) return 0.0
        val sorted = tiers.filter { it.novaPower > 0 && it.dailyTon > 0 }.sortedBy { it.novaPower }
        if (sorted.isEmpty()) return 0.0
        if (p <= sorted.first().novaPower) {
            return round(sorted.first().dailyTon * (p.toDouble() / sorted.first().novaPower.toDouble()), 8)
        }
        for (i in 1 until sorted.size) {
            val prev = sorted[i - 1]
            val curr = sorted[i]
            if (p <= curr.novaPower) {
                val ratio = (p - prev.novaPower).toDouble() / (curr.novaPower - prev.novaPower).toDouble()
                return round(prev.dailyTon + ratio * (curr.dailyTon - prev.dailyTon), 8)
            }
        }
        val top = sorted.last()
        return round(top.dailyTon * (p.toDouble() / top.novaPower.toDouble()), 8)
    }

    data class MiningMetrics(
        val basePower: Long,
        val purchasedPower: Long,
        val bonusPower: Long,
        val totalPower: Long,
        val hashesPerHour: Double,
        val hashesPerSession: Double,
        val hashesPerDay: Double,
        val tonPerHour: Double,
        val tonPerSession: Double,
        val tonPerDay: Double,
        val tonPerMonth: Double
    )

    fun calculateMiningMetrics(
        basePower: Long,
        purchasedPower: Long = 0L,
        bonusPower: Long = 0L,
        multiplier: Double = 1.0,
        swapRate: Double = HASH_TO_TON_RATE,
        sessionHours: Int = DEFAULT_SESSION_HOURS
    ): MiningMetrics {
        val safeBase = max(DEFAULT_POWER, basePower)
        val safePurch = max(0L, purchasedPower)
        val safeBonus = max(0L, bonusPower)
        val safeRate = max(0.0001, swapRate)
        val safeMult = max(0.0, multiplier)
        val safeHours = sessionHours.coerceIn(1, 168)

        val baseH = baseHashesPerSession(safeBase, 1.0)
        val purchTon = purchasedBonusDailyTon(safePurch)
        val bonusTon = purchasedBonusDailyTon(safeBonus)
        val extraH = (purchTon + bonusTon) / safeRate
        val hPerDay = round((baseH + extraH) * safeMult, 8)
        val hPerSession = if (safeHours == 24) hPerDay else round(hPerDay * (safeHours.toDouble() / 24.0), 8)
        val hPerHour = round(hPerDay / 24.0, 8)
        val tPerDay = round(hPerDay * safeRate, 5)
        val tPerHour = round(tPerDay / 24.0, 6)
        val tPerMonth = round(tPerDay * 30.0, 4)
        val tPerSession = round(hPerSession * safeRate, 6)

        return MiningMetrics(
            basePower = safeBase,
            purchasedPower = safePurch,
            bonusPower = safeBonus,
            totalPower = safeBase + safePurch + safeBonus,
            hashesPerHour = hPerHour,
            hashesPerSession = hPerSession,
            hashesPerDay = hPerDay,
            tonPerHour = tPerHour,
            tonPerSession = tPerSession,
            tonPerDay = tPerDay,
            tonPerMonth = tPerMonth
        )
    }

    data class SessionProgress(
        val active: Boolean,
        val claimable: Boolean,
        val progress: Float,
        val remainingMs: Long,
        val accruedHashes: Double,
        val claimableHashes: Double
    )

    fun computeSessionProgress(
        startedAtMs: Long,
        claimReadyAtMs: Long,
        targetHashes: Double,
        nowMs: Long
    ): SessionProgress {
        if (startedAtMs <= 0L || claimReadyAtMs <= startedAtMs) {
            return SessionProgress(false, false, 0f, 0L, 0.0, 0.0)
        }
        val duration = (claimReadyAtMs - startedAtMs).toDouble()
        val elapsed = (nowMs - startedAtMs).toDouble().coerceIn(0.0, duration)
        val remaining = max(0L, claimReadyAtMs - nowMs)
        val progress = (elapsed / duration).toFloat().coerceIn(0f, 1f)
        val claimable = remaining == 0L
        val safeTarget = max(0.0, targetHashes)
        return SessionProgress(
            active = true,
            claimable = claimable,
            progress = progress,
            remainingMs = remaining,
            accruedHashes = round(safeTarget * progress.toDouble(), 8),
            claimableHashes = if (claimable) round(safeTarget, 8) else 0.0
        )
    }

    data class SlotOutcome(val reels: List<String>, val reward: Long)

    fun rollSlots(random: Random = Random.Default): SlotOutcome {
        val r = random.nextDouble()
        val reels = when {
            r < 0.12 -> listOf("N", "N", "N")
            r < 0.35 -> {
                val pool = SLOT_SYMBOLS.drop(1)
                val sym = pool[random.nextInt(pool.size)]
                listOf(sym, sym, sym)
            }
            else -> List(3) { SLOT_SYMBOLS[random.nextInt(SLOT_SYMBOLS.size)] }
        }
        val tripleReward = if (reels[0] == reels[1] && reels[1] == reels[2]) {
            SLOT_META[reels[0]]?.triple ?: 0L
        } else {
            0L
        }
        val reward = when {
            tripleReward > 0L -> tripleReward
            reels[0] == reels[1] || reels[1] == reels[2] || reels[0] == reels[2] -> TWO_MATCH_REWARD
            else -> 0L
        }
        return SlotOutcome(reels, reward)
    }

    fun slotEmoji(symbol: String): String = SLOT_META[symbol]?.emoji ?: "\u26A1"

    fun diceReward(value: Int): Long = DICE_REWARDS[value] ?: 0L

    fun hashesToTon(hashes: Double, rate: Double = HASH_TO_TON_RATE): Double = round(hashes * rate, 8)

    private val TON_FRIENDLY_REGEX = Regex("^(UQ|EQ|kQ|0Q)[A-Za-z0-9_-]{30,80}$")
    private val TON_RAW_REGEX = Regex("^0:[a-fA-F0-9]{64}$")

    fun isValidTonAddress(address: String): Boolean {
        val s = address.trim()
        return TON_FRIENDLY_REGEX.matches(s) || TON_RAW_REGEX.matches(s)
    }

    private fun crc32c(bytes: ByteArray): Int {
        var crc = -1
        for (b in bytes) {
            crc = crc xor (b.toInt() and 0xFF)
            repeat(8) {
                val mask = -(crc and 1)
                crc = (crc ushr 1) xor (0x82F63B78.toInt() and mask)
            }
        }
        return crc xor -1
    }

    /** Encodes a UTF-8 text comment into a standard single-cell TON BOC (base64). */
    fun buildTextCommentPayload(comment: String): String {
        val textBytes = comment.toByteArray(Charsets.UTF_8)
        require(textBytes.size <= 123) { "TON comment exceeds single-cell limit (123 bytes)." }
        val cellDataLen = 4 + textBytes.size
        val cellBytes = ByteArray(2 + cellDataLen)
        cellBytes[0] = 0x00
        cellBytes[1] = (cellDataLen * 2).toByte()
        System.arraycopy(textBytes, 0, cellBytes, 6, textBytes.size)

        val headerLen = 11
        val body = ByteArray(headerLen + cellBytes.size)
        body[0] = 0xB5.toByte()
        body[1] = 0xEE.toByte()
        body[2] = 0x9C.toByte()
        body[3] = 0x72.toByte()
        body[4] = 0x41.toByte()
        body[5] = 0x01
        body[6] = 0x01
        body[7] = 0x01
        body[8] = 0x00
        body[9] = cellBytes.size.toByte()
        body[10] = 0x00
        System.arraycopy(cellBytes, 0, body, headerLen, cellBytes.size)

        val crc = crc32c(body)
        val full = ByteArray(body.size + 4)
        System.arraycopy(body, 0, full, 0, body.size)
        full[body.size] = (crc and 0xFF).toByte()
        full[body.size + 1] = ((crc ushr 8) and 0xFF).toByte()
        full[body.size + 2] = ((crc ushr 16) and 0xFF).toByte()
        full[body.size + 3] = ((crc ushr 24) and 0xFF).toByte()
        return Base64.encodeToString(full, Base64.NO_WRAP)
    }

    fun isSameDouble(a: Double, b: Double, eps: Double = 1e-6): Boolean = abs(a - b) < eps
}
