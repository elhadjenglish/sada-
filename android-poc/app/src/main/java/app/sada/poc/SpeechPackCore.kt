package app.sada.poc

import org.apache.commons.compress.archivers.tar.TarArchiveInputStream
import org.apache.commons.compress.compressors.bzip2.BZip2CompressorInputStream
import java.io.BufferedInputStream
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.security.DigestInputStream
import java.security.MessageDigest
import java.util.Properties

/**
 * The Sada speech pack, without Android classes (unit-tested on the build machine).
 *
 * The manifest is written by the build (scripts/prepare-model.sh): the build downloads the same archive, records its
 * SHA-256 and the SHA-256 of each file inside, and puts that in the APK. The phone then downloads the archive from the
 * same address and accepts it only if every hash matches what the build saw.
 */
data class PackFile(val name: String, val sha256: String, val bytes: Long)

data class PackManifest(
    val id: String, val name: String, val url: String, val archiveSha256: String, val archiveBytes: Long,
    val files: List<PackFile>, val modelType: String, val modelFile: String, val tokensFile: String,
) {
    val installedBytes: Long get() = files.sumOf { it.bytes }

    companion object {
        fun parse(p: Properties): PackManifest {
            fun req(k: String) = p.getProperty(k)?.trim()?.takeIf { it.isNotEmpty() } ?: throw IllegalArgumentException("manifest: $k missing")
            val names = req("files").split(',').map { it.trim() }.filter { it.isNotEmpty() }
            val files = names.map { PackFile(it, req("file.$it.sha256").lowercase(), req("file.$it.bytes").toLong()) }
            return PackManifest(
                id = req("id"), name = req("name"), url = req("url"), archiveSha256 = req("archiveSha256").lowercase(),
                archiveBytes = req("archiveBytes").toLong(), files = files, modelType = req("modelType"),
                modelFile = req("modelFile"), tokensFile = req("tokensFile"),
            )
        }
    }
}

class PackException(message: String) : Exception(message)

object SpeechPackCore {
    fun hex(d: ByteArray) = d.joinToString("") { String.format("%02x", it) }

    fun sha256(f: File): String {
        val md = MessageDigest.getInstance("SHA-256")
        f.inputStream().use { s -> val b = ByteArray(1 shl 16); while (true) { val n = s.read(b); if (n < 0) break; md.update(b, 0, n) } }
        return hex(md.digest())
    }

    /** True when every file of the manifest is in [dir] with the right size (the hash was checked at install). */
    fun looksInstalled(m: PackManifest, dir: File): Boolean =
        File(dir, "installed.txt").readTextOrNull()?.trim() == m.id && m.files.all { File(dir, it.name).length() == it.bytes }

    private fun File.readTextOrNull() = if (isFile) readText() else null

    /**
     * Streams the archive from [input] (the download) and installs the manifest's files into [dest]:
     * nothing is kept unless the archive hash, each file hash and each file size match. Works in [dest].tmp first and
     * renames at the end, so a failed or cancelled install never leaves a half pack behind.
     * progress(bytesRead) is called as the download advances; cancelled() is polled.
     */
    fun install(input: InputStream, m: PackManifest, dest: File, progress: (Long) -> Unit = {}, cancelled: () -> Boolean = { false }) {
        val tmp = File(dest.parentFile, dest.name + ".tmp")
        tmp.deleteRecursively(); tmp.mkdirs()
        val archiveMd = MessageDigest.getInstance("SHA-256")
        var read = 0L
        val counting = object : java.io.FilterInputStream(input) {
            override fun read(): Int { val c = super.read(); if (c >= 0) { read++; tick() }; return c }
            override fun read(b: ByteArray, off: Int, len: Int): Int { val n = super.read(b, off, len); if (n > 0) { read += n; tick() }; return n }
            private var last = 0L
            private fun tick() { if (cancelled()) throw PackException("cancelled"); if (read - last >= 1 shl 18) { last = read; progress(read) } }
        }
        val digest = DigestInputStream(BufferedInputStream(counting, 1 shl 16), archiveMd)
        val wanted = m.files.associateBy { it.name }
        val got = HashMap<String, String>()
        try {
            TarArchiveInputStream(BZip2CompressorInputStream(digest)).use { tar ->
                while (true) {
                    val e = tar.nextEntry ?: break
                    if (e.isDirectory) continue
                    val base = e.name.substringAfterLast('/')
                    val want = wanted[base] ?: continue
                    if (e.name.contains("..")) throw PackException("bad path in archive: ${e.name}")
                    val md = MessageDigest.getInstance("SHA-256")
                    var n = 0L
                    FileOutputStream(File(tmp, base)).use { out ->
                        val b = ByteArray(1 shl 16)
                        while (true) { val k = tar.read(b); if (k < 0) break; md.update(b, 0, k); out.write(b, 0, k); n += k }
                    }
                    if (n != want.bytes) throw PackException("$base: size $n, expected ${want.bytes}")
                    got[base] = hex(md.digest())
                }
                // read whatever follows the archive's end so the archive hash covers the whole download
                val b = ByteArray(1 shl 16)
                while (digest.read(b) >= 0) { /* drain */ }
            }
            progress(read)
            val archiveHash = hex(archiveMd.digest())
            if (archiveHash != m.archiveSha256) throw PackException("download damaged (archive hash $archiveHash)")
            for (f in m.files) {
                val h = got[f.name] ?: throw PackException("${f.name} missing from the archive")
                if (h != f.sha256) throw PackException("${f.name} damaged (hash $h)")
            }
            File(tmp, "installed.txt").writeText(m.id)
            dest.deleteRecursively()
            if (!tmp.renameTo(dest)) throw PackException("could not move the pack into place")
        } catch (e: Throwable) {
            tmp.deleteRecursively()
            throw if (e is PackException) e else PackException(e.message ?: e.javaClass.simpleName)
        }
    }
}
