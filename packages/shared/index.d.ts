export declare const BRAND: {
  NAME: string;
  TAGLINE: string;
  BOT_USERNAME: string;
  UNIT_POINTS: string;
  UNIT_LEGACY: string;
};

export declare const MINING: {
  SESSION_DURATION_MS: number;
  DEFAULT_POWER: number;
  NOVA_PER_CLAIM: number;
  hashesPerSession(power: number, multiplier?: number): number;
  dailyTon(power: number, rate?: number, multiplier?: number): number;
};

export declare const NOVA_POWER_TIERS: Array<{ minNova: number; power: number; label: string }>;
export declare function miningPowerFromNova(nova: number | null | undefined): number;
export declare function tierFromNova(nova: number | null | undefined): { minNova: number; power: number; label: string };

export declare const ADMIN_RATES: {
  TON_TO_NOVA: number;
  TON_TO_HASHES: number;
  novaFromTon(ton: number): number;
  hashesFromTon(ton: number): number;
};

export declare const SWAP: {
  HASH_TO_TON_RATE: number;
  hashesToTon(hashes: number, rate?: number): number;
};

export declare const SHOP: {
  TIERS: Array<{
    id: string;
    label: string;
    novaPower: number;
    priceTon: number;
    dailyTon: number;
    monthTon: number;
    hot?: boolean;
  }>;
};

export declare const SLOTS: {
  SYMBOLS: string[];
  TRIPLE_REWARDS: Record<string, number>;
  TWO_MATCH_REWARD: number;
  COOLDOWN_MIN_SEC: number;
  COOLDOWN_MAX_SEC: number;
  rollOutcome(): { reels: string[]; reward: number };
};

export declare const DICE: {
  REWARDS: Record<number, number>;
  rewardFor(value: number): number;
};

export declare const TASKS: {
  LIST: Array<{
    id: string;
    label: string;
    description: string;
    reward: number;
    action: string;
    url: string;
    category: string;
  }>;
};

export declare const WITHDRAW: {
  MIN_TON: number;
  REQUIRED_ACTIVE_REFERRALS: number;
  ACTIVE_MIN_DAYS_MINED_THIS_MONTH: number;
};

export declare const REFERRAL_MILESTONES: Array<{ count: number; reward: number }>;
export declare const STREAK_SCHEDULE: Array<{ day: number; nova: number; ton: number }>;
export declare const ADMIN_PERMISSIONS: string[];
export declare const DEFAULT_CONFIG: Record<string, any>;
