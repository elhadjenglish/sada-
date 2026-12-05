package app.sada.poc.dsp;

/**
 * Finds one spoken word or short phrase in a live 16 kHz stream, for Speaking Rush. Tuned for SHORT words ("egg",
 * "pen"): the phone recogniser often answers "no match" (error 7) on these because it cuts the start or waits for
 * more; this endpointer keeps the audio from before speech began (pre-roll) and ends quickly after the word.
 *
 * Works on 20 ms blocks of energy above an adaptive noise floor that is tracked continuously while the microphone
 * is open (so a new session does not need to re-measure the room).
 *   start: speech in 3 of the last 4 blocks (60 ms)
 *   end:   END_MS without speech, once at least MIN_SPEECH_MS of speech was heard
 *   a burst shorter than MIN_SPEECH_MS (a click, a tap) is ignored
 * No Android classes: unit-tested on synthetic signals.
 */
public final class WordEndpointer {
    public static final int RATE = 16000;
    public static final int BLOCK = 320;           // 20 ms
    public static final int BLOCK_MS = 20;
    public static final int PRE_ROLL_MS = 300;     // kept before the detected start (soft first consonants: /p/, /f/, /h/)
    public static final int POST_ROLL_MS = 150;    // kept after the last speech block (final /k/, /t/, /s/)
    public static final int END_MS = 420;          // silence that ends the word
    public static final int MIN_SPEECH_MS = 100;
    public static final int MAX_MS = 4500;         // longest phrase
    public static final double MARGIN_DB = 9;      // speech = this much above the noise floor ...
    public static final double ABS_MIN_DB = -58;   // ... and above this absolute level (dBFS)

    public enum State { WAITING, SPEAKING, DONE }

    private double noiseDb = -60;
    private boolean noiseKnown = false;
    private State state = State.WAITING;
    private int blocks = 0, recent = 0, startBlock = -1, lastSpeech = -1, speechBlocks = 0;
    private double speechSum = 0;
    private double peak = 0;

    /** Noise floor carried over from earlier sessions on the same open microphone. */
    public void seedNoise(double db) { noiseDb = db; noiseKnown = true; }
    public double noiseDb() { return noiseDb; }
    public State state() { return state; }
    public int blocks() { return blocks; }
    public int startBlock() { return startBlock; }
    public int endBlock() { return lastSpeech; }
    public double speechDb() { return speechBlocks == 0 ? -120 : speechSum / speechBlocks; }
    /** Peak absolute sample value in the speech part (1.0 = full scale): near 1.0 means the recording clipped. */
    public double peak() { return peak; }

    public static double levelDb(float[] b, int off, int n) {
        double s = 0; for (int i = 0; i < n; i++) { double v = b[off + i]; s += v * v; }
        return 10 * Math.log10(s / Math.max(1, n) + 1e-12);
    }

    /** Feeds one 20 ms block. */
    public State process(float[] block, int off, int n) {
        if (state == State.DONE) return state;
        double db = levelDb(block, off, n);
        if (!noiseKnown) { noiseDb = db; noiseKnown = true; }
        boolean speech = db > noiseDb + MARGIN_DB && db > ABS_MIN_DB;
        // the floor follows quiet blocks quickly down and slowly up (never up during speech)
        if (!speech) noiseDb = db < noiseDb ? 0.7 * noiseDb + 0.3 * db : noiseDb + 0.05 * Math.min(6, db - noiseDb);
        recent = ((recent << 1) | (speech ? 1 : 0)) & 0xf;
        if (state == State.WAITING && Integer.bitCount(recent) >= 3) {
            state = State.SPEAKING; startBlock = Math.max(0, blocks - 3); lastSpeech = blocks; speechBlocks = 0; speechSum = 0;
        }
        if (state == State.SPEAKING && speech) {
            lastSpeech = blocks; speechBlocks++; speechSum += db;
            for (int i = 0; i < n; i++) peak = Math.max(peak, Math.abs(block[off + i]));
        }
        blocks++;
        if (state == State.SPEAKING) {
            int silentMs = (blocks - 1 - lastSpeech) * BLOCK_MS;
            if (silentMs >= END_MS) {
                if (speechBlocks * BLOCK_MS >= MIN_SPEECH_MS) state = State.DONE;
                else { state = State.WAITING; startBlock = -1; recent = 0; peak = 0; } // a click: keep waiting
            } else if ((blocks - startBlock) * BLOCK_MS >= MAX_MS) state = State.DONE;
        }
        return state;
    }

    /** Sample range [from, to) of the word in the stream counted from block 0, with pre- and post-roll. */
    public int[] range(int totalSamples) {
        int from = Math.max(0, startBlock * BLOCK - PRE_ROLL_MS * RATE / 1000);
        int to = Math.min(totalSamples, (lastSpeech + 1) * BLOCK + POST_ROLL_MS * RATE / 1000);
        return new int[] { from, Math.max(from, to) };
    }
}
