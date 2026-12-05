package app.sada.poc

import org.json.JSONArray
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/** Free public dictionary (no key). Only the single word is sent, never the screenshot or the sentence. */
object Dictionary {
    data class Entry(val ipa: String, val pos: String, val definition: String, val example: String)

    fun fetch(word: String): Entry? {
        if (word.isBlank()) return null
        var c: HttpURLConnection? = null
        return try {
            c = URL("https://api.dictionaryapi.dev/api/v2/entries/en/" + URLEncoder.encode(word, "UTF-8")).openConnection() as HttpURLConnection
            c.connectTimeout = 5000; c.readTimeout = 6000
            if (c.responseCode != 200) return null
            parse(c.inputStream.bufferedReader().use { it.readText() })
        } catch (_: Throwable) { null } finally { c?.disconnect() }
    }

    fun parse(json: String): Entry? {
        return try {
            val e = JSONArray(json).getJSONObject(0)
            var ipa = e.optString("phonetic", "")
            val ph = e.optJSONArray("phonetics")
            if (ph != null) for (i in 0 until ph.length()) { val t = ph.getJSONObject(i).optString("text", ""); if (t.isNotBlank() && ipa.isBlank()) ipa = t }
            val m = e.getJSONArray("meanings").getJSONObject(0)
            val d = m.getJSONArray("definitions")
            var def = ""; var ex = ""
            for (i in 0 until d.length()) {
                val o = d.getJSONObject(i)
                if (def.isEmpty()) def = o.optString("definition", "")
                if (ex.isEmpty()) ex = o.optString("example", "")
            }
            if (def.isBlank()) null else Entry(ipa, m.optString("partOfSpeech", ""), def, ex)
        } catch (_: Throwable) { null }
    }
}
