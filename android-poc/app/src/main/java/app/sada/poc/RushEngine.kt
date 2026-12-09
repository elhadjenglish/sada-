package app.sada.poc

import android.content.Context
import android.os.Debug
import android.os.SystemClock
import com.k2fsa.sherpa.onnx.OfflineModelConfig
import com.k2fsa.sherpa.onnx.OfflineNemoEncDecCtcModelConfig
import com.k2fsa.sherpa.onnx.OfflineRecognizer
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig
import com.k2fsa.sherpa.onnx.getFeatureConfig
import java.io.File
import java.util.Locale
import kotlin.math.min

/**
 * The Sada speech engine for Speaking Rush, fully on the phone, with the speech-pack model
 * (NVIDIA Parakeet TDT-CTC 110M, int8).
 *
 * Main path (ONNX Runtime, [ParakeetOrt]): ONE run of the model per word gives
 *  - the text (greedy CTC, the same text sherpa-onnx writes), and
 *  - audio scores: for the target, its twins / contrast words and the word that was written, a raw relative score for
 *    each word (CTC forced choice, see ParakeetScorer; not a calibrated probability). This replaces the keyword-model "referee", which
 *    could not score words separately: sherpa-onnx adds a stream's keywords to the spotter's default list, so every
 *    candidate got the same score (0 or 0.92).
 * Fallback (sherpa-onnx OfflineRecognizer, as before): text only, no audio scores, if ONNX Runtime can't be loaded.
 * One instance, used from one worker thread at a time.
 */
object RushEngine {
    private val lock = Any()
    private var ort: ParakeetOrt? = null
    private var recognizer: OfflineRecognizer? = null
    @Volatile var loaded = false; private set
    @Volatile var loadMs = 0L; private set
    @Volatile var nativeHeapMb = 0L; private set
    @Volatile var lastError: String? = null; private set
    /** "ort" (text + audio scores) or "sherpa" (text only), after load. */
    @Volatile var mode = ""; private set

    /** Loads the model from the installed speech pack (slow, ~1-2 s: call from a worker thread). */
    fun load(ctx: Context, pack: SpeechPack): Boolean = synchronized(lock) {
        if (ort != null || recognizer != null) return true
        val m = pack.manifest ?: return false
        if (!pack.installed()) return false
        val t0 = SystemClock.elapsedRealtime()
        val heap0 = Debug.getNativeHeapAllocatedSize()
        val model = File(pack.dir, m.modelFile); val tokens = File(pack.dir, m.tokensFile)
        CrashReport.step(ctx, "engine: loading ${m.id} with ONNX Runtime")
        try {
            ort = ParakeetOrt(model, tokens)
            mode = "ort"
            CrashReport.step(ctx, "engine: loaded (ONNX Runtime)")
        } catch (e: Throwable) {
            lastError = "onnxruntime: ${e.javaClass.simpleName}: ${e.message}"
            Diag.log("rushengine", lastError ?: "")
            CrashReport.step(ctx, "engine: ONNX Runtime unavailable (${e.javaClass.simpleName}), loading with sherpa-onnx")
            try {
                val config = OfflineRecognizerConfig(
                    featConfig = getFeatureConfig(SAMPLE_RATE, 80),
                    modelConfig = OfflineModelConfig(
                        nemo = OfflineNemoEncDecCtcModelConfig(model = model.absolutePath),
                        tokens = tokens.absolutePath, numThreads = 2, debug = false, provider = "cpu", modelType = m.modelType,
                    ),
                    decodingMethod = "greedy_search",
                )
                recognizer = OfflineRecognizer(config = config)
                mode = "sherpa"
                CrashReport.step(ctx, "engine: loaded (sherpa-onnx, text only)")
            } catch (e2: Throwable) {
                lastError = (lastError ?: "") + "; sherpa: ${e2.message ?: e2.javaClass.simpleName}"
                Diag.log("rushengine", "load failed: $lastError")
                recognizer = null; loaded = false
                return false
            }
        }
        loadMs = SystemClock.elapsedRealtime() - t0
        nativeHeapMb = (Debug.getNativeHeapAllocatedSize() - heap0) / 1048576
        loaded = true
        Diag.log("rushengine", "loaded ${m.id} ($mode) in ${loadMs} ms, +${nativeHeapMb} MB")
        return true
    }

    fun release() = synchronized(lock) {
        try { ort?.close() } catch (_: Throwable) {}
        recognizer?.let { Kws.release(it) }
        ort = null; recognizer = null; loaded = false; mode = ""
    }

    /**
     * What the engine made of one recording. [ac]: audio scores per word (share within its group 0..1 or -1, and the
     * log-likelihood ll the judge compares between words; not calibrated), empty without them.
     */
    data class Analysis(val text: String, val asrMs: Long, val scoreMs: Long, val ac: List<ParakeetScorer.Score>, val mode: String)

    /** Text and audio scores for 16 kHz samples. [groups]: the candidate words per target ([["three","tree"], ...]). */
    fun analyze(samples: FloatArray, groups: List<List<String>>): Analysis = synchronized(lock) {
        // a little silence around the word helps the model with sounds at the very start and end
        val padded = FloatArray(SAMPLE_RATE / 10) + samples + FloatArray(SAMPLE_RATE / 5)
        CrashReport.step(null, "engine: analysing ${samples.size} samples ($mode)")
        val o = ort
        if (o != null) {
            val t0 = SystemClock.elapsedRealtime()
            val lp = o.logprobs(padded)
            val text = o.scorer.greedy(lp)
            val t1 = SystemClock.elapsedRealtime()
            val ac = LinkedHashMap<String, ParakeetScorer.Score>()
            for (g in scoringGroups(text, groups)) for (s in o.scorer.scores(lp, g)) ac.putIfAbsent(s.w, s)
            return Analysis(text, t1 - t0, SystemClock.elapsedRealtime() - t1, ac.values.toList(), "ort")
        }
        val r = recognizer ?: return Analysis("", 0, 0, emptyList(), "")
        val t0 = SystemClock.elapsedRealtime()
        val st = r.createStream()
        try {
            st.acceptWaveform(padded, SAMPLE_RATE)
            r.decode(st)
            return Analysis(r.getResult(st).text.trim(), SystemClock.elapsedRealtime() - t0, 0, emptyList(), "sherpa")
        } finally { Kws.release(st) }
    }

    /** Simple normalisation shared with the page's judge (letters, apostrophes, single spaces). */
    fun norm(s: String) = s.lowercase(Locale.US).replace(Regex("[^a-z' ]"), " ").replace(Regex("\\s+"), " ").trim()

    /**
     * The word sets to score: each target group, plus the word that was actually written when it is a single word
     * outside the group (so "Den" for pen competes too). A group is scored only if it has two words or more.
     */
    fun scoringGroups(heard: String, groups: List<List<String>>): List<List<String>> {
        val h = norm(heard).split(' ').filter { it.isNotEmpty() }
        val extra = if (h.size == 1 && h[0].matches(Regex("[a-z]+"))) h[0] else null
        return groups.map { g -> if (extra != null && extra !in g) g + extra else g }.filter { it.size >= 2 }.take(6)
    }

    fun editDistance(a: String, b: String): Int {
        val d = IntArray(b.length + 1) { it }
        for (i in 1..a.length) {
            var prev = d[0]; d[0] = i
            for (j in 1..b.length) { val t = d[j]; d[j] = min(min(d[j] + 1, d[j - 1] + 1), prev + if (a[i - 1] == b[j - 1]) 0 else 1); prev = t }
        }
        return d[b.length]
    }
}
