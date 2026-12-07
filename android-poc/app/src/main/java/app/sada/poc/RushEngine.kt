package app.sada.poc

import android.content.Context
import android.os.Debug
import android.os.SystemClock
import com.k2fsa.sherpa.onnx.KeywordSpotter
import com.k2fsa.sherpa.onnx.OfflineModelConfig
import com.k2fsa.sherpa.onnx.OfflineNemoEncDecCtcModelConfig
import com.k2fsa.sherpa.onnx.OfflineRecognizer
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig
import com.k2fsa.sherpa.onnx.getFeatureConfig
import java.io.File
import java.util.Locale
import kotlin.math.min

/**
 * The Sada speech engine for Speaking Rush, fully on the phone:
 *  1. transcription: the speech-pack model (NVIDIA Parakeet TDT-CTC 110M, int8, run by sherpa-onnx). It has no
 *     language model on top, so it writes what it hears instead of the most likely word or a name;
 *  2. acoustic referee: the keyword model already in the app scores the SAME audio against a few candidate words
 *     (the target and its twins: pull / bull). Each word gets the highest detection threshold at which the model still
 *     finds it in the recording, i.e. the model's probability for that word. Used by the judge only to confirm or
 *     cancel a target-vs-twin decision.
 * One instance, used from one worker thread at a time.
 */
object RushEngine {
    private val lock = Any()
    private var recognizer: OfflineRecognizer? = null
    private var keywordTokens: Map<String, String>? = null
    @Volatile var loaded = false; private set
    @Volatile var loadMs = 0L; private set
    @Volatile var nativeHeapMb = 0L; private set
    @Volatile var lastError: String? = null; private set

    const val REFEREE_ASSET = "rush/keywords.txt"

    /** Loads the model from the installed speech pack (slow, ~1-2 s: call from a worker thread). */
    fun load(ctx: Context, pack: SpeechPack): Boolean = synchronized(lock) {
        if (recognizer != null) return true
        val m = pack.manifest ?: return false
        if (!pack.installed()) return false
        val t0 = SystemClock.elapsedRealtime()
        val heap0 = Debug.getNativeHeapAllocatedSize()
        CrashReport.step(ctx, "engine: loading ${m.id} (${m.modelType}) from ${pack.dir}")
        return try {
            val config = OfflineRecognizerConfig(
                featConfig = getFeatureConfig(SAMPLE_RATE, 80),
                modelConfig = OfflineModelConfig(
                    nemo = OfflineNemoEncDecCtcModelConfig(model = File(pack.dir, m.modelFile).absolutePath),
                    tokens = File(pack.dir, m.tokensFile).absolutePath,
                    numThreads = 2,
                    debug = false,
                    provider = "cpu",
                    modelType = m.modelType,
                ),
                decodingMethod = "greedy_search",
            )
            recognizer = OfflineRecognizer(config = config)
            CrashReport.step(ctx, "engine: loaded")
            loadMs = SystemClock.elapsedRealtime() - t0
            nativeHeapMb = (Debug.getNativeHeapAllocatedSize() - heap0) / 1048576
            loaded = true; lastError = null
            Diag.log("rushengine", "loaded ${m.id} in ${loadMs} ms, +${nativeHeapMb} MB")
            true
        } catch (e: Throwable) {
            lastError = e.message ?: e.javaClass.simpleName
            Diag.log("rushengine", "load failed: $lastError")
            recognizer = null; loaded = false
            false
        }
    }

    fun release() = synchronized(lock) {
        recognizer?.let { Kws.release(it) }
        recognizer = null; loaded = false
    }

    /** Text the model hears in 16 kHz samples, and the time it took (ms). */
    fun transcribe(samples: FloatArray): Pair<String, Long> = synchronized(lock) {
        val r = recognizer ?: return "" to 0L
        CrashReport.step(null, "engine: transcribing ${samples.size} samples")
        val t0 = SystemClock.elapsedRealtime()
        val st = r.createStream()
        try {
            // a little silence around the word helps the model with sounds at the very start and end
            st.acceptWaveform(FloatArray(SAMPLE_RATE / 10) + samples + FloatArray(SAMPLE_RATE / 5), SAMPLE_RATE)
            r.decode(st)
            r.getResult(st).text.trim() to (SystemClock.elapsedRealtime() - t0)
        } finally { Kws.release(st) }
    }

