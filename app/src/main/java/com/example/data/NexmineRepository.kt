package com.example.data

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Durable local JSON persistence for NEXMINE state in app-private storage.
 *
 * TODO: When connecting to a live Render/Supabase deployment, replace local mutations
 * with Retrofit/Ktor calls targeting `PUBLIC_API_URL` and keep this store as an offline cache.
 */
class NexmineRepository(context: Context) {
    private val stateFile = File(context.filesDir, "nexmine_state.json")

    suspend fun loadState(): PersistedState = withContext(Dispatchers.IO) {
        if (!stateFile.exists()) return@withContext PersistedState()
        runCatching {
            val raw = stateFile.readText(Charsets.UTF_8)
            decodeState(JSONObject(raw))
        }.getOrElse { PersistedState() }
    }

    suspend fun saveState(state: PersistedState) = withContext(Dispatchers.IO) {
        runCatching {
            val tmp = File(stateFile.parentFile, "${stateFile.name}.tmp")
            tmp.writeText(encodeState(state).toString(), Charsets.UTF_8)
            if (tmp.exists()) {
                tmp.renameTo(stateFile)
            }
        }
    }

    private fun encodeState(s: PersistedState): JSONObject = JSONObject().apply {
        put("user", JSONObject().apply {
            val u = s.user
            put("accountId", u.accountId)
            put("displayName", u.displayName)
            put("username", u.username)
            put("tonBalance", u.tonBalance)
            put("hashes", u.hashes)
            put("nova", u.nova)
            put("baseMiningPower", u.baseMiningPower)
            put("purchasedMiningPower", u.purchasedMiningPower)
            put("bonusMiningPower", u.bonusMiningPower)
            put("giftClaimed", u.giftClaimed)
            put("connectedWallet", u.connectedWallet)
            put("notificationsMuted", u.notificationsMuted)
            put("notifyMiningReady", u.notifyMiningReady)
            put("notifyReferrals", u.notifyReferrals)
            put("notifyTasks", u.notifyTasks)
            put("notifyPayments", u.notifyPayments)
            put("notifyAnnouncements", u.notifyAnnouncements)
        })
        s.activeMining?.let { m ->
            put("activeMining", JSONObject().apply {
                put("id", m.id)
                put("startedAtMs", m.startedAtMs)
                put("claimReadyAtMs", m.claimReadyAtMs)
                put("sessionHours", m.sessionHours)
                put("powerSnapshot", m.powerSnapshot)
                put("estimatedHashes", m.estimatedHashes)
            })
        }
        put("miningHistory", JSONArray().apply {
            s.miningHistory.forEach {
                put(JSONObject().apply {
                    put("id", it.id)
                    put("startedAtMs", it.startedAtMs)
                    put("claimedAtMs", it.claimedAtMs)
                    put("hashesEarned", it.hashesEarned)
                    put("novaEarned", it.novaEarned)
                    put("powerSnapshot", it.powerSnapshot)
                    put("sessionHours", it.sessionHours)
                })
            }
        })
        put("ledger", JSONArray().apply {
            s.ledger.forEach {
                put(JSONObject().apply {
                    put("id", it.id)
                    put("txType", it.txType)
                    put("asset", it.asset)
                    put("amount", it.amount)
                    put("balanceAfter", it.balanceAfter)
                    put("description", it.description)
                    put("createdAtMs", it.createdAtMs)
                })
            }
        })
        put("gamesHistory", JSONArray().apply {
            s.gamesHistory.forEach {
                put(JSONObject().apply {
                    put("id", it.id)
                    put("game", it.game)
                    put("result", it.result)
                    put("reward", it.reward)
                    put("playedAtMs", it.playedAtMs)
                })
            }
        })
        put("withdrawals", JSONArray().apply {
            s.withdrawals.forEach {
                put(JSONObject().apply {
                    put("id", it.id)
                    put("amountTon", it.amountTon)
                    put("walletAddress", it.walletAddress)
                    put("status", it.status)
                    put("requestedAtMs", it.requestedAtMs)
                })
            }
        })
        put("orders", JSONArray().apply {
            s.orders.forEach {
                put(JSONObject().apply {
                    put("orderId", it.orderId)
                    put("tierId", it.tierId)
                    put("tierLabel", it.tierLabel)
                    put("novaPower", it.novaPower)
                    put("expectedAmountTon", it.expectedAmountTon)
                    put("paymentReference", it.paymentReference)
                    put("paymentStatus", it.paymentStatus)
                    put("createdAtMs", it.createdAtMs)
                    put("expiresAtMs", it.expiresAtMs)
                    put("bocPayload", it.bocPayload)
                    put("failureReason", it.failureReason)
                })
            }
        })
        s.activeOrderId?.let { put("activeOrderId", it) }
        put("referrals", JSONArray().apply {
            s.referrals.forEach {
                put(JSONObject().apply {
                    put("id", it.id)
                    put("name", it.name)
                    put("activeDaysThisMonth", it.activeDaysThisMonth)
                    put("status", it.status)
                })
            }
        })
        put("milestonesClaimed", JSONArray(s.milestonesClaimed.toList()))
        put("completedTasks", JSONArray(s.completedTasks.toList()))
        put("streakMonth", s.streakMonth)
        put("streakClaimedDays", JSONArray(s.streakClaimedDays.toList()))
        put("slotNextAvailableAtMs", s.slotNextAvailableAtMs)
        put("slotSpinsTodayDay", s.slotSpinsTodayDay)
        put("slotSpinsTodayCount", s.slotSpinsTodayCount)
        put("lastSlotReels", JSONArray(s.lastSlotReels))
        put("diceLastRolledDay", s.diceLastRolledDay)
        put("diceTodayValue", s.diceTodayValue)
        put("diceTodayReward", s.diceTodayReward)
        put("notifications", JSONArray().apply {
            s.notifications.forEach {
                put(JSONObject().apply {
                    put("id", it.id)
                    put("category", it.category)
                    put("title", it.title)
                    put("body", it.body)
                    put("createdAtMs", it.createdAtMs)
                    if (it.readAtMs != null) put("readAtMs", it.readAtMs)
                })
            }
        })
        put("soundEnabled", s.soundEnabled)
        put("hapticsEnabled", s.hapticsEnabled)
    }

