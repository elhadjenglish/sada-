package app.sada.poc

import android.app.ActivityManager
import android.content.Context
import android.os.StatFs
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * Downloads, verifies and keeps the optional accuracy pack (see AccuracyPackCore). Separate from the speech pack:
 * its own folder, its own Download / Delete, never in the APK, never downloaded unless the learner taps Download.
 *
 * With the pack installed, every mode asks it for a second opinion when Judge v3.1 was not sure (Judge v4, see
 * phonemes.js); without it, or when the phone has too little memory, every verdict is Judge v3.1. The hidden Speech
 * check panel can also measure it after every take ("probe").
 */
class AccuracyPack(private val ctx: Context, private val emit: (JSONObject) -> Unit) {
    val dir: File get() = File(ctx.filesDir, "accuracypack/${AccuracyPackCore.ID}")
    private val prefs = ctx.getSharedPreferences("sada-accuracypack", Context.MODE_PRIVATE)

    @Volatile private var state = "none"     // none | downloading | verifying | ready | failed
    @Volatile private var bytes = 0L
    @Volatile private var error: String? = null
    @Volatile private var cancel = false

    /** Speech check measures the phoneme model after each take (test stage only). */
    var probe: Boolean
        get() = prefs.getBoolean("probe", false)
        set(v) { prefs.edit().putBoolean("probe", v).apply(); emitStatus(); if (v) warmUp() }

    /** Ready to judge: installed, and nothing known that stops the model from loading on this phone now. */
    fun usable(): Boolean = installed() && PhonemeModel.lastError == null && (PhonemeModel.loaded || memory().let { (t, a, l) -> AccuracyPackCore.memoryGate(t, a, l) == null })

    /** Loads the phoneme model ahead of the first take (its first load takes seconds), if memory allows. */
    fun warmUp() {
        if (!installed() || PhonemeModel.loaded) return
        val (totalMb, availMb, low) = memory()
        if (AccuracyPackCore.memoryGate(totalMb, availMb, low) != null) return
        Thread({ PhonemeModel.load(dir); emitStatus() }, "sada-phoneme-warmup").start()
    }

    fun installed(): Boolean = AccuracyPackCore.looksInstalled(dir)

    /** Total / free memory of the phone in MB and Android's low-memory flag. */
    fun memory(): Triple<Long, Long, Boolean> {
        val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val mi = ActivityManager.MemoryInfo().also { am.getMemoryInfo(it) }
        return Triple(mi.totalMem / 1048576, mi.availMem / 1048576, mi.lowMemory)
    }

    fun status(): JSONObject {
        val st = when { state == "downloading" || state == "verifying" -> state; installed() -> "ready"; state == "failed" -> "failed"; else -> "none" }
        val total = AccuracyPackCore.totalBytes
        val (totalMb, availMb, low) = memory()
        return JSONObject().put("state", st).put("probe", probe)
            .put("bytes", bytes).put("total", total).put("progress", bytes.toDouble() / total)
            .put("sizeMb", total / 1048576).put("diskMb", total / 1048576)
            .put("model", AccuracyPackCore.NAME).put("error", error ?: "")
            .put("phoneMb", totalMb).put("freeMb", availMb).put("memoryBlock", AccuracyPackCore.memoryGate(totalMb, availMb, low) ?: "")
            .put("usable", usable()).put("loaded", PhonemeModel.loaded).put("loadMs", PhonemeModel.loadMs).put("loadError", PhonemeModel.lastError ?: "")
            .put("oldVersion", !installed() && (File(ctx.filesDir, "accuracypack").listFiles()?.any { it.name != AccuracyPackCore.ID && !it.name.endsWith(".tmp") } == true))
    }

    fun emitStatus() = emit(status().put("type", "accpack"))

    /** One measured take, for the developer panel (the same line is stored with the recording). */
    fun emitProbe(line: JSONObject) = emit(JSONObject(line.toString()).put("type", "accprobe"))

    /** Judge v4's answer for one recording ({ type: "phonemes", ... }, see RushHub.phonemes). */
    fun emitRaw(o: JSONObject) = emit(o)

