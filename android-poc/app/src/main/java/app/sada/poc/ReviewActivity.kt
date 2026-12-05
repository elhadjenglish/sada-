package app.sada.poc

import android.animation.ObjectAnimator
import android.app.Activity
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.text.Editable
import android.text.InputType
import android.text.Spannable
import android.text.SpannableString
import android.text.TextWatcher
import android.text.style.BackgroundColorSpan
import android.text.style.StyleSpan
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.HorizontalScrollView
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import com.google.mlkit.common.model.DownloadConditions
import com.google.mlkit.nl.translate.TranslateLanguage
import com.google.mlkit.nl.translate.Translation
import com.google.mlkit.nl.translate.Translator
import com.google.mlkit.nl.translate.TranslatorOptions
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import org.json.JSONObject
import java.util.Locale

/**
 * Sada Capture: the captured screen as a still picture with the readable words outlined. Tap a word and a Sada-styled
 * sheet slides up with its meaning (Arabic and English), pronunciation, example and the sentence it was in.
 * Lookups run by themselves when a word is picked or corrected. The picture is never saved or uploaded.
 */
class ReviewActivity : Activity() {
    data class Hit(val rect: Rect, val text: String, val conf: Float, val line: String, val block: String, val idx: Int, val blk: Int)

    private enum class Tone { INFO, WARN, ERROR }

    // Sada's palette (same values as the web app)
    private val PAPER = 0xFFF6F4FA.toInt(); private val INK = 0xFF241B3A.toInt(); private val MUTE = 0xFF6B6383.toInt()
    private val LINE = 0xFFE4DFEF.toInt(); private val PLUM = 0xFF5A3FC0.toInt(); private val PLUM_SOFT = 0xFFECE7FB.toInt()
    private val SUN = 0xFFFFD166.toInt(); private val SUN_SOFT = 0xFFFFF3D1.toInt(); private val SUN_INK = 0xFF7A5200.toInt()
    private val MINT = 0xFF12866D.toInt(); private val MINT_SOFT = 0xFFDDF4EC.toInt()
    private val ROSE = 0xFFC4314F.toInt(); private val ROSE_SOFT = 0xFFFCE5EA.toInt()

