package app.sada.poc

import android.app.WallpaperManager
import android.content.ContentValues
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Build
import android.provider.MediaStore
import android.util.Base64

/** Saves a wallpaper image to Photos and/or sets it as the home/lock wallpaper. Offline, no extra permission needed beyond SET_WALLPAPER. */
object WallpaperHelper {
    /** Returns a short message for the user; throws nothing. Second value is true on success. */
    fun apply(ctx: Context, target: String, base64: String, name: String): Pair<Boolean, String> {
        val decoded: Bitmap? = runCatching {
            val bytes = Base64.decode(base64, Base64.DEFAULT)
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        }.getOrNull()
        val bmp: Bitmap = decoded ?: return false to "The image could not be read."
        return try {
            when (target) {
                "save" -> save(ctx, bmp, name)
                "home", "lock", "both" -> set(ctx, bmp, target)
                else -> false to "Unknown action."
            }
        } catch (e: SecurityException) {
            false to "Android did not allow changing the wallpaper."
        } catch (e: Throwable) {
            false to "Something went wrong. Try again."
        } finally { bmp.recycle() }
    }

    private fun set(ctx: Context, bmp: Bitmap, target: String): Pair<Boolean, String> {
        val wm = WallpaperManager.getInstance(ctx)
        if (!wm.isWallpaperSupported || !wm.isSetWallpaperAllowed) return false to "This phone doesn't allow changing the wallpaper from apps."
        val flags = when (target) {
            "home" -> WallpaperManager.FLAG_SYSTEM
            "lock" -> WallpaperManager.FLAG_LOCK
            else -> WallpaperManager.FLAG_SYSTEM or WallpaperManager.FLAG_LOCK
        }
        wm.setBitmap(bmp, null, true, flags)
        return true to when (target) { "home" -> "Home screen wallpaper set"; "lock" -> "Lock screen wallpaper set"; else -> "Home and lock screen wallpaper set" }
    }

    private fun save(ctx: Context, bmp: Bitmap, name: String): Pair<Boolean, String> {
        val safe = name.replace(Regex("[^A-Za-z0-9._-]"), "_").ifBlank { "sada-wallpaper.png" }
        val values = ContentValues().apply {
            put(MediaStore.Images.Media.DISPLAY_NAME, safe)
            put(MediaStore.Images.Media.MIME_TYPE, "image/png")
            if (Build.VERSION.SDK_INT >= 29) put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/Sada")
        }
        val uri = ctx.contentResolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values) ?: return false to "Could not save the image."
        ctx.contentResolver.openOutputStream(uri)?.use { bmp.compress(Bitmap.CompressFormat.PNG, 100, it) } ?: return false to "Could not save the image."
        return true to "Saved to Photos (Pictures/Sada)"
    }
}
