package app.sada.poc

import java.io.File
import java.io.OutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

/**
 * Speech check recordings, kept privately in the app's files (never sent anywhere). Each recording is two files with
 * the same id:
 *   <id>.pcm    the audio Parakeet judged (16 kHz mono, 16-bit little-endian)
 *   <id>.jsonl  its metadata, one JSON object per line, appended as the attempt goes on:
 *               "capture" (written together with the audio: what the learner was asked to say, take, mic, levels),
 *               "analysis" (each time the engine judged it: transcript, raw candidate scores, timings),
 *               "judgement" (from the page: verdict and the rule that gave it)
 * The metadata of a recording is only ever written under that recording's own id, so the export never has to guess
 * which attempt a WAV belongs to. Recordings from before this format have no .jsonl and are exported as "missing".
 * No Android or org.json classes here, so it is unit-tested on the build machine.
 */
class RecordingStore(private val dir: File, private val max: Int = 500, private val clock: () -> Long = { System.currentTimeMillis() }) {
    private val lock = Any()
    private var lastStamp = 0L

    data class Entry(val id: String, val wav: String, val metadata: String?, val lines: Int, val samples: Int)

    companion object {
        const val SCHEMA = 1
        /** Recording ids are "r" + digits; anything else is stripped (they also arrive from the page). */
        fun safeId(s: String) = s.filter { it.isLetterOrDigit() }
        private fun stamp(id: String) = id.drop(1).toLongOrNull() ?: 0L

        /** The manifest: one entry per exported WAV, naming its metadata file (null = no metadata). */
        fun manifest(entries: List<Entry>, exportedAt: String, sampleRate: Int): String {
            val sb = StringBuilder()
            sb.append("{\"schema\":").append(SCHEMA)
                .append(",\"app\":\"Sada speech check\"")
                .append(",\"exportedAt\":\"").append(exportedAt.filter { it.isLetterOrDigit() || it in "-:T.Z+" }).append('"')
                .append(",\"sampleRate\":").append(sampleRate)
                .append(",\"audio\":\"16-bit mono PCM WAV, the exact clip the offline engine judged\"")
                .append(",\"scores\":\"rawScores are relative model scores normalised within the candidate group (they sum to 1 over the candidates); they are not calibrated probabilities\"")
                .append(",\"recordings\":[")
            entries.forEachIndexed { i, e ->
                if (i > 0) sb.append(',')
                sb.append("{\"recId\":\"").append(safeId(e.id)).append("\",\"wav\":\"").append(e.wav).append('"')
                    .append(",\"metadata\":").append(if (e.metadata == null) "null" else "\"${e.metadata}\"")
                    .append(",\"metadataLines\":").append(e.lines)
                    .append(",\"status\":\"").append(if (e.metadata == null) "missing" else "present").append('"')
                    .append(",\"samples\":").append(e.samples)
                    .append(",\"durationMs\":").append(e.samples * 1000L / sampleRate)
                    .append('}')
            }
            sb.append("]}")
            return sb.toString()
        }

        fun pcmToWav(b: ByteArray, rate: Int): ByteArray {
            val bb = ByteBuffer.wrap(b).order(ByteOrder.LITTLE_ENDIAN)
            return Wav.encodeMono16(ShortArray(b.size / 2) { bb.short }, rate)
        }
    }

    fun pcm(id: String) = File(dir, "${safeId(id)}.pcm")
    fun meta(id: String) = File(dir, "${safeId(id)}.jsonl")

    /** A new id, unique and increasing even when two recordings end in the same millisecond. */
    fun newId(): String = synchronized(lock) {
        val t = maxOf(clock(), lastStamp + 1)
        lastStamp = t
        "r$t"
    }

    /** Stores a recording and its first metadata line together; keeps at most [max] recordings (oldest go first). */
    fun save(id: String, pcm: ByteArray, firstLine: String) = synchronized(lock) {
        dir.mkdirs()
        prune(max - 1)
        pcm(id).writeBytes(pcm)
        meta(id).writeText(oneLine(firstLine) + "\n")
    }

