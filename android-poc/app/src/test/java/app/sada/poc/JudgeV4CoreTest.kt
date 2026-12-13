package app.sada.poc

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** Judge v4 on the phone: phoneme classes, the class-score collapse, the model's own reading, and the hiss check. */
class JudgeV4CoreTest {
    private fun res(name: String) = File(javaClass.classLoader!!.getResource(name)!!.toURI())
    private val vocab by lazy { AccuracyPackCore.parseVocab(res("accuracypack-vocab.json").readText()) }

    @Test fun classTableEqualsTheBakeOffReference() {
        // the bake-off's Python (gop.py) mapping of the model's 392 tokens to the 39 classes, written to a resource
        val json = res("accuracypack-classes.json").readText()
        val members = AccuracyPackCore.classMembers(vocab)
        assertEquals(39, AccuracyPackCore.PHONES.size)
        for ((c, ph) in AccuracyPackCore.PHONES.withIndex()) {
            val want = Regex("\"$ph\": \\[([0-9, ]*)]").find(json)!!.groupValues[1].split(",").mapNotNull { it.trim().toIntOrNull() }.sorted()
            assertEquals(ph, want, members[c].sorted())
        }
        assertEquals(listOf(52), members[AccuracyPackCore.PHONES.indexOf("TH")].toList())   // θ
        assertEquals(listOf(18), members[AccuracyPackCore.PHONES.indexOf("P")].toList())
    }

    @Test fun collapseIsLogSoftmaxThenLogSumExpPerClass() {
        val members = arrayOf(intArrayOf(1, 2)) + Array(38) { IntArray(0) }
        val row = floatArrayOf(0f, 1f, 2f, -1f)               // token 0 = blank
        val out = AccuracyPackCore.collapse(arrayOf(row), members, 0)
        val lse = Math.log(Math.exp(0.0) + Math.exp(1.0) + Math.exp(2.0) + Math.exp(-1.0))
        assertEquals(Math.log(Math.exp(1.0) + Math.exp(2.0)) - lse, out[0], 0.001)
        assertEquals(-1e4, out[1], 0.0)                         // a class without tokens
        assertEquals(0.0 - lse, out[39], 0.001)                 // blank column
        assertEquals(40, out.size)
    }

    @Test fun ownReadingMergesRepeatsAndDropsBlanksAndUnmappedTokens() {
        fun f(i: Int) = FloatArray(5) { if (it == i) 3f else 0f }
        val tokenClass = intArrayOf(-1, 33, 9, -1, 23)          // 0 blank, 1 TH, 2 IH, 3 unmapped, 4 K
        val got = AccuracyPackCore.greedyClasses(arrayOf(f(0), f(1), f(1), f(3), f(2), f(0), f(4), f(4)), tokenClass, 0)
        assertEquals(listOf(33, 9, 23), got.toList())
    }

    @Test fun fftMatchesAPlainDft() {
        val n = 16
        val x = DoubleArray(n) { Math.sin(it * 0.7) + 0.3 * Math.cos(it * 2.1) }
        val re = x.copyOf(); val im = DoubleArray(n)
        AccuracyPackCore.fft(re, im)
        for (k in 0 until n) {
            var a = 0.0; var b = 0.0
            for (t in 0 until n) { a += x[t] * Math.cos(-2 * Math.PI * k * t / n); b += x[t] * Math.sin(-2 * Math.PI * k * t / n) }
            assertEquals(a, re[k], 1e-9); assertEquals(b, im[k], 1e-9)
        }
    }

    /** A strong hiss before a "vowel" (an s) or a weak one (a th): same signal as the Python reference (hiss.py). */
    private fun synth(sib: Double, tail: Double): FloatArray {
        val n = 16000; var seed = 12345L
        val noise = DoubleArray(n) { seed = (seed * 1103515245L + 12345L) and 0x7fffffffL; seed.toDouble() / 0x7fffffff * 2 - 1 }
        val hp = DoubleArray(n) { if (it == 0) noise[0] else noise[it] - noise[it - 1] }
        val x = DoubleArray(n)
        for (i in 2000 until 4000) x[i] += sib * hp[i]
        for (i in 4000 until 12000) { val t = i / 16000.0; x[i] += 0.5 * Math.sin(2 * Math.PI * 150 * t) + 0.25 * Math.sin(2 * Math.PI * 300 * t) }
        for (i in 12000 until 14000) x[i] += tail * hp[i]
        return FloatArray(n) { x[it].toFloat() }
    }

    @Test fun hissEqualsTheBakeOffReference() {
        val json = res("hiss-synthetic-expected.json").readText()
        fun want(name: String, k: String) = Regex("\"$name\": \\{[^}]*\"$k\": (-?[0-9.]+)").find(json)!!.groupValues[1].toDouble()
        val s = AccuracyPackCore.hiss(synth(0.5, 0.01))
        val th = AccuracyPackCore.hiss(synth(0.02, 0.4))
        assertEquals(want("strong-s", "hi"), s.first!!, 0.01); assertEquals(want("strong-s", "hf"), s.second!!, 0.01)
        assertEquals(want("weak-th", "hi"), th.first!!, 0.01); assertEquals(want("weak-th", "hf"), th.second!!, 0.01)
        // the rule's meaning: an s is loud (above the -14 dB line), a th quiet
        assertTrue(s.first!! > -14 && th.first!! < -14)
    }

    @Test fun hissOfSilenceOrTooShortAudioIsUnknown() {
        assertEquals(null to null, AccuracyPackCore.hiss(FloatArray(300)))
        val (a, b) = AccuracyPackCore.hiss(FloatArray(8000))      // silence: every frame equal, no edges
        assertTrue(a == null || a <= 0.0); assertTrue(b == null || b <= 0.0)
        assertNull(AccuracyPackCore.hiss(FloatArray(100)).first)
    }
}
