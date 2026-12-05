package app.sada.poc

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.util.DisplayMetrics
import android.view.WindowManager

/** Takes exactly one frame of the screen (after the user allowed it), then stops. Never records continuously. */
class CaptureService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private var projection: MediaProjection? = null
    private var display: VirtualDisplay? = null
    private var reader: ImageReader? = null
    private var finished = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val nm = getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel("capture", "Screen capture", NotificationManager.IMPORTANCE_LOW))
        val n = Notification.Builder(this, "capture").setSmallIcon(android.R.drawable.ic_menu_camera)
            .setContentTitle("Sada is reading this screen once").build()
        startForeground(7001, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
        val code = intent?.getIntExtra("code", 0) ?: 0
        @Suppress("DEPRECATION")
        val data = intent?.getParcelableExtra<Intent>("data")
        if (data == null) { finish(null, "Capture was not allowed."); return START_NOT_STICKY }
        // wait for the permission dialog to disappear so it is not in the picture
        handler.postDelayed({ start(code, data) }, 450)
        return START_NOT_STICKY
    }

    private fun start(code: Int, data: Intent) {
        try {
            val mpm = getSystemService(MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
            val p = mpm.getMediaProjection(code, data)
            projection = p
            p.registerCallback(object : MediaProjection.Callback() {}, handler)
            val dm = DisplayMetrics()
            @Suppress("DEPRECATION")
            (getSystemService(WINDOW_SERVICE) as WindowManager).defaultDisplay.getRealMetrics(dm)
            val w = dm.widthPixels; val h = dm.heightPixels
            val r = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2)
            reader = r
            display = p.createVirtualDisplay("sada-capture", w, h, dm.densityDpi, DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, r.surface, null, handler)
            poll(r, w, h, SystemClock.elapsedRealtime())
        } catch (e: Throwable) {
            finish(null, "Android did not allow capturing the screen.")
        }
    }

    // A still screen produces only one frame, so ask for the latest one a few times instead of waiting for a callback.
    private fun poll(r: ImageReader, w: Int, h: Int, t0: Long) {
        if (finished) return
        val age = SystemClock.elapsedRealtime() - t0
        val img = if (age >= 350) try { r.acquireLatestImage() } catch (_: Throwable) { null } else null
        if (img != null) {
            var bmp: Bitmap? = null
            try {
                val plane = img.planes[0]
                val rowPad = plane.rowStride - plane.pixelStride * w
                val full = Bitmap.createBitmap(w + rowPad / plane.pixelStride, h, Bitmap.Config.ARGB_8888)
                full.copyPixelsFromBuffer(plane.buffer)
                bmp = if (full.width == w) full else Bitmap.createBitmap(full, 0, 0, w, h).also { full.recycle() }
            } catch (_: Throwable) {
            } finally { img.close() }
            finish(bmp, if (bmp == null) "Could not read the screen." else "")
            return
        }
        if (age > 3000) { finish(null, "Could not read the screen."); return }
        handler.postDelayed({ poll(r, w, h, t0) }, 120)
    }

    private fun finish(bmp: Bitmap?, err: String) {
        if (finished) return
        finished = true
        try { display?.release() } catch (_: Throwable) {}
        try { reader?.close() } catch (_: Throwable) {}
        try { projection?.stop() } catch (_: Throwable) {}
        CaptureHolder.deliver(bmp, err)
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() { handler.removeCallbacksAndMessages(null); super.onDestroy() }
}