    private fun decodeState(j: JSONObject): PersistedState {
        val uObj = j.optJSONObject("user")
        val user = if (uObj != null) {
            UserProfile(
                accountId = uObj.optString("accountId", "10042819"),
                displayName = uObj.optString("displayName", "NEXMINE Miner"),
                username = uObj.optString("username", "miner"),
                tonBalance = uObj.optDouble("tonBalance", 0.0),
                hashes = uObj.optDouble("hashes", 0.0),
                nova = uObj.optLong("nova", 0L),
                baseMiningPower = uObj.optLong("baseMiningPower", 1_000L),
                purchasedMiningPower = uObj.optLong("purchasedMiningPower", 0L),
                bonusMiningPower = uObj.optLong("bonusMiningPower", 0L),
                giftClaimed = uObj.optBoolean("giftClaimed", false),
                connectedWallet = uObj.optString("connectedWallet", ""),
                notificationsMuted = uObj.optBoolean("notificationsMuted", false),
                notifyMiningReady = uObj.optBoolean("notifyMiningReady", true),
                notifyReferrals = uObj.optBoolean("notifyReferrals", true),
                notifyTasks = uObj.optBoolean("notifyTasks", true),
                notifyPayments = uObj.optBoolean("notifyPayments", true),
                notifyAnnouncements = uObj.optBoolean("notifyAnnouncements", true)
            )
        } else UserProfile()

        val activeMining = j.optJSONObject("activeMining")?.let {
            ActiveMiningSession(
                id = it.optString("id"),
                startedAtMs = it.optLong("startedAtMs"),
                claimReadyAtMs = it.optLong("claimReadyAtMs"),
                sessionHours = it.optInt("sessionHours", 24),
                powerSnapshot = it.optLong("powerSnapshot", 1_000L),
                estimatedHashes = it.optDouble("estimatedHashes", 0.0)
            )
        }

        val miningHistory = buildList {
            val arr = j.optJSONArray("miningHistory") ?: return@buildList
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                add(
                    MiningSessionRecord(
                        id = o.optString("id"),
                        startedAtMs = o.optLong("startedAtMs"),
                        claimedAtMs = o.optLong("claimedAtMs"),
                        hashesEarned = o.optDouble("hashesEarned"),
                        novaEarned = o.optLong("novaEarned"),
                        powerSnapshot = o.optLong("powerSnapshot", 1_000L),
                        sessionHours = o.optInt("sessionHours", 24)
                    )
                )
            }
        }

