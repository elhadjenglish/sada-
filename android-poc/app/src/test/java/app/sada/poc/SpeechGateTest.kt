package app.sada.poc

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.sin
import kotlin.random.Random

class SpeechGateTest {
    private val R = SpeechGate.RATE
    private fun ms(n: Int) = R * n / 1000

    private fun tone(hz: Double, len: Int, amp: Double = 0.2, decay: Double = 0.0, harmonic: Double = 0.0) = FloatArray(ms(len)) {
        val t = it.toDouble() / R
        (amp * exp(-decay * t) * (sin(2 * PI * hz * t) + harmonic * sin(2 * PI * hz * 8 * t))).toFloat()
    }

    /** A vowel: a glottal pulse train at [f0] through three formant resonators (a crude but voice-like source). */
    private fun vowel(f0: Double, formants: List<Double>, len: Int, amp: Double = 0.3): FloatArray {
        val n = ms(len)
        var x = DoubleArray(n)
        val period = R / f0
        var next = 0.0
        for (i in 0 until n) if (i >= next) { x[i] = 1.0; next += period }
        for (fc in formants) {
            val bw = 90.0; val r = exp(-PI * bw / R); val c = 2 * r * kotlin.math.cos(2 * PI * fc / R)
            val y = DoubleArray(n)
            for (i in 0 until n) y[i] = x[i] + c * (if (i > 0) y[i - 1] else 0.0) - r * r * (if (i > 1) y[i - 2] else 0.0)
            x = y
        }
        val peak = x.maxOf { kotlin.math.abs(it) }
        return FloatArray(n) { (amp * x[it] / peak).toFloat() }
    }

    private fun silence(len: Int) = FloatArray(ms(len))
    private fun cat(vararg a: FloatArray) = a.fold(FloatArray(0)) { acc, b -> acc + b }

    @Test fun beepsAreNotSpeech() {
        assertFalse(SpeechGate.check(tone(550.0, 400)).speech)                                   // the beep seen on the phone
        assertFalse(SpeechGate.check(tone(550.0, 600, decay = 4.0, harmonic = 0.1)).speech)       // fading, with a 4.4 kHz partial
        assertFalse(SpeechGate.check(tone(300.0, 400)).speech)                                    // a beep at voice pitch: tonal
        assertFalse(SpeechGate.check(tone(1000.0, 400)).speech)
    }

    @Test fun clicksTapsAndNoiseAreNotSpeech() {
        val clicks = silence(600); for (k in 0 until 6) for (i in 0 until 40) clicks[ms(100) * k + i] = if (i % 2 == 0) 0.6f else -0.6f
        assertFalse(SpeechGate.check(clicks).speech)
        val rnd = Random(7)
        assertFalse(SpeechGate.check(FloatArray(ms(500)) { (rnd.nextFloat() - 0.5f) * 0.3f }).speech)
        assertFalse(SpeechGate.check(silence(500)).speech)
        assertFalse(SpeechGate.check(FloatArray(10)).speech)
    }

    @Test fun vowelsAreSpeech() {
        assertTrue(SpeechGate.check(vowel(120.0, listOf(700.0, 1220.0, 2600.0), 300)).speech)   // a low voice, "ah"
        assertTrue(SpeechGate.check(vowel(110.0, listOf(300.0, 870.0, 2240.0), 250)).speech)    // "oo"
        assertTrue(SpeechGate.check(vowel(220.0, listOf(310.0, 2790.0, 3310.0), 300)).speech)   // a higher voice, "ee"
        assertTrue(SpeechGate.check(vowel(150.0, listOf(530.0, 1840.0, 2480.0), 120)).speech)               // short
    }

    @Test fun aQuietFarAwayVoiceIsNotTheLearner() {
        // normal speaking volume on the phone's microphone peaks around -25..-7 dBFS; this one stays below -35
        assertFalse(SpeechGate.check(vowel(150.0, listOf(530.0, 1840.0, 2480.0), 300, amp = 0.05)).speech)
    }

    @Test fun aWordAfterAClickIsStillSpeech() {
        val click = silence(200); for (i in 0 until 30) click[i] = 0.5f
        assertTrue(SpeechGate.check(cat(click, vowel(130.0, listOf(600.0, 1700.0, 2500.0), 250))).speech)
    }

    @Test fun tooShortToBeAWord() {
        assertFalse(SpeechGate.check(cat(silence(100), vowel(130.0, listOf(600.0, 1700.0, 2500.0), 50), silence(100))).speech)
    }
}
