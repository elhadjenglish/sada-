package app.sada.poc

import android.content.ContentValues
import android.content.Context
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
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
class RushHub(private val ctx: Context, val pack: SpeechPack, private val android: RushListener,
              private val acc: AccuracyPack? = null, private val emit: (JSONObject) -> Unit) {
    private val mic = RushMic(ctx)
    private val worker = HandlerThread("sada-rushengine").also { it.start() }
    private val work = Handler(worker.looper)
    @Volatile private var current = 0
    private val recDir get() = File(ctx.filesDir, "speechcheck")
    private val recs by lazy { RecordingStore(recDir) }

    private fun ev(sid: Int, type: String) = JSONObject().put("type", type).put("sid", sid)

    fun warmUp() { if (pack.installed() && pack.engine == "auto") work.post { RushEngine.load(ctx, pack) } }

    fun start(sid: Int, optsJson: String?) {
        val opts = try { JSONObject(optsJson ?: "{}") } catch (_: Throwable) { JSONObject() }
        val want = opts.optString("engine", "auto")
        val useSada = pack.installed() && (want == "sada" || (want == "auto" && pack.engine == "auto"))
        stop()
        current = sid
        CrashReport.step(ctx, "session $sid: ${if (useSada) "sada" else "android"} engine (asked: $want, keep=${opts.optBoolean("keep", false)})")
        if (!useSada) { startAndroid(sid); return }
        val groups = parseGroups(opts.optJSONArray("candidates"))
        val keep = opts.optBoolean("keep", false)
        val label = opts.optJSONObject("label") // Speech check: what the learner was asked to say (kept with the audio)
        // Speech check: no audio from before the take, and non-speech sounds (beeps, taps) don't end it
        val preRoll = opts.optBoolean("preRoll", true)
        val speechGate = opts.optBoolean("speechGate", false)
        work.post {
            if (current != sid) return@post
            if (!RushEngine.load(ctx, pack)) { // the model could not be loaded: this session uses the phone's recogniser
                emit(ev(sid, "engine").put("engine", "android").put("why", RushEngine.lastError ?: "load failed"))
                startAndroid(sid); return@post
            }
            mic.begin(object : RushMic.Session {
                override fun ready(route: String) = emit(ev(sid, "ready").put("engine", "sada").put("mic", route))
                override fun speech() = emit(ev(sid, "speech"))
                override fun endSpeech() = emit(ev(sid, "endspeech"))
                override fun level(v: Double) = emit(ev(sid, "level").put("v", v))
                override fun error(code: Int, why: String) = emit(ev(sid, "error").put("code", code).put("why", why))
                override fun ignored(why: SpeechGate.Result) = emit(ev(sid, "ignored").put("voicedMs", why.voicedMs)
                    .put("tonalMs", why.tonalMs).put("loudestDb", why.loudestDb))
                override fun done(samples: FloatArray, info: RushMic.Info) {
                    work.post {
                        if (current != sid) return@post
                        val recId = if (keep) store(sid, samples, info, label, preRoll, speechGate) else null
                        judgeAudio(sid, samples, groups, info, recId)
                    }
                }
            }, preRoll, speechGate)
        }
    }

    fun stop() { current = 0; mic.cancel(); android.stop() }

    /**
     * The phone's recogniser records through its own service. Sada's microphone stays open for a few seconds after a
     * take (so a game's next word is not cut); if it were still open, Android could give the recogniser silence. So it
     * is closed first, and the session reports whether it really is closed.
     */
    private fun startAndroid(sid: Int) {
        mic.release()
        val open = mic.isOpen()
        CrashReport.step(ctx, "session $sid: sada mic ${if (open) "STILL OPEN" else "closed"} before the phone's recogniser")
        emit(ev(sid, "mic").put("sadaMic", if (open) "open" else "closed"))
        android.start(sid)
    }

    fun release() { stop(); mic.release(); work.post { RushEngine.release(); PhonemeModel.release() }; worker.quitSafely() }

    /** Speech check: judges a stored recording again with one engine. */
    fun replay(sid: Int, recId: String, engine: String, optsJson: String?) {
        stop(); current = sid
        val pcm = File(recDir, "${recId.filter { it.isLetterOrDigit() }}.pcm")
        if (!pcm.isFile) { emit(ev(sid, "error").put("code", 5).put("why", "recording not found")); return }
        val samples = readPcm(pcm.readBytes())
        if (engine == "android") { mic.release(); android.startFromPcm(sid, pcm.readBytes()); return }
        val opts = try { JSONObject(optsJson ?: "{}") } catch (_: Throwable) { JSONObject() }
        val groups = parseGroups(opts.optJSONArray("candidates"))
        work.post {
            if (!RushEngine.load(ctx, pack)) { emit(ev(sid, "error").put("code", 13).put("why", "speech pack not loaded")); return@post }
            judgeAudio(sid, samples, groups, RushMic.Info("recording", -60.0, -20.0, 0.0, samples.size * 1000 / SAMPLE_RATE), recId, "replay")
        }
    }

    fun deleteRecordings() { recs.deleteAll() }

    /**
     * Speech check: the page's judgement of a kept recording (verdict, the rule that gave it, ...), stored with that
     * recording's own metadata. False if the recording is gone or the text isn't a JSON object.
     */
    fun labelRecording(recId: String, json: String): Boolean = try {
        val o = JSONObject(json).put("type", "judgement").put("recId", RecordingStore.safeId(recId)).put("at", System.currentTimeMillis())
        recs.append(recId, o.toString())
    } catch (_: Throwable) { false }

    /**
     * Speech check: what the learner says they actually said (user-confirmed ground truth), stored with that recording
     * as a "truth" line; a correction is a newer line. Diagnostics and benchmark only: nothing in the judge or the
     * games reads it. status: as-asked | other (said = typed text) | unknown (said = null). False if malformed.
     */
    fun truthRecording(recId: String, json: String): Boolean = try {
        val o = JSONObject(json)
        val status = o.optString("status")
        val said = if (o.isNull("said")) null else o.optString("said").trim()
        val ok = o.optString("attemptId").isNotEmpty() && when (status) {
            "as-asked", "other" -> !said.isNullOrEmpty() && said.length <= 120
            "unknown" -> said == null
            else -> false
        }
        if (!ok) false
        else recs.append(recId, o.put("type", "truth").put("source", "user").put("recId", RecordingStore.safeId(recId))
            .put("at", System.currentTimeMillis()).toString())
    } catch (_: Throwable) { false }

    /**
     * Speech check: saves the kept recordings (as WAV) and the results (JSON from the page) in one zip in the phone's
     * Downloads/Sada folder, so they can be shared for a real-speech benchmark. Returns where it went, or "error: ...".
     */
    fun exportRecordings(resultsJson: String): String {
        val now = java.util.Date()
        val name = "Sada-speech-check-" + java.text.SimpleDateFormat("yyyyMMdd-HHmmss", java.util.Locale.US).format(now) + ".zip"
        val iso = java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ssZ", java.util.Locale.US).format(now)
        return try {
            val (out, where) = if (Build.VERSION.SDK_INT >= 29) {
                val v = ContentValues().apply {
                    put(MediaStore.MediaColumns.DISPLAY_NAME, name)
                    put(MediaStore.MediaColumns.MIME_TYPE, "application/zip")
                    put(MediaStore.MediaColumns.RELATIVE_PATH, "Download/Sada")
                }
                val uri = ctx.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v) ?: return "error: could not create the file"
                (ctx.contentResolver.openOutputStream(uri) ?: return "error: could not open the file") to "Downloads/Sada/$name"
            } else {
                val dir = ctx.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: return "error: no storage"
                File(dir, name).outputStream() to File(dir, name).absolutePath
            }
            val entries = recs.export(out, resultsJson, iso, SAMPLE_RATE)
            val missing = entries.count { it.metadata == null }
            "$where (${entries.size} recordings" + (if (missing > 0) ", $missing without metadata" else "") + ")"
        } catch (e: Throwable) { "error: ${e.message ?: e.javaClass.simpleName}" }
    }

    private fun judgeAudio(sid: Int, samples: FloatArray, groups: List<List<String>>, info: RushMic.Info, recId: String?, kind: String = "live") {
        val a = try { RushEngine.analyze(samples, groups) } catch (e: Throwable) {
            recId?.let { recs.append(it, analysisLine(sid, kind, null, "engine-error: ${e.message}").toString()) }
            emit(ev(sid, "error").put("code", 11).put("why", "engine: ${e.message}").also { o -> recId?.let { o.put("recId", it) } }); return
        }
        // the engine's raw output is kept with the recording even if the page has moved on (then it gets no judgement)
        recId?.let { recs.append(it, analysisLine(sid, kind, a, if (RushEngine.norm(a.text).isEmpty()) "nothing-recognised" else "result").toString()) }
        if (current != sid) return
        if (RushEngine.norm(a.text).isEmpty()) {
            emit(ev(sid, "error").put("code", 7).put("why", "nothing recognised").also { e -> recId?.let { e.put("recId", it) } }); return
        }
        // audio scores: { w: word, p: its share within its candidate group (0..1, -1 = unscorable), ll: its log-likelihood
        // for this recording (the judge compares ll between two words; neither is a calibrated probability) }
        val ac = JSONArray()
        for (s in a.ac) ac.put(JSONObject().put("w", s.w).put("p", s.p).also { o -> s.ll?.let { o.put("ll", it) } })
        val out = ev(sid, "result").put("alts", JSONArray().put(a.text)).put("conf", JSONArray()).put("engine", "sada")
            .put("engineMode", a.mode).put("asrMs", a.asrMs).put("refereeMs", a.scoreMs).put("mic", info.route)
            .put("snr", Math.round(info.speechDb - info.noiseDb).toInt()).put("peak", Math.round(info.peak * 100) / 100.0)
            .put("speechMs", info.speechMs)
        if (ac.length() > 0) out.put("ac", ac)
        recId?.let { out.put("recId", it) }
        // kept for Judge v4: the page may ask the accuracy pack about this recording (only when Judge v3.1 was not sure)
        remember(sid, samples, recId, kind)
        emit(out)
        // developer test (hidden panel): measure the phoneme model after every take, after the verdict has been sent
        recId?.let { probe(sid, samples, it, kind, a) }
    }

    /* ------------------------------------------------------------------ accuracy pack (Judge v4) */

    private class Heard(val samples: FloatArray, val recId: String?, val kind: String)
    private val heard = object : LinkedHashMap<Int, Heard>() { override fun removeEldestEntry(e: MutableMap.MutableEntry<Int, Heard>?) = size > 4 }
    private val runs = object : LinkedHashMap<Int, PhonemeModel.Run>() { override fun removeEldestEntry(e: MutableMap.MutableEntry<Int, PhonemeModel.Run>?) = size > 4 }
    private fun remember(sid: Int, samples: FloatArray, recId: String?, kind: String) = synchronized(heard) { heard[sid] = Heard(samples, recId, kind) }

    /**
     * Judge v4: runs the phoneme model on session [sid]'s recording and sends the page its class scores (T x 40), its
     * own reading and the two hiss levels: { type: "phonemes", sid, ok, ms, T, em, free, hi, hf } or { ok: false, why }.
     * On the engine's worker, so it never shares the CPU with the word recogniser. Speech check also keeps a
     * "phonemes" line (time, phonemes, hiss) with the recording.
     */
    fun phonemes(sid: Int) { work.post { phonemesNow(sid) } }

    private fun phonemesNow(sid: Int) {
        val p = acc ?: return
        val o = JSONObject().put("type", "phonemes").put("sid", sid)
        try {
            val h = synchronized(heard) { heard[sid] }
            val (phoneMb, freeMb, low) = p.memory()
            val block = if (PhonemeModel.loaded) null else AccuracyPackCore.memoryGate(phoneMb, freeMb, low)
            when {
                h == null -> o.put("ok", false).put("why", "no recording for this session")
                !p.installed() -> o.put("ok", false).put("why", "accuracy pack not installed")
                block != null -> o.put("ok", false).put("why", block)
                !PhonemeModel.load(p.dir) -> o.put("ok", false).put("why", PhonemeModel.lastError ?: "load failed")
                else -> {
                    val r = synchronized(runs) { runs[sid] } ?: PhonemeModel.analyse(h.samples).also { synchronized(runs) { runs[sid] = it } }
                    val (hi, hf) = AccuracyPackCore.hiss(h.samples)
                    val em = JSONArray(); for (v in r.em) em.put(v)
                    val free = JSONArray(); for (c in r.free) free.put(c)
                    o.put("ok", true).put("ms", r.ms).put("T", r.frames).put("em", em).put("free", free)
                    hi?.let { o.put("hi", Math.round(it * 100) / 100.0) }; hf?.let { o.put("hf", Math.round(it * 100) / 100.0) }
                    h.recId?.let { id ->
                        recs.append(id, JSONObject().put("type", "phonemes").put("sid", sid).put("kind", h.kind).put("at", System.currentTimeMillis())
                            .put("engine", AccuracyPackCore.ID).put("ms", r.ms).put("frames", r.frames).put("phones", r.phones.joinToString(" "))
                            .also { l -> hi?.let { l.put("hi", it) }; hf?.let { l.put("hf", it) } }.toString())
                    }
                }
            }
        } catch (e: Throwable) {
            o.put("ok", false).put("why", "${e.javaClass.simpleName}: ${e.message}")
        }
        p.emitRaw(o)
    }

    /**
     * Developer test (hidden Speech check panel, "Measure it after every take"): runs the phoneme model on the same
     * recording and stores its time, the phone's memory and its phonemes as a "probe" line. Never changes a verdict.
     * The run is kept, so a Judge v4 request for the same take does not run the model again.
     */
    private fun probe(sid: Int, samples: FloatArray, recId: String, kind: String, a: RushEngine.Analysis) {
        val p = acc ?: return
        try { if (p.probe && p.installed()) probeNow(p, sid, samples, recId, kind, a) }
        catch (e: Throwable) { Diag.log("phonememodel", "probe failed: ${e.message}") } // a test must never stop Speech check
    }

    private fun probeNow(p: AccuracyPack, sid: Int, samples: FloatArray, recId: String, kind: String, a: RushEngine.Analysis) {
        val line = JSONObject().put("type", "probe").put("sid", sid).put("kind", kind).put("at", System.currentTimeMillis())
            .put("engine", AccuracyPackCore.ID).put("threads", PhonemeModel.THREADS).put("audioMs", samples.size * 1000L / SAMPLE_RATE)
            .put("sadaMs", a.asrMs + a.scoreMs)
        val (phoneMb, freeMb, low) = p.memory()
        try {
            val block = if (PhonemeModel.loaded) null else AccuracyPackCore.memoryGate(phoneMb, freeMb, low)
            if (block != null) {
                line.put("outcome", "skipped").put("why", block)
            } else if (!PhonemeModel.load(p.dir)) {
                line.put("outcome", "load-failed").put("why", PhonemeModel.lastError ?: "")
            } else {
                val r = PhonemeModel.analyse(samples)
                synchronized(runs) { runs[sid] = r }
                line.put("outcome", "result").put("ms", r.ms).put("frames", r.frames).put("phones", r.phones.joinToString(" "))
                    .put("totalMs", a.asrMs + a.scoreMs + r.ms).put("loadMs", PhonemeModel.loadMs)
            }
        } catch (e: Throwable) {
            line.put("outcome", "error").put("why", "${e.javaClass.simpleName}: ${e.message}")
        }
        PhonemeModel.memoryJson(line, phoneMb, freeMb, low)
        recs.append(recId, line.toString())
        p.emitProbe(line)
    }

    private fun parseGroups(a: JSONArray?): List<List<String>> {
        if (a == null) return emptyList()
        val out = ArrayList<List<String>>()
        for (i in 0 until minOf(a.length(), 6)) {
            val g = a.optJSONArray(i) ?: continue
            // up to 8 per group (target, twin, contrast words, accent variants); a phrase is scored whole
            val words = (0 until minOf(g.length(), 8)).map { RushEngine.norm(g.optString(it)) }.filter { it.isNotEmpty() && it.length <= 60 }
            if (words.size >= 2) out.add(words)
        }
        return out
    }

    /** Speech check: keeps the recording with its capture metadata (what was asked, take, mic, levels). */
    private fun store(sid: Int, samples: FloatArray, info: RushMic.Info, label: JSONObject?, preRoll: Boolean, speechGate: Boolean): String {
        val id = recs.newId()
        val bb = ByteBuffer.allocate(samples.size * 2).order(ByteOrder.LITTLE_ENDIAN)
        for (v in samples) bb.putShort((v.coerceIn(-1f, 1f) * 32767).toInt().toShort())
        val line = JSONObject().put("type", "capture").put("schema", RecordingStore.SCHEMA).put("recId", id).put("sid", sid)
            .put("at", System.currentTimeMillis()).put("sampleRate", SAMPLE_RATE).put("samples", samples.size)
            .put("durationMs", samples.size * 1000L / SAMPLE_RATE).put("mic", info.route).put("speechMs", info.speechMs)
            .put("peak", Math.round(info.peak * 1000) / 1000.0).put("speechDb", Math.round(info.speechDb * 10) / 10.0)
            .put("noiseDb", Math.round(info.noiseDb * 10) / 10.0).put("snrDb", Math.round((info.speechDb - info.noiseDb) * 10) / 10.0)
            .put("preRoll", preRoll).put("speechGate", speechGate).put("ignoredSounds", info.ignored)
            .put("label", label ?: JSONObject.NULL)
        recs.save(id, bb.array(), line.toString())
        return id
    }

    private fun analysisLine(sid: Int, kind: String, a: RushEngine.Analysis?, outcome: String): JSONObject {
        val o = JSONObject().put("type", "analysis").put("sid", sid).put("kind", kind).put("at", System.currentTimeMillis()).put("outcome", outcome)
        if (a != null) {
            val sc = JSONArray()
            for (s in a.ac) sc.put(JSONObject().put("w", s.w).put("score", s.p).also { o -> s.ll?.let { o.put("ll", it) } })
            o.put("transcript", a.text).put("engineMode", a.mode).put("asrMs", a.asrMs).put("scoreMs", a.scoreMs)
                .put("rawScores", sc).put("scoreKind", "relative-raw")
        }
        return o
    }

    private fun readPcm(b: ByteArray): FloatArray {
        val bb = ByteBuffer.wrap(b).order(ByteOrder.LITTLE_ENDIAN)
        return FloatArray(b.size / 2) { bb.short / 32768f }
    }
}
