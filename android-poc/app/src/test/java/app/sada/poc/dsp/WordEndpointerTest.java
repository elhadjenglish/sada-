package app.sada.poc.dsp;

import static org.junit.Assert.*;
import org.junit.Test;
import java.util.Random;

public class WordEndpointerTest {
    static final int R = WordEndpointer.RATE;

    /** noise at -60 dBFS-ish, a "word" (harmonic tone with an envelope) of wordMs starting at startMs. */
    static float[] signal(int totalMs, int startMs, int wordMs, double amp, long seed) {
        Random rnd = new Random(seed);
        float[] x = new float[totalMs * R / 1000];
        for (int i = 0; i < x.length; i++) x[i] = (float) (rnd.nextGaussian() * 0.001);
        int a = startMs * R / 1000, b = Math.min(x.length, (startMs + wordMs) * R / 1000);
        for (int i = a; i < b; i++) {
            double t = (i - a) / (double) R, env = Math.min(1, Math.min((i - a) / 400.0, (b - i) / 400.0));
            x[i] += (float) (amp * env * (Math.sin(2 * Math.PI * 140 * t) + 0.5 * Math.sin(2 * Math.PI * 280 * t) + 0.3 * Math.sin(2 * Math.PI * 1200 * t)) / 1.8);
        }
        return x;
    }

    static WordEndpointer run(float[] x) {
        WordEndpointer e = new WordEndpointer();
        for (int i = 0; i + WordEndpointer.BLOCK <= x.length; i += WordEndpointer.BLOCK) {
            if (e.process(x, i, WordEndpointer.BLOCK) == WordEndpointer.State.DONE) break;
        }
        return e;
    }

    @Test public void shortWordIsFoundWithItsStartKept() {
        float[] x = signal(2000, 500, 220, 0.2, 1); // "egg": about 220 ms
        WordEndpointer e = run(x);
        assertEquals(WordEndpointer.State.DONE, e.state());
        int[] r = e.range(x.length);
        assertTrue("starts before the word (pre-roll)", r[0] <= 500 * R / 1000 - 200 * R / 1000);
        assertTrue("ends after the word", r[1] >= (500 + 220) * R / 1000);
        assertTrue("ends soon after the word", e.blocks() * WordEndpointer.BLOCK_MS <= 500 + 220 + WordEndpointer.END_MS + 120);
    }

    @Test public void quietSpeakerStillDetected() {
        WordEndpointer e = run(signal(2000, 400, 300, 0.02, 2)); // about -34 dBFS speech
        assertEquals(WordEndpointer.State.DONE, e.state());
    }

    @Test public void aClickIsIgnored() {
        WordEndpointer e = run(signal(2000, 400, 60, 0.3, 3));
        assertNotEquals(WordEndpointer.State.DONE, e.state());
    }

    @Test public void silenceNeverEnds() {
        WordEndpointer e = run(signal(3000, 0, 0, 0, 4));
        assertEquals(WordEndpointer.State.WAITING, e.state());
    }

    @Test public void longPhraseIsCutAtTheMaximum() {
        WordEndpointer e = run(signal(8000, 200, 7000, 0.2, 5));
        assertEquals(WordEndpointer.State.DONE, e.state());
        assertTrue(e.blocks() * WordEndpointer.BLOCK_MS <= 200 + WordEndpointer.MAX_MS + 200);
    }

    @Test public void twoSyllablesWithAShortGapStayOneWord() {
        float[] x = signal(3000, 400, 250, 0.2, 6);
        float[] y = signal(3000, 400 + 250 + 150, 250, 0.2, 7); // 150 ms gap ("pa-per")
        for (int i = 0; i < x.length; i++) x[i] += y[i];
        WordEndpointer e = run(x);
        int[] r = e.range(x.length);
        assertTrue(r[1] >= (400 + 250 + 150 + 250) * R / 1000);
    }

    @Test public void noisyRoomRaisesTheFloor() {
        WordEndpointer e = new WordEndpointer();
        e.seedNoise(-30);
        float[] x = signal(1000, 300, 200, 0.01, 8); // a faint voice ...
        Random rnd = new Random(9);
        for (int i = 0; i < x.length; i++) x[i] += (float) (rnd.nextGaussian() * 0.03); // ... in a loud room (about -30 dBFS)
        for (int i = 0; i + 320 <= x.length; i += 320) e.process(x, i, 320);
        assertEquals(WordEndpointer.State.WAITING, e.state());
    }
}
