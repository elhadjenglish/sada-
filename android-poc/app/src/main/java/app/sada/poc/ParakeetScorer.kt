package app.sada.poc

import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.sqrt

/**
 * What the Parakeet model hears, computed from its raw output (no Android classes: unit-tested against the Python
 * reference in docs/SPEECH_RECOGNITION.md, see ParakeetScorerTest).
 *
 * The model (NeMo Parakeet TDT-CTC 110M, CTC branch) outputs, for every 80 ms of audio, the log-probability of each of
 * its 1024 sub-word tokens plus "blank". sherpa-onnx only returns the best text; here the same output is used to:
 *  - write the best text (greedy CTC: the same text sherpa-onnx gives),
 *  - score candidate words: log P(word | audio), summed over every way the model can write the word (its sub-word
 *    spellings, capitalised or not, with or without final punctuation). Comparing those for "three" and "tree" on
 *    the same recording is a forced choice decided by the sounds, with no language model and no hint.
 */
object ParakeetFeatures {
    const val RATE = 16000
    private const val NFFT = 512
    private const val WIN = 400
    private const val HOP = 160
    const val MELS = 80

    private val window: DoubleArray = DoubleArray(NFFT).also { w ->
        val off = (NFFT - WIN) / 2
        for (i in 0 until WIN) w[off + i] = 0.5 - 0.5 * cos(2 * PI * i / WIN) // periodic Hann, centred in the FFT frame
    }

    private fun hzToMel(f: Double) = if (f < 1000) f / (200.0 / 3) else 15 + ln(f / 1000) / (ln(6.4) / 27)
    private fun melToHz(m: Double) = if (m < 15) m * (200.0 / 3) else 1000 * exp((m - 15) * (ln(6.4) / 27))

    /** Slaney mel filterbank (librosa defaults), [MELS][NFFT/2+1]. */
    private val bank: Array<DoubleArray> = run {
        val bins = NFFT / 2 + 1
        val fftF = DoubleArray(bins) { it * (RATE / 2.0) / (bins - 1) }
        val lo = hzToMel(0.0); val hi = hzToMel(RATE / 2.0)
        val pts = DoubleArray(MELS + 2) { melToHz(lo + (hi - lo) * it / (MELS + 1)) }
        Array(MELS) { i ->
            val l = pts[i]; val c = pts[i + 1]; val r = pts[i + 2]
            DoubleArray(bins) { k -> max(0.0, minOf((fftF[k] - l) / (c - l), (r - fftF[k]) / (r - c))) * 2.0 / (r - l) }
        }
    }

    /** Features [MELS * frames] (mel-major, as the model's audio_signal [1, 80, T]) and the frame count. */
    fun compute(x: FloatArray): Pair<FloatArray, Int> {
        val n = x.size
        val pre = DoubleArray(n) { i -> if (i == 0) x[0].toDouble() else x[i] - 0.97 * x[i - 1] }
        val pad = NFFT / 2
        val total = n + 2 * pad
        val frames = 1 + (total - NFFT) / HOP
        val valid = minOf(frames, n / HOP + 1)
        val mel = Array(valid) { DoubleArray(MELS) }
        val re = DoubleArray(NFFT); val im = DoubleArray(NFFT)
        for (t in 0 until valid) {
            for (k in 0 until NFFT) {
                val idx = t * HOP + k - pad
                re[k] = if (idx in 0 until n) pre[idx] * window[k] else 0.0
                im[k] = 0.0
            }
            fft(re, im)
            for (m in 0 until MELS) {
                val b = bank[m]; var s = 0.0
                for (k in 0..NFFT / 2) if (b[k] != 0.0) s += b[k] * (re[k] * re[k] + im[k] * im[k])
                mel[t][m] = ln(s + 5.960464477539063E-8) // + 2^-24
            }
        }
        val out = FloatArray(MELS * valid)
        for (m in 0 until MELS) {
            var mean = 0.0
            for (t in 0 until valid) mean += mel[t][m]
            mean /= valid
            var v = 0.0
            for (t in 0 until valid) { val d = mel[t][m] - mean; v += d * d }
            val sd = sqrt(v / maxOf(1, valid - 1)) + 1e-5
            for (t in 0 until valid) out[m * valid + t] = ((mel[t][m] - mean) / sd).toFloat()
        }
        return out to valid
    }

