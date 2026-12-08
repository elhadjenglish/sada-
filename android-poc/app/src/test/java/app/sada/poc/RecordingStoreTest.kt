package app.sada.poc

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.file.Files
import java.util.zip.ZipInputStream

class RecordingStoreTest {
    private fun tmp(): File = Files.createTempDirectory("recs").toFile()
    private fun pcm(n: Int) = ByteArray(n * 2) { (it % 7).toByte() }

    private fun unzip(b: ByteArray): Map<String, ByteArray> {
        val out = LinkedHashMap<String, ByteArray>()
        ZipInputStream(b.inputStream()).use { z -> while (true) { val e = z.nextEntry ?: break; out[e.name] = z.readBytes() } }
        return out
    }

    @Test fun idsAreUniqueAndIncreasingInTheSameMillisecond() {
        val s = RecordingStore(tmp(), clock = { 1000L })
        val ids = (1..5).map { s.newId() }
        assertEquals(5, ids.toSet().size)
        assertEquals(ids, ids.sortedBy { it.drop(1).toLong() })
        assertTrue(ids.all { RecordingStore.safeId(it) == it })
    }

    @Test fun metadataLinesStayWithTheirOwnRecording() {
        val s = RecordingStore(tmp())
        val a = s.newId(); val b = s.newId()
        s.save(a, pcm(10), """{"type":"capture","label":{"attemptId":"A"}}""")
        s.save(b, pcm(20), """{"type":"capture","label":{"attemptId":"B"}}""")
        assertTrue(s.append(a, """{"type":"judgement","attemptId":"A"}"""))
        assertTrue(s.append(b, "{\"type\":\"judgement\",\n\"attemptId\":\"B\"}")) // a newline can't split a line
        val la = s.meta(a).readText().lines().filter { it.isNotBlank() }
        val lb = s.meta(b).readText().lines().filter { it.isNotBlank() }
        assertEquals(2, la.size); assertEquals(2, lb.size)
        assertTrue(la.all { "\"A\"" in it }); assertTrue(lb.all { "\"B\"" in it })
    }

    @Test fun appendToAMissingRecordingIsRefused() {
        val s = RecordingStore(tmp())
        assertFalse(s.append("r123", "{}"))
        assertFalse(s.meta("r123").exists())
    }

    @Test fun pruningRemovesAudioAndMetadataTogether() {
        var t = 0L
        val s = RecordingStore(tmp(), max = 3, clock = { ++t })
        val ids = (1..5).map { val id = s.newId(); s.save(id, pcm(4), "{\"n\":$it}"); id }
        assertEquals(ids.takeLast(3), s.ids())
        for (id in ids.take(2)) { assertFalse(s.pcm(id).exists()); assertFalse(s.meta(id).exists()) }
    }

    @Test fun exportMapsEveryWavToItsMetadataOrMarksItMissing() {
        val dir = tmp()
        val s = RecordingStore(dir, clock = { 5000L })
        val a = s.newId(); s.save(a, pcm(16000), """{"type":"capture"}"""); s.append(a, """{"type":"analysis"}""")
        File(dir, "r42.pcm").writeBytes(pcm(800)) // a recording from before this format: audio only
        val bytes = ByteArrayOutputStream()
        val entries = s.export(bytes, """{"runs":[]}""", "2026-12-07T22:00:00+0100", 16000)
        val z = unzip(bytes.toByteArray())

        assertEquals(listOf("r42", a), entries.map { it.id })
        val old = entries[0]; val new = entries[1]
        assertNull(old.metadata); assertEquals(0, old.lines)
        assertEquals("recordings/$a.jsonl", new.metadata); assertEquals(2, new.lines); assertEquals(16000, new.samples)
        for (e in entries) assertTrue(e.wav in z)
        assertTrue("recordings/$a.jsonl" in z); assertFalse("recordings/r42.jsonl" in z)
        assertTrue("manifest.json" in z); assertTrue("results.json" in z); assertTrue("README.txt" in z)
        val wav = Wav.parse(z.getValue("recordings/$a.wav"))!!
        assertEquals(32000, wav.second.size)
        val m = String(z.getValue("manifest.json"))
        assertTrue(m.contains("\"recId\":\"r42\",\"wav\":\"recordings/r42.wav\",\"metadata\":null,\"metadataLines\":0,\"status\":\"missing\""))
        assertTrue(m.contains("\"recId\":\"$a\",\"wav\":\"recordings/$a.wav\",\"metadata\":\"recordings/$a.jsonl\",\"metadataLines\":2,\"status\":\"present\""))
        assertTrue(m.contains("not calibrated probabilities"))
    }
}
