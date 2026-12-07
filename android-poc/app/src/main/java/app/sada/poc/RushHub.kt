package app.sada.poc

import android.content.Context
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Speaking Rush listening, one numbered session at a time, with two engines:
 *  - "sada":    Sada's own microphone + the offline speech pack + the acoustic referee (when the pack is installed
 *               and the learner hasn't switched it off),
 *  - "android": the phone's recogniser (RushListener), as before.
 * Every event carries the session id (sid) so the page drops stale or duplicate events.
 * Speech check: with keep=true the session's audio is stored privately on the phone (app files) so it can be judged
 * again later by either engine; it is never sent anywhere.
 */
class RushHub(private val ctx: Context, val pack: SpeechPack, private val android: RushListener, private val emit: (JSONObject) -> Unit) {
    private val mic = RushMic(ctx)
    private val worker = HandlerThread("sada-rushengine").also { it.start() }
    private val work = Handler(worker.looper)
    @Volatile private var current = 0
    private val recDir get() = File(ctx.filesDir, "speechcheck")

    private fun ev(sid: Int, type: String) = JSONObject().put("type", type).put("sid", sid)

    fun warmUp() { if (pack.installed() && pack.engine == "auto") work.post { RushEngine.load(ctx, pack) } }

    fun start(sid: Int, optsJson: String?) {
        val opts = try { JSONObject(optsJson ?: "{}") } catch (_: Throwable) { JSONObject() }
        val want = opts.optString("engine", "auto")
        val useSada = pack.installed() && (want == "sada" || (want == "auto" && pack.engine == "auto"))
        stop()
        current = sid
        CrashReport.step(ctx, "session $sid: ${if (useSada) "sada" else "android"} engine (asked: $want, keep=${opts.optBoolean("keep", false)})")
        if (!useSada) { android.start(sid); return }
        val groups = parseGroups(opts.optJSONArray("candidates"))
        val keep = opts.optBoolean("keep", false)
        work.post {
            if (current != sid) return@post
            if (!RushEngine.load(ctx, pack)) { // the model could not be loaded: this session uses the phone's recogniser
                emit(ev(sid, "engine").put("engine", "android").put("why", RushEngine.lastError ?: "load failed"))
                android.start(sid); return@post
            }
            mic.begin(object : RushMic.Session {
                override fun ready(route: String) = emit(ev(sid, "ready").put("engine", "sada").put("mic", route))
                override fun speech() = emit(ev(sid, "speech"))
                override fun endSpeech() = emit(ev(sid, "endspeech"))
                override fun level(v: Double) = emit(ev(sid, "level").put("v", v))
                override fun error(code: Int, why: String) = emit(ev(sid, "error").put("code", code).put("why", why))
                override fun done(samples: FloatArray, info: RushMic.Info) {
                    work.post {
                        if (current != sid) return@post
                        val recId = if (keep) store(samples) else null
                        judgeAudio(sid, samples, groups, info, recId)
                    }
                }
            })
        }
    }

    fun stop() { current = 0; mic.cancel(); android.stop() }

    fun release() { stop(); mic.release(); work.post { RushEngine.release() }; worker.quitSafely() }

    /** Speech check: judges a stored recording again with one engine. */
    fun replay(sid: Int, recId: String, engine: String, optsJson: String?) {
        stop(); current = sid
        val pcm = File(recDir, "${recId.filter { it.isLetterOrDigit() }}.pcm")
        if (!pcm.isFile) { emit(ev(sid, "error").put("code", 5).put("why", "recording not found")); return }
        val samples = readPcm(pcm.readBytes())
        if (engine == "android") { android.startFromPcm(sid, pcm.readBytes()); return }
        val opts = try { JSONObject(optsJson ?: "{}") } catch (_: Throwable) { JSONObject() }
        val groups = parseGroups(opts.optJSONArray("candidates"))
        work.post {
            if (!RushEngine.load(ctx, pack)) { emit(ev(sid, "error").put("code", 13).put("why", "speech pack not loaded")); return@post }
            judgeAudio(sid, samples, groups, RushMic.Info("recording", -60.0, -20.0, 0.0, samples.size * 1000 / SAMPLE_RATE), recId)
        }
    }

    fun deleteRecordings() { recDir.deleteRecursively() }

    private fun judgeAudio(sid: Int, samples: FloatArray, groups: List<List<String>>, info: RushMic.Info, recId: String?) {
        val (text, asrMs) = try { RushEngine.transcribe(samples) } catch (e: Throwable) {
            emit(ev(sid, "error").put("code", 11).put("why", "engine: ${e.message}")); return
        }
        if (current != sid) return
        if (RushEngine.norm(text).isEmpty()) {
            emit(ev(sid, "error").put("code", 7).put("why", "nothing recognised").also { e -> recId?.let { e.put("recId", it) } }); return
        }
        val t0 = SystemClock.elapsedRealtime()
        val group = RushEngine.pickGroup(text, groups)
        val ac = JSONArray()
        if (group != null) for ((w, s) in RushEngine.score(ctx, samples, group)) ac.put(JSONObject().put("w", w).put("s", s))
        val refMs = SystemClock.elapsedRealtime() - t0
        if (current != sid) return
        val out = ev(sid, "result").put("alts", JSONArray().put(text)).put("conf", JSONArray()).put("engine", "sada")
            .put("asrMs", asrMs).put("refereeMs", refMs).put("mic", info.route)
            .put("snr", Math.round(info.speechDb - info.noiseDb).toInt()).put("peak", Math.round(info.peak * 100) / 100.0)
            .put("speechMs", info.speechMs)
        if (ac.length() > 0) out.put("ac", ac)
        recId?.let { out.put("recId", it) }
        emit(out)
    }

    private fun parseGroups(a: JSONArray?): List<List<String>> {
        if (a == null) return emptyList()
        val out = ArrayList<List<String>>()
        for (i in 0 until minOf(a.length(), 6)) {
            val g = a.optJSONArray(i) ?: continue
            val words = (0 until minOf(g.length(), 4)).map { RushEngine.norm(g.optString(it)) }.filter { it.isNotEmpty() && !it.contains(' ') }
            if (words.size >= 2) out.add(words)
        }
        return out
    }

    private fun store(samples: FloatArray): String {
        recDir.mkdirs()
        // at most 120 recordings (four Speech checks); the oldest go first
        recDir.listFiles()?.sortedBy { it.lastModified() }?.dropLast(119)?.forEach { it.delete() }
        val id = "r" + System.currentTimeMillis()
        val bb = ByteBuffer.allocate(samples.size * 2).order(ByteOrder.LITTLE_ENDIAN)
        for (v in samples) bb.putShort((v.coerceIn(-1f, 1f) * 32767).toInt().toShort())
        File(recDir, "$id.pcm").writeBytes(bb.array())
        return id
    }

    private fun readPcm(b: ByteArray): FloatArray {
        val bb = ByteBuffer.wrap(b).order(ByteOrder.LITTLE_ENDIAN)
        return FloatArray(b.size / 2) { bb.short / 32768f }
    }
}
