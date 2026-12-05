package app.sada.poc

import android.content.Context
import android.os.StatFs
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.Properties

/**
 * Downloads, verifies and keeps the Sada speech pack (an offline English speech model, see SpeechPackCore).
 * Stored in the app's private files, so it survives app updates and is removed with the app or from Sada.
 * Only downloaded when the learner taps "Download" (the size is shown first); never in the background on its own.
 */
class SpeechPack(private val ctx: Context, private val emit: (JSONObject) -> Unit) {
    val manifest: PackManifest? by lazy {
        try { ctx.assets.open("speechpack/manifest.properties").use { s -> PackManifest.parse(Properties().apply { load(s) }) } }
        catch (_: Throwable) { null }
    }
    val dir: File get() = File(ctx.filesDir, "speechpack/${manifest?.id ?: "none"}")
    private val prefs = ctx.getSharedPreferences("sada-speechpack", Context.MODE_PRIVATE)

    @Volatile private var state = "none"     // none | downloading | verifying | ready | failed
    @Volatile private var bytes = 0L
    @Volatile private var error: String? = null
    @Volatile private var cancel = false
    private var worker: Thread? = null

    /** 'auto' = use the pack when installed; 'android' = always the phone's recogniser. */
    var engine: String
        get() = prefs.getString("engine", "auto") ?: "auto"
        set(v) { prefs.edit().putString("engine", if (v == "android") "android" else "auto").apply(); emitStatus() }

    fun installed(): Boolean = manifest?.let { SpeechPackCore.looksInstalled(it, dir) } ?: false

    fun status(): JSONObject {
        val m = manifest
        val st = when { m == null -> "unsupported"; state == "downloading" || state == "verifying" -> state; installed() -> "ready"; state == "failed" -> "failed"; else -> "none" }
        return JSONObject().put("state", st).put("engine", engine)
            .put("bytes", bytes).put("total", m?.archiveBytes ?: 0).put("progress", if ((m?.archiveBytes ?: 0) > 0) bytes.toDouble() / m!!.archiveBytes else 0.0)
            .put("sizeMb", ((m?.archiveBytes ?: 0) / 1048576)).put("diskMb", ((m?.installedBytes ?: 0) / 1048576))
            .put("model", m?.name ?: "").put("error", error ?: "")
            .put("loaded", RushEngine.loaded).put("loadMs", RushEngine.loadMs)
    }

    private fun emitStatus() = emit(status().put("type", "pack"))

    fun download() {
        val m = manifest ?: return
        if (state == "downloading" || state == "verifying" || installed()) { emitStatus(); return }
        val free = StatFs(ctx.filesDir.absolutePath).availableBytes
        if (free < m.installedBytes + 30L * 1048576) {
            state = "failed"; error = "Not enough free space: ${m.installedBytes / 1048576 + 30} MB needed, ${free / 1048576} MB free."
            emitStatus(); return
        }
        cancel = false; bytes = 0; error = null; state = "downloading"; emitStatus()
        worker = Thread({
            var conn: HttpURLConnection? = null
            try {
                conn = (URL(m.url).openConnection() as HttpURLConnection).apply {
                    instanceFollowRedirects = true; connectTimeout = 20000; readTimeout = 30000
                    setRequestProperty("User-Agent", "Sada/1 speech-pack")
                }
                val code = conn.responseCode
                if (code !in 200..299) throw PackException("server answered $code")
                var lastEmit = 0L
                conn.inputStream.use { input ->
                    SpeechPackCore.install(input, m, dir, progress = { b ->
                        bytes = b
                        if (b >= m.archiveBytes) state = "verifying"
                        val now = System.currentTimeMillis()
                        if (now - lastEmit > 250) { lastEmit = now; emitStatus() }
                    }, cancelled = { cancel })
                }
                // other versions of the pack are removed (one pack at a time)
                File(ctx.filesDir, "speechpack").listFiles()?.filter { it.name != m.id }?.forEach { it.deleteRecursively() }
                state = "ready"; error = null
                Diag.log("speechpack", "installed ${m.id}")
            } catch (e: Throwable) {
                state = if (cancel) "none" else "failed"
                error = if (cancel) null else when (e) {
                    is java.net.UnknownHostException, is java.net.ConnectException -> "No internet connection. Try again when you are online."
                    is java.net.SocketTimeoutException -> "The connection was too slow and stopped. Try again (Wi-Fi is best)."
                    else -> e.message ?: "Download failed"
                }
                Diag.log("speechpack", "failed: ${e.message}")
            } finally {
                try { conn?.disconnect() } catch (_: Throwable) {}
                emitStatus()
            }
        }, "sada-speechpack").also { it.start() }
    }

    fun cancel() { cancel = true }

    fun delete() {
        cancel = true
        RushEngine.release()
        File(ctx.filesDir, "speechpack").deleteRecursively()
        state = "none"; bytes = 0; error = null
        emitStatus()
    }
}
