// Single source of truth for NEXMINE economy constants & defaults.
// Imported by apps/web, apps/admin, and apps/api.
// Keep this file pure (no I/O, no env) so it can run in any environment.

export const BRAND = {
  NAME: "NEXMINE",
  TAGLINE: "Mine. Earn. Grow.",
  BOT_USERNAME: "GetNexMineBot",
  UNIT_POINTS: "NXP",
  UNIT_LEGACY: "NOVA",
};

// ── MINING ───────────────────────────────────────────────────────────────────
export const MINING = {
  DEFAULT_SESSION_HOURS: 24,
  SESSION_DURATION_MS: 24 * 60 * 60 * 1000,
  DEFAULT_POWER: 1000,
  NOVA_PER_CLAIM: 1300,
  BASE_RATES: {
    1_000:  0.00043458, // Starter  → ~40 days (per 24h)
    2_000:  0.00049666, // Rising   → ~35 days (per 24h)
    5_000:  0.00057944, // Advanced → ~30 days (per 24h)
    10_000: 0.00086916, // Master   → ~20 days (per 24h)
    25_000: 0.00115888, // Elite    → ~15 days (per 24h)
    50_000: 0.00173832, // Apex     → ~10 days (per 24h)
  },
  sanitizeSessionHours(hours) {
    const n = Number(hours);
    if (!Number.isFinite(n) || n <= 0) return MINING.DEFAULT_SESSION_HOURS;
    return Math.min(168, Math.max(1, n));
  },
  // Precise decimal rounding helper to prevent IEEE-754 drift
  round(value, decimals = 8) {
    const factor = 10 ** decimals;
    const n = Number(value);
    if (!Number.isFinite(n)) return 0;
    return Math.round((n + Number.EPSILON) * factor) / factor;
  },
  // Base hashes per 24-hour day from NXP-tier power (capped at Apex 50K).
  baseHashesPerSession(basePower, multiplier = 1) {
    const p = Math.max(MINING.DEFAULT_POWER, Number(basePower || MINING.DEFAULT_POWER));
    const tiers = [1_000, 2_000, 5_000, 10_000, 25_000, 50_000];
    let matched = 1_000;
    for (const t of tiers) {
      if (p >= t) matched = t;
    }
    const base = MINING.BASE_RATES[matched] ?? MINING.BASE_RATES[1_000];
    return MINING.round(base * Math.max(0, Number(multiplier ?? 1)), 8);
  },
  // Incremental daily TON from purchased shop upgrade or bonus power,
  // mathematically anchored to advertised SHOP.TIERS dailyTon values
  // so 8.75M power yields ~0.04861 TON/day instead of linearly exploding.
  purchasedBonusDailyTon(purchasedPower, tierList = SHOP.TIERS) {
    const p = Math.max(0, Number(purchasedPower || 0));
    if (p <= 0) return 0;
    const list = Array.isArray(tierList) && tierList.length > 0 ? tierList : SHOP.TIERS;
    const sorted = [...list]
      .map((t) => ({ power: Number(t.novaPower ?? t.nova_power ?? 0), dailyTon: Number(t.dailyTon ?? t.daily_ton ?? 0) }))
      .filter((t) => t.power > 0 && t.dailyTon > 0)
      .sort((a, b) => a.power - b.power);
    if (sorted.length === 0) return 0;
    if (p <= sorted[0].power) {
      return MINING.round(sorted[0].dailyTon * (p / sorted[0].power), 8);
    }
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      if (p <= curr.power) {
        const ratio = (p - prev.power) / (curr.power - prev.power);
        return MINING.round(prev.dailyTon + ratio * (curr.dailyTon - prev.dailyTon), 8);
      }
    }
    const top = sorted[sorted.length - 1];
    // Continuation above top tier matching top tier's TON/power efficiency
    return MINING.round(top.dailyTon * (p / top.power), 8);
  },
  // Normalize power breakdown so base, purchased, and bonus are never double-counted or negative.
  normalizePowerBreakdown(powerOrBreakdown) {
    if (powerOrBreakdown && typeof powerOrBreakdown === "object") {
      const basePower = Math.max(MINING.DEFAULT_POWER, Math.round(Number(powerOrBreakdown.basePower ?? MINING.DEFAULT_POWER)));
      const purchasedPower = Math.max(0, Math.round(Number(powerOrBreakdown.purchasedPower ?? 0)));
      const bonusPower = Math.max(0, Math.round(Number(powerOrBreakdown.bonusPower ?? 0)));
      return {
        basePower,
        purchasedPower,
        bonusPower,
        totalPower: basePower + purchasedPower + bonusPower,
      };
    }
    const total = Math.max(MINING.DEFAULT_POWER, Math.round(Number(powerOrBreakdown || MINING.DEFAULT_POWER)));
    const baseCap = Math.min(total, 50_000);
    const extraPower = Math.max(0, total - 50_000);
    return {
      basePower: baseCap,
      purchasedPower: extraPower,
      bonusPower: 0,
      totalPower: total,
    };
  },
  // Authoritative 24-hour (daily) hashes yield combining base + purchased + bonus power.
  // Optional sessionHours scales the return ONLY when explicitly passed (!= 24).
  hashesPerDay(powerOrBreakdown, multiplier = 1, rate = SWAP.HASH_TO_TON_RATE, tierList = SHOP.TIERS) {
    const mult = Math.max(0, Number(multiplier ?? 1));
    const swapRate = Math.max(0.0001, Number(rate || SWAP.HASH_TO_TON_RATE));
    const b = MINING.normalizePowerBreakdown(powerOrBreakdown);
    const baseH = MINING.baseHashesPerSession(b.basePower, 1);
    const purchTon = MINING.purchasedBonusDailyTon(b.purchasedPower, tierList);
    const bonusTon = MINING.purchasedBonusDailyTon(b.bonusPower, tierList);
    const extraH = (purchTon + bonusTon) / swapRate;
    return MINING.round((baseH + extraH) * mult, 8);
  },
  // Backward-compatible hashesPerSession:
  // When sessionHours is omitted (or 24), equals hashesPerDay.
  // When sessionHours != 24 (e.g. 8h or 12h), scales linearly by sessionHours / 24
  // so shorter sessions never inflate daily earnings.
  hashesPerSession(powerOrBreakdown, multiplier = 1, rate = SWAP.HASH_TO_TON_RATE, sessionHours = 24, tierList = SHOP.TIERS) {
    const hours = MINING.sanitizeSessionHours(sessionHours);
    const perDay = MINING.hashesPerDay(powerOrBreakdown, multiplier, rate, tierList);
    if (hours === 24) return perDay;
    return MINING.round(perDay * (hours / 24), 8);
  },
  // Single authoritative calculation bundle shared by API & client UI.
  calculateMiningMetrics({
    basePower = MINING.DEFAULT_POWER,
    purchasedPower = 0,
    bonusPower = 0,
    multiplier = 1,
    swapRate = SWAP.HASH_TO_TON_RATE,
    sessionHours = 24,
    tierList = SHOP.TIERS,
  } = {}) {
    const power = MINING.normalizePowerBreakdown({ basePower, purchasedPower, bonusPower });
    const hours = MINING.sanitizeSessionHours(sessionHours);
    const safeRate = Math.max(0.0001, Number(swapRate || SWAP.HASH_TO_TON_RATE));
    const safeMult = Math.max(0, Number(multiplier ?? 1));
    const hashesPerDay = MINING.hashesPerDay(power, safeMult, safeRate, tierList);
    const hashesPerSession = hours === 24 ? hashesPerDay : MINING.round(hashesPerDay * (hours / 24), 8);
    const hashesPerHour = MINING.round(hashesPerDay / 24, 8);
    const tonPerDay = MINING.round(hashesPerDay * safeRate, 5);
    const tonPerHour = MINING.round(tonPerDay / 24, 6);
    const tonPerMonth = MINING.round(tonPerDay * 30, 4);
    const tonPerSession = MINING.round(hashesPerSession * safeRate, 6);
    return {
      power,
      multiplier: safeMult,
      swapRate: safeRate,
      sessionHours: hours,
      hashesPerHour,
      hashesPerSession,
      hashesPerDay,
      tonPerHour,
      tonPerSession,
      tonPerDay,
      tonPerMonth,
    };
  },
  // Server-authoritative session progress helper (supports server-to-client clock offset).
  computeSessionProgress({ startedAt, claimReadyAt, targetHashes = 0, nowMs = Date.now() } = {}) {
    if (!startedAt || !claimReadyAt) {
      return {
        active: false,
        claimable: false,
        progress: 0,
        elapsedMs: 0,
        remainingMs: 0,
        durationMs: 0,
        accruedHashes: 0,
        claimableHashes: 0,
      };
    }
    const startMs = new Date(startedAt).getTime();
    const endMs = new Date(claimReadyAt).getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      return {
        active: false,
        claimable: false,
        progress: 0,
        elapsedMs: 0,
        remainingMs: 0,
        durationMs: 0,
        accruedHashes: 0,
        claimableHashes: 0,
      };
    }
    const durationMs = endMs - startMs;
    const elapsedMs = Math.min(durationMs, Math.max(0, nowMs - startMs));
    const remainingMs = Math.max(0, endMs - nowMs);
    const progress = elapsedMs / durationMs;
    const claimable = remainingMs === 0;
    const safeTarget = Math.max(0, Number(targetHashes || 0));
    const accruedHashes = MINING.round(safeTarget * progress, 8);
    return {
      active: true,
      claimable,
      progress,
      elapsedMs,
      remainingMs,
      durationMs,
      accruedHashes,
      claimableHashes: claimable ? MINING.round(safeTarget, 8) : 0,
    };
  },
  dailyTon(powerOrBreakdown, rate = SWAP.HASH_TO_TON_RATE, multiplier = 1, tierList = SHOP.TIERS) {
    return MINING.round(MINING.hashesPerDay(powerOrBreakdown, multiplier, rate, tierList) * Number(rate), 5);
  },
  totalPower(basePower, purchasedPower = 0, bonusPower = 0) {
    return MINING.normalizePowerBreakdown({ basePower, purchasedPower, bonusPower }).totalPower;
  },
};

