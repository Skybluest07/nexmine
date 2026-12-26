package com.example.util

import java.text.NumberFormat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlin.math.max

object Formatters {
    private val utcFormatDay by lazy {
        SimpleDateFormat("yyyy-MM-dd", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
        }
    }
    private val utcFormatMonth by lazy {
        SimpleDateFormat("yyyy-MM", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
        }
    }
    private val shortDateFormat by lazy {
        SimpleDateFormat("MM/dd HH:mm", Locale.US)
    }

    fun fmtInt(value: Long): String = NumberFormat.getIntegerInstance(Locale.US).format(value)

    fun fmtDec(value: Double, decimals: Int): String = String.format(Locale.US, "%.${decimals}f", value)

    fun fmtCountdown(remainingMs: Long): String {
        val totalSec = max(0L, remainingMs / 1000L)
        val h = totalSec / 3600L
        val m = (totalSec % 3600L) / 60L
        val s = totalSec % 60L
        return String.format(Locale.US, "%02d:%02d:%02d", h, m, s)
    }

    fun fmtShortDate(epochMs: Long): String {
        if (epochMs <= 0L) return "—"
        return shortDateFormat.format(Date(epochMs))
    }

    fun utcDayKey(epochMs: Long = System.currentTimeMillis()): String = utcFormatDay.format(Date(epochMs))

    fun utcMonthKey(epochMs: Long = System.currentTimeMillis()): String = utcFormatMonth.format(Date(epochMs))

    fun utcDayOfMonth(epochMs: Long = System.currentTimeMillis()): Int {
        val day = utcDayKey(epochMs).takeLast(2)
        return day.toIntOrNull()?.coerceIn(1, 30) ?: 1
    }

    fun txLabel(txType: String): String = when (txType) {
        "mining_claim" -> "Mining Claim"
        "shop_purchase" -> "Shop Upgrade"
        "welcome_bonus" -> "Welcome Bonus"
        "referral_bonus" -> "Referral Bonus"
        "referral_milestone" -> "Referral Milestone"
        "streak_reward" -> "Daily Check-In"
        "slot_win" -> "Slot Reward"
        "dice_roll" -> "Dice Reward"
        "task_reward" -> "Task Reward"
        "swap_debit" -> "Swap Out"
        "swap_credit" -> "Swap In"
        "withdraw_debit" -> "Withdrawal"
        "withdraw_refund" -> "Withdrawal Refund"
        else -> txType
    }

    fun orderStatusLabel(status: String): String = when (status.lowercase(Locale.US)) {
        "confirmed" -> "Activated"
        "verifying" -> "Verifying"
        "payment_detected" -> "Detected"
        "waiting_confirmation" -> "Confirming"
        "failed", "rejected" -> "Not Confirmed"
        "expired" -> "Expired"
        else -> status.replaceFirstChar { it.uppercase() }
    }

    fun signedAssetAmount(amount: Double, asset: String): String {
        val sign = if (amount > 0) "+" else ""
        return when (asset.uppercase(Locale.US)) {
            "NOVA" -> "$sign${fmtInt(amount.toLong())} NXP"
            "TON" -> "$sign${fmtDec(amount, 5)} TON"
            else -> "$sign${fmtDec(amount, 6)} H"
        }
    }

    fun matchesCategory(txType: String, category: String): Boolean = when (category) {
        "all" -> true
        "mining" -> txType == "mining_claim"
        "purchases" -> txType == "shop_purchase"
        "rewards" -> txType in setOf("welcome_bonus", "referral_bonus", "referral_milestone", "streak_reward", "slot_win", "dice_roll")
        "tasks" -> txType == "task_reward"
        "swaps" -> txType in setOf("swap_debit", "swap_credit")
        "withdrawals" -> txType in setOf("withdraw_debit", "withdraw_refund")
        else -> true
    }
}
