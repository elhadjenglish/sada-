package app.sada.poc

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.Closeable
import java.io.OutputStream
import java.io.PipedInputStream
import java.io.PipedOutputStream

/**
 * The replay descriptor's lifecycle against a model of android.speech.SpeechRecognizer's ordering:
 *  - startListening() only QUEUES the start (on the main-thread handler, or pending until the service connects);
 *  - the queued start PARCELS the Intent, and with it the descriptor, later (handleStartListening);
 *  - cancel() queues a cancel behind it; destroy() drops the connection, so a queued start no longer parcels.
 */
class ReplaySourceTest {
    /** A descriptor that knows whether it is closed; parcelling a closed one fails like the real one did. */
    class Fd(val name: String) : Closeable {
        var closed = false; private set
        override fun close() { closed = true }
        fun parcel() { if (closed) throw RuntimeException("Bad file descriptor") }
    }

    /** The main-thread queue: work posted now runs later, in order. */
    class MainQueue {
        private val q = ArrayDeque<() -> Unit>()
        fun post(f: () -> Unit) { q.addLast(f) }
        fun drain() { while (q.isNotEmpty()) q.removeFirst()() }
    }

    /** SpeechRecognizer as far as descriptor ownership is concerned. */
    class Recognizer(private val main: MainQueue) {
        var parcelled: Fd? = null; private set
        private var connected = true
        fun startListening(source: Fd) = main.post { if (connected) { source.parcel(); parcelled = source } }
        fun cancel() = main.post { }
        fun destroy() { connected = false }
    }

    /** The ownership protocol of RushListener (start / stop / release / final callback), on the models above. */
    class Listener(private val main: MainQueue) {
        inner class Session(val rec: Recognizer, val replay: ReplaySource<Fd>?) {
            fun finalCallback() { replay?.finish() } // onResults / onError
        }
        var current: Session? = null; private set
        fun start(replay: ReplaySource<Fd>?): Session {
            release()
            val r = Recognizer(main)
            val s = Session(r, replay)
            current = s
            replay?.let { r.startListening(it.source) }
            return s
        }
        fun stop() { current?.rec?.cancel() }                 // never closes the source
        fun release() {
            val old = current ?: return
            stop(); old.rec.destroy(); current = null
            old.replay?.let { r -> main.post { r.finish() } } // behind anything already queued
        }
    }

    private fun replay(src: Fd = Fd("read"), sink: Fd = Fd("write"), out: ByteArrayOutputStream = ByteArrayOutputStream()) =
        ReplaySource(src, sink, { s -> object : OutputStream() {
            override fun write(b: Int) { out.write(b) }
            override fun write(b: ByteArray, off: Int, len: Int) { out.write(b, off, len) }
            override fun close() { s.close() }
        } }, { it.run() })

    @Test fun theOldOrderReproducesTheCrash() {
        // before the fix: the read end was closed right after startListening() returned
        val main = MainQueue(); val rec = Recognizer(main); val src = Fd("read")
        rec.startListening(src)
        src.close()
        try { main.drain(); fail("expected the parcel to fail") } catch (e: RuntimeException) { assertEquals("Bad file descriptor", e.message) }
    }

    @Test fun theSourceStaysOpenUntilTheSessionEnds() {
        val main = MainQueue(); val l = Listener(main)
        val r = replay(); val s = l.start(r); r.start(ByteArray(10))
        assertFalse(r.source.closed)
        main.drain() // the queued start parcels the Intent: the descriptor must still be valid
        assertEquals(r.source, s.rec.parcelled)
        assertFalse(r.source.closed)
        s.finalCallback()
        assertTrue(r.source.closed); assertTrue(r.finished)
    }

    @Test fun cancelBeforeTheStartRanNeverClosesTheSource() {
        val main = MainQueue(); val l = Listener(main)
        val r = replay(); val s = l.start(r); r.start(ByteArray(10))
        l.stop()                  // Skip / Again tapped at once
        assertFalse(r.source.closed)
        main.drain()              // the queued start still parcels: fine, the descriptor is open
        assertEquals(r.source, s.rec.parcelled)
        l.release(); main.drain()
        assertTrue(r.source.closed)
    }

    @Test fun releaseBeforeTheStartRanClosesOnlyAfterTheQueuedWork() {
        val main = MainQueue(); val l = Listener(main)
        val r = replay(); val s = l.start(r); r.start(ByteArray(10))
        l.release()
        assertFalse("closing is posted, not immediate", r.source.closed)
        main.drain() // the destroyed recogniser does not parcel; then the source is closed
        assertEquals(null, s.rec.parcelled)
        assertTrue(r.source.closed)
    }

    @Test fun sessionsAreIsolated() {
        val main = MainQueue(); val l = Listener(main)
        val r1 = replay(Fd("r1"), Fd("w1")); val s1 = l.start(r1); r1.start(ByteArray(4))
        val r2 = replay(Fd("r2"), Fd("w2")); val s2 = l.start(r2); r2.start(ByteArray(4)) // the next card starts at once
        main.drain()
        assertTrue(r1.source.closed)                     // session 1 released
        assertFalse(r2.source.closed)                    // session 2 untouched
        assertEquals(r2.source, s2.rec.parcelled)
        s1.finalCallback()                               // a late callback of the old session
        assertFalse(r2.source.closed)
        s2.finalCallback(); s2.finalCallback()           // duplicate final callback: harmless
        assertTrue(r2.source.closed)
    }

    @Test fun neverStartedReplayClosesBothEnds() {
        val src = Fd("read"); val sink = Fd("write")
        val r = replay(src, sink)
        r.finish()
        assertTrue(src.closed); assertTrue(sink.closed)
        val r2 = replay(); r2.start(ByteArray(2))
        try { r2.start(ByteArray(2)); fail() } catch (e: IllegalStateException) { /* one start per replay */ }
    }

    @Test fun theWriterSendsSilenceAudioSilenceThenEnd() {
        val pin = PipedInputStream(1 shl 16); val pout = PipedOutputStream(pin)
        val pcm = ByteArray(29120) { (it % 200).toByte() } // the size of the recording in the crash report
        val r = ReplaySource<Closeable>(pin, pout, { it as OutputStream }, { Thread(it).start() })
        r.start(pcm)
        val got = pin.readBytes()                          // reads until the writer closes: end of audio
        assertEquals(ReplaySource.PRE_BYTES + pcm.size + ReplaySource.POST_BYTES, got.size)
        assertArrayEquals(pcm, got.copyOfRange(ReplaySource.PRE_BYTES, ReplaySource.PRE_BYTES + pcm.size))
        Thread.sleep(50); assertTrue(r.written)
        r.finish(); assertTrue(r.finished)
    }

    @Test fun theWriterNeverHangsWhenTheSessionEndsFirst() {
        val pin = PipedInputStream(1024); val pout = PipedOutputStream(pin) // far smaller than the audio
        var writer: Thread? = null
        val r = ReplaySource<Closeable>(pin, pout, { it as OutputStream }, { t -> writer = Thread(t).also { it.start() } })
        r.start(ByteArray(144000)) // a 4.5 s phrase
        Thread.sleep(100)
        r.finish()                 // the recogniser stopped reading: the session ended
        writer!!.join(3000)
        assertFalse("writer must stop", writer!!.isAlive)
        assertNotNull(r.writeError); assertFalse(r.written)
    }
}