// ── POWER TIERS ──────────────────────────────────────────────────────────────
export const NOVA_POWER_TIERS = [
  { minNova: 1_000_000, power: 50_000, label: "Apex",     emoji: "⚡" },
  { minNova:   500_000, power: 25_000, label: "Elite",    emoji: "💎" },
  { minNova:   100_000, power: 10_000, label: "Master",   emoji: "🔮" },
  { minNova:    10_000, power:  5_000, label: "Advanced", emoji: "🌟" },
  { minNova:     1_000, power:  2_000, label: "Rising",   emoji: "🔥" },
  { minNova:         0, power:  1_000, label: "Starter",  emoji: "🪙" },
];

export function miningPowerFromNova(nova) {
  const n = Number(nova ?? 0);
  for (const tier of NOVA_POWER_TIERS) {
    if (n >= tier.minNova) return tier.power;
  }
  return 1000;
}

export function tierFromNova(nova) {
  const n = Number(nova ?? 0);
  for (const tier of NOVA_POWER_TIERS) {
    if (n >= tier.minNova) return tier;
  }
  return NOVA_POWER_TIERS[NOVA_POWER_TIERS.length - 1];
}

// ── ADMIN AUTO-FILL RATES ─────────────────────────────────────────────────────
export const ADMIN_RATES = {
  TON_TO_NOVA: 10_000,
  TON_TO_HASHES: 0.08691,
  novaFromTon: (ton) => Math.round(Number(ton) * 10_000),
  hashesFromTon: (ton) => +(Number(ton) * 0.08691).toFixed(8),
};