    /** Adds one metadata line to an existing recording. False if the recording isn't there (deleted or pruned). */
    fun append(id: String, line: String): Boolean = synchronized(lock) {
        if (!pcm(id).isFile) return false
        meta(id).appendText(oneLine(line) + "\n")
        true
    }

    fun ids(): List<String> = (dir.listFiles { f -> f.name.endsWith(".pcm") } ?: emptyArray())
        .map { it.name.removeSuffix(".pcm") }.sortedWith(compareBy({ stamp(it) }, { it }))

    fun deleteAll() = synchronized(lock) { dir.deleteRecursively(); Unit }

    private fun prune(keep: Int) {
        val all = ids()
        for (id in all.take(maxOf(0, all.size - keep))) { pcm(id).delete(); meta(id).delete() }
    }

    private fun oneLine(s: String) = s.replace("\r", " ").replace("\n", " ")

    /**
     * Writes the export zip: manifest.json, results.json (the page's runs), README.txt, and for every recording
     * recordings/<id>.wav with recordings/<id>.jsonl when it has metadata. Returns the manifest entries.
     */
    fun export(out: OutputStream, resultsJson: String, exportedAt: String, sampleRate: Int): List<Entry> = synchronized(lock) {
        val entries = ArrayList<Entry>()
        ZipOutputStream(out).use { zip ->
            fun put(name: String, bytes: ByteArray) { zip.putNextEntry(ZipEntry(name)); zip.write(bytes); zip.closeEntry() }
            for (id in ids()) {
                val b = pcm(id).readBytes()
                val wav = "recordings/$id.wav"
                put(wav, pcmToWav(b, sampleRate))
                val m = meta(id)
                if (m.isFile) {
                    val text = m.readText()
                    put("recordings/$id.jsonl", text.toByteArray())
                    entries.add(Entry(id, wav, "recordings/$id.jsonl", text.lines().count { it.isNotBlank() }, b.size / 2))
                } else entries.add(Entry(id, wav, null, 0, b.size / 2))
            }
            put("manifest.json", manifest(entries, exportedAt, sampleRate).toByteArray())
            put("results.json", resultsJson.toByteArray())
            put("README.txt", README.toByteArray())
        }
        entries
    }
}

private val README = """
Sada speech check export (schema ${RecordingStore.SCHEMA}). Everything in this zip was made on the phone; nothing was uploaded.

manifest.json        one entry per WAV: its metadata file, or null with status "missing" (recordings made before this
                     format, or whose metadata could not be written)
recordings/<id>.wav  the audio the offline engine judged (16 kHz mono 16-bit)
recordings/<id>.jsonl  that recording's metadata, one JSON object per line:
  capture    written with the audio: attempt id, run id, session id, target, rival, the word the learner was asked to
             say, role (target / rival / other), take (first / retry), mic, sample rate, duration, peak, signal-to-noise,
             preRoll (false = only audio from after the take started), speechGate and ignoredSounds (non-speech
             sounds such as beeps and taps dropped before the word)
  analysis   each time the engine judged the audio: transcript, rawScores, engine mode, timings, outcome
  judgement  from the page: verdict, the rule that gave it, text/audio evidence, engine (sada / phone-replay),
             kind (live / recheck)
  truth      what you said you actually said (user-confirmed ground truth): status as-asked / other / unknown and
             said (the requested word, the word you typed, or null for "not sure"); a correction is a newer line,
             the latest one counts. Used only for diagnostics and the benchmark, never for scoring
results.json         the Speech check runs as the page keeps them (includes attempts without audio, e.g. the phone
                     recogniser's live second takes)

rawScores are relative model scores normalised within the candidate group. They are not calibrated probabilities.
Benchmark: android-poc/scripts/bench_recordings.py EXPORT.zip
""".trimIndent()
