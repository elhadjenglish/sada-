package app.sada.poc

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CrashReportTest {
    @Test fun javaReportHasTheWholeStack() {
        val e = IllegalStateException("boom", RuntimeException("inner"))
        val r = CrashReport.javaReport("sada-rushengine", e, 42)
        assertTrue(r.startsWith("time=42\nthread=sada-rushengine\n"))
        assertTrue(r.contains("IllegalStateException: boom"))
        assertTrue(r.contains("Caused by: java.lang.RuntimeException: inner"))
        assertTrue(r.contains("CrashReportTest"))
    }

    @Test fun keepsOnlyTheLastSteps() {
        assertEquals(listOf("c", "d"), CrashReport.keepLast(listOf("a", "b", "c", "d"), 2))
        assertEquals(listOf("a"), CrashReport.keepLast(listOf("a"), 40))
    }

    @Test fun logLinesKeepEveryImportantLineAndTheTail() {
        val lines = (1..1000).map { "12-05 21:00:00 I Other: line $it" }.toMutableList()
        lines[10] = "12-05 21:00:00 E sherpa-onnx: Errors in config!"
        lines[20] = "12-05 21:00:00 F libc: Fatal signal 11 (SIGSEGV)"
        val picked = CrashReport.pickLogLines(lines)
        assertTrue(picked.contains(lines[10])); assertTrue(picked.contains(lines[20]))
        assertTrue(picked.contains(lines[999])); assertTrue(!picked.contains(lines[500]))
        assertEquals(152, picked.size)
    }
}