// ── SWAP ─────────────────────────────────────────────────────────────────────
export const SWAP = {
  HASH_TO_TON_RATE: 11.5054,
  hashesToTon(hashes, rate = SWAP.HASH_TO_TON_RATE) {
    return +(Number(hashes) * Number(rate)).toFixed(8);
  },
};

// ── SHOP TIERS ───────────────────────────────────────────────────────────────
export const SHOP = {
  TIERS: [
    { id: "tier_1k",    label: "1K Power",    novaPower:     1_000, priceTon:  0.5, dailyTon: 0.00200, monthTon: 0.06000 },
    { id: "tier_10k",   label: "10K Power",   novaPower:    10_000, priceTon:  1.0, dailyTon: 0.00231, monthTon: 0.06930 },
    { id: "tier_100k",  label: "100K Power",  novaPower:   100_000, priceTon:  3.0, dailyTon: 0.00347, monthTon: 0.10410, hot: true },
    { id: "tier_500k",  label: "500K Power",  novaPower:   500_000, priceTon:  8.0, dailyTon: 0.00463, monthTon: 0.13890 },
    { id: "tier_1_25m", label: "1.25M Power", novaPower: 1_250_000, priceTon: 20.0, dailyTon: 0.00694, monthTon: 0.20820 },
    { id: "tier_8_75m", label: "8.75M Power", novaPower: 8_750_000, priceTon: 80.0, dailyTon: 0.04861, monthTon: 1.45830 },
  ],
};

