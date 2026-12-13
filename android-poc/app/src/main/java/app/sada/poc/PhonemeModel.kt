package app.sada.poc

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.os.Debug
import android.os.SystemClock
import org.json.JSONObject
import java.io.File
import java.nio.FloatBuffer

/**
 * The accuracy pack's phoneme model (Judge v4's second opinion): one copy, 2 CPU threads (the phone test of
 * 13 Dec 2026: 0.51 s per word with 2 threads, no gain with 4). Same ONNX Runtime as the speech pack.
 * Used from the engine's worker thread (and once from the warm-up thread).
 */
object PhonemeModel {
    private val lock = Any()
    private var env: OrtEnvironment? = null
    private var session: OrtSession? = null
    private var vocab: Array<String> = emptyArray()
    private var members: Array<IntArray> = emptyArray()
    private var tokenClass = IntArray(0)
    private var blank = 0
    const val THREADS = 2
    @Volatile var loaded = false; private set
    @Volatile var loadMs = 0L; private set
    @Volatile var lastError: String? = null; private set
    /** Process memory just before the model was loaded and just after (MB). */
    @Volatile var rssBeforeLoadMb = -1L; private set
    @Volatile var rssAfterLoadMb = -1L; private set
    /** A failed load is not retried on every word (it would fail the same way); Delete or a new download resets it. */
    @Volatile private var failedDir: String? = null

    fun load(dir: File): Boolean = synchronized(lock) {
        if (session != null) return true
        if (failedDir == dir.absolutePath) return false
        val t0 = SystemClock.elapsedRealtime()
        rssBeforeLoadMb = mem().second
        return try {
            vocab = AccuracyPackCore.parseVocab(File(dir, AccuracyPackCore.VOCAB).readText())
            members = AccuracyPackCore.classMembers(vocab)
            tokenClass = AccuracyPackCore.tokenClass(vocab, members)
            blank = vocab.indexOf("<pad>").coerceAtLeast(0)
            val e = OrtEnvironment.getEnvironment()
            session = e.createSession(File(dir, AccuracyPackCore.MODEL).absolutePath, OrtSession.SessionOptions().apply { setIntraOpNumThreads(THREADS) })
            env = e
            loadMs = SystemClock.elapsedRealtime() - t0
            rssAfterLoadMb = mem().second
            loaded = true; lastError = null
            Diag.log("phonememodel", "loaded in $loadMs ms, process memory $rssBeforeLoadMb -> $rssAfterLoadMb MB")
            true
        } catch (t: Throwable) {
            lastError = "${t.javaClass.simpleName}: ${t.message}"
            failedDir = dir.absolutePath
            Diag.log("phonememodel", "load failed: $lastError")
            release(); false
        }
    }

    fun release() = synchronized(lock) {
        try { session?.close() } catch (_: Throwable) {}
        session = null; loaded = false
    }

    /** Forget an earlier failed load (after Delete or a new download). */
    fun reset() = synchronized(lock) { release(); failedDir = null; lastError = null }

    /** ms: the model's time (input preparation included); em: T x 40 class scores; free: its own reading as classes. */
    class Run(val ms: Long, val frames: Int, val phones: List<String>, val em: DoubleArray, val free: IntArray)

    /** One pass of the model over a recording (16 kHz). */
    fun analyse(samples: FloatArray): Run = synchronized(lock) {
        val s = session ?: throw IllegalStateException("phoneme model not loaded")
        val e = env!!
        val t0 = SystemClock.elapsedRealtime()
        val x = AccuracyPackCore.prepare(samples, SAMPLE_RATE)
        OnnxTensor.createTensor(e, FloatBuffer.wrap(x), longArrayOf(1, x.size.toLong())).use { t ->
            s.run(mapOf("input_values" to t)).use { r ->
                @Suppress("UNCHECKED_CAST")
                val logits = (r.get(0).value as Array<Array<FloatArray>>)[0]
                val ms = SystemClock.elapsedRealtime() - t0
                return Run(ms, logits.size, AccuracyPackCore.greedy(logits, vocab),
                    AccuracyPackCore.collapse(logits, members, blank), AccuracyPackCore.greedyClasses(logits, tokenClass, blank))
            }
        }
    }

    /** (peak, current) memory of the app process in MB, from /proc/self/status. */
    fun mem(): Pair<Long, Long> = try { AccuracyPackCore.procMemMb(File("/proc/self/status").readText()) } catch (_: Throwable) { -1L to -1L }

    /** The memory part of a probe line (measured after the timed run, so it does not slow the timing). */
    fun memoryJson(o: JSONObject, phoneMb: Long, freeMb: Long, low: Boolean): JSONObject {
        val (hwm, rss) = mem()
        val mi = Debug.MemoryInfo().also { Debug.getMemoryInfo(it) }
        return o.put("peakMb", hwm).put("rssMb", rss).put("pssMb", mi.totalPss / 1024)
            .put("nativeHeapMb", Debug.getNativeHeapAllocatedSize() / 1048576)
            .put("rssBeforeLoadMb", rssBeforeLoadMb).put("rssAfterLoadMb", rssAfterLoadMb)
            .put("phoneMb", phoneMb).put("freeMb", freeMb).put("lowMemory", low)
    }
}
