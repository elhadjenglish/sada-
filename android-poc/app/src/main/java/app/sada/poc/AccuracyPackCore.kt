package app.sada.poc

import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.security.MessageDigest

/**
 * The accuracy pack, without Android classes (unit-tested on the build machine): a phoneme model that listens to the
 * sounds of a word, not to words, as a second opinion next to the speech pack.
 *
 * Model: facebook/wav2vec2-lv-60-espeak-cv-ft (Apache-2.0; fine-tuned on Common Voice, CC0; pre-trained on
 * LibriSpeech/Libri-Light), ONNX 4-bit export by onnx-community (Apache-2.0). Downloaded from Hugging Face at a PINNED
 * revision; every file must match the size and SHA-256 below (checked on 12 Dec 2026 against the files at that
 * revision), otherwise nothing is kept. Not in the APK.
 *
 * TEST STAGE (12 Dec 2026): only measured, never used for verdicts. Speech check can run it after each take and store
 * its time and the phone's memory with the recording (a "probe" line), so the phone's speed can be checked before the
 * accuracy pack judges anything.
 */
class AccPackException(message: String) : Exception(message)

data class AccFile(val name: String, val url: String, val sha256: String, val bytes: Long)

object AccuracyPackCore {
    const val REVISION = "c69750f5043e5e1f8a71ab95dd3b98338c280c92"
    const val ID = "wav2vec2-lv60-espeak-cv-ft-q4-c69750f"
    const val NAME = "Phoneme model wav2vec2 lv-60 espeak (Facebook, Apache-2.0), 4-bit"
    private const val BASE = "https://huggingface.co/onnx-community/wav2vec2-lv-60-espeak-cv-ft-ONNX/resolve/$REVISION/"
    val FILES = listOf(
        // 4-bit weights (MatMulNBits). Not model_int8.onnx: its int8 ConvInteger layers do not load on ONNX Runtime 1.23.2,
        // the runtime in sherpa-onnx 1.12.33 (phone test 12 Dec 2026: ORT_NOT_IMPLEMENTED on all 39 takes).
        AccFile("model_q4.onnx", BASE + "onnx/model_q4.onnx", "f020386a4f730675b59f833af1581c7a0fa2f1e1c48adcf526e5c3c96115f772", 241_691_639L),
        AccFile("vocab.json", BASE + "vocab.json", "d732ab2456c0c017930001dc9af0b41b3b93d25b2eb9740bf9d925508d7d87d0", 4_637L),
    )
    val totalBytes: Long get() = FILES.sumOf { it.bytes }
    const val MODEL = "model_q4.onnx"
    const val VOCAB = "vocab.json"

    /** Below these the phoneme model is not loaded (it needs about 600 MB while it runs). */
    const val MIN_TOTAL_MB = 3500L
    const val MIN_AVAIL_MB = 900L

    /** Why the model must not be loaded on this phone now, or null if it may. */
    fun memoryGate(totalMb: Long, availMb: Long, lowMemory: Boolean): String? = when {
        totalMb in 1 until MIN_TOTAL_MB -> "the phone has under ${MIN_TOTAL_MB / 1000.0} GB of memory"
        lowMemory -> "Android reports low memory"
        availMb in 0 until MIN_AVAIL_MB -> "only $availMb MB of memory free (needs $MIN_AVAIL_MB MB)"
        else -> null
    }

    fun looksInstalled(dir: File, files: List<AccFile> = FILES, id: String = ID): Boolean =
        File(dir, "installed.txt").let { it.isFile && it.readText().trim() == id } && files.all { File(dir, it.name).length() == it.bytes }

