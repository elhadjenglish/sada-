package app.sada.poc

import java.io.Closeable
import java.io.IOException
import java.io.OutputStream

/**
 * One stored recording fed to the phone's recogniser through a pipe (RecognizerIntent.EXTRA_AUDIO_SOURCE).
 * Android-free, so its lifecycle is unit-tested.
 *
 * Ownership (why this class exists):
 *  - [source] (the pipe's READ end) goes into the recogniser Intent. SpeechRecognizer.startListening() is asynchronous:
 *    it only queues the Intent (or keeps it pending until its service is connected); the Intent, and the descriptor in
 *    it, is parcelled later in SpeechRecognizer.handleStartListening(). The read end must therefore stay open until the
 *    session is over. Closing it right after startListening() returned made writeToParcel fail with
 *    "RuntimeException: Bad file descriptor" on the main thread, which stopped the app (Speech check, Dec 2026).
 *  - [finish] closes the read end; it is called only when the session has ended (its final callback arrived, or its
 *    recogniser was destroyed). It is idempotent and belongs to ONE session: finishing a session never touches another.
 *  - The WRITE end belongs to the writer: it writes the audio, then closes it, which is the end-of-audio signal.
 *    If the session ends first (the reader is closed), the write fails and the writer stops: it can never hang.
 */
class ReplaySource<FD : Closeable>(
    val source: FD,
    private val sink: FD,
    private val openSink: (FD) -> OutputStream,
    private val runWriter: (Runnable) -> Unit,
) {
    @Volatile var finished = false; private set
    @Volatile var written = false; private set
    @Volatile var writeError: IOException? = null; private set
    private var started = false

    /** Starts writing [pcm] (16-bit mono, 16 kHz) with 100 ms of silence before and 500 ms after. Once. */
    fun start(pcm: ByteArray) {
        synchronized(this) { check(!started) { "replay already started" }; started = true }
        runWriter(Runnable {
            try {
                openSink(sink).use { out ->
                    out.write(ByteArray(PRE_BYTES))
                    out.write(pcm)
                    out.write(ByteArray(POST_BYTES))
                }
                written = true
            } catch (e: IOException) {
                writeError = e // the session ended before the recogniser read everything: nothing to do
                closeQuietly(sink)
            }
        })
    }

    /** The session is over: close the read end. Safe to call more than once, from any thread. */
    fun finish() {
        synchronized(this) { if (finished) return; finished = true }
        closeQuietly(source)
        if (!started) closeQuietly(sink) // never started: nobody else will close the write end
    }

    companion object {
        const val PRE_BYTES = 3200    // 100 ms at 16 kHz, 16-bit
        const val POST_BYTES = 16000  // 500 ms
        fun closeQuietly(c: Closeable?) { try { c?.close() } catch (_: Throwable) {} }
    }
}
