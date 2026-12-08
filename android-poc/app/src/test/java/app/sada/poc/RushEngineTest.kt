package app.sada.poc

import org.junit.Assert.assertEquals
import org.junit.Test

class RushEngineTest {
    private val groups = listOf(listOf("pull", "bull"), listOf("van", "fan"), listOf("three", "tree", "free"))

    @Test fun theWrittenWordCompetesInEveryGroup() {
        assertEquals(listOf(listOf("pull", "bull", "den"), listOf("van", "fan", "den"), listOf("three", "tree", "free", "den")),
            RushEngine.scoringGroups("Den.", groups))
    }

    @Test fun aWordAlreadyInTheGroupIsNotAddedTwice() {
        assertEquals(listOf("three", "tree", "free"), RushEngine.scoringGroups("Three.", groups)[2])
        assertEquals(listOf("pull", "bull"), RushEngine.scoringGroups("Bull!", groups)[0])
    }

    @Test fun phrasesEmptyTextAndSingleWordGroups() {
        assertEquals(groups, RushEngine.scoringGroups("I'm proud of you", groups)) // several words: nothing added
        assertEquals(groups, RushEngine.scoringGroups("", groups))
        assertEquals(listOf(listOf("egg", "ag")), RushEngine.scoringGroups("Ag", listOf(listOf("egg"))))
        assertEquals(emptyList<List<String>>(), RushEngine.scoringGroups("egg", listOf(listOf("egg"))))
    }

    @Test fun normalisesLikeThePage() {
        assertEquals("i'm proud of you", RushEngine.norm("  I'm proud, of YOU!! "))
        assertEquals(3, RushEngine.editDistance("kitten", "sitting"))
    }
}
