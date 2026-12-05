package app.sada.poc;

import static org.junit.Assert.*;
import org.junit.Test;

public class CaptureLogicTest {
    @Test public void cleansPunctuationAndKeepsSpelling() {
        assertEquals("Helpful", CaptureLogic.cleanWord("“Helpful,”"));
        assertEquals("don't", CaptureLogic.cleanWord("don’t."));
        assertEquals("well-known", CaptureLogic.cleanWord("well-known!"));
        assertEquals("I", CaptureLogic.cleanWord("I"));
    }
    @Test public void rejectsNonWords() {
        assertEquals("", CaptureLogic.cleanWord("12345"));
        assertEquals("", CaptureLogic.cleanWord("a1b"));
        assertEquals("", CaptureLogic.cleanWord("@@@"));
        assertEquals("", CaptureLogic.cleanWord("مرحبا"));
        assertEquals("", CaptureLogic.cleanWord(null));
        assertEquals("", CaptureLogic.cleanWord(new String(new char[41]).replace('\0', 'a')));
    }
    @Test public void detectsBlockedBlackFrames() {
        int[] black = new int[1024]; java.util.Arrays.fill(black, 0xFF000000);
        assertTrue(CaptureLogic.mostlyBlack(black));
        int[] video = new int[1024]; java.util.Arrays.fill(video, 0xFF203040);
        assertFalse(CaptureLogic.mostlyBlack(video));
        int[] dark = new int[1000]; java.util.Arrays.fill(dark, 0xFF000000); for (int i = 0; i < 100; i++) dark[i] = 0xFFFFFFFF;
        assertFalse(CaptureLogic.mostlyBlack(dark)); // a dark video with white subtitles is not "blocked"
        assertTrue(CaptureLogic.mostlyBlack(new int[0]));
    }
    @Test public void sentenceContextFromSubtitleBlock() {
        String block = "I was so tired. That was really helpful, thank you. See you soon";
        assertEquals("That was really helpful, thank you.", CaptureLogic.sentenceFor("helpful, thank you.", block, "helpful"));
        assertEquals("Only this line", CaptureLogic.sentenceFor("Only this line", "other text", "line"));
        assertEquals("shown", CaptureLogic.sentenceFor("shown", null, "zzz"));
        String longText = new String(new char[400]).replace('\0', 'x') + " word";
        assertTrue(CaptureLogic.sentenceFor(longText, longText, "word").length() <= 200);
    }
    @Test public void lowConfidenceAndLookupForm() {
        assertTrue(CaptureLogic.uncertain(0.3f));
        assertFalse(CaptureLogic.uncertain(0.9f));
        assertEquals("helpful", CaptureLogic.lookupForm("Helpful,"));
        assertEquals("dog", CaptureLogic.lookupForm("dog's"));
    }

    @Test public void joinsSelectedWordsAcrossLines() {
        assertEquals("I think I'll give the meeting a miss.", CaptureLogic.joinSelection(java.util.Arrays.asList("I", "think", "I\u2019ll", "give", "the", "meeting", "a", "miss.")));
        assertEquals("Hello, world!", CaptureLogic.joinSelection(java.util.Arrays.asList("Hello", ",", "world", "!")));
        String longT = new String(new char[200]).replace("\0", "ab ");
        assertTrue(CaptureLogic.joinSelection(java.util.Arrays.asList(longT)).length() <= 300);
        assertEquals("", CaptureLogic.joinSelection(new java.util.ArrayList<String>()));
    }
    @Test public void phraseVersusWord() {
        assertEquals(1, CaptureLogic.wordCount("helpful,"));
        assertEquals(3, CaptureLogic.wordCount("give it up"));
        assertEquals("give it up", CaptureLogic.cleanPhrase("  give   it up "));
        assertEquals("", CaptureLogic.cleanPhrase("helpful"));
        assertEquals("", CaptureLogic.cleanPhrase("123 456"));
        assertEquals("", CaptureLogic.cleanPhrase(new String(new char[400]).replace("\0", "a ")));
    }
    @Test public void keyWordsSkipFillerWords() {
        assertEquals(java.util.Arrays.asList("think", "give", "meeting", "miss"), CaptureLogic.keyWords("I think I'll give the meeting a miss.", 8));
        assertEquals(2, CaptureLogic.keyWords("reliable reliable Reliable friend", 8).size());
        assertEquals(1, CaptureLogic.keyWords("one two three four", 1).size());
    }
    @Test public void longPressSelectsTheSentenceInItsOwnBlock() {
        String[] t = { "I", "was", "tired.", "That", "was", "really", "helpful,", "thank", "you.", "See", "you" };
        int[] b = { 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1 };
        assertArrayEquals(new int[] { 3, 8 }, CaptureLogic.sentenceBounds(t, b, 6));
        assertArrayEquals(new int[] { 0, 2 }, CaptureLogic.sentenceBounds(t, b, 1));
        assertArrayEquals(new int[] { 9, 10 }, CaptureLogic.sentenceBounds(t, b, 10)); // never crosses into another block
        assertTrue(CaptureLogic.endsSentence("miss.\u201D"));
        assertFalse(CaptureLogic.endsSentence("miss,"));
    }
}