// ── SLOT MACHINE ─────────────────────────────────────────────────────────────
export const SLOTS = {
  SYMBOLS: ["N", "X", "M", "Au", "Ti", "Hz"],
  SYMBOL_META: {
    N:  { emoji: "⚡", label: "Bolt",    triple: 25 },
    X:  { emoji: "💎", label: "Diamond", triple: 25 },
    M:  { emoji: "🔮", label: "Orb",     triple: 10 },
    Au: { emoji: "🌟", label: "Star",    triple: 10 },
    Ti: { emoji: "🔥", label: "Flame",   triple: 10 },
    Hz: { emoji: "🪙", label: "Coin",    triple: 10 },
  },
  TRIPLE_REWARDS: {
    "NNN": 25,
    "XXX": 25,
    "MMM": 10,
    "AuAuAu": 10,
    "TiTiTi": 10,
    "HzHzHz": 10,
  },
  TWO_MATCH_REWARD: 3,
  COOLDOWN_MIN_SEC: 25,
  COOLDOWN_MAX_SEC: 7200,
  rollOutcome(rng = Math.random) {
    const r = rng();
    let reels;
    if (r < 0.12) {
      reels = ["N", "N", "N"];
    } else if (r < 0.35) {
      const pool = SLOTS.SYMBOLS.slice(1);
      const sym = pool[Math.floor(rng() * pool.length)];
      reels = [sym, sym, sym];
    } else {
      reels = [randSym(rng), randSym(rng), randSym(rng)];
    }
    const combo = reels.join("");
    let reward = SLOTS.TRIPLE_REWARDS[combo] ?? 0;
    if (
      reward === 0 &&
      (reels[0] === reels[1] || reels[1] === reels[2] || reels[0] === reels[2])
    ) {
      reward = SLOTS.TWO_MATCH_REWARD;
    }
    return { reels, reward };
  },
};

function randSym(rng = Math.random) {
  return SLOTS.SYMBOLS[Math.floor(rng() * SLOTS.SYMBOLS.length)];
}

// ── DAILY DICE ───────────────────────────────────────────────────────────────
export const DICE = {
  REWARDS: { 1: 5, 2: 10, 3: 15, 4: 20, 5: 30, 6: 50 },
  rewardFor(value) {
    return DICE.REWARDS[value] ?? 0;
  },
};

// ── TASKS ────────────────────────────────────────────────────────────────────
export const TASKS = {
  LIST: [
    { id: "join_channel", label: "Join NEXMINE Announcements", description: "Stay updated on mining boosts and platform news.", reward: 500, action: "Join", url: "https://t.me/GetNexMineBot", category: "community" },
    { id: "join_chat", label: "Join Community Group", description: "Connect with active NEXMINE miners.", reward: 500, action: "Join", url: "https://t.me/GetNexMineBot", category: "community" },
    { id: "start_partner_alpha", label: "Explore Partner Channel", description: "Check out our ecosystem partner update.", reward: 1000, action: "Open", url: "https://t.me/GetNexMineBot", category: "partner" },
    { id: "start_partner_beta", label: "Share Your Invite Link", description: "Invite friends using your referral link in Friends.", reward: 500, action: "Claim", url: "https://t.me/GetNexMineBot", category: "growth" },
  ],
};