        val ledger = buildList {
            val arr = j.optJSONArray("ledger") ?: return@buildList
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                add(
                    LedgerEntry(
                        id = o.optString("id"),
                        txType = o.optString("txType"),
                        asset = o.optString("asset"),
                        amount = o.optDouble("amount"),
                        balanceAfter = o.optDouble("balanceAfter"),
                        description = o.optString("description"),
                        createdAtMs = o.optLong("createdAtMs")
                    )
                )
            }
        }

        val gamesHistory = buildList {
            val arr = j.optJSONArray("gamesHistory") ?: return@buildList
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                add(
                    GameRecord(
                        id = o.optString("id"),
                        game = o.optString("game"),
                        result = o.optString("result"),
                        reward = o.optLong("reward"),
                        playedAtMs = o.optLong("playedAtMs")
                    )
                )
            }
        }

        val withdrawals = buildList {
            val arr = j.optJSONArray("withdrawals") ?: return@buildList
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                add(
                    WithdrawalRecord(
                        id = o.optString("id"),
                        amountTon = o.optDouble("amountTon"),
                        walletAddress = o.optString("walletAddress"),
                        status = o.optString("status", "pending"),
                        requestedAtMs = o.optLong("requestedAtMs")
                    )
                )
            }
        }

        val orders = buildList {
            val arr = j.optJSONArray("orders") ?: return@buildList
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                add(
                    ShopOrder(
                        orderId = o.optString("orderId"),
                        tierId = o.optString("tierId"),
                        tierLabel = o.optString("tierLabel"),
                        novaPower = o.optLong("novaPower"),
                        expectedAmountTon = o.optDouble("expectedAmountTon"),
                        paymentReference = o.optString("paymentReference"),
                        paymentStatus = o.optString("paymentStatus"),
                        createdAtMs = o.optLong("createdAtMs"),
                        expiresAtMs = o.optLong("expiresAtMs"),
                        bocPayload = o.optString("bocPayload"),
                        failureReason = o.optString("failureReason")
                    )
                )
            }
        }

        val referrals = buildList {
            val arr = j.optJSONArray("referrals") ?: return@buildList
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                add(
                    ReferralMember(
                        id = o.optString("id"),
                        name = o.optString("name"),
                        activeDaysThisMonth = o.optInt("activeDaysThisMonth"),
                        status = o.optString("status", "pending")
                    )
                )
            }
        }

        val notifications = buildList {
            val arr = j.optJSONArray("notifications") ?: return@buildList
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                add(
                    AppNotification(
                        id = o.optString("id"),
                        category = o.optString("category", "system"),
                        title = o.optString("title"),
                        body = o.optString("body"),
                        createdAtMs = o.optLong("createdAtMs"),
                        readAtMs = if (o.has("readAtMs")) o.optLong("readAtMs") else null
                    )
                )
            }
        }

        val milestones = buildSet {
            val arr = j.optJSONArray("milestonesClaimed") ?: return@buildSet
            for (i in 0 until arr.length()) add(arr.optInt(i))
        }

        val completedTasks = buildSet {
            val arr = j.optJSONArray("completedTasks") ?: return@buildSet
            for (i in 0 until arr.length()) add(arr.optString(i))
        }

        val streakClaimed = buildSet {
            val arr = j.optJSONArray("streakClaimedDays") ?: return@buildSet
            for (i in 0 until arr.length()) add(arr.optInt(i))
        }

        val lastReels = buildList {
            val arr = j.optJSONArray("lastSlotReels")
            if (arr == null || arr.length() != 3) {
                addAll(listOf("N", "X", "M"))
            } else {
                for (i in 0 until 3) add(arr.optString(i, "N"))
            }
        }

        return PersistedState(
            user = user,
            activeMining = activeMining,
            miningHistory = miningHistory,
            ledger = ledger,
            gamesHistory = gamesHistory,
            withdrawals = withdrawals,
            orders = orders,
            activeOrderId = j.optString("activeOrderId").takeIf { it.isNotBlank() },
            referrals = referrals,
            milestonesClaimed = milestones,
            completedTasks = completedTasks,
            streakMonth = j.optString("streakMonth"),
            streakClaimedDays = streakClaimed,
            slotNextAvailableAtMs = j.optLong("slotNextAvailableAtMs"),
            slotSpinsTodayDay = j.optString("slotSpinsTodayDay"),
            slotSpinsTodayCount = j.optInt("slotSpinsTodayCount"),
            lastSlotReels = lastReels,
            diceLastRolledDay = j.optString("diceLastRolledDay"),
            diceTodayValue = j.optInt("diceTodayValue", 6),
            diceTodayReward = j.optLong("diceTodayReward", 0L),
            notifications = notifications,
            soundEnabled = j.optBoolean("soundEnabled", false),
            hapticsEnabled = j.optBoolean("hapticsEnabled", true)
        )
    }
}
