package app.sada.poc

import org.apache.commons.compress.archivers.tar.TarArchiveEntry
import org.apache.commons.compress.archivers.tar.TarArchiveOutputStream
import org.apache.commons.compress.compressors.bzip2.BZip2CompressorOutputStream
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.file.Files
import java.security.MessageDigest
import java.util.Properties

class SpeechPackCoreTest {
    private fun sha(b: ByteArray) = SpeechPackCore.hex(MessageDigest.getInstance("SHA-256").digest(b))

    private fun archive(files: Map<String, ByteArray>): ByteArray {
        val bos = ByteArrayOutputStream()
        TarArchiveOutputStream(BZip2CompressorOutputStream(bos)).use { tar ->
            for ((name, data) in files) {
                val e = TarArchiveEntry(name); e.size = data.size.toLong()
                tar.putArchiveEntry(e); tar.write(data); tar.closeArchiveEntry()
            }
        }
        return bos.toByteArray()
    }

    private val model = ByteArray(300_000) { (it * 31 % 251).toByte() }
    private val tokens = "<blk> 0\n▁the 1\n".toByteArray()
    private val good = archive(mapOf("pack/model.int8.onnx" to model, "pack/tokens.txt" to tokens, "pack/test_wavs/0.wav" to ByteArray(10)))

    private fun manifest(arch: ByteArray = good, modelHash: String = sha(model), modelBytes: Long = model.size.toLong()): PackManifest {
        val p = Properties()
        p["id"] = "test-pack"; p["name"] = "Test"; p["url"] = "https://example.invalid/pack.tar.bz2"
        p["archiveSha256"] = sha(arch); p["archiveBytes"] = arch.size.toString()
        p["files"] = "model.int8.onnx,tokens.txt"; p["modelType"] = "nemo_ctc"; p["modelFile"] = "model.int8.onnx"; p["tokensFile"] = "tokens.txt"
        p["file.model.int8.onnx.sha256"] = modelHash; p["file.model.int8.onnx.bytes"] = modelBytes.toString()
        p["file.tokens.txt.sha256"] = sha(tokens); p["file.tokens.txt.bytes"] = tokens.size.toString()
        return PackManifest.parse(p)
    }

    private fun dir(): File = Files.createTempDirectory("pack").toFile()

    @Test fun installsOnlyTheManifestFilesAndMarksThePack() {
        val root = dir(); val dest = File(root, "speechpack")
        var last = 0L
        SpeechPackCore.install(ByteArrayInputStream(good), manifest(), dest, { last = it })
        val m = manifest()
        assertTrue(SpeechPackCore.looksInstalled(m, dest))
        assertEquals(sha(model), SpeechPackCore.sha256(File(dest, "model.int8.onnx")))
        assertFalse(File(dest, "0.wav").exists())
        assertEquals(good.size.toLong(), last)
        assertFalse(File(root, "speechpack.tmp").exists())
        assertEquals(model.size.toLong() + tokens.size, m.installedBytes)
    }

    private fun expectFail(input: ByteArray, m: PackManifest, msg: String) {
        val root = dir(); val dest = File(root, "speechpack")
        try { SpeechPackCore.install(ByteArrayInputStream(input), m, dest); fail("should fail: $msg") }
        catch (e: PackException) { assertTrue("${e.message} should mention $msg", e.message!!.contains(msg)) }
        assertFalse("nothing installed", dest.exists())
        assertFalse("no temp left", File(root, "speechpack.tmp").exists())
    }

    @Test fun aDamagedDownloadIsRejected() {
        val bad = good.copyOf(); bad[bad.size / 2] = (bad[bad.size / 2] + 1).toByte()
        val root = dir(); val dest = File(root, "speechpack")
        try { SpeechPackCore.install(ByteArrayInputStream(bad), manifest(), dest); fail() } catch (e: PackException) { /* bz2 CRC or hash */ }
        assertFalse(dest.exists())
    }

    @Test fun aChangedFileIsRejectedEvenIfTheArchiveHashWasUpdated() {
        val other = archive(mapOf("pack/model.int8.onnx" to model.copyOf().also { it[5] = 9 }, "pack/tokens.txt" to tokens))
        expectFail(other, manifest(arch = other), "damaged")
    }

    @Test fun wrongSizeAndMissingFilesAreRejected() {
        expectFail(good, manifest(modelBytes = 5), "size")
        val noTokens = archive(mapOf("pack/model.int8.onnx" to model))
        expectFail(noTokens, manifest(arch = noTokens), "missing")
    }

    @Test fun aWrongArchiveHashIsRejected() {
        val m = manifest().copy(archiveSha256 = "00".repeat(32))
        expectFail(good, m, "archive hash")
    }

    @Test fun cancelLeavesNothingBehind() {
        val root = dir(); val dest = File(root, "speechpack")
        try { SpeechPackCore.install(ByteArrayInputStream(good), manifest(), dest, cancelled = { true }); fail() }
        catch (e: PackException) { assertEquals("cancelled", e.message) }
        assertFalse(dest.exists()); assertFalse(File(root, "speechpack.tmp").exists())
    }

    @Test fun aPathEscapeIsRejected() {
        val evil = archive(mapOf("../model.int8.onnx" to model, "pack/tokens.txt" to tokens))
        expectFail(evil, manifest(arch = evil), "bad path")
    }

    @Test fun anIncompleteManifestIsRefused() {
        try { PackManifest.parse(Properties()); fail() } catch (e: IllegalArgumentException) { assertTrue(e.message!!.contains("missing")) }
    }
}