    fun download() {
        if (state == "downloading" || state == "verifying" || installed()) { emitStatus(); return }
        val need = AccuracyPackCore.totalBytes + 30L * 1048576
        val old = File(ctx.filesDir, "accuracypack").listFiles()?.filter { it.name != AccuracyPackCore.ID }?.sumOf { d -> d.walkTopDown().filter { it.isFile }.sumOf { it.length() } } ?: 0L
        val free = StatFs(ctx.filesDir.absolutePath).availableBytes + old
        if (free < need) {
            state = "failed"; error = "Not enough free space: ${need / 1048576} MB needed, ${free / 1048576} MB free."
            emitStatus(); return
        }
        // an older version of the pack (e.g. the int8 file of the first test build) is removed first, to free its space
        File(ctx.filesDir, "accuracypack").listFiles()?.filter { it.name != AccuracyPackCore.ID && !it.name.endsWith(".tmp") }?.forEach { it.deleteRecursively() }
        PhonemeModel.reset()
        cancel = false; bytes = 0; error = null; state = "downloading"; emitStatus()
        Thread({
            val tmp = File(ctx.filesDir, "accuracypack/${AccuracyPackCore.ID}.tmp")
            try {
                tmp.deleteRecursively()
                var done = 0L; var lastEmit = 0L
                for (f in AccuracyPackCore.FILES) {
                    val conn = open(f.url)
                    try {
                        conn.inputStream.use { input ->
                            AccuracyPackCore.installFile(input, f, tmp, progress = { b ->
                                bytes = done + b
                                if (bytes >= AccuracyPackCore.totalBytes) state = "verifying"
                                val now = System.currentTimeMillis()
                                if (now - lastEmit > 250) { lastEmit = now; emitStatus() }
                            }, cancelled = { cancel })
                        }
                    } finally { try { conn.disconnect() } catch (_: Throwable) {} }
                    done += f.bytes
                }
                AccuracyPackCore.commit(tmp, dir)
                // other versions of the pack are removed (one at a time)
                File(ctx.filesDir, "accuracypack").listFiles()?.filter { it.name != AccuracyPackCore.ID }?.forEach { it.deleteRecursively() }
                state = "ready"; error = null
                Diag.log("accuracypack", "installed ${AccuracyPackCore.ID}")
                if (probe) warmUp()
            } catch (e: Throwable) {
                tmp.deleteRecursively()
                state = if (cancel) "none" else "failed"
                error = if (cancel) null else when (e) {
                    is java.net.UnknownHostException, is java.net.ConnectException -> "No internet connection. Try again when you are online."
                    is java.net.SocketTimeoutException -> "The connection was too slow and stopped. Try again (Wi-Fi is best)."
                    else -> e.message ?: "Download failed"
                }
                Diag.log("accuracypack", "failed: ${e.message}")
            } finally { emitStatus() }
        }, "sada-accuracypack").start()
    }

    /** Opens [url], following up to 5 redirects itself (Hugging Face answers with relative and cross-host redirects). */
    private fun open(url: String): HttpURLConnection {
        var u = URL(url)
        repeat(6) {
            val c = (u.openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false; connectTimeout = 20000; readTimeout = 30000
                setRequestProperty("User-Agent", "Sada/1 accuracy-pack")
            }
            val code = c.responseCode
            if (code in 300..399) {
                val loc = c.getHeaderField("Location") ?: throw AccPackException("redirect without an address")
                c.disconnect(); u = URL(u, loc)
                if (u.protocol != "https") throw AccPackException("refused a non-https redirect")
            } else if (code in 200..299) return c
            else { c.disconnect(); throw AccPackException("server answered $code") }
        }
        throw AccPackException("too many redirects")
    }

    fun cancel() { cancel = true }

    fun delete() {
        cancel = true
        PhonemeModel.reset()
        File(ctx.filesDir, "accuracypack").deleteRecursively()
        state = "none"; bytes = 0; error = null
        emitStatus()
    }
}
