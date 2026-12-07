package app.sada.poc

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.PrintWriter
import java.io.StringWriter

/**
 * Crash evidence that survives the crash, so a crash on the learner's phone can be diagnosed without a computer.
 *  - Java/Kotlin crashes: the full stack trace is written to a file, then the crash continues to Android's own
 *    handler exactly as before (nothing is hidden or swallowed).
 *  - Native crashes (inside a .so library, e.g. the speech engine) can't be caught: on the next start Android's own
 *    record of how the app ended (ApplicationExitInfo, Android 11+) is read, including the native crash report
 *    (tombstone) on Android 12+.
 *  - Steps: short markers written (and flushed to disk) just before risky native steps, so even a native crash shows
 *    the last step that started.
 * Everything stays in the app's private files until the learner copies it.
 */
object CrashReport {
    private fun dir(ctx: Context) = File(ctx.filesDir, "crash").also { it.mkdirs() }
    @Volatile private var appCtx: Context? = null

    fun install(ctx: Context) {
        appCtx = ctx.applicationContext
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        if (previous is Handler) return
        Thread.setDefaultUncaughtExceptionHandler(Handler(previous))
    }

    private class Handler(val previous: Thread.UncaughtExceptionHandler?) : Thread.UncaughtExceptionHandler {
        override fun uncaughtException(t: Thread, e: Throwable) {
            try { appCtx?.let { File(dir(it), "java.txt").writeText(javaReport(t.name, e, System.currentTimeMillis())) } } catch (_: Throwable) {}
            previous?.uncaughtException(t, e) // Android still reports and ends the app as before
        }
    }

    /** Text of a Java crash (pure, unit-tested). */
    fun javaReport(thread: String, e: Throwable, at: Long): String {
        val sw = StringWriter(); e.printStackTrace(PrintWriter(sw))
        return "time=$at\nthread=$thread\n$sw"
    }

    /** The WebView page renderer died (it takes the app down with it unless handled). */
    fun rendererGone(ctx: Context, crashed: Boolean, priority: Int) {
        val text = "time=${System.currentTimeMillis()}\ncrashed=$crashed (false = killed by Android, usually for memory)\npriorityAtExit=$priority"
        try { File(dir(ctx), "renderer.txt").writeText(text) } catch (_: Throwable) {}
        step(ctx, "renderer gone: crashed=$crashed")
    }

    /** Marks a step before risky native work: written and flushed to disk at once (last 40 kept). */
    fun step(ctx: Context?, text: String) {
        val c = ctx ?: appCtx ?: return
        try {
            val f = File(dir(c), "steps.txt")
            val lines = keepLast((if (f.isFile) f.readLines() else emptyList()) + "${System.currentTimeMillis()} $text", 40)
            FileOutputStream(f).use { out -> out.write((lines.joinToString("\n") + "\n").toByteArray()); out.fd.sync() }
        } catch (_: Throwable) {}
    }

    fun keepLast(lines: List<String>, n: Int) = if (lines.size <= n) lines else lines.subList(lines.size - n, lines.size)

    /** Everything known about recent crashes, as JSON for the page ("Copy report"). Empty object if nothing. */
    fun collect(ctx: Context): JSONObject {
        val d = dir(ctx)
        val out = JSONObject()
        File(d, "java.txt").takeIf { it.isFile }?.let { out.put("javaCrash", it.readText().take(20000)) }
        File(d, "renderer.txt").takeIf { it.isFile }?.let { out.put("rendererGone", it.readText()) }
        File(d, "steps.txt").takeIf { it.isFile }?.let { out.put("lastSteps", it.readText().takeLast(4000)) }
        if (Build.VERSION.SDK_INT >= 30) {
            try {
                val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
                val seen = File(d, "seen-exit.txt").let { if (it.isFile) it.readText().trim().toLongOrNull() ?: 0L else 0L }
                val exits = JSONArray()
                for (x in am.getHistoricalProcessExitReasons(ctx.packageName, 0, 5)) {
                    if (x.timestamp <= seen) continue
                    if (x.reason != ApplicationExitInfo.REASON_CRASH && x.reason != ApplicationExitInfo.REASON_CRASH_NATIVE &&
                        x.reason != ApplicationExitInfo.REASON_ANR && x.reason != ApplicationExitInfo.REASON_EXIT_SELF &&
                        x.reason != ApplicationExitInfo.REASON_SIGNALED) continue
                    val e = JSONObject().put("time", x.timestamp).put("reason", reasonName(x.reason)).put("status", x.status)
                        .put("description", x.description ?: "").put("process", x.processName)
                    if (Build.VERSION.SDK_INT >= 31 && (x.reason == ApplicationExitInfo.REASON_CRASH_NATIVE || x.reason == ApplicationExitInfo.REASON_ANR)) {
                        try { x.traceInputStream?.use { s -> e.put("trace", String(s.readBytes()).take(30000)) } } catch (_: Throwable) {}
                    }
                    exits.put(e)
                }
                if (exits.length() > 0) out.put("exits", exits)
            } catch (e: Throwable) { out.put("exitInfoError", e.toString()) }
        }
        if (out.has("javaCrash") || out.has("exits") || out.has("rendererGone")) {
            // the app's own log lines (Android lets an app read only its own), usually still holding the crashed run
            try { out.put("logcat", ownLogcat()) } catch (e: Throwable) { out.put("logcatError", e.toString()) }
        }
        if (out.length() > 0) out.put("device", "${Build.MANUFACTURER} ${Build.MODEL}, Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})")
        return out
    }

    private fun ownLogcat(): String {
        val p = ProcessBuilder("logcat", "-d", "-v", "threadtime", "-t", "3000").redirectErrorStream(true).start()
        val lines = p.inputStream.bufferedReader().readLines()
        p.waitFor()
        return pickLogLines(lines).joinToString("\n").takeLast(40000)
    }

    private val important = Regex("(?i)sherpa|onnx|AndroidRuntime|FATAL|libc|SIGSEGV|SIGABRT|abort|rushengine|rushmic|speechpack|Exception|Error|chromium")

    /** The lines that matter: everything important, plus the last 150 lines whatever they are (pure, unit-tested). */
    fun pickLogLines(lines: List<String>): List<String> {
        val tail = lines.size - 150
        return lines.filterIndexed { i, l -> i >= tail || important.containsMatchIn(l) }.let { keepLast(it, 600) }
    }

    /** After the learner copied or dismissed the report: forget it (older Android exits are skipped from now on). */
    fun clear(ctx: Context) {
        val d = dir(ctx)
        File(d, "java.txt").delete(); File(d, "steps.txt").delete(); File(d, "renderer.txt").delete()
        File(d, "seen-exit.txt").writeText(System.currentTimeMillis().toString())
    }

    fun reasonName(r: Int) = when (r) {
        ApplicationExitInfo.REASON_CRASH -> "java crash"
        ApplicationExitInfo.REASON_CRASH_NATIVE -> "native crash"
        ApplicationExitInfo.REASON_ANR -> "not responding (ANR)"
        ApplicationExitInfo.REASON_EXIT_SELF -> "exited by itself (exit())"
        ApplicationExitInfo.REASON_SIGNALED -> "killed by a signal"
        else -> "reason $r"
    }
}
