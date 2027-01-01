package app.viralcut.android

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import java.util.Random
import kotlin.math.max
import kotlin.math.min

/**
 * One caption look, mixed from independent choices. The seed differs for every installation and job,
 * so people who upload the same video still get different looking clips.
 */
internal class NativeCaptionStyle(seed: String, clipIndex: Int) {
    private val base = Random(seed.hashCode().toLong() * 31 + 7)
    // Neighbouring clips from one job always use different layouts.
    private val layout = (base.nextInt(LAYOUTS) + clipIndex) % LAYOUTS
    private val random = Random(seed.hashCode().toLong() * 131 + clipIndex * 7919L)
    private val accent = ACCENTS[random.nextInt(ACCENTS.size)]
    private val mainFont = MAIN_FONTS[random.nextInt(MAIN_FONTS.size)]
    private val leadFont = LEAD_FONTS[random.nextInt(LEAD_FONTS.size)]
    private val entrance = random.nextInt(4)
    private val upper = random.nextBoolean()
    private val sizeFactor = 0.9f + random.nextFloat() * 0.2f
    private val zoomAmount = 0.07f + random.nextFloat() * 0.08f
    private val zoomPhase = random.nextInt(3)

    private data class Phrase(val words: List<String>, val startMs: Long, val endMs: Long, val segment: Int)

    private var cached: List<Phrase>? = null

    // Word times are estimated from word length because the transcript only times phrases.
    private fun phrases(segments: JSONArray): List<Phrase> = cached ?: buildList {
        val sizes = Random(base.nextLong())
        for (i in 0 until segments.length()) {
            val segment = segments.optJSONObject(i) ?: continue
            val words = segment.optString("text").trim().split(Regex("\\s+")).filter { it.isNotBlank() }
            if (words.isEmpty()) continue
            val start = segment.optLong("startMs")
            val span = max(1L, segment.optLong("endMs") - start)
            val total = words.sumOf { it.length + 1 }.toLong()
            var index = 0
            var used = 0L
            while (index < words.size) {
                var count = 2 + sizes.nextInt(3)
                if (words.size - index - count == 1) count++
                val group = words.subList(index, min(words.size, index + count))
                val length = group.sumOf { it.length + 1 }
                add(Phrase(group, start + span * used / total, start + span * (used + length) / total, i))
                used += length
                index += group.size
            }
        }
    }.also { cached = it }

    /** Slow push-in on some sentences, centred on the face. */
    fun zoom(segments: JSONArray, timestampMs: Long): Float {
        val phrase = phrases(segments).firstOrNull { timestampMs >= it.startMs && timestampMs < it.endMs } ?: return 1f
        if ((phrase.segment + zoomPhase) % 3 != 0) return 1f
        val start = phrases(segments).first { it.segment == phrase.segment }.startMs
        return 1f + zoomAmount * min(1f, (timestampMs - start) / 350f)
    }

    /** Draws the phrase being spoken, away from the face. face is in 0..1 of the frame. */
    fun draw(bitmap: Bitmap, segments: JSONArray, timestampMs: Long, face: RectF?, fitted: Boolean) {
        val phrase = phrases(segments).firstOrNull { timestampMs >= it.startMs && timestampMs < it.endMs } ?: return
        val words = if (upper) phrase.words.map { it.uppercase(Locale.getDefault()) } else phrase.words
        val total = words.sumOf { it.length + 1 }.toDouble()
        val at = (timestampMs - phrase.startMs).toDouble() / max(1L, phrase.endMs - phrase.startMs) * total
        var used = 0
        var active = words.lastIndex
        for ((index, word) in words.withIndex()) {
            used += word.length + 1
            if (at < used) { active = index; break }
        }
        val key = words.indices.maxByOrNull { i ->
            val plain = words[i].lowercase(Locale.ROOT).filter { it.isLetterOrDigit() }
            if (plain in COMMON) 0 else plain.length + if (plain.any { it.isDigit() }) 20 else 0
        } ?: 0

        // Rows of words: the key word can stand alone and large, with the others smaller around it.
        val rows = mutableListOf<List<Int>>()
        when (layout) {
            0, 1, 2, 3 -> {
                if (key > 0) rows.add((0 until key).toList())
                rows.add(listOf(key))
                if (key < words.lastIndex) rows.add((key + 1..words.lastIndex).toList())
            }
            else -> words.indices.chunked(2).forEach { rows.add(it) }
        }
        val width = bitmap.width.toFloat()
        val height = bitmap.height.toFloat()
        val unit = min(width, height * 0.62f)
        val big = layout <= 3
        fun paintFor(i: Int) = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            val isKey = big && i == key
            typeface = if (big && !isKey) leadFont else mainFont
            textSize = unit * sizeFactor * if (isKey) 0.14f else if (big) 0.062f else 0.082f
            strokeJoin = Paint.Join.ROUND
        }
        val paints = words.indices.map { paintFor(it) }
        val gap = unit * 0.02f
        val limit = width * 0.9f
        val rowWidths = rows.map { row -> row.map { paints[it].measureText(words[it]) }.sum() + gap * (row.size - 1) }
        val rowHeights = rows.map { row -> row.maxOf { paints[it].textSize } * 1.16f }
        val blockHeight = rowHeights.sum()

