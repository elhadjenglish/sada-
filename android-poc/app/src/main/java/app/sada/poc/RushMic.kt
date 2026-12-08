package app.sada.poc

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.SystemClock
import app.sada.poc.dsp.WordEndpointer

/**
 * Microphone for the Sada speech engine (Speaking Rush). 16 kHz mono, 20 ms blocks.
 *  - Prefers the PHONE'S microphone even when Bluetooth earbuds are connected: an earbud microphone works through the
 *    phone-call link (8-16 kHz, heavily compressed), which loses exactly the sounds the game teaches (p/b, f/v, th).
 *    The earbuds still play the game's sounds.
 *  - Stays open between words (closes after IDLE_MS without a session), so a word said right after the previous one
 *    is not cut, and keeps PRE_ROLL of audio from just before each session starts.
 *  - One session at a time, finished by [WordEndpointer]. Audio is never stored here.
 */
class RushMic(private val ctx: Context) {
    interface Session {
        fun ready(route: String)
        fun speech()
        fun endSpeech()
        fun level(v: Double)
        fun done(samples: FloatArray, info: Info)
        fun error(code: Int, why: String)
        /** A sound ended but was not speech (beep, click, tap): it was dropped and the take goes on listening. */
        fun ignored(why: SpeechGate.Result) {}
    }
    /** [ignored]: non-speech sounds dropped before this word (only when the session asked for the speech gate). */
    data class Info(val route: String, val noiseDb: Double, val speechDb: Double, val peak: Double, val speechMs: Int, val ignored: Int = 0)

    companion object {
        const val PRE_ROLL = WordEndpointer.RATE * 4 / 10   // 400 ms kept from before the session
        const val NO_SPEECH_MS = 8000L
        const val IDLE_MS = 8000L
        const val MAX_IGNORED = 3                            // more non-speech sounds than this in one take = "no speech"
    }

    private val lock = Object()
    @Volatile private var running = false
    private var thread: Thread? = null
    private var session: Session? = null
    private var sessionId = 0
    private var ep: WordEndpointer? = null
    private var buf = FloatArray(0); private var bufLen = 0
    private var sessionStart = 0L
    private var gate = false
    private var ignored = 0
    private var lastSessionEnd = 0L
    private var noiseDb = Double.NaN
    @Volatile var route = "unknown"; private set
    private val ring = FloatArray(PRE_ROLL); private var ringPos = 0; private var ringFull = false

    /**
     * Opens a session: the callbacks run on the microphone thread. Returns false if the microphone can't be opened.
     * [preRoll]: start the session's audio with the last 400 ms heard before it (games: a word said right away is not
     * cut). Speech check passes false: its takes hold only audio from after the take started.
     * [speechGate]: a sound that ends without being speech ([SpeechGate]) is dropped and the take keeps listening.
     */
    fun begin(s: Session, preRoll: Boolean = true, speechGate: Boolean = false): Boolean {
        synchronized(lock) {
            session = s; sessionId++
            gate = speechGate; ignored = 0
            ep = WordEndpointer().also { if (!noiseDb.isNaN()) it.seedNoise(noiseDb) }
            // the session's audio starts with the pre-roll ring (oldest first), or with nothing
            val pre = if (!preRoll) FloatArray(0) else if (ringFull) ring.copyOfRange(ringPos, PRE_ROLL) + ring.copyOfRange(0, ringPos) else ring.copyOfRange(0, ringPos)
            buf = FloatArray(WordEndpointer.RATE * 6); pre.copyInto(buf); bufLen = pre.size
            sessionStart = SystemClock.elapsedRealtime()
        }
        if (!running && !open()) { synchronized(lock) { session = null }; s.error(3, "microphone could not be opened"); return false }
        s.ready(route)
        return true
    }

    /** Ends the current session without an answer (game paused, word restarted). The microphone stays open a while. */
    fun cancel() = synchronized(lock) { session = null; lastSessionEnd = SystemClock.elapsedRealtime() }

    /** Closes the microphone now (the recording is released, so another app can use the microphone). */
    fun release() { cancel(); running = false; thread?.join(500); thread = null }

    /** True while this app holds the microphone open. */
    fun isOpen(): Boolean = running && thread?.isAlive == true

