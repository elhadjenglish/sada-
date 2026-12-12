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
 * TEST STAGE: runs the accuracy pack's phoneme model on a Speech check recording and measures it on the phone:
 * time per word with 2 and with 4 CPU threads (two copies of the model, run one after the other, in alternating order
 * so that neither always profits from a warm cache), load times and memory. Its phonemes are stored for the benchmark
 * only; no verdict uses them. Same ONNX Runtime as the speech pack (one runtime in the APK). Used from the engine's
 * worker thread and, once, from the warm-up thread.
 */
object PhonemeProbe {
    private val lock = Any()
    private var env: OrtEnvironment? = null
    private val sessions = LinkedHashMap<Int, OrtSession>()     // threads -> session
    private var vocab: Array<String> = emptyArray()
    val THREADS = intArrayOf(2, 4)
    @Volatile var loaded = false; private set
    /** Load time of each copy (threads -> ms). */
    val loadMsBy = HashMap<Int, Long>()
    val loadMs: Long get() = loadMsBy[THREADS[0]] ?: 0L
    @Volatile var lastError: String? = null; private set
    /** Why the 4-thread copy was not loaded (memory), or null. */
    @Volatile var secondSkipped: String? = null; private set
    /** Process memory before the first copy, after the first and after the second (MB). */
    @Volatile var rssBeforeLoadMb = -1L; private set
    @Volatile var rssAfterLoadMb = -1L; private set
    @Volatile var rssAfterSecondMb = -1L; private set
    /** A failed load is not retried on every take (it would fail the same way); Delete or a new download resets it. */
    @Volatile private var failedDir: String? = null
    private var runs = 0L

    /** Loads the 2-thread copy, then the 4-thread copy if [freeMbNow] says there is room. */
    fun load(dir: File, freeMbNow: () -> Long = { Long.MAX_VALUE }): Boolean = synchronized(lock) {
        if (sessions.isNotEmpty()) return true
        if (failedDir == dir.absolutePath) return false
        rssBeforeLoadMb = mem().second
        return try {
            vocab = AccuracyPackCore.parseVocab(File(dir, AccuracyPackCore.VOCAB).readText())
            val e = OrtEnvironment.getEnvironment(); env = e
            for (t in THREADS) {
                if (t != THREADS[0]) {
                    val free = freeMbNow()
                    if (free < AccuracyPackCore.MIN_AVAIL_SECOND_MB) { secondSkipped = "only $free MB free after the first copy"; break }
                }
                val t0 = SystemClock.elapsedRealtime()
                sessions[t] = e.createSession(File(dir, AccuracyPackCore.MODEL).absolutePath, OrtSession.SessionOptions().apply { setIntraOpNumThreads(t) })
                loadMsBy[t] = SystemClock.elapsedRealtime() - t0
                if (t == THREADS[0]) rssAfterLoadMb = mem().second else rssAfterSecondMb = mem().second
            }
            loaded = true; lastError = null
            Diag.log("phonemeprobe", "loaded ${sessions.keys} threads in $loadMsBy ms, memory $rssBeforeLoadMb -> $rssAfterLoadMb -> $rssAfterSecondMb MB")
            true
        } catch (t: Throwable) {
            lastError = "${t.javaClass.simpleName}: ${t.message}"
            failedDir = dir.absolutePath
            Diag.log("phonemeprobe", "load failed: $lastError")
            release(); false
        }
    }

    fun release() = synchronized(lock) {
        for (s in sessions.values) try { s.close() } catch (_: Throwable) {}
        sessions.clear(); loaded = false
    }

    /** Forget an earlier failed load (after Delete or a new download). */
    fun reset() = synchronized(lock) { release(); failedDir = null; lastError = null; secondSkipped = null; loadMsBy.clear() }

    data class Run(val threads: Int, val ms: Long, val frames: Int, val phones: List<String>)

    /** One pass of each loaded copy over a recording (16 kHz), alternating which goes first. Input preparation is timed too. */
    fun run(samples: FloatArray): List<Run> = synchronized(lock) {
        val e = env ?: throw IllegalStateException("phoneme model not loaded")
        val order = sessions.keys.toList().let { if (runs++ % 2 == 0L) it else it.reversed() }
        return order.map { t -> runOne(e, t, sessions.getValue(t), samples) }
    }

    private fun runOne(e: OrtEnvironment, threads: Int, s: OrtSession, samples: FloatArray): Run {
        val t0 = SystemClock.elapsedRealtime()
        val x = AccuracyPackCore.prepare(samples, SAMPLE_RATE)
        OnnxTensor.createTensor(e, FloatBuffer.wrap(x), longArrayOf(1, x.size.toLong())).use { t ->
            s.run(mapOf("input_values" to t)).use { r ->
                @Suppress("UNCHECKED_CAST")
                val logits = (r.get(0).value as Array<Array<FloatArray>>)[0]
                val ms = SystemClock.elapsedRealtime() - t0
                return Run(threads, ms, logits.size, AccuracyPackCore.greedy(logits, vocab))
            }
        }
    }

    /** (peak, current) memory of the app process in MB, from /proc/self/status. */
    fun mem(): Pair<Long, Long> = try { AccuracyPackCore.procMemMb(File("/proc/self/status").readText()) } catch (_: Throwable) { -1L to -1L }

    /** The memory part of a probe line (measured after the timed runs, so it does not slow the timing). */
    fun memoryJson(o: JSONObject, phoneMb: Long, freeMb: Long, low: Boolean): JSONObject {
        val (hwm, rss) = mem()
        val mi = Debug.MemoryInfo().also { Debug.getMemoryInfo(it) }
        return o.put("peakMb", hwm).put("rssMb", rss).put("pssMb", mi.totalPss / 1024)
            .put("nativeHeapMb", Debug.getNativeHeapAllocatedSize() / 1048576)
            .put("rssBeforeLoadMb", rssBeforeLoadMb).put("rssAfterLoadMb", rssAfterLoadMb).put("rssAfterSecondMb", rssAfterSecondMb)
            .put("phoneMb", phoneMb).put("freeMb", freeMb).put("lowMemory", low)
    }
}
