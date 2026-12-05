package app.sada.poc;

/** Pure helpers for Smart Capture (no Android classes, so they are unit-tested on the JVM). */
public final class CaptureLogic {
    private CaptureLogic() {}

    /** Confidence below this: the word is shown as "check this" and the user can correct it. */
    public static final float LOW_CONFIDENCE = 0.6f;

    /**
     * Turns what the OCR read ("“Helpful,”", "don’t.", "well-known!") into a single English word, keeping the spelling.
     * Returns "" when it is not a usable word (numbers, symbols, other scripts, too long).
     */
    public static String cleanWord(String raw) {
        if (raw == null) return "";
        String s = raw.replace('’', '\'').replace('‘', '\'').trim();
        int a = 0, b = s.length();
        while (a < b && !Character.isLetter(s.charAt(a))) a++;
        while (b > a && !Character.isLetter(s.charAt(b - 1))) b--;
        s = s.substring(a, b);
        if (s.isEmpty() || s.length() > 40) return "";
        boolean ascii = false;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            boolean letter = (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z');
            if (letter) ascii = true;
            else if (c != '\'' && c != '-') return "";
        }
        return ascii ? s : "";
    }

    /** True when the frame is (almost) all black: apps that block screen capture (FLAG_SECURE) give a black picture. */
    public static boolean mostlyBlack(int[] argb) {
        if (argb == null || argb.length == 0) return true;
        int dark = 0;
        for (int p : argb) {
            int r = (p >> 16) & 0xff, g = (p >> 8) & 0xff, b = p & 0xff;
            if (r + g + b < 24) dark++;
        }
        return dark >= argb.length * 0.985;
    }

    /** The sentence around the word: from the recognised block if it contains the word, otherwise the line. */
    public static String sentenceFor(String line, String block, String word) {
        String w = word == null ? "" : word.toLowerCase();
        String text = (block != null && block.toLowerCase().contains(w)) ? block : line;
        if (text == null) return "";
        text = text.replaceAll("\\s+", " ").trim();
        String best = null;
        for (String part : text.split("(?<=[.!?])\\s+")) {
            if (part.toLowerCase().contains(w)) { best = part; break; }
        }
        if (best == null) best = (line == null ? text : line.replaceAll("\\s+", " ").trim());
        return best.length() > 200 ? best.substring(0, 199).trim() + "…" : best;
    }

    public static boolean uncertain(float confidence) { return confidence < LOW_CONFIDENCE; }

    /** What to look up: "Helpful" -> "helpful", "dog's" -> "dog". */
    public static String lookupForm(String word) {
        String s = cleanWord(word).toLowerCase();
        if (s.endsWith("'s")) s = s.substring(0, s.length() - 2);
        return s;
    }

    private static final java.util.Set<String> STOP = new java.util.HashSet<>(java.util.Arrays.asList(
        "a", "an", "the", "i", "me", "my", "we", "you", "your", "he", "she", "it", "they", "them", "his", "her", "its", "our", "their",
        "is", "am", "are", "was", "were", "be", "been", "being", "do", "does", "did", "have", "has", "had", "will", "would", "can", "could",
        "shall", "should", "may", "might", "must", "to", "of", "in", "on", "at", "for", "with", "by", "from", "up", "as", "and", "or", "but",
        "so", "if", "that", "this", "these", "those", "there", "here", "not", "no", "yes", "then", "than", "too", "very", "just", "ll", "ve",
        "re", "d", "s", "t", "m", "what", "who", "when", "where", "how", "why", "all", "some", "any"));

    public static final int MAX_PHRASE_CHARS = 300;

    /** Joins the recognised pieces in reading order into one clean text ("hello ,world" -> "hello, world"). */
    public static String joinSelection(java.util.List<String> parts) {
        StringBuilder b = new StringBuilder();
        for (String p : parts) { if (p == null) continue; String t = p.trim(); if (!t.isEmpty()) { if (b.length() > 0) b.append(' '); b.append(t); } }
        String s = b.toString().replace('\u2019', '\'').replace('\u2018', '\'').replaceAll("\\s+", " ").replaceAll("\\s+([,.;:!?])", "$1").trim();
        if (s.length() > MAX_PHRASE_CHARS) {
            s = s.substring(0, MAX_PHRASE_CHARS);
            int sp = s.lastIndexOf(' ');
            if (sp > 40) s = s.substring(0, sp);
        }
        return s;
    }

    /** Number of word-like tokens (letters) in a text. */
    public static int wordCount(String text) {
        if (text == null) return 0;
        int n = 0;
        for (String t : text.trim().split("\\s+")) if (!cleanWord(t).isEmpty()) n++;
        return n;
    }

    /** A phrase or sentence the user typed or selected: at least two words, Latin letters, not too long. Returns "" if not usable. */
    public static String cleanPhrase(String raw) {
        if (raw == null) return "";
        String s = raw.replace('\u2019', '\'').replace('\u2018', '\'').replaceAll("\\s+", " ").trim();
        if (s.length() > MAX_PHRASE_CHARS || wordCount(s) < 2) return "";
        return s;
    }

    /** The most useful words of a sentence to look up on their own (no "the", "of"...), unique, in order. */
    public static java.util.List<String> keyWords(String text, int max) {
        java.util.List<String> out = new java.util.ArrayList<>();
        if (text == null) return out;
        for (String t : text.split("\\s+")) {
            String w = cleanWord(t);
            String low = w.toLowerCase();
            int ap = low.indexOf('\'');
            if (ap > 0 && STOP.contains(low.substring(0, ap))) continue; // I'll, we've, they're...
            if (ap > 0 && ap == low.length() - 2 && low.endsWith("s")) w = w.substring(0, ap); // dog's -> dog
            if (w.length() < 3 || STOP.contains(w.toLowerCase())) continue;
            boolean dup = false;
            for (String o : out) if (o.equalsIgnoreCase(w)) dup = true;
            if (!dup) out.add(w);
            if (out.size() >= max) break;
        }
        return out;
    }

    public static boolean endsSentence(String token) {
        if (token == null) return false;
        String t = token.trim().replaceAll("[\"'\u201D\u2019)\\]]+$", "");
        return t.endsWith(".") || t.endsWith("!") || t.endsWith("?") || t.endsWith("\u2026");
    }

    /**
     * Long-press on a word selects its whole sentence: expands left and right inside the same text block until a sentence end.
     * tokens are the recognised words in reading order, blocks[i] the text block of token i. Returns {first, last}.
     */
    public static int[] sentenceBounds(String[] tokens, int[] blocks, int idx) {
        int a = idx, b = idx;
        while (a > 0 && blocks[a - 1] == blocks[idx] && !endsSentence(tokens[a - 1])) a--;
        while (b + 1 < tokens.length && blocks[b + 1] == blocks[idx] && !endsSentence(tokens[b])) b++;
        return new int[] { a, b };
    }
}