    private fun open(): Boolean {
        CrashReport.step(ctx, "mic: opening")
        val rate = WordEndpointer.RATE
        val min = AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        if (min <= 0) return false
        val rec = try {
            AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(min, rate))
        } catch (e: SecurityException) { return false } catch (e: Throwable) { return false }
        if (rec.state != AudioRecord.STATE_INITIALIZED) { rec.release(); return false }
        try {
            val am = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
            am.getDevices(AudioManager.GET_DEVICES_INPUTS).firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_MIC }?.let { rec.setPreferredDevice(it) }
        } catch (_: Throwable) {}
        try { rec.startRecording() } catch (_: Throwable) { rec.release(); return false }
        if (rec.recordingState != AudioRecord.RECORDSTATE_RECORDING) { rec.release(); return false }
        route = routeName(rec.routedDevice)
        CrashReport.step(ctx, "mic: open ($route)")
        running = true
        lastSessionEnd = SystemClock.elapsedRealtime()
        thread = Thread({ loop(rec) }, "sada-rushmic").also { it.start() }
        return true
    }

    private fun routeName(d: AudioDeviceInfo?): String = when (d?.type) {
        AudioDeviceInfo.TYPE_BUILTIN_MIC -> "phone"
        AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_BLUETOOTH_A2DP -> "bluetooth"
        AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_USB_HEADSET -> "wired"
        null -> "unknown"
        else -> "other"
    }

    private fun loop(rec: AudioRecord) {
        val shorts = ShortArray(WordEndpointer.BLOCK)
        val block = FloatArray(WordEndpointer.BLOCK)
        var silentZeros = 0
        var lastLevel = 0L
        try {
            while (running) {
                val n = rec.read(shorts, 0, shorts.size)
                if (n < 0) { fail(3, "microphone read error $n"); break }
                if (n == 0) continue
                var allZero = true
                for (i in 0 until n) { block[i] = shorts[i] / 32768f; if (shorts[i].toInt() != 0) allZero = false }
                // another app (a call, a recorder) can silence our microphone: then only zeros arrive
                silentZeros = if (allZero) silentZeros + n else 0
                for (i in 0 until n) { ring[ringPos] = block[i]; ringPos = (ringPos + 1) % PRE_ROLL; if (ringPos == 0) ringFull = true }
                val now = SystemClock.elapsedRealtime()
                var finished: Pair<Session, Pair<FloatArray, Info>>? = null
                var cb: Session? = null; var ev = ""; var lvl = 0.0; var dropped: SpeechGate.Result? = null
                synchronized(lock) {
                    val s = session
                    val e = ep
                    if (s == null || e == null) {
                        if (now - lastSessionEnd > IDLE_MS) running = false // nobody is listening: close the microphone
                        return@synchronized
                    }
                    if (bufLen + n > buf.size) buf = buf.copyOf(buf.size * 2)
                    block.copyInto(buf, bufLen, 0, n); bufLen += n
                    // the endpointer also sees the pre-roll: feed it what it hasn't seen yet in 20 ms steps
                    val before = e.state()
                    var off = e.blocks() * WordEndpointer.BLOCK
                    while (off + WordEndpointer.BLOCK <= bufLen && e.state() != WordEndpointer.State.DONE) { e.process(buf, off, WordEndpointer.BLOCK); off += WordEndpointer.BLOCK }
                    noiseDb = e.noiseDb()
                    cb = s
                    if (before == WordEndpointer.State.WAITING && e.state() != WordEndpointer.State.WAITING) ev = "speech"
                    if (e.state() == WordEndpointer.State.DONE) {
                        val r = e.range(bufLen)
                        val g = if (gate) SpeechGate.check(buf, r[0], r[1] - r[0]) else null
                        if (g != null && !g.speech) {
                            if (ignored < MAX_IGNORED) {
                                // not speech: drop it and listen again from here, with a fresh endpointer
                                ignored++; dropped = g; ev = "ignored"
                                ep = WordEndpointer().also { it.seedNoise(e.noiseDb()) }
                                bufLen = 0; sessionStart = now
                            } else { ev = "nospeech"; session = null; lastSessionEnd = now }
                        } else {
                            val info = Info(route, e.noiseDb(), e.speechDb(), e.peak(), (e.endBlock() - e.startBlock() + 1) * WordEndpointer.BLOCK_MS, ignored)
                            finished = s to (buf.copyOfRange(r[0], r[1]) to info)
                            session = null; lastSessionEnd = now
                        }
                    } else if (e.state() == WordEndpointer.State.WAITING && now - sessionStart > NO_SPEECH_MS) {
                        ev = "nospeech"; session = null; lastSessionEnd = now
                    }
                    if (now - lastLevel > 120) { lastLevel = now; lvl = ((WordEndpointer.levelDb(block, 0, n) + 60) / 45).coerceIn(0.0, 1.0); if (ev.isEmpty()) ev = "level" }
                }
                val s = cb ?: continue
                when (ev) {
                    "speech" -> s.speech(); "nospeech" -> s.error(6, if (ignored > 0) "no speech (only non-speech sounds)" else "no speech")
                    "level" -> s.level(lvl); "ignored" -> dropped?.let { s.ignored(it) }
                }
                finished?.let { (who, res) -> who.endSpeech(); who.done(res.first, res.second) }
                if (silentZeros > WordEndpointer.RATE * 3 / 2) { fail(3, "microphone is silenced (used by another app?)"); silentZeros = 0 }
            }
        } finally {
            running = false
            try { rec.stop() } catch (_: Throwable) {}
            rec.release()
            ringPos = 0; ringFull = false
        }
    }

    private fun fail(code: Int, why: String) {
        val s = synchronized(lock) { session.also { session = null } }
        s?.error(code, why)
        Diag.log("rushmic", why)
    }
}
