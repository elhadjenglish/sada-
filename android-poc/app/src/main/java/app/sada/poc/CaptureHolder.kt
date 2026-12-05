package app.sada.poc

import android.graphics.Bitmap

/** Hands the one captured frame from the capture service to the review screen. Held in memory only, never written to disk. */
object CaptureHolder {
    @Volatile var bitmap: Bitmap? = null
    @Volatile var error: String = ""
    @Volatile var listener: (() -> Unit)? = null

    fun deliver(b: Bitmap?, err: String) {
        bitmap = b; error = err
        val l = listener; listener = null
        l?.invoke()
    }

    fun take(): Bitmap? { val b = bitmap; bitmap = null; return b }
}
