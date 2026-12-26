package com.example.util

import android.content.Context
import android.media.AudioManager
import android.media.ToneGenerator
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager

class AudioHaptics(context: Context) {
    private val appContext = context.applicationContext

    fun playTone(kind: String, enabled: Boolean, force: Boolean = false) {
        if (!enabled && !force) return
        runCatching {
            val tone = when (kind) {
                "reward", "claim", "achievement" -> ToneGenerator.TONE_PROP_ACK
                "error" -> ToneGenerator.TONE_PROP_NACK
                else -> ToneGenerator.TONE_PROP_BEEP
            }
            val duration = when (kind) {
                "reward", "claim", "achievement" -> 160
                "error" -> 140
                else -> 70
            }
            val gen = ToneGenerator(AudioManager.STREAM_MUSIC, 35)
            gen.startTone(tone, duration)
        }
    }

    @Suppress("DEPRECATION")
    fun vibrate(enabled: Boolean, heavy: Boolean = false) {
        if (!enabled) return
        runCatching {
            val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val mgr = appContext.getSystemService(VibratorManager::class.java)
                mgr?.defaultVibrator
            } else {
                appContext.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            } ?: return
            if (!vibrator.hasVibrator()) return
            val ms = if (heavy) 36L else 16L
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE))
            } else {
                vibrator.vibrate(ms)
            }
        }
    }
}