    private var bitmap: Bitmap? = null
    private val hits = ArrayList<Hit>()
    private val ui = Handler(Looper.getMainLooper())
    private lateinit var picker: PickerView
    private lateinit var sheet: LinearLayout
    private lateinit var hintText: TextView
    private lateinit var banner: TextView
    private lateinit var wordBox: EditText
    private lateinit var listenBtn: TextView
    private lateinit var posChip: TextView
    private lateinit var ipaView: TextView
    private lateinit var metaRow: LinearLayout
    private lateinit var arCard: LinearLayout
    private lateinit var arView: TextView
    private lateinit var enSection: LinearLayout
    private lateinit var enView: TextView
    private lateinit var exSection: LinearLayout
    private lateinit var exView: TextView
    private lateinit var ctxSection: LinearLayout
    private lateinit var ctxView: TextView
    private lateinit var saveBtn: TextView
    private lateinit var chipsSection: LinearLayout
    private lateinit var chipsRow: LinearLayout
    private lateinit var selBar: LinearLayout
    private lateinit var selPreview: TextView
    private var kind = "word"          // "word" or "phrase": decided by what is in the box
    private var phraseText = ""        // the original selection, kept as context when one of its words is picked
    private var pendingSel = ""
    private var translator: Translator? = null
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var token = 0
    private var sentence = ""
    private var ar = ""; private var en = ""; private var ipa = ""; private var pos = ""; private var ex = ""
    private var lastLooked = ""
    private var saved = false
    private var settingText = false
    private var lookupRun: Runnable? = null
    private var sheetH = 0

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()
    private fun shape(color: Int, r: Int, stroke: Int = 0, strokeColor: Int = 0) = GradientDrawable().apply {
        setColor(color); cornerRadius = dp(r).toFloat(); if (stroke > 0) setStroke(dp(stroke), strokeColor)
    }
    private fun text(t: String, size: Float, color: Int, bold: Boolean = false) = TextView(this).apply {
        text = t; textSize = size; setTextColor(color); if (bold) typeface = Typeface.DEFAULT_BOLD
    }
    private fun label(t: String) = text(t.uppercase(), 11f, MUTE, true).apply { letterSpacing = 0.08f; setPadding(0, 0, 0, dp(4)) }
    private fun section(vararg v: View) = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL; visibility = View.GONE
        layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(14) }
        v.forEach { addView(it) }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        bitmap = CaptureHolder.take()
        val err = CaptureHolder.error
        tts = TextToSpeech(this) { st -> if (st == TextToSpeech.SUCCESS) { tts?.language = Locale.US; ttsReady = true } }
        sheetH = (resources.displayMetrics.heightPixels * 0.56f).toInt()

        val root = FrameLayout(this).apply { setBackgroundColor(INK) }
        picker = PickerView(this).also { root.addView(it, ViewGroup.LayoutParams(-1, -1)) }
        picker.onPick = { h -> choose(h) }
        picker.panelHeight = sheetH

        // floating top chip + close
        hintText = text("Reading the text…", 14f, Color.WHITE, true)
        val dot = View(this).apply { background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(SUN) } }
        val chip = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
            background = shape(0xE6241B3A.toInt(), 24); setPadding(dp(16), dp(10), dp(18), dp(10))
            addView(dot, LinearLayout.LayoutParams(dp(8), dp(8)).apply { rightMargin = dp(10) })
            addView(hintText)
        }
        val close = text("✕", 18f, Color.WHITE, true).apply {
            gravity = Gravity.CENTER; background = shape(0xE6241B3A.toInt(), 22)
            contentDescription = "Close"; setOnClickListener { finish() }
        }
        val top = FrameLayout(this)
        top.addView(chip, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER_VERTICAL or Gravity.START))
        top.addView(close, FrameLayout.LayoutParams(dp(44), dp(44), Gravity.CENTER_VERTICAL or Gravity.END))
        root.addView(top, FrameLayout.LayoutParams(-1, -2, Gravity.TOP).apply { setMargins(dp(16), dp(40), dp(16), 0) })

        // ---- the sheet ----
        banner = text("", 14f, INK).apply { visibility = View.GONE; setPadding(dp(14), dp(10), dp(14), dp(10)) }

        wordBox = EditText(this).apply {
            textSize = 26f; typeface = Typeface.DEFAULT_BOLD; setTextColor(INK); setHintTextColor(0xFFB3AAC9.toInt()); hint = "Type a word or sentence"
            setSingleLine(false); maxLines = 4; imeOptions = EditorInfo.IME_ACTION_DONE
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            background = shape(PAPER, 14, 1, LINE); setPadding(dp(14), dp(8), dp(14), dp(8))
            setOnEditorActionListener { _, a, _ -> if (a == EditorInfo.IME_ACTION_DONE) { lookupNow(); true } else false }
            addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, st: Int, c: Int, a: Int) {}
                override fun onTextChanged(s: CharSequence?, st: Int, b: Int, c: Int) {}
                override fun afterTextChanged(s: Editable?) { if (!settingText) scheduleLookup() }
            })
        }
        listenBtn = text("🔊  Listen", 15f, PLUM, true).apply {
            gravity = Gravity.CENTER; background = shape(PLUM_SOFT, 26); setPadding(dp(16), 0, dp(18), 0)
            contentDescription = "Hear how this word is pronounced"; setOnClickListener { speak() }
        }
        val wordRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        wordRow.addView(wordBox, LinearLayout.LayoutParams(0, -2, 1f).apply { }); wordBox.minimumHeight = dp(56)
        wordRow.addView(listenBtn, LinearLayout.LayoutParams(-2, dp(52)).apply { leftMargin = dp(10) })

        posChip = text("", 12f, PLUM, true).apply { background = shape(PLUM_SOFT, 12); setPadding(dp(10), dp(3), dp(10), dp(3)); visibility = View.GONE }
        ipaView = text("", 15f, MUTE)
        metaRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL; visibility = View.GONE
            addView(ipaView); addView(posChip, LinearLayout.LayoutParams(-2, -2).apply { leftMargin = dp(10) })
        }

        arView = text("", 24f, PLUM, true).apply { gravity = Gravity.END; textDirection = View.TEXT_DIRECTION_RTL }
        arCard = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; background = shape(PLUM_SOFT, 18); setPadding(dp(16), dp(12), dp(16), dp(14)); visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(14) }
            addView(label("Arabic")); addView(arView, LinearLayout.LayoutParams(-1, -2))
        }
        enView = text("", 17f, INK)
        enSection = section(label("Meaning"), enView)
        exView = text("", 15f, MUTE).apply { typeface = Typeface.create(Typeface.DEFAULT, Typeface.ITALIC) }
        exSection = section(label("Example"), exView)
        ctxView = text("", 15f, INK)
        ctxSection = section(label("From your screen"), ctxView).apply {
            background = shape(PAPER, 16, 1, LINE); setPadding(dp(14), dp(12), dp(14), dp(12))
        }

        chipsRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        chipsSection = section(label("Tap a word to look it up"), HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false; addView(chipsRow) })

        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(20), dp(4), dp(20), dp(16)) }
        col.addView(banner, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(12) })
        col.addView(wordRow)
        col.addView(metaRow, LinearLayout.LayoutParams(-2, -2).apply { topMargin = dp(10); leftMargin = dp(4) })
        col.addView(arCard); col.addView(enSection); col.addView(exSection); col.addView(ctxSection); col.addView(chipsSection)
        val scroll = ScrollView(this).apply { isVerticalScrollBarEnabled = false; addView(col) }

        saveBtn = text("Save to Sada", 18f, Color.WHITE, true).apply {
            gravity = Gravity.CENTER; background = shape(PLUM, 28); setOnClickListener { save() }
        }
        val handle = View(this).apply { background = shape(LINE, 2) }
        sheet = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; visibility = View.GONE; elevation = dp(16).toFloat()
            background = GradientDrawable().apply { setColor(Color.WHITE); val r = dp(28).toFloat(); cornerRadii = floatArrayOf(r, r, r, r, 0f, 0f, 0f, 0f) }
            addView(handle, LinearLayout.LayoutParams(dp(40), dp(4)).apply { gravity = Gravity.CENTER_HORIZONTAL; topMargin = dp(10); bottomMargin = dp(12) })
            addView(scroll, LinearLayout.LayoutParams(-1, 0, 1f))
            addView(saveBtn, LinearLayout.LayoutParams(-1, dp(56)).apply { setMargins(dp(20), dp(4), dp(20), dp(20)) })
        }
        root.addView(sheet, FrameLayout.LayoutParams(-1, sheetH, Gravity.BOTTOM))

        // confirmation bar for a dragged / long-pressed selection
        selPreview = text("", 16f, INK).apply { maxLines = 3; ellipsize = android.text.TextUtils.TruncateAt.END }
        val use = text("Use selection", 16f, Color.WHITE, true).apply {
            gravity = Gravity.CENTER; background = shape(PLUM, 26); setPadding(dp(22), 0, dp(22), 0); setOnClickListener { useSelection() }
        }
        val clear = text("Clear", 15f, MUTE, true).apply { gravity = Gravity.CENTER; setPadding(dp(14), 0, dp(14), 0); setOnClickListener { clearSelection() } }
        val btns = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL or Gravity.END }
        btns.addView(clear, LinearLayout.LayoutParams(-2, dp(48))); btns.addView(use, LinearLayout.LayoutParams(-2, dp(48)))
        selBar = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; visibility = View.GONE; elevation = dp(16).toFloat()
            background = shape(Color.WHITE, 24); setPadding(dp(18), dp(14), dp(14), dp(12))
            addView(label("Your selection")); addView(selPreview, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(8) }); addView(btns)
        }
        root.addView(selBar, FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM).apply { setMargins(dp(14), 0, dp(14), dp(18)) })
        picker.onRange = { a, b -> onRange(a, b) }
        picker.onLong = { i -> onLongPress(i) }
        setContentView(root)

        val bmp = bitmap
        when {
            bmp == null -> manual(if (err.isNotBlank()) err else "Could not read the screen. You can still type the word.", Tone.ERROR)
            blocked(bmp) -> manual("This app doesn’t allow screen capture, so the picture is black. Type the word you saw instead.", Tone.WARN)
            else -> { picker.bitmap = bmp; recognize(bmp) }
        }
    }

    private fun showSheet() {
        if (sheet.visibility == View.VISIBLE) return
        sheet.visibility = View.VISIBLE
        sheet.translationY = sheetH.toFloat()
        ObjectAnimator.ofFloat(sheet, "translationY", 0f).setDuration(260).start()
    }

    private fun setBanner(msg: String?, tone: Tone = Tone.INFO) {
        if (msg.isNullOrEmpty()) { banner.visibility = View.GONE; return }
        val (bg, fg) = when (tone) { Tone.INFO -> PLUM_SOFT to PLUM; Tone.WARN -> SUN_SOFT to SUN_INK; Tone.ERROR -> ROSE_SOFT to ROSE }
        banner.background = shape(bg, 14); banner.setTextColor(fg); banner.text = msg; banner.visibility = View.VISIBLE
    }

    private fun blocked(b: Bitmap): Boolean {
        val px = IntArray(32 * 32)
        for (y in 0 until 32) for (x in 0 until 32) px[y * 32 + x] = b.getPixel((x * (b.width - 1)) / 31, (y * (b.height - 1)) / 31)
        return CaptureLogic.mostlyBlack(px)
    }

    private fun recognize(bmp: Bitmap) {
        hintText.text = "Reading the text…"
        TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS).process(InputImage.fromBitmap(bmp, 0))
            .addOnSuccessListener { t ->
                var bi = 0
                for (b in t.textBlocks) {
                    val blockText = b.lines.joinToString(" ") { it.text }
                    for (l in b.lines) for (e in l.elements) {
                        val r = e.boundingBox ?: continue
                        if (e.text.none { it.isLetter() }) continue   // keep words with their punctuation; drop pure symbols
                        hits.add(Hit(r, e.text, e.confidence, l.text, blockText, hits.size, bi))
                    }
                    bi++
                }
                picker.hits = hits; picker.invalidate()
                if (hits.isEmpty()) manual("No English text found on this screen. Type the word you saw.", Tone.WARN)
                else hintText.text = "Tap a word · drag or hold for a sentence"
            }
            .addOnFailureListener { manual("Could not read the text. Type the word you saw.", Tone.ERROR) }
    }

    private fun resetResult() {
        ar = ""; en = ""; ipa = ""; pos = ""; ex = ""
        metaRow.visibility = View.GONE; arCard.visibility = View.GONE; enSection.visibility = View.GONE; exSection.visibility = View.GONE
        chipsSection.visibility = View.GONE
    }

    private fun manual(msg: String, tone: Tone) {
        hintText.text = "Type the word"
        resetResult(); sentence = ""; ctxSection.visibility = View.GONE
        setBanner(msg, tone)
        saveBtn.isEnabled = false; saveBtn.alpha = 0.45f
        showSheet()
        wordBox.requestFocus()
    }

    private fun choose(h: Hit) {
        selBar.visibility = View.GONE; picker.clearRange()
        phraseText = ""
        val w = CaptureLogic.cleanWord(h.text)
        if (w.isEmpty()) return
        sentence = CaptureLogic.sentenceFor(h.line, h.block, w)
        settingText = true; wordBox.setText(w); wordBox.setSelection(w.length); settingText = false
        hintText.text = "Tap another word to change"
        setBanner(if (CaptureLogic.uncertain(h.conf)) "I’m not sure I read this correctly. Check the spelling above." else null, Tone.WARN)
        showSheet()
        picker.selected = h
        picker.invalidate()
        showContext(w)
        lookup(w)
    }

    private fun showContext(w: String) {
        if (sentence.isEmpty()) { ctxSection.visibility = View.GONE; return }
        val sp = SpannableString("“$sentence”")
        val i = sp.toString().lowercase().indexOf(w.lowercase())
        if (i >= 0) {
            sp.setSpan(BackgroundColorSpan(0x99FFD166.toInt()), i, i + w.length, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE)
            sp.setSpan(StyleSpan(Typeface.BOLD), i, i + w.length, Spannable.SPAN_EXCLUSIVE_EXCLUSIVE)
        }
        ctxView.text = sp; ctxSection.visibility = View.VISIBLE
    }

    // Typing or correcting the word looks it up by itself after a short pause: no button needed.
    private fun scheduleLookup() {
        lookupRun?.let { ui.removeCallbacks(it) }
        val r = Runnable { lookupNow() }
        lookupRun = r
        ui.postDelayed(r, 700)
    }

    private fun lookupNow() {
        lookupRun?.let { ui.removeCallbacks(it) }
        val raw = wordBox.text.toString()
        val w = CaptureLogic.cleanWord(raw)
        if (w.isNotEmpty()) {
            if (w == lastLooked && !saved && kind == "word") return
            if (sentence.isNotEmpty()) showContext(w)
            setBanner(null)
            lookup(w)
            return
        }
        val p = CaptureLogic.cleanPhrase(raw)
        if (p.isNotEmpty()) {
            if (p == lastLooked && !saved && kind == "phrase") return
            setBanner(null)
            lookupPhrase(p)
            return
        }
        if (raw.isNotBlank()) setBanner("Use English words, letters only (up to 300 characters).", Tone.WARN)
        saveBtn.isEnabled = false; saveBtn.alpha = 0.45f
    }

    // ---- sentence / phrase selection ----
    private fun onRange(a: Int, b: Int) {
        if (hits.isEmpty()) return
        pendingSel = CaptureLogic.joinSelection((a..b).map { hits[it].text })
        if (pendingSel.isEmpty()) { clearSelection(); return }
        sheet.visibility = View.GONE
        selPreview.text = "“$pendingSel”"
        selBar.visibility = View.VISIBLE
        hintText.text = "Review your selection"
    }

    private fun onLongPress(i: Int) {
        val b = CaptureLogic.sentenceBounds(Array(hits.size) { hits[it].text }, IntArray(hits.size) { hits[it].blk }, i)
        picker.setRange(b[0], b[1])
        onRange(b[0], b[1])
    }

    private fun clearSelection() {
        selBar.visibility = View.GONE; picker.clearRange(); pendingSel = ""
        hintText.text = "Tap a word · drag or hold for a sentence"
    }

    private fun useSelection() {
        val text = pendingSel
        if (text.isEmpty()) return
        val lo = picker.selStart; val hi = picker.selEnd
        val weak = lo >= 0 && hi >= lo && (lo..hi).any { CaptureLogic.uncertain(hits[it].conf) }
        selBar.visibility = View.GONE
        phraseText = ""; sentence = ""; ctxSection.visibility = View.GONE
        settingText = true; wordBox.setText(text); wordBox.setSelection(text.length); settingText = false
        hintText.text = "Edit the text if the picture was misread"
        showSheet()
        lookupNow()
        if (weak) setBanner("Some words may be misread. Check the text above.", Tone.WARN)
    }

    private fun lookupPhrase(p: String) {
        val t = ++token
        kind = "phrase"; lastLooked = p; saved = false; phraseText = p; sentence = ""
        resetResult(); ctxSection.visibility = View.GONE
        wordBox.textSize = 19f
        saveBtn.isEnabled = true; saveBtn.alpha = 1f; saveBtn.text = "Save to Sada"; saveBtn.background = shape(PLUM, 28)
        val n = CaptureLogic.wordCount(p)
        metaRow.visibility = View.VISIBLE
        ipaView.text = "$n words"; ipaView.visibility = View.VISIBLE
        posChip.text = if (CaptureLogic.endsSentence(p) || n > 6) "sentence" else "phrase"; posChip.visibility = View.VISIBLE
        arView.textSize = 21f; arView.setTextColor(PLUM)
        arCard.visibility = View.VISIBLE; arView.text = "Translating…"; arView.alpha = 1f; val a1 = pulse(arView)
        val tr = translator ?: Translation.getClient(
            TranslatorOptions.Builder().setSourceLanguage(TranslateLanguage.ENGLISH).setTargetLanguage(TranslateLanguage.ARABIC).build()
        ).also { translator = it }
        tr.downloadModelIfNeeded(DownloadConditions.Builder().build())
            .addOnSuccessListener {
                tr.translate(p).addOnSuccessListener { out -> a1.cancel(); arView.alpha = 1f; if (t == token) { ar = out; arView.text = out } }
                    .addOnFailureListener { a1.cancel(); arView.alpha = 1f; if (t == token) arCard.visibility = View.GONE }
            }
            .addOnFailureListener {
                a1.cancel(); arView.alpha = 1f
                if (t == token) { arView.text = "Connect once to download Arabic"; arView.textSize = 15f; arView.setTextColor(MUTE) }
            }
        // Short expressions ("give up", "look forward to") may be in the dictionary; longer text is not looked up as one word.
        enSection.visibility = View.VISIBLE
        enView.setTextColor(MUTE)
        if (n <= 4) {
            enView.text = "Checking the dictionary…"; val a2 = pulse(enView)
            Thread {
                val d = Dictionary.fetch(p.lowercase())
                runOnUiThread {
                    a2.cancel(); enView.alpha = 1f
                    if (t != token) return@runOnUiThread
                    if (d == null) enView.text = "No dictionary entry for this expression. Tap one of its words below."
                    else {
                        enView.setTextColor(INK); en = d.definition; enView.text = d.definition
                        if (d.example.isNotBlank()) { ex = d.example; exView.text = "“${d.example}”"; exSection.visibility = View.VISIBLE }
                    }
                }
            }.start()
        } else {
            enView.text = "Tap a word below for its meaning. Longer sentences are translated only, with no word-by-word explanation."
        }
        chipsRow.removeAllViews()
        val keys = CaptureLogic.keyWords(p, 8)
        for (k in keys) {
            val c = text(k, 15f, PLUM, true).apply {
                background = shape(PLUM_SOFT, 18); setPadding(dp(14), dp(8), dp(14), dp(8)); setOnClickListener { chooseKeyWord(k) }
            }
            chipsRow.addView(c, LinearLayout.LayoutParams(-2, -2).apply { rightMargin = dp(8) })
        }
        chipsSection.visibility = if (keys.isEmpty()) View.GONE else View.VISIBLE
    }

    // A word picked from the chips: its sentence stays as the context.
    private fun chooseKeyWord(w: String) {
        sentence = phraseText
        settingText = true; wordBox.setText(w); wordBox.setSelection(w.length); settingText = false
        setBanner(null)
        showContext(w)
        lookup(w)
    }

    private fun pulse(v: View) = ObjectAnimator.ofFloat(v, "alpha", 1f, 0.35f).apply { duration = 700; repeatMode = ObjectAnimator.REVERSE; repeatCount = ObjectAnimator.INFINITE; start() }

    private fun lookup(word: String) {
        val t = ++token
        lastLooked = word; saved = false; kind = "word"
        wordBox.textSize = 26f
        resetResult()
        if (phraseText.isNotEmpty() && chipsRow.childCount > 0) chipsSection.visibility = View.VISIBLE
        saveBtn.isEnabled = true; saveBtn.alpha = 1f; saveBtn.text = "Save to Sada"; saveBtn.background = shape(PLUM, 28)
        // loading placeholders
        arView.textSize = 24f; arView.setTextColor(PLUM); enView.setTextColor(INK)
        arCard.visibility = View.VISIBLE; arView.text = "Translating…"; arView.alpha = 1f; val a1 = pulse(arView)
        enSection.visibility = View.VISIBLE; enView.text = "Finding the meaning…"; val a2 = pulse(enView)
        val form = CaptureLogic.lookupForm(word)
        val stop = { a: ObjectAnimator, v: View -> a.cancel(); v.alpha = 1f }
        // Arabic meaning: on-device translation (one-time model download the first time, then works offline).
        val tr = translator ?: Translation.getClient(
            TranslatorOptions.Builder().setSourceLanguage(TranslateLanguage.ENGLISH).setTargetLanguage(TranslateLanguage.ARABIC).build()
        ).also { translator = it }
        tr.downloadModelIfNeeded(DownloadConditions.Builder().build())
            .addOnSuccessListener {
                tr.translate(form).addOnSuccessListener { out -> stop(a1, arView); if (t == token) { ar = out; arView.text = out } }
                    .addOnFailureListener { stop(a1, arView); if (t == token) arCard.visibility = View.GONE }
            }
            .addOnFailureListener {
                stop(a1, arView)
                if (t == token) { arView.text = "Connect once to download Arabic"; arView.textSize = 15f; arView.setTextColor(MUTE) }
            }
        // English explanation, pronunciation and example: free dictionary, only the word is sent.
        Thread {
            val d = Dictionary.fetch(form)
            runOnUiThread {
                stop(a2, enView)
                if (t != token) return@runOnUiThread
                if (d == null) {
                    enView.text = "No dictionary entry found, or you’re offline. You can still save the word."; enView.setTextColor(MUTE)
                } else {
                    enView.setTextColor(INK)
                    en = d.definition; ipa = d.ipa; pos = d.pos; ex = d.example
                    enView.text = d.definition
                    if (d.ipa.isNotBlank() || d.pos.isNotBlank()) {
                        metaRow.visibility = View.VISIBLE
                        ipaView.text = d.ipa; ipaView.visibility = if (d.ipa.isBlank()) View.GONE else View.VISIBLE
                        posChip.text = d.pos; posChip.visibility = if (d.pos.isBlank()) View.GONE else View.VISIBLE
                    }
                    if (d.example.isNotBlank()) { exView.text = "“${d.example}”"; exSection.visibility = View.VISIBLE }
                }
            }
        }.start()
    }

    private fun speak() {
        val w = wordBox.text.toString().trim()
        if (w.isEmpty()) return
        if (!ttsReady) { Toast.makeText(this, "The voice isn’t ready yet", Toast.LENGTH_SHORT).show(); return }
        tts?.speak(w, TextToSpeech.QUEUE_FLUSH, null, "capture")
    }

    private fun save() {
        val phrase = kind == "phrase"
        val w = if (phrase) CaptureLogic.cleanPhrase(wordBox.text.toString()) else CaptureLogic.cleanWord(wordBox.text.toString())
        if (w.isEmpty()) { setBanner("Type an English word or sentence to save.", Tone.WARN); return }
        if (saved) return
        saved = true
        val o = JSONObject().put("kind", kind).put("word", w).put("lemma", if (phrase) w.lowercase() else CaptureLogic.lookupForm(w))
            .put("meaning_en", en).put("meaning_ar", ar)
            .put("ipa", if (phrase) "" else ipa).put("pos", if (phrase) "" else pos).put("example", if (phrase) "" else ex)
            .put("sentence", if (phrase) "" else sentence).put("at", System.currentTimeMillis())
        NativeApp.pushCapture(applicationContext, o)
        saveBtn.text = "✓  Saved to your words"; saveBtn.background = shape(MINT, 28); saveBtn.isEnabled = false
        setBanner(if (phrase) "Saved in Words, ready to review and for Wallpaper." else "“$w” is in your Words, ready for Practice and Wallpaper.", Tone.INFO)
        banner.background = shape(MINT_SOFT, 14); banner.setTextColor(MINT)
        window.decorView.postDelayed({ finish() }, 1100)
    }

    override fun onDestroy() {
        lookupRun?.let { ui.removeCallbacks(it) }
        picker.bitmap = null
        bitmap?.recycle(); bitmap = null
        translator?.close(); tts?.shutdown()
        super.onDestroy()
    }

    /**
     * Draws the frozen screenshot and the word boxes. Tap = one word. Drag across words = a range in reading order
     * (works over several lines). Hold on a word = its whole sentence.
     */
    class PickerView(ctx: Context) : View(ctx) {
        var bitmap: Bitmap? = null
        var hits: List<Hit> = emptyList()
        var selected: Hit? = null
        var onPick: ((Hit) -> Unit)? = null
        var onRange: ((Int, Int) -> Unit)? = null
        var onLong: ((Int) -> Unit)? = null
        var panelHeight = 0
        var selStart = -1; var selEnd = -1
        private val box = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 2.5f; color = 0xE6FFD166.toInt() }
        private val boxFill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL; color = 0x26FFD166 }
        private val dim = Paint().apply { color = 0x40241B3A }
        private val sel = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL; color = 0x555A3FC0 }
        private val selLine = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 5f; color = 0xFFFFFFFF.toInt() }
        private val rangeFill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL; color = 0x885A3FC0.toInt() }
        private val rangeLine = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 3f; color = 0xFFFFFFFF.toInt() }
        private var scale = 1f; private var shift = 0f
        private var anchor = -1; private var downX = 0f; private var downY = 0f
        private var dragging = false; private var longFired = false
        private val longRun = Runnable { if (anchor >= 0 && !dragging) { longFired = true; performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS); onLong?.invoke(anchor) } }

        fun setRange(a: Int, b: Int) { selStart = minOf(a, b); selEnd = maxOf(a, b); selected = null; invalidate() }
        fun clearRange() { selStart = -1; selEnd = -1; invalidate() }

        private fun layoutNow() {
            val b = bitmap ?: return
            scale = minOf(width / b.width.toFloat(), height / b.height.toFloat())
            shift = 0f
            val s = selected
            if (s != null) {
                val bottom = s.rect.bottom * scale
                val limit = height - panelHeight - 16f
                if (bottom > limit) shift = -(bottom - limit)
            }
        }

        override fun onDraw(c: Canvas) {
            val b = bitmap ?: return
            layoutNow()
            c.save(); c.translate(0f, shift); c.scale(scale, scale)
            c.drawBitmap(b, 0f, 0f, null)
            c.restore()
            c.drawRect(0f, 0f, width.toFloat(), height.toFloat(), dim)
            val rad = 6f * resources.displayMetrics.density
            for (h in hits) {
                val r = RectF(h.rect.left * scale - 3f, h.rect.top * scale + shift - 3f, h.rect.right * scale + 3f, h.rect.bottom * scale + shift + 3f)
                when {
                    selStart >= 0 && h.idx in selStart..selEnd -> { c.drawRoundRect(r, rad, rad, rangeFill); c.drawRoundRect(r, rad, rad, rangeLine) }
                    h === selected -> { c.drawRoundRect(r, rad, rad, sel); c.drawRoundRect(r, rad, rad, selLine) }
                    else -> { c.drawRoundRect(r, rad, rad, boxFill); c.drawRoundRect(r, rad, rad, box) }
                }
            }
        }

        // Nearest word to a point (picture coordinates); maxDp limits how far away a touch may be.
        private fun nearest(px: Float, py: Float, maxDp: Float): Int {
            val x = px / scale; val y = (py - shift) / scale
            val lim = maxDp * resources.displayMetrics.density / scale
            var best = -1; var bestD = Float.MAX_VALUE
            for (h in hits) {
                val dx = maxOf(h.rect.left - x, 0f, x - h.rect.right); val dy = maxOf(h.rect.top - y, 0f, y - h.rect.bottom)
                val d = dx * dx + dy * dy
                if (d < bestD) { bestD = d; best = h.idx }
            }
            return if (best >= 0 && bestD <= lim * lim) best else -1
        }

        override fun onTouchEvent(e: MotionEvent): Boolean {
            val slop = android.view.ViewConfiguration.get(context).scaledTouchSlop
            when (e.action) {
                MotionEvent.ACTION_DOWN -> {
                    downX = e.x; downY = e.y; dragging = false; longFired = false
                    anchor = nearest(e.x, e.y, 14f)
                    removeCallbacks(longRun)
                    if (anchor >= 0) postDelayed(longRun, 450)
                }
                MotionEvent.ACTION_MOVE -> {
                    if (anchor >= 0 && !longFired) {
                        if (!dragging && Math.hypot((e.x - downX).toDouble(), (e.y - downY).toDouble()) > slop * 1.5) { dragging = true; removeCallbacks(longRun) }
                        if (dragging) {
                            val cur = nearest(e.x, e.y, 36f)
                            if (cur >= 0) { selected = null; selStart = minOf(anchor, cur); selEnd = maxOf(anchor, cur); invalidate() }
                        }
                    }
                }
                MotionEvent.ACTION_UP -> {
                    removeCallbacks(longRun)
                    if (longFired) { longFired = false }
                    else if (dragging && selStart >= 0 && selEnd > selStart) onRange?.invoke(selStart, selEnd)
                    else if (anchor >= 0) { clearRange(); onPick?.invoke(hits[anchor]) }
                    dragging = false
                }
                MotionEvent.ACTION_CANCEL -> { removeCallbacks(longRun); dragging = false; longFired = false }
            }
            return true
        }
    }
}