        var centre = if (fitted) 0.78f else 0.72f
        if (!fitted && face != null) {
            val above = face.top - blockHeight / height / 2 - 0.03f
            val below = max(0.62f, face.bottom + blockHeight / height / 2 + 0.06f)
            val preferAbove = layout == 1 || layout == 5
            centre = if (preferAbove && above > 0.1f) above else if (below < 0.86f) below else if (above > 0.1f) above else 0.86f
        }
        val top = (centre * height - blockHeight / 2).coerceIn(height * 0.05f, height * 0.94f - blockHeight)

        val age = min(1f, (timestampMs - phrase.startMs) / 160f)
        val alpha = (255 * if (entrance == 0) age else 0.35f + 0.65f * age).toInt()
        val canvas = Canvas(bitmap)
        canvas.save()
        if (entrance == 1) canvas.scale(0.8f + 0.2f * age, 0.8f + 0.2f * age, width / 2, top + blockHeight / 2)
        if (entrance == 2) canvas.translate(0f, (1 - age) * unit * 0.05f)
        if (entrance == 3) canvas.translate(-(1 - age) * unit * 0.08f, 0f)

        if (layout == 4) {
            val widest = min(limit, rowWidths.max()) + unit * 0.06f
            val left = (width - widest) / 2
            canvas.drawRoundRect(RectF(left, top - gap, left + widest, top + blockHeight + gap), unit * 0.035f, unit * 0.035f,
                Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(alpha * 3 / 4, 10, 10, 14) })
        }
        var y = top
        rows.forEachIndexed { r, row ->
            val scale = min(1f, limit / rowWidths[r])
            var x = if (layout == 7) width * 0.06f else (width - rowWidths[r] * scale) / 2
            y += rowHeights[r]
            val baseline = y - rowHeights[r] * 0.24f
            canvas.save()
            canvas.scale(scale, 1f, x, baseline)
            for (i in row) {
                val paint = paints[i]
                val text = words[i]
                val length = paint.measureText(text)
                val highlighted = if (big) i == key else i == active
                var fill = if (highlighted) accent else Color.WHITE
                if ((layout == 2 || layout == 5) && highlighted) {
                    canvas.drawRoundRect(
                        RectF(x - gap, baseline - paint.textSize * 0.95f, x + length + gap, baseline + paint.textSize * 0.28f),
                        gap, gap, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = accent; this.alpha = alpha })
                    fill = if (Color.luminance(accent) > 0.4f) Color.BLACK else Color.WHITE
                } else if (layout == 3 || layout == 6) {
                    paint.style = Paint.Style.STROKE
                    paint.strokeWidth = paint.textSize * 0.17f
                    paint.color = Color.BLACK
                    paint.alpha = alpha
                    canvas.drawText(text, x, baseline, paint)
                    paint.style = Paint.Style.FILL
                } else {
                    paint.setShadowLayer(paint.textSize * 0.18f, 0f, paint.textSize * 0.06f, Color.argb(alpha, 0, 0, 0))
                }
                paint.color = fill
                paint.alpha = alpha
                canvas.drawText(text, x, baseline, paint)
                if (layout == 7 && highlighted) {
                    canvas.drawRect(x, baseline + gap / 2, x + length, baseline + gap, Paint().apply { color = accent; this.alpha = alpha })
                }
                x += length + gap
            }
            canvas.restore()
        }
        canvas.restore()
    }

    companion object {
        private const val LAYOUTS = 8
        private val ACCENTS = intArrayOf(
            0xFFFFE234.toInt(), 0xFFFF9F1C.toInt(), 0xFF3DF5A0.toInt(), 0xFF38D9FF.toInt(),
            0xFFFF4FA3.toInt(), 0xFFB27CFF.toInt(), 0xFFFF5A4E.toInt(), 0xFFC6FF3D.toInt(),
            0xFF4F8CFF.toInt(), 0xFFFFC2D1.toInt(), 0xFF2BE4D0.toInt(), 0xFFF6D77A.toInt()
        )
        private val MAIN_FONTS = listOf(
            Typeface.create("sans-serif-black", Typeface.NORMAL), Typeface.create("sans-serif-condensed", Typeface.BOLD),
            Typeface.create("serif", Typeface.BOLD), Typeface.create("sans-serif", Typeface.BOLD_ITALIC),
            Typeface.create("sans-serif-medium", Typeface.BOLD), Typeface.create("casual", Typeface.BOLD)
        )
        private val LEAD_FONTS = listOf(
            Typeface.create("serif", Typeface.ITALIC), Typeface.create("cursive", Typeface.BOLD),
            Typeface.create("sans-serif-light", Typeface.NORMAL), Typeface.create("sans-serif-condensed", Typeface.BOLD),
            Typeface.create("sans-serif-medium", Typeface.ITALIC)
        )
        private val COMMON = setOf("the", "and", "that", "this", "with", "from", "have", "your", "you", "they", "them",
            "what", "when", "because", "about", "there", "would", "could", "should", "will", "going", "just", "like",
            "some", "into", "were", "was", "are", "for", "but", "not", "our", "their", "then", "than", "also")

        fun faceOf(frame: JSONObject): RectF? = frame.optJSONObject("face")?.let {
            RectF(it.optDouble("left").toFloat(), it.optDouble("top").toFloat(),
                it.optDouble("right").toFloat(), it.optDouble("bottom").toFloat())
        }
    }
}
