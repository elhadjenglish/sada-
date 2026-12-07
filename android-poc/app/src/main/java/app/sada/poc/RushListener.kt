package app.sada.poc

import android.content.Context
import android.content.Intent
import android.media.AudioFormat
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import org.json.JSONArray
import org.json.JSONObject

/**
 * Speaking Rush: Android's own speech recogniser, one utterance per session (the game restarts it after each result).
 * It is deliberately NOT given the target words as hints, so a match is real evidence. Up to 5 guesses with confidence
 * scores go to the game, which judges them. Uses the phone's recogniser (free; may need internet if no offline English pack).
 *
 * Sessions: every start(sid) creates a NEW recogniser with its own listener and destroys the previous one, and every
 * event carries its session id. A late callback from an earlier session (after cancel, or a slow service) therefore
 * can never be mistaken for an answer to the current word; the page drops events whose sid is not the open session.
 */
class RushListener(private val ctx: Context, private val emit: (JSONObject) -> Unit) {
    private var sr: SpeechRecognizer? = null

    fun available(): Boolean = SpeechRecognizer.isRecognitionAvailable(ctx)

    /**
     * Speech check: gives a stored recording (16 kHz, 16-bit mono PCM) to the phone's recogniser instead of the
     * microphone, so both engines are compared on exactly the same audio. Needs Android 13 (API 33) and a recogniser
     * that accepts it; otherwise an error with code 14 ("can't replay") comes back.
     */
    fun startFromPcm(sid: Int, pcm: ByteArray) {
        if (Build.VERSION.SDK_INT < 33) { emit(JSONObject().put("type", "error").put("code", 14).put("sid", sid).put("why", "needs Android 13")); return }
        if (Looper.myLooper() != Looper.getMainLooper()) { main.post { startFromPcm(sid, pcm) }; return }
        CrashReport.step(ctx, "phone recogniser: replaying ${pcm.size} bytes (session $sid)")
        val replay = try {
            val pipe = ParcelFileDescriptor.createPipe()
            ReplaySource(pipe[0], pipe[1], { ParcelFileDescriptor.AutoCloseOutputStream(it) }, { Thread(it, "sada-replay").start() })
        } catch (e: Throwable) {
            emit(JSONObject().put("type", "error").put("code", 14).put("sid", sid).put("why", "replay: ${e.message}")); return
        }
        // The read end stays open: it now belongs to this session and is closed when the session ends (see ReplaySource).
        val started = start(sid, replay) { i ->
            i.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE, replay.source)
            i.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_CHANNEL_COUNT, 1)
            i.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_ENCODING, AudioFormat.ENCODING_PCM_16BIT)
            i.putExtra(RecognizerIntent.EXTRA_AUDIO_SOURCE_SAMPLING_RATE, 16000)
        }
        if (started) replay.start(pcm)
    }

    /**
     * Starts one session. Always on the main thread (SpeechRecognizer must only be used there): a call from another
     * thread is moved to it. Returns false if the session could not start (then [replay], if any, is already finished).
     */
    fun start(sid: Int = 0, replay: ReplaySource<ParcelFileDescriptor>? = null, extra: ((Intent) -> Unit)? = null): Boolean {
        if (Looper.myLooper() != Looper.getMainLooper()) { main.post { start(sid, replay, extra) }; return true }
        if (!available()) { replay?.finish(); emit(JSONObject().put("type", "error").put("code", 13).put("sid", sid)); return false }
        CrashReport.step(ctx, "phone recogniser: starting (session $sid)")
        release() // the previous session's recogniser is gone: none of its callbacks can arrive any more
        val r = SpeechRecognizer.createSpeechRecognizer(ctx)
        val session = Session(sid, replay)
        r.setRecognitionListener(session)
        sr = r; current = session
        val i = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-US")
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "en-US")
            putExtra(RecognizerIntent.EXTRA_ONLY_RETURN_LANGUAGE_PREFERENCE, true)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, ctx.packageName)
        }
        extra?.invoke(i)
        return try { r.startListening(i); true } catch (e: Throwable) {
            release()
            emit(JSONObject().put("type", "error").put("code", 5).put("sid", sid)); false
        }
    }

    /**
     * Cancels the current session. Does NOT close a replay source: the recogniser may still have the start request
     * queued and parcel the descriptor after this returns. The source is closed when the session ends or is released.
     */
    fun stop() { try { sr?.cancel() } catch (_: Throwable) {} }

    /**
     * Destroys the current recogniser. After destroy() a request still queued in it no longer reaches the service, and
     * the replay source is closed in a message posted behind anything already queued on the main thread, so it is
     * never closed while a parcel of it could still be in progress.
     */
    fun release() {
        val old = current
        stop()
        try { sr?.destroy() } catch (_: Throwable) {}
        sr = null; current = null
        old?.replay?.let { r -> main.post { r.finish() } }
    }

    private val main = Handler(Looper.getMainLooper())
    private var current: Session? = null

    /** The listener of ONE session: everything it reports is stamped with that session's id. */
    private inner class Session(private val sid: Int, val replay: ReplaySource<ParcelFileDescriptor>?) : RecognitionListener {
        private var lastLevel = 0L
        private fun out(o: JSONObject) = emit(o.put("sid", sid))
        /** The service is done with this session (final callback): its replay source can be closed now. */
        private fun ended() { replay?.finish() }

        override fun onReadyForSpeech(params: Bundle?) { out(JSONObject().put("type", "ready")) }
        override fun onBeginningOfSpeech() { out(JSONObject().put("type", "speech")) }
        override fun onRmsChanged(rmsdB: Float) {
            val now = SystemClock.elapsedRealtime()
            if (now - lastLevel < 120) return
            lastLevel = now
            out(JSONObject().put("type", "level").put("v", ((rmsdB + 2f) / 12f).coerceIn(0f, 1f).toDouble()))
        }
        override fun onBufferReceived(buffer: ByteArray?) {}
        override fun onEndOfSpeech() { out(JSONObject().put("type", "endspeech")) }
        override fun onError(error: Int) { ended(); out(JSONObject().put("type", "error").put("code", error)) }
        override fun onEvent(eventType: Int, params: Bundle?) {}

        override fun onPartialResults(partialResults: Bundle?) {
            val t = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull() ?: return
            out(JSONObject().put("type", "partial").put("text", t))
        }

        override fun onResults(results: Bundle?) {
            val alts = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) ?: arrayListOf()
            val conf = results?.getFloatArray(SpeechRecognizer.CONFIDENCE_SCORES)
            val a = JSONArray(); alts.forEach { a.put(it) }
            val c = JSONArray(); conf?.forEach { c.put(it.toDouble()) }
            ended()
            out(JSONObject().put("type", "result").put("alts", a).put("conf", c))
        }
    }
}
