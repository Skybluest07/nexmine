// Original lightweight Web Audio API sound synthesizer & haptic feedback engine.
// Zero external audio files, zero bundle bloat, disabled by default until user enables sound.
// Never autoplays before a user gesture and respects browser/Telegram audio restrictions.

const SOUND_KEY = "nexmine_sound_enabled";
const HAPTIC_KEY = "nexmine_haptics_enabled";

let audioCtx = null;
let lastSoundAt = 0;

function readBool(key, fallback) {
  try {
    const v = window.localStorage.getItem(key);
    if (v === null) return fallback;
    return v === "true";
  } catch {
    return fallback;
  }
}

function writeBool(key, value) {
  try {
    window.localStorage.setItem(key, value ? "true" : "false");
  } catch {
    // ignore storage errors (private mode / quota)
  }
}

export function isSoundEnabled() {
  return typeof window !== "undefined" ? readBool(SOUND_KEY, false) : false;
}

export function setSoundEnabled(enabled) {
  const next = Boolean(enabled);
  if (typeof window !== "undefined") writeBool(SOUND_KEY, next);
  if (!next && audioCtx && audioCtx.state === "running") {
    audioCtx.suspend().catch(() => {});
  }
  return next;
}

export function isHapticsEnabled() {
  return typeof window !== "undefined" ? readBool(HAPTIC_KEY, true) : true;
}

export function setHapticsEnabled(enabled) {
  const next = Boolean(enabled);
  if (typeof window !== "undefined") writeBool(HAPTIC_KEY, next);
  return next;
}

export function muteAllAudio() {
  setSoundEnabled(false);
}

function getOrCreateContext() {
  if (typeof window === "undefined") return null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === "suspended") {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

/** Play a clean soft envelope tone; never throws. */
function tone(ctx, { freq, toFreq, type = "sine", start = 0, duration = 0.12, gain = 0.06 }) {
  const t0 = ctx.currentTime + start;
  const osc = ctx.createOscillator();
  const amp = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (toFreq && toFreq !== freq) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, toFreq), t0 + duration);
  }
  amp.gain.setValueAtTime(0.0001, t0);
  amp.gain.linearRampToValueAtTime(gain, t0 + 0.014);
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
  osc.connect(amp);
  amp.connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.02);
}