    /** In-place iterative radix-2 FFT (size 512). */
    private fun fft(re: DoubleArray, im: DoubleArray) {
        val n = re.size
        var j = 0
        for (i in 1 until n) {
            var bit = n shr 1
            while (j and bit != 0) { j = j xor bit; bit = bit shr 1 }
            j = j xor bit
            if (i < j) { val tr = re[i]; re[i] = re[j]; re[j] = tr; val ti = im[i]; im[i] = im[j]; im[j] = ti }
        }
        var len = 2
        while (len <= n) {
            val ang = -2 * PI / len
            val wr = cos(ang); val wi = kotlin.math.sin(ang)
            var i = 0
            while (i < n) {
                var cr = 1.0; var ci = 0.0
                for (k in 0 until len / 2) {
                    val ar = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci
                    val ai = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr
                    re[i + k + len / 2] = re[i + k] - ar; im[i + k + len / 2] = im[i + k] - ai
                    re[i + k] += ar; im[i + k] += ai
                    val ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr
                }
                i += len
            }
            len = len shl 1
        }
    }
}

/** Greedy text and candidate-word scores from the model's log-probabilities ([frames][1025]). */
class ParakeetScorer(tokens: List<String>) {
    private val tok = tokens
    private val id = HashMap<String, Int>().also { m -> tokens.forEachIndexed { i, t -> m.putIfAbsent(t, i) } }
    val blank = tokens.size - 1

    companion object {
        /** tokens.txt lines are "piece id". */
        fun parseTokens(lines: List<String>): List<String> {
            val out = ArrayList<String>()
            for (l in lines) { if (l.isBlank()) continue; val i = l.lastIndexOf(' '); out.add(if (i > 0) l.substring(0, i) else l) }
            return out
        }
        private val PUNCT = listOf("", ".", "?", "!", ",")
    }

    /** The best text (greedy CTC), as sherpa-onnx writes it. */
    fun greedy(lp: Array<FloatArray>): String {
        val sb = StringBuilder(); var prev = -1
        for (row in lp) {
            var best = 0
            for (k in 1 until row.size) if (row[k] > row[best]) best = k
            if (best != prev && best != blank) sb.append(tok[best])
            prev = best
        }
        return sb.toString().replace('▁', ' ').trim()
    }

    /** Ways to write "▁"+word with the model's pieces, fewest pieces first (at most [limit]). */
    fun segmentations(word: String, limit: Int = 6): List<IntArray> {
        val s = "▁$word"
        val out = ArrayList<IntArray>()
        fun go(i: Int, acc: List<Int>) {
            if (out.size > 200) return
            if (i == s.length) { out.add(acc.toIntArray()); return }
            for (j in s.length downTo i + 1) {
                val p = id[s.substring(i, j)] ?: continue
                if (acc.size < 6) go(j, acc + p)
            }
        }
        go(0, emptyList())
        return out.sortedBy { it.size }.take(limit)
    }

    /** log P(y | audio) under CTC: the sum over every alignment of the token sequence y. */
    fun ctcLogProb(lp: Array<FloatArray>, y: IntArray): Double {
        val ext = IntArray(2 * y.size + 1) { if (it % 2 == 0) blank else y[it / 2] }
        val s = ext.size
        if (lp.isEmpty()) return Double.NEGATIVE_INFINITY
        var a = DoubleArray(s) { Double.NEGATIVE_INFINITY }
        a[0] = lp[0][blank].toDouble()
        if (s > 1) a[1] = lp[0][ext[1]].toDouble()
        for (t in 1 until lp.size) {
            val n = DoubleArray(s) { Double.NEGATIVE_INFINITY }
            for (k in 0 until s) {
                var v = a[k]
                if (k >= 1) v = logAdd(v, a[k - 1])
                if (k >= 2 && ext[k] != blank && ext[k] != ext[k - 2]) v = logAdd(v, a[k - 2])
                n[k] = v + lp[t][ext[k]]
            }
            a = n
        }
        return if (s > 1) logAdd(a[s - 1], a[s - 2]) else a[0]
    }

    private fun logAdd(x: Double, y: Double): Double {
        if (x == Double.NEGATIVE_INFINITY) return y
        if (y == Double.NEGATIVE_INFINITY) return x
        val m = max(x, y); return m + ln(exp(x - m) + exp(y - m))
    }