    /**
     * Streams one download into [tmpDir]/name. Kept only if the size and SHA-256 match [f]; otherwise the partial file is
     * deleted and PackException is thrown. progress(bytes of this file) as it goes; cancelled() is polled.
     */
    fun installFile(input: InputStream, f: AccFile, tmpDir: File, progress: (Long) -> Unit = {}, cancelled: () -> Boolean = { false }) {
        tmpDir.mkdirs()
        val out = File(tmpDir, f.name)
        val md = MessageDigest.getInstance("SHA-256")
        var n = 0L; var last = 0L
        try {
            FileOutputStream(out).use { o ->
                val b = ByteArray(1 shl 16)
                while (true) {
                    if (cancelled()) throw AccPackException("cancelled")
                    val k = input.read(b); if (k < 0) break
                    n += k
                    if (n > f.bytes) throw AccPackException("${f.name}: larger than expected (${f.bytes} bytes)")
                    md.update(b, 0, k); o.write(b, 0, k)
                    if (n - last >= 1 shl 18) { last = n; progress(n) }
                }
            }
            progress(n)
            if (n != f.bytes) throw AccPackException("${f.name}: size $n, expected ${f.bytes}")
            val h = md.digest().joinToString("") { String.format("%02x", it) }
            if (h != f.sha256) throw AccPackException("${f.name} damaged (hash $h)")
        } catch (e: Throwable) {
            out.delete()
            throw if (e is AccPackException) e else AccPackException(e.message ?: e.javaClass.simpleName)
        }
    }

    /** All files verified in [tmpDir]: marks the pack installed and moves it into [dest] in one step. */
    fun commit(tmpDir: File, dest: File, id: String = ID) {
        File(tmpDir, "installed.txt").writeText(id)
        dest.deleteRecursively()
        if (!tmpDir.renameTo(dest)) { tmpDir.deleteRecursively(); throw AccPackException("could not move the pack into place") }
    }

    /** vocab.json ({"token": id, ...}) -> tokens by id. A small parser: no Android JSON classes, so it is unit-testable. */
    fun parseVocab(json: String): Array<String> {
        val map = HashMap<Int, String>()
        var i = json.indexOf('{') + 1
        while (i in 1 until json.length) {
            val q = json.indexOf('"', i); if (q < 0) break
            val sb = StringBuilder(); var j = q + 1
            while (j < json.length && json[j] != '"') {
                if (json[j] == '\\' && j + 1 < json.length) {
                    val c = json[j + 1]
                    if (c == 'u') { sb.append(json.substring(j + 2, j + 6).toInt(16).toChar()); j += 6; continue }
                    sb.append(if (c == 'n') '\n' else if (c == 't') '\t' else c)
                    j += 2
                } else { sb.append(json[j]); j++ }
            }
            val colon = json.indexOf(':', j); if (colon < 0) break
            var k = colon + 1
            while (k < json.length && json[k].isWhitespace()) k++
            val start = k
            while (k < json.length && (json[k].isDigit() || json[k] == '-')) k++
            map[json.substring(start, k).toInt()] = sb.toString()
            i = k
        }
        val n = (map.keys.maxOrNull() ?: -1) + 1
        return Array(n) { map[it] ?: "" }
    }

    private val SPECIAL = setOf("<pad>", "<s>", "</s>", "<unk>", "")

    /** Greedy CTC: the most likely token per frame, repeats merged, blanks (<pad>) and special tokens dropped. */
    fun greedy(logits: Array<FloatArray>, vocab: Array<String>): List<String> {
        val out = ArrayList<String>(); var prev = -1
        for (row in logits) {
            var best = 0
            for (c in 1 until row.size) if (row[c] > row[best]) best = c
            if (best != prev) { val t = vocab.getOrElse(best) { "" }; if (t !in SPECIAL) out.add(t) }
            prev = best
        }
        return out
    }

    /** wav2vec2 input: the word with 0.1 s of silence before and 0.2 s after (as the speech pack), zero mean, unit variance. */
    fun prepare(samples: FloatArray, sampleRate: Int = 16000): FloatArray {
        val x = FloatArray(sampleRate / 10) + samples + FloatArray(sampleRate / 5)
        var m = 0.0; for (v in x) m += v; m /= x.size
        var s = 0.0; for (v in x) s += (v - m) * (v - m); s /= x.size
        val sd = Math.sqrt(s + 1e-7)
        return FloatArray(x.size) { ((x[it] - m) / sd).toFloat() }
    }

    /** "VmHWM" (peak) and "VmRSS" (now) of /proc/self/status in MB: the app process's real memory. */
    fun procMemMb(status: String): Pair<Long, Long> {
        fun kb(key: String) = Regex("^$key:\\s+(\\d+)\\s+kB", RegexOption.MULTILINE).find(status)?.groupValues?.get(1)?.toLong() ?: -1L
        val h = kb("VmHWM"); val r = kb("VmRSS")
        return (if (h < 0) -1 else h / 1024) to (if (r < 0) -1 else r / 1024)
    }
}
