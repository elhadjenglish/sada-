package app.sada.poc

import android.content.Context
import android.content.Intent
import android.os.Bundle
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

    fun start(sid: Int = 0) {
        if (!available()) { emit(JSONObject().put("type", "error").put("code", 13).put("sid", sid)); return }
        release() // the previous session's recogniser is gone: none of its callbacks can arrive any more
        val r = SpeechRecognizer.createSpeechRecognizer(ctx)
        r.setRecognitionListener(Session(sid))
        sr = r
        val i = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "en-US")
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "en-US")
            putExtra(RecognizerIntent.EXTRA_ONLY_RETURN_LANGUAGE_PREFERENCE, true)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, ctx.packageName)
        }
        try { r.startListening(i) } catch (e: Throwable) { emit(JSONObject().put("type", "error").put("code", 5).put("sid", sid)) }
    }

    fun stop() { try { sr?.cancel() } catch (_: Throwable) {} }

    fun release() { stop(); try { sr?.destroy() } catch (_: Throwable) {}; sr = null }

    /** The listener of ONE session: everything it reports is stamped with that session's id. */
    private inner class Session(private val sid: Int) : RecognitionListener {
        private var lastLevel = 0L
        private fun out(o: JSONObject) = emit(o.put("sid", sid))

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
        override fun onError(error: Int) { out(JSONObject().put("type", "error").put("code", error)) }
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
            out(JSONObject().put("type", "result").put("alts", a).put("conf", c))
        }
    }
}
