package app.sada.poc

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.log10
import kotlin.math.sin
import kotlin.math.sqrt
import kotlin.math.tan

/**
 * Is a sound segment speech, or a beep / click / tap / handling noise? Used by Speech check so that a non-speech sound
 * does not end the take (the microphone keeps listening instead).
 *
 * Every word has a vowel, and a vowel is VOICED: periodic at a voice pitch (70-400 Hz) with its energy spread over
 * harmonics, at speaking loudness. So a segment is speech if it holds at least [MIN_VOICED_MS] of frames that are
 *   - within 30 dB of the segment's loudest frame (and above -60 dBFS),
 *   - periodic at a voice pitch: YIN (de Cheveigne & Kawahara 2002) on the signal low-passed at 900 Hz, threshold
 *     [YIN_THRESHOLD], first period in 2.5-14.3 ms; the low-pass keeps the first vowel resonance (often 500-700 Hz)
 *     from passing for the pitch, YIN's first-dip rule avoids picking a multiple of the period,
 *   - not tonal: less than 80 % of the frame's energy within +/- 62 Hz of its strongest frequency (a beep),
 * and the loudest such frame reaches [MIN_LOUD_DB] (normal speaking volume; a far-away sound is not the learner).
 * Clicks, taps and rustle are not periodic; beeps are tonal. Whispered speech is not voiced and is refused too.
 * Checked on 79 real Speech check recordings (2 exports, 8 Dec 2026): 74/74 words accepted, 5/5 non-speech takes
 * (beeps, clicks) refused; the result is the same for YIN thresholds 0.2-0.3.
 * Pure Kotlin, no Android classes: unit-tested on the build machine.
 */
object SpeechGate {
    const val RATE = 16000
    const val MIN_VOICED_MS = 50
    const val MIN_LOUD_DB = -35.0
    const val YIN_THRESHOLD = 0.25
    private const val N = 480          // 30 ms frame
    private const val HOP = 160        // 10 ms
    private const val FFT = 512
    private const val MIN_LAG = 40     // 400 Hz
    private const val MAX_LAG = 228    // 70 Hz
    private const val W = N - MAX_LAG - 1
    private const val TONAL = 0.8

    data class Result(val speech: Boolean, val voicedMs: Int, val tonalMs: Int, val loudestDb: Double)

    fun check(x: FloatArray, off: Int = 0, len: Int = x.size - off): Result {
        val frames = if (len < N) 0 else (len - N) / HOP + 1
        if (frames == 0) return Result(false, 0, 0, -120.0)
        val lp = lowPass(x, off, len)
        val db = DoubleArray(frames) { k ->
            var s = 0.0
            for (i in 0 until N) { val v = x[off + k * HOP + i].toDouble(); s += v * v }
            10 * log10(s / N + 1e-14)
        }
        val top = db.max()
        var voiced = 0; var tonal = 0; var loudest = -120.0
        val d = DoubleArray(MAX_LAG + 2)
        val cm = DoubleArray(MAX_LAG + 2)
        val f = DoubleArray(N)
        for (k in 0 until frames) {
            if (db[k] < top - 30 || db[k] < -60) continue
            val s0 = k * HOP
            // YIN: difference function, then its cumulative-mean-normalised form
            var cum = 0.0
            for (t in 1..MAX_LAG + 1) {
                var s = 0.0
                for (j in 0 until W) { val e = lp[s0 + j] - lp[s0 + j + t]; s += e * e }
                d[t] = s; cum += s
                cm[t] = if (cum > 0) s * t / cum else 1.0
            }
            var tau = -1
            var t = MIN_LAG
            while (t <= MAX_LAG) {
                if (cm[t] < YIN_THRESHOLD) { while (t + 1 <= MAX_LAG && cm[t + 1] < cm[t]) t++; tau = t; break }
                t++
            }
            if (tau < 0) continue
            var mean = 0.0
            for (i in 0 until N) mean += x[off + s0 + i]
            mean /= N
            for (i in 0 until N) f[i] = x[off + s0 + i] - mean
            if (concentration(f) >= TONAL) { tonal++; continue }
            voiced++
            if (db[k] > loudest) loudest = db[k]
        }
        val ms = { n: Int -> n * HOP * 1000 / RATE }
        return Result(ms(voiced) >= MIN_VOICED_MS && loudest >= MIN_LOUD_DB, ms(voiced), ms(tonal), Math.round(loudest * 10) / 10.0)
    }

    /** 2nd-order Butterworth low-pass at 900 Hz (bilinear transform). */
    private fun lowPass(x: FloatArray, off: Int, len: Int): DoubleArray {
        val k = tan(PI * 900.0 / RATE); val q = 1 / sqrt(2.0)
        val norm = 1 / (1 + k / q + k * k)
        val b0 = k * k * norm; val b1 = 2 * b0; val b2 = b0
        val a1 = 2 * (k * k - 1) * norm; val a2 = (1 - k / q + k * k) * norm
        val y = DoubleArray(len)
        var x1 = 0.0; var x2 = 0.0; var y1 = 0.0; var y2 = 0.0
        for (i in 0 until len) {
            val v = x[off + i].toDouble()
            val o = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
            x2 = x1; x1 = v; y2 = y1; y1 = o; y[i] = o
        }
        return y
    }

    /** Share of the frame's spectral energy within +/- 2 bins (62 Hz) of its strongest bin. */
    private fun concentration(f: DoubleArray): Double {
        val re = DoubleArray(FFT); val im = DoubleArray(FFT)
        for (i in 0 until N) re[i] = f[i] * (0.5 - 0.5 * cos(2 * PI * i / (N - 1)))
        fft(re, im)
        val p = DoubleArray(FFT / 2 + 1) { re[it] * re[it] + im[it] * im[it] }
        var tot = 0.0; var arg = 1
        for (i in 1 until p.size) { tot += p[i]; if (p[i] > p[arg]) arg = i }
        if (tot <= 0) return 0.0
        var near = 0.0
        for (i in maxOf(1, arg - 2)..minOf(p.size - 1, arg + 2)) near += p[i]
        return near / tot
    }

    private fun fft(re: DoubleArray, im: DoubleArray) {
        val n = re.size
        var j = 0
        for (i in 1 until n) {
            var bit = n shr 1
            while (j and bit != 0) { j = j xor bit; bit = bit shr 1 }
            j = j xor bit
            if (i < j) { var t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t }
        }
        var len = 2
        while (len <= n) {
            val ang = -2 * PI / len
            val wr = cos(ang); val wi = sin(ang)
            var i = 0
            while (i < n) {
                var cr = 1.0; var ci = 0.0
                for (k in 0 until len / 2) {
                    val ar = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci
                    val ai = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr
                    re[i + k + len / 2] = re[i + k] - ar; im[i + k + len / 2] = im[i + k] - ai
                    re[i + k] += ar; im[i + k] += ai
                    val nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr
                }
                i += len
            }
            len = len shl 1
        }
    }
}