const SOUNDS = {
  tap: (ctx) => tone(ctx, { freq: 520, toFreq: 420, type: "sine", duration: 0.045, gain: 0.028 }),
  mineStart: (ctx) => {
    tone(ctx, { freq: 240, toFreq: 480, type: "triangle", duration: 0.18, gain: 0.055 });
    tone(ctx, { freq: 480, toFreq: 720, type: "sine", start: 0.12, duration: 0.16, gain: 0.04 });
  },
  mineClaim: (ctx) => {
    tone(ctx, { freq: 523.25, type: "triangle", start: 0, duration: 0.12, gain: 0.06 });
    tone(ctx, { freq: 659.25, type: "triangle", start: 0.08, duration: 0.13, gain: 0.06 });
    tone(ctx, { freq: 783.99, type: "sine", start: 0.16, duration: 0.18, gain: 0.065 });
    tone(ctx, { freq: 1046.5, type: "sine", start: 0.24, duration: 0.26, gain: 0.055 });
  },
  reward: (ctx) => {
    tone(ctx, { freq: 587.33, type: "sine", start: 0, duration: 0.1, gain: 0.05 });
    tone(ctx, { freq: 880, type: "sine", start: 0.08, duration: 0.22, gain: 0.055 });
  },
  purchase: (ctx) => {
    tone(ctx, { freq: 440, type: "triangle", start: 0, duration: 0.1, gain: 0.05 });
    tone(ctx, { freq: 659.25, type: "triangle", start: 0.07, duration: 0.12, gain: 0.055 });
    tone(ctx, { freq: 987.77, type: "sine", start: 0.15, duration: 0.28, gain: 0.06 });
  },
  swap: (ctx) => {
    tone(ctx, { freq: 392, toFreq: 587.33, type: "sine", start: 0, duration: 0.11, gain: 0.045 });
    tone(ctx, { freq: 587.33, toFreq: 783.99, type: "triangle", start: 0.1, duration: 0.16, gain: 0.05 });
  },
  referral: (ctx) => {
    tone(ctx, { freq: 523.25, type: "sine", start: 0, duration: 0.09, gain: 0.045 });
    tone(ctx, { freq: 659.25, type: "sine", start: 0.07, duration: 0.1, gain: 0.05 });
    tone(ctx, { freq: 1046.5, type: "sine", start: 0.14, duration: 0.22, gain: 0.05 });
  },
  taskComplete: (ctx) => {
    tone(ctx, { freq: 523.25, type: "triangle", start: 0, duration: 0.09, gain: 0.05 });
    tone(ctx, { freq: 783.99, type: "sine", start: 0.08, duration: 0.18, gain: 0.055 });
  },
  diceRoll: (ctx) => {
    for (let i = 0; i < 4; i++) {
      tone(ctx, { freq: 260 + i * 55, type: "square", start: i * 0.065, duration: 0.035, gain: 0.022 });
    }
  },
  slotSpin: (ctx) => {
    tone(ctx, { freq: 220, toFreq: 420, type: "triangle", start: 0, duration: 0.14, gain: 0.032 });
  },
  slotWin: (ctx) => {
    tone(ctx, { freq: 523.25, type: "triangle", start: 0, duration: 0.1, gain: 0.055 });
    tone(ctx, { freq: 659.25, type: "triangle", start: 0.08, duration: 0.1, gain: 0.055 });
    tone(ctx, { freq: 783.99, type: "triangle", start: 0.16, duration: 0.12, gain: 0.06 });
    tone(ctx, { freq: 1046.5, type: "sine", start: 0.24, duration: 0.28, gain: 0.06 });
  },
  slotLose: (ctx) => {
    tone(ctx, { freq: 280, toFreq: 210, type: "sine", start: 0, duration: 0.14, gain: 0.035 });
  },
  achievement: (ctx) => {
    tone(ctx, { freq: 523.25, type: "triangle", start: 0, duration: 0.1, gain: 0.055 });
    tone(ctx, { freq: 659.25, type: "triangle", start: 0.08, duration: 0.1, gain: 0.055 });
    tone(ctx, { freq: 783.99, type: "triangle", start: 0.16, duration: 0.1, gain: 0.06 });
    tone(ctx, { freq: 1046.5, type: "sine", start: 0.24, duration: 0.34, gain: 0.065 });
  },
  error: (ctx) => {
    tone(ctx, { freq: 220, toFreq: 165, type: "sawtooth", start: 0, duration: 0.12, gain: 0.032 });
    tone(ctx, { freq: 185, toFreq: 140, type: "sawtooth", start: 0.11, duration: 0.16, gain: 0.03 });
  },
};

export function playSound(name, { force = false } = {}) {
  if (!force && !isSoundEnabled()) return;
  const now = Date.now();
  if (!force && now - lastSoundAt < 45) return;
  lastSoundAt = now;
  const fn = SOUNDS[name];
  if (!fn) return;
  try {
    const ctx = getOrCreateContext();
    if (!ctx) return;
    fn(ctx);
  } catch {
    // audio is optional — never break interaction
  }
}

export function triggerHaptic(kind = "light") {
  if (!isHapticsEnabled()) return;
  try {
    const hf = window.Telegram?.WebApp?.HapticFeedback;
    if (!hf) return;
    if (kind === "success" || kind === "warning" || kind === "error") {
      hf.notificationOccurred?.(kind);
    } else if (kind === "selection") {
      hf.selectionChanged?.();
    } else {
      hf.impactOccurred?.(kind);
    }
  } catch {
    // optional haptic
  }
}
