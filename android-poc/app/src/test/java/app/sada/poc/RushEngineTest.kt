package app.sada.poc

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class RushEngineTest {
    private val groups = listOf(listOf("pull", "bull"), listOf("van", "fan"), listOf("three", "tree", "free"))

    @Test fun nothingToScoreWhenTheTargetWasHeard() {
        assertNull(RushEngine.pickGroup("Pull.", groups))
        assertNull(RushEngine.pickGroup("", groups))
        assertNull(RushEngine.pickGroup("banana", groups)) // nothing close: no referee
    }

    @Test fun picksTheGroupOfTheHeardTwin() {
        assertEquals(listOf("pull", "bull"), RushEngine.pickGroup("Bull.", groups))
        assertEquals(listOf("van", "fan"), RushEngine.pickGroup("fan", groups))
        assertEquals(listOf("three", "tree", "free"), RushEngine.pickGroup("Tree!", groups))
    }

    @Test fun picksTheClosestGroupForNearMisses() {
        assertEquals(listOf("pull", "bull"), RushEngine.pickGroup("bowl", groups)) // one letter from bull
        assertEquals(listOf("van", "fan"), RushEngine.pickGroup("the fun", groups))
    }

    @Test fun normalisesLikeThePage() {
        assertEquals("i'm proud of you", RushEngine.norm("  I'm proud, of YOU!! "))
        assertEquals(3, RushEngine.editDistance("kitten", "sitting"))
    }
}