    /* ---------------------------------------------------------------- the acoustic referee */

    private fun tokens(ctx: Context): Map<String, String> {
        keywordTokens?.let { return it }
        val map = HashMap<String, String>()
        try {
            for (line in Kws.readAssetLines(ctx, REFEREE_ASSET)) {
                val e = KeywordFile.parseLine(line) ?: continue
                val label = e.label ?: continue
                if (e.tokens.isNotEmpty()) map[label.lowercase(Locale.US)] = e.tokens.joinToString(" ")
            }
        } catch (_: Throwable) {}
        keywordTokens = map
        return map
    }

    fun refereeAvailable(ctx: Context) = tokens(ctx).isNotEmpty()

    /** Simple normalisation shared with the page's judge (letters, apostrophes, single spaces). */
    fun norm(s: String) = s.lowercase(Locale.US).replace(Regex("[^a-z' ]"), " ").replace(Regex("\\s+"), " ").trim()

    /**
     * Which candidate group to score, given what the transcription heard. Nothing to score when it heard the first
     * word of a group exactly (the target), or when it heard nothing close to any group.
     */
    fun pickGroup(heard: String, groups: List<List<String>>): List<String>? {
        val h = norm(heard)
        if (h.isEmpty() || groups.isEmpty()) return null
        if (groups.any { it.firstOrNull() == h }) return null
        groups.firstOrNull { g -> g.any { it == h } }?.let { return it }
        val hw = h.split(' ')
        var best: List<String>? = null; var bestD = 3
        for (g in groups) for (w in g) for (x in hw) {
            val d = editDistance(x, w)
            if (d < bestD) { bestD = d; best = g }
        }
        return best
    }

    fun editDistance(a: String, b: String): Int {
        val d = IntArray(b.length + 1) { it }
        for (i in 1..a.length) {
            var prev = d[0]; d[0] = i
            for (j in 1..b.length) { val t = d[j]; d[j] = min(min(d[j] + 1, d[j - 1] + 1), prev + if (a[i - 1] == b[j - 1]) 0 else 1); prev = t }
        }
        return d[b.length]
    }

    /**
     * Audio scores for the words of one group: the keyword model's probability for each word in this recording
     * (0..1), or -1 when the word can't be scored (not in the referee's word list). Stops early if it gets slow.
     */
    fun score(ctx: Context, samples: FloatArray, words: List<String>, budgetMs: Long = 900): List<Pair<String, Double>> {
        val tok = tokens(ctx)
        if (tok.isEmpty()) return words.map { it to -1.0 }
        CrashReport.step(ctx, "referee: scoring ${words.joinToString("/")}")
        val spotter = try { Kws.analysisSpotter(ctx, REFEREE_ASSET) } catch (_: Throwable) { return words.map { it to -1.0 } }
        val t0 = SystemClock.elapsedRealtime()
        val padded = FloatArray(SAMPLE_RATE * 3 / 10) + samples + FloatArray(SAMPLE_RATE / 2)
        return words.map { w ->
            val t = tok[w] ?: return@map w to -1.0
            if (SystemClock.elapsedRealtime() - t0 > budgetMs) return@map w to -1.0
            w to probability(spotter, padded, t, w)
        }
    }

    /** Highest threshold at which the word is still detected (binary search, 6 passes). 0 = not found at all. */
    private fun probability(sp: KeywordSpotter, audio: FloatArray, tokens: String, label: String): Double {
        fun found(th: Double): Boolean {
            val line = "$tokens :1.5 #${String.format(Locale.US, "%.3f", th)} @$label"
            val st = Kws.openStream(sp, line)
            try {
                var i = 0
                while (i < audio.size) {
                    val end = min(audio.size, i + SAMPLE_RATE / 10)
                    if (Kws.feed(sp, st, audio.copyOfRange(i, end)).isNotEmpty()) return true
                    i = end
                }
                return false
            } finally { Kws.closeStream(st) }
        }
        var lo = 0.02; var hi = 0.95
        if (!found(lo)) return 0.0
        repeat(5) { val mid = (lo + hi) / 2; if (found(mid)) lo = mid else hi = mid }
        return Math.round(lo * 1000) / 1000.0
    }
}