// ── WITHDRAW GATING ──────────────────────────────────────────────────────────
export const WITHDRAW = {
  MIN_TON: 2.0,
  REQUIRED_ACTIVE_REFERRALS: 5,
  ACTIVE_MIN_DAYS_MINED_THIS_MONTH: 10,
};

// ── INVITE MILESTONES ────────────────────────────────────────────────────────
export const REFERRAL_MILESTONES = [
  { count: 1,   reward:  1200 },
  { count: 5,   reward:  2400 },
  { count: 25,  reward:  6000 },
  { count: 50,  reward: 12000 },
  { count: 100, reward: 24000 },
];

// ── DAILY STREAK SCHEDULE (30 days) ──────────────────────────────────────────
export const STREAK_SCHEDULE = [
  { day:  1, nova:    10, ton: 0     },
  { day:  2, nova:     0, ton: 0.005 },
  { day:  3, nova:    20, ton: 0     },
  { day:  4, nova:     0, ton: 0.006 },
  { day:  5, nova:    40, ton: 0     },
  { day:  6, nova:     0, ton: 0.09  },
  { day:  7, nova:    80, ton: 0     },
  { day:  8, nova:     0, ton: 0.003 },
  { day:  9, nova:   200, ton: 0     },
  { day: 10, nova:     0, ton: 0.004 },
  { day: 11, nova:   400, ton: 0     },
  { day: 12, nova:     0, ton: 0.006 },
  { day: 13, nova:   500, ton: 0     },
  { day: 14, nova:     0, ton: 0.009 },
  { day: 15, nova:   750, ton: 0     },
  { day: 16, nova:     0, ton: 0.002 },
  { day: 17, nova:  1200, ton: 0     },
  { day: 18, nova:     0, ton: 0.01  },
  { day: 19, nova:  2000, ton: 0     },
  { day: 20, nova:     0, ton: 0.03  },
  { day: 21, nova:  3000, ton: 0     },
  { day: 22, nova:     0, ton: 0.05  },
  { day: 23, nova:  4000, ton: 0     },
  { day: 24, nova:     0, ton: 0.005 },
  { day: 25, nova:  5000, ton: 0     },
  { day: 26, nova:     0, ton: 0.009 },
  { day: 27, nova: 10000, ton: 0     },
  { day: 28, nova:     0, ton: 0.09  },
  { day: 29, nova:     0, ton: 0.1   },
  { day: 30, nova: 20000, ton: 0     },
];

// ── ADMIN PERMISSIONS ────────────────────────────────────────────────────────
export const ADMIN_PERMISSIONS = [
  "overview",
  "users",
  "mining",
  "referrals",
  "withdrawals",
  "payments",
  "shop",
  "rewards",
  "announcements",
  "analytics",
  "admins",
  "settings",
];

// ── DEFAULT PLATFORM SETTINGS ────────────────────────────────────────────────
export const DEFAULT_CONFIG = {
  platform_name: "NEXMINE",
  tagline: "Mine. Earn. Grow.",
  bot_username: "GetNexMineBot",
  maintenance_mode: false,
  maintenance_message: "NEXMINE is undergoing scheduled maintenance. Please check back shortly.",
  mining_enabled: true,
  mining_session_hours: 24,
  mining_nova_per_claim: 1300,
  mining_base_rate_multiplier: 1,
  games_slots_enabled: true,
  games_dice_enabled: true,
  games_max_daily_slot_spins: 20,
  swap_enabled: true,
  swap_hash_to_ton_rate: 11.5054,
  welcome_ton: 1.5,
  referral_ton: 0.005,
  referral_nova: 0,
  referral_active_days_required: 10,
  min_withdraw_ton: 2.0,
  withdraw_required_refs: 5,
  withdrawals_enabled: true,
  ads_enabled: false,
  ad_provider: "unconfigured",
  ad_reward_nova: 25,
  ad_daily_cap: 5,
  ad_triggers: { start_mining: false, collect_mining: false, spin_slot: false, dice_roll: false },
};
