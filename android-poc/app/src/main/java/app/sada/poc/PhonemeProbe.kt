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
 * time per word, load time and memory. Its phonemes are stored for the benchmark only; no verdict uses them.
 * Same ONNX Runtime as the speech pack (one runtime in the APK). One instance, used from the engine's worker thread.
 */
object PhonemeProbe {
    private val lock = Any()
    private var env: OrtEnvironment? = null
    private var session: OrtSession? = null
    private var vocab: Array<String> = emptyArray()
    const val THREADS = 2
    @Volatile var loaded = false; private set
    @Volatile var loadMs = 0L; private set
    @Volatile var lastError: String? = null; private set
    /** Process memory just before the model was loaded and just after (MB). */
    @Volatile var rssBeforeLoadMb = -1L; private set
    @Volatile var rssAfterLoadMb = -1L; private set

    /** A failed load is not retried on every take (it would fail the same way); Delete or a new download resets it. */
    @Volatile private var failedDir: String? = null

    fun load(dir: File): Boolean = synchronized(lock) {
        if (session != null) return true
        if (failedDir == dir.absolutePath) return false
        val t0 = SystemClock.elapsedRealtime()
        rssBeforeLoadMb = mem().second
        return try {
            vocab = AccuracyPackCore.parseVocab(File(dir, AccuracyPackCore.VOCAB).readText())
            val e = OrtEnvironment.getEnvironment()
            session = e.createSession(File(dir, AccuracyPackCore.MODEL).absolutePath, OrtSession.SessionOptions().apply { setIntraOpNumThreads(THREADS) })
            env = e
            loadMs = SystemClock.elapsedRealtime() - t0
            rssAfterLoadMb = mem().second
            loaded = true; lastError = null
            Diag.log("phonemeprobe", "loaded in $loadMs ms, process memory $rssBeforeLoadMb -> $rssAfterLoadMb MB")
            true
        } catch (t: Throwable) {
            lastError = "${t.javaClass.simpleName}: ${t.message}"
            failedDir = dir.absolutePath
            Diag.log("phonemeprobe", "load failed: $lastError")
            release(); false
        }
    }

    fun release() = synchronized(lock) {
        try { session?.close() } catch (_: Throwable) {}
        session = null; loaded = false
    }

    /** Forget an earlier failed load (after Delete or a new download). */
    fun reset() = synchronized(lock) { release(); failedDir = null; lastError = null }

    data class Run(val ms: Long, val frames: Int, val phones: List<String>)

    /** One pass of the model over a recording (16 kHz). Times the model only (input preparation included). */
    fun run(samples: FloatArray): Run = synchronized(lock) {
        val s = session ?: throw IllegalStateException("phoneme model not loaded")
        val e = env!!
        val t0 = SystemClock.elapsedRealtime()
        val x = AccuracyPackCore.prepare(samples, SAMPLE_RATE)
        OnnxTensor.createTensor(e, FloatBuffer.wrap(x), longArrayOf(1, x.size.toLong())).use { t ->
            s.run(mapOf("input_values" to t)).use { r ->
                @Suppress("UNCHECKED_CAST")
                val logits = (r.get(0).value as Array<Array<FloatArray>>)[0]
                val ms = SystemClock.elapsedRealtime() - t0
                return Run(ms, logits.size, AccuracyPackCore.greedy(logits, vocab))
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