    /**
     * log P(word | audio): EVERY way to write it with the model's pieces (not only the shortest ones), as written or
     * capitalised, with or without one final punctuation mark. A word or a whole phrase ("i'm proud of you": each
     * space is a word start). Null if it can't be written.
     *
     * Summing over every spelling matters: the old sum over the 6 shortest spellings could miss the one the model
     * actually uses ("proud" is written "▁p rou d", not "▁pro ud"), which made a near spelling ("broud", whose
     * short spellings include "▁b rou d") look like a far better fit. For single words both give the same numbers.
     */
    fun wordLogProb(lp: Array<FloatArray>, word: String): Double? {
        var acc = Double.NEGATIVE_INFINITY
        var any = false
        for (w in linkedSetOf(word, word.replaceFirstChar { it.uppercaseChar() })) {
            val v = graphLogProb(lp, w) ?: continue
            acc = logAdd(acc, v); any = true
        }
        return if (any) acc else null
    }

    private val maxPiece = tokens.maxOf { it.length }
    private val endMarks = PUNCT.filter { it.isNotEmpty() }.mapNotNull { id[it] }

    /** CTC forward pass over the graph of every piece spelling of "▁"+text, plus an optional final punctuation mark. */
    fun graphLogProb(lp: Array<FloatArray>, text: String): Double? {
        if (lp.isEmpty()) return null
        val s = "▁" + text.replace(' ', '▁')
        val len = s.length
        val es = ArrayList<IntArray>()
        for (i in 0 until len) for (j in i + 1..minOf(len, i + maxPiece)) id[s.substring(i, j)]?.let { es.add(intArrayOf(i, j, it)) }
        if (es.none { it[0] == 0 }) return null
        for (e in endMarks) es.add(intArrayOf(len, len + 1, e))
        val n = es.size
        val tok = IntArray(n) { es[it][2] }; val st = IntArray(n) { es[it][0] }; val en = IntArray(n) { es[it][1] }
        val pred = Array(n) { k -> (0 until n).filter { q -> en[q] == st[k] && tok[q] != tok[k] }.toIntArray() }
        val neg = Double.NEGATIVE_INFINITY
        var aT = DoubleArray(n) { if (st[it] == 0) lp[0][tok[it]].toDouble() else neg } // on a piece
        var aB = DoubleArray(len + 2) { neg }.also { it[0] = lp[0][blank].toDouble() }  // on a blank after position p
        for (t in 1 until lp.size) {
            val row = lp[t]
            val into = aB.copyOf()
            for (k in 0 until n) if (aT[k] != neg) into[en[k]] = logAdd(into[en[k]], aT[k])
            val nB = DoubleArray(len + 2) { into[it] + row[blank] }
            val nT = DoubleArray(n)
            for (k in 0 until n) {
                var v = logAdd(aT[k], aB[st[k]])
                for (q in pred[k]) v = logAdd(v, aT[q])
                nT[k] = v + row[tok[k]]
            }
            aT = nT; aB = nB
        }
        var tot = logAdd(aB[len], aB[len + 1])
        for (k in 0 until n) if (en[k] == len || en[k] == len + 1) tot = logAdd(tot, aT[k])
        return if (tot == neg) null else tot
    }

    /** Raw relative score of each word among [words] for this audio (softmax of their log-probabilities; not calibrated); -1 if unscorable. */
    fun choice(lp: Array<FloatArray>, words: List<String>): List<Pair<String, Double>> = scores(lp, words).map { it.w to it.p }

    /**
     * One word's audio score. [ll]: its log-likelihood for this recording (null = unscorable); only differences between
     * two words mean something (ll(a) - ll(b) = how many times better a explains the recording, as a natural log).
     * [p]: its share within [words] (softmax, rounded to 0.001; -1 = unscorable). Neither is a calibrated probability.
     */
    data class Score(val w: String, val p: Double, val ll: Double?)

    fun scores(lp: Array<FloatArray>, words: List<String>): List<Score> {
        val sc = words.map { wordLogProb(lp, it) }
        val best = sc.filterNotNull().maxOrNull() ?: return words.map { Score(it, -1.0, null) }
        val e = sc.map { if (it == null) 0.0 else exp(it - best) }
        val z = e.sum()
        return words.mapIndexed { i, w ->
            Score(w, if (sc[i] == null) -1.0 else Math.round(e[i] / z * 1000) / 1000.0, sc[i]?.let { Math.round(it * 100) / 100.0 })
        }
    }
}
