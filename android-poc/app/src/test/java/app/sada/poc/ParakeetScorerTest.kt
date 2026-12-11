package app.sada.poc

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The Kotlin features and CTC scoring must equal the Python reference that was checked on the real model
 * (parakeet-golden.json: a synthetic "tree" clip, its features, the model's real output, text and word scores).
 */
class ParakeetScorerTest {
    private val golden: Map<String, Any?> by lazy {
        @Suppress("UNCHECKED_CAST")
        Json(javaClass.classLoader!!.getResource("parakeet-golden.json")!!.readText()).value() as Map<String, Any?>
    }
    private val scorer by lazy {
        ParakeetScorer(ParakeetScorer.parseTokens(javaClass.classLoader!!.getResource("parakeet-tokens.txt")!!.readText().lines()))
    }
    @Suppress("UNCHECKED_CAST") private fun list(k: String) = golden[k] as List<Any?>
    private fun num(a: Any?) = (a as Number).toDouble()
    private fun logprobs(): Array<FloatArray> = list("logprobs").map { r -> (r as List<*>).map { num(it).toFloat() }.toFloatArray() }.toTypedArray()

    @Test fun featuresMatchTheReference() {
        val pcm = list("pcm16").map { (num(it) / 32768.0).toFloat() }.toFloatArray()
        val (f, frames) = ParakeetFeatures.compute(pcm)
        val shape = list("featShape").map { num(it).toInt() }
        assertEquals(shape[0], ParakeetFeatures.MELS); assertEquals(shape[1], frames)
        fun at(m: Int, t: Int) = f[m * frames + t].toDouble()
        list("featFirst").forEachIndexed { t, row -> (row as List<*>).forEachIndexed { m, v -> assertEquals("frame $t mel $m", num(v), at(m, t), 2e-3) } }
        list("featLast").forEachIndexed { i, row -> (row as List<*>).forEachIndexed { m, v -> assertEquals(num(v), at(m, frames - 2 + i), 2e-3) } }
        assertEquals(num(golden["featMean"]), f.average(), 1e-4)
    }

    @Test fun greedyTextMatchesTheModel() {
        assertEquals(golden["greedy"], scorer.greedy(logprobs()))
    }

    @Test fun wordScoresAndTheForcedChoiceMatchTheReference() {
        val lp = logprobs()
        @Suppress("UNCHECKED_CAST") val ll = golden["ll"] as Map<String, Any?>
        for ((w, v) in ll) assertEquals(w, num(v), scorer.wordLogProb(lp, w)!!, 0.02)
        @Suppress("UNCHECKED_CAST") val post = golden["post"] as Map<String, Any?>
        val got = scorer.choice(lp, listOf("three", "tree", "free")).toMap()
        for ((w, v) in post) assertEquals(w, num(v), got[w]!!, 0.01)
        assertEquals(1.0, got.values.sum(), 0.002)
    }

    @Test fun spellingsInTheModelsPieces() {
        fun pieces(w: String) = scorer.segmentations(w).map { s -> s.map { tokenOf(it) } }
        assertEquals(list("segTree").map { (it as List<*>).map { x -> x as String } }, pieces("tree"))
        assertEquals(list("segPack").map { (it as List<*>).map { x -> x as String } }, pieces("Pack"))
        assertEquals(listOf("▁three"), pieces("three").first())
    }

    @Test fun unscorableWordsAreMarked() {
        val got = scorer.choice(logprobs(), listOf("tree", "ééé"))
        assertEquals(-1.0, got[1].second, 0.0)
        assertTrue(got[0].second > 0.99)
    }

    @Test fun wordsAndPhrasesOverEverySpellingMatchTheReference() {
        // golden "graph": Python text_score (every spelling with the model's pieces) on the same model output
        @Suppress("UNCHECKED_CAST") val want = golden["graph"] as Map<String, Any?>
        val lp = logprobs()
        for ((w, v) in want) assertEquals(w, num(v), scorer.wordLogProb(lp, w)!!, 0.01)
    }

    @Test fun everySpellingIsTheSumOverAllPieceSequences() {
        // brute force: enumerate every way to write the text with the pieces, sum their CTC probabilities
        val lp = logprobs()
        val id = HashMap<String, Int>().also { m -> tokens.forEachIndexed { i, t -> m.putIfAbsent(t, i) } }
        for (text in listOf("tree", "Tree", "a tree")) {
            val s = "▁" + text.replace(' ', '▁')
            val all = ArrayList<IntArray>()
            fun go(i: Int, acc: List<Int>) {
                if (i == s.length) { all.add(acc.toIntArray()); return }
                for (j in i + 1..s.length) id[s.substring(i, j)]?.let { go(j, acc + it) }
            }
            go(0, emptyList())
            val ends = listOf(".", "?", "!", ",").mapNotNull { id[it] }
            var sum = Double.NEGATIVE_INFINITY
            fun add(v: Double) { sum = if (sum == Double.NEGATIVE_INFINITY) v else maxOf(sum, v) + Math.log1p(Math.exp(-Math.abs(sum - v))) }
            for (y in all) { add(scorer.ctcLogProb(lp, y)); for (e in ends) add(scorer.ctcLogProb(lp, y + e)) }
            assertEquals(text, sum, scorer.graphLogProb(lp, text)!!, 1e-6)
        }
    }

    @Test fun aPhraseIsScoredWholeAndItsSpacesAreWordStarts() {
        val lp = logprobs()
        assertTrue(scorer.wordLogProb(lp, "a tree") != null)
        assertTrue(scorer.wordLogProb(lp, "tree")!! > scorer.wordLogProb(lp, "a tree")!!) // the clip says "tree" only
    }

    @Test fun ctcOfAnImpossibleSequenceIsVeryUnlikely() {
        val lp = logprobs()
        val longY = IntArray(lp.size + 5) { 100 + it }
        assertTrue(scorer.ctcLogProb(lp, longY) < -1e3 || scorer.ctcLogProb(lp, longY) == Double.NEGATIVE_INFINITY)
    }

    private val tokens by lazy { ParakeetScorer.parseTokens(javaClass.classLoader!!.getResource("parakeet-tokens.txt")!!.readText().lines()) }
    private fun tokenOf(i: Int) = tokens[i]

    /** Minimal JSON reader for the golden file (objects, arrays, numbers, strings). */
    private class Json(private val s: String) {
        private var i = 0
        fun value(): Any? { ws(); return when (s[i]) {
            '{' -> obj(); '[' -> arr(); '"' -> str()
            't' -> { i += 4; true }; 'f' -> { i += 5; false }; 'n' -> { i += 4; null }
            else -> numv() } }
        private fun ws() { while (i < s.length && s[i].isWhitespace()) i++ }
        private fun obj(): Map<String, Any?> { val m = LinkedHashMap<String, Any?>(); i++; ws()
            if (s[i] == '}') { i++; return m }
            while (true) { ws(); val k = str(); ws(); i++; m[k] = value(); ws(); if (s[i++] == '}') return m } }
        private fun arr(): List<Any?> { val l = ArrayList<Any?>(); i++; ws()
            if (s[i] == ']') { i++; return l }
            while (true) { l.add(value()); ws(); if (s[i++] == ']') return l } }
        private fun str(): String { val b = StringBuilder(); i++
            while (s[i] != '"') { if (s[i] == '\\') { i++; when (s[i]) { 'u' -> { b.append(s.substring(i + 1, i + 5).toInt(16).toChar()); i += 4 }; 'n' -> b.append('\n'); else -> b.append(s[i]) } } else b.append(s[i]); i++ }
            i++; return b.toString() }
        private fun numv(): Double { val st = i; while (i < s.length && (s[i].isDigit() || s[i] in "+-.eE")) i++; return s.substring(st, i).toDouble() }
    }

    @Test fun scoresCarryTheLogLikelihoodNextToTheShare() {
        val lp = logprobs()
        val words = listOf("three", "tree", "free")
        val sc = scorer.scores(lp, words)
        assertEquals(words, sc.map { it.w })
        for ((s, c) in sc.zip(scorer.choice(lp, words))) assertEquals(c.second, s.p, 0.0)
        for (s in sc) assertEquals(scorer.wordLogProb(lp, s.w)!!, s.ll!!, 0.006)
        // the shares follow from the log-likelihoods: p(a) / p(b) = exp(ll(a) - ll(b))
        val (a, b) = sc[0] to sc[1]
        assertEquals(Math.log(a.p / b.p), a.ll!! - b.ll!!, 0.02)
    }
}
