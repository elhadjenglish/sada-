package app.sada.poc

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.File
import java.nio.file.Files
import java.security.MessageDigest

class AccuracyPackCoreTest {
    private fun sha(b: ByteArray) = MessageDigest.getInstance("SHA-256").digest(b).joinToString("") { String.format("%02x", it) }
    private fun tmp(): File = Files.createTempDirectory("accpack").toFile()
    private fun res(name: String) = File(javaClass.classLoader!!.getResource(name)!!.toURI())

    @Test fun pinnedRevisionAndSizes() {
        // the pack is the onnx-community int8 export at one fixed revision; the files and sizes checked on 12 Dec 2026
        assertTrue(AccuracyPackCore.FILES.all { it.url.contains("/resolve/${AccuracyPackCore.REVISION}/") && it.url.startsWith("https://huggingface.co/") })
        assertEquals(241_696_276L, AccuracyPackCore.totalBytes)
        // the 4-bit file: the int8 file's ConvInteger layers do not load on ONNX Runtime 1.23.2 (phone test 12 Dec 2026)
        assertEquals("model_q4.onnx", AccuracyPackCore.MODEL)
        assertTrue(AccuracyPackCore.FILES.none { it.name.contains("int8") })
        assertTrue(AccuracyPackCore.FILES.all { it.sha256.matches(Regex("[0-9a-f]{64}")) })
    }

    @Test fun realVocabularyMatchesThePinnedHashAndParses() {
        val f = res("accuracypack-vocab.json")
        val want = AccuracyPackCore.FILES.first { it.name == AccuracyPackCore.VOCAB }
        assertEquals(want.bytes, f.length())
        assertEquals(want.sha256, sha(f.readBytes()))
        val v = AccuracyPackCore.parseVocab(f.readText())
        assertEquals(392, v.size)
        assertEquals("<pad>", v[0]); assertEquals("ð", v[22]); assertEquals("θ", v[52]); assertEquals("p", v[18]); assertEquals("b", v[26])
        assertEquals("v", v[25]); assertEquals("f", v[23]); assertEquals("s", v[5])
    }

    @Test fun vocabParserHandlesEscapes() {
        val v = AccuracyPackCore.parseVocab("{\"<pad>\": 0, \"\\u03b8\":1,\"a\\\"b\" : 2}")
        assertEquals(listOf("<pad>", "θ", "a\"b"), v.toList())
    }

    @Test fun greedyMergesRepeatsAndDropsBlanks() {
        val vocab = arrayOf("<pad>", "<s>", "θ", "ɪ", "k")
        fun frame(i: Int) = FloatArray(5) { if (it == i) 5f else 0f }
        val logits = arrayOf(frame(0), frame(2), frame(2), frame(0), frame(3), frame(1), frame(4), frame(4), frame(0), frame(4))
        assertEquals(listOf("θ", "ɪ", "k", "k"), AccuracyPackCore.greedy(logits, vocab))
    }

    @Test fun installKeepsOnlyVerifiedFiles() {
        val data = ByteArray(700_000) { (it * 31).toByte() }
        val f = AccFile("model_int8.onnx", "https://example/x", sha(data), data.size.toLong())
        val dir = tmp(); val t = File(dir, "x.tmp"); val dest = File(dir, "x")
        var seen = 0L
        AccuracyPackCore.installFile(ByteArrayInputStream(data), f, t, progress = { seen = it })
        assertEquals(data.size.toLong(), seen)
        AccuracyPackCore.commit(t, dest, "test-id")
        assertTrue(AccuracyPackCore.looksInstalled(dest, listOf(f), "test-id"))
        assertFalse(AccuracyPackCore.looksInstalled(dest, listOf(f), "other-id"))
        assertFalse(t.exists())
    }

    @Test fun damagedShortLongOrCancelledDownloadsAreRejected() {
        val data = ByteArray(300_000) { it.toByte() }
        val good = AccFile("m.onnx", "u", sha(data), data.size.toLong())
        val cases = listOf(
            "damaged" to { d: File -> AccuracyPackCore.installFile(ByteArrayInputStream(data.copyOf().also { it[5] = 99 }), good, d) },
            "short" to { d: File -> AccuracyPackCore.installFile(ByteArrayInputStream(data.copyOf(1000)), good, d) },
            "long" to { d: File -> AccuracyPackCore.installFile(ByteArrayInputStream(data + ByteArray(10)), good, d) },
            "cancelled" to { d: File -> AccuracyPackCore.installFile(ByteArrayInputStream(data), good, d, cancelled = { true }) },
        )
        for ((name, run) in cases) {
            val d = tmp()
            try { run(d); fail("$name accepted") } catch (e: AccPackException) { /* expected */ }
            assertFalse("$name left a file behind", File(d, "m.onnx").exists())
        }
    }

    @Test fun memoryGate() {
        assertNull(AccuracyPackCore.memoryGate(7690, 3100, false))          // Infinix Hot 40 Pro (8 GB)
        assertTrue(AccuracyPackCore.memoryGate(2900, 1500, false)!!.contains("under"))
        assertTrue(AccuracyPackCore.memoryGate(7690, 600, false)!!.contains("600 MB"))
        assertTrue(AccuracyPackCore.memoryGate(7690, 3100, true)!!.contains("low memory"))
    }

    @Test fun inputIsPaddedAndNormalised() {
        val x = AccuracyPackCore.prepare(FloatArray(16000) { (Math.sin(it / 10.0) * 0.3).toFloat() })
        assertEquals(16000 + 1600 + 3200, x.size)
        val m = x.average(); val sd = Math.sqrt(x.map { (it - m) * (it - m) }.average())
        assertEquals(0.0, m, 1e-4); assertEquals(1.0, sd, 1e-3)
    }

    @Test fun processMemoryFromProcStatus() {
        val s = "Name:\tapp.sada.poc\nVmHWM:\t  987654 kB\nVmRSS:\t  512000 kB\n"
        assertEquals(964L to 500L, AccuracyPackCore.procMemMb(s))
        assertEquals(-1L to -1L, AccuracyPackCore.procMemMb("nothing"))
    }
}
