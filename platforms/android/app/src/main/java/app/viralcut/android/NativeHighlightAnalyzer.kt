package app.viralcut.android

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.Locale
import kotlin.math.max
import kotlin.math.min

/** Deterministic on-device port of the browser transcript heuristic ranking contract. */
internal class NativeHighlightAnalyzer {
    fun analyze(transcriptFile: File, outputDirectory: File, goals: JSONObject): File {
        val transcript = JSONObject(transcriptFile.readText(Charsets.UTF_8))
        require(transcript.optInt("schemaVersion") == 1) { "Unsupported transcript format." }
        val input = transcript.optJSONArray("segments") ?: JSONArray()
        require(input.length() > 0) { "A timestamped transcript is required for highlight analysis." }
        val range = goals.optJSONArray("durationRangeSeconds") ?: JSONArray().put(30).put(60)
        val minMs = max(5_000L, range.optLong(0, 30) * 1000L)
        val maxMs = max(minMs, range.optLong(1, 60) * 1000L)
        val segments = (0 until input.length()).mapNotNull { i ->
            val s = input.optJSONObject(i) ?: return@mapNotNull null
            val start = s.optLong("startMs", -1)
            val end = s.optLong("endMs", -1)
            val text = s.optString("text").trim()
            if (start < 0 || end <= start || text.isBlank()) null
            else Segment(start, end, text)
        }.sortedBy { it.start }
        val candidates = mutableListOf<JSONObject>()
        val stride = max(5_000L, min(15_000L, minMs / 3))
        var lastStart = Long.MIN_VALUE
        for (startIndex in segments.indices) {
            val first = segments[startIndex]
            if (lastStart != Long.MIN_VALUE && first.start - lastStart < stride) continue
            var endIndex = startIndex
            while (endIndex + 1 < segments.size && segments[endIndex + 1].end - first.start <= maxMs) endIndex++
            // End on a finished sentence when that still leaves a long enough clip.
            var finished = endIndex
            while (finished > startIndex && segments[finished].text.last() !in ".?!") finished--
            if (segments[finished].text.last() in ".?!" && segments[finished].end - first.start >= minMs) endIndex = finished
            val last = segments[endIndex]
            val duration = last.end - first.start
            if (duration < minMs) continue
            val group = segments.subList(startIndex, endIndex + 1)
            val text = group.joinToString(" ") { it.text }.replace(Regex("\\s+"), " ").trim()
            val words = text.split(Regex("\\s+")).filter { it.isNotBlank() }
            if (text.length < 45 || words.size < 12) continue

            val cueHits = cueScore(text)
            val wps = words.size / (duration / 1000.0)
            var base = 25 + cueHits.second
            val reasons = JSONArray()
            cueHits.first.forEach { reasons.put(it) }
            if (Regex("[.!?][”’\\\"'\\]]?$").containsMatchIn(text)) { base += 7; reasons.put("complete thought") }
            if (wps in 1.5..4.5) { base += 8; reasons.put("natural speech density") }
            else if (wps < 0.5) base -= 8
            if (group.size >= 3) base += 5
            if (words.size > 150) base -= 8
            base = base.coerceIn(0, 100)

            val hookText = group.filter { it.start < first.start + 12_000L }.joinToString(" ") { it.text }.take(320)
            val hook = hookScore(hookText, min(last.end, first.start + 12_000L) - first.start)
            val narrative = narrative(text)
            val emotion = emotion(text)
            val pacing = (if (wps in 1.5..4.5) 90 else if (wps in 0.8..5.5) 65 else 35) +
                if (Regex("[.!?][\\\"'”’]?$").containsMatchIn(text)) 10 else 0
            val narrativeScore = narrative.second
            val score = (base * .45 + hook.first * .20 + narrativeScore * .15 +
                emotion.first * .10 + min(100, pacing) * .10).toInt().coerceIn(0, 100)
            if (narrative.first != "unclear") reasons.put(narrative.first + " structure")
            if (emotion.first >= 20) reasons.put("emotional or engaging content")
            reasons.put("combined multi-signal ranking")
            val titleSource = if (hook.first >= 55 && hookText.isNotBlank()) hookText else
                (text.split(Regex("(?<=[.!?])\\s+")).maxByOrNull { it.length } ?: text)
            val titleWords = titleSource.trim().split(Regex("\\s+")).filter { it.isNotBlank() }
            val title = titleWords.take(9).joinToString(" ").take(100).let { if (titleWords.size > 9) "$it…" else it }
            val titleMethod = if (hook.first >= 55 && hookText.isNotBlank()) "opening-hook-excerpt" else "strongest-transcript-sentence"
            val quality = JSONObject().put("wordCount", words.size)
                .put("fillerRatio", 0.0)
                .put("uniqueWordRatio", (words.map { it.lowercase(Locale.ROOT) }.toSet().size.toDouble() / words.size).let { "%.3f".format(Locale.US, it).toDouble() })
            val scoreBreakdown = JSONObject()
                .put("transcriptSignals", base).put("openingHook", hook.first)
                .put("storyOrExplanation", narrativeScore).put("emotionalEngagement", emotion.first)
                .put("pacingAndCompleteness", min(100, pacing)).put("finalScore", score)
                .put("weights", JSONObject().put("transcriptSignals",45).put("openingHook",20)
                    .put("storyOrExplanation",15).put("emotionalEngagement",10).put("pacingAndCompleteness",10))
            candidates.add(JSONObject()
                .put("startMs", first.start).put("endMs", last.end)
                .put("sourceStartMs", first.start).put("sourceEndMs", last.end)
                .put("text", text).put("title", title.ifBlank { "Suggested video moment" })
                .put("titleMethod", titleMethod).put("titleSourceText", titleSource)
                .put("titleWordCount", min(9, titleWords.size.coerceAtLeast(1)))
                .put("score", score).put("reasons", reasons)
                .put("hookScore", hook.first).put("hookReasons", hook.second)
                .put("hookText", hookText).put("hookStartMs", first.start)
                .put("hookEndMs", min(last.end, first.start + 12_000L))
                .put("narrative", JSONObject().put("type", narrative.first).put("completeness", narrative.second)
                    .put("storyScore", narrative.second).put("explanationScore", 0).put("signals", JSONArray()))
                .put("emotion", JSONObject().put("score", emotion.first)
                    .put("level", level(emotion.first)).put("signals", emotion.third))
                .put("scoreBreakdown", scoreBreakdown).put("quality", quality))
            lastStart = first.start
        }
        // Push promotions and mid-sentence starts down, and vary the order per installation.
        val seed = goals.optString("styleSeed")
        val promo = Regex("subscribe|like this video|like button|my website|link in|my book|download|sponsor", RegexOption.IGNORE_CASE)
        fun rank(candidate: JSONObject): Int {
            val start = candidate.optLong("startMs")
            val index = segments.indexOfFirst { it.start == start }
            var value = candidate.optInt("score")
            if (promo.containsMatchIn(candidate.optString("text"))) value -= 30
            if (index > 0 && segments[index - 1].text.last() !in ".?!") value -= 8
            if (seed.isNotBlank()) value += java.util.Random("$seed:$start".hashCode().toLong()).nextInt(17) - 8
            return value
        }
        val ranked = candidates.sortedWith(compareByDescending<JSONObject> { rank(it) }.thenBy { it.optLong("startMs") })
        val filtered = mutableListOf<JSONObject>()
        var duplicateRemoved = 0
        var lowValueRemoved = 0
        for (candidate in ranked) {
            val quality = candidate.getJSONObject("quality")
            val text = candidate.optString("text")
            val tokenSet = tokens(text)
            val weak = quality.optInt("wordCount") < 16 && candidate.optInt("hookScore") < 40 &&
                candidate.getJSONObject("narrative").optInt("completeness") < 25 &&
                candidate.getJSONObject("emotion").optInt("score") < 20
            if (weak) { lowValueRemoved++; continue }
            val duplicate = filtered.any { prior ->
                val other = tokens(prior.optString("text"))
                val overlap = tokenSet.intersect(other).size.toDouble() / max(1, tokenSet.union(other).size)
                overlap >= .78
            }
            if (duplicate) { duplicateRemoved++; continue }
            filtered.add(candidate)
        }
        val requested = goals.optInt("clipCount", 5).coerceIn(1, 30)
        val selected = mutableListOf<JSONObject>()
        for (candidate in filtered) {
            val overlaps = selected.any { existing ->
                val intersection = max(0L, min(existing.optLong("endMs"), candidate.optLong("endMs")) -
                    max(existing.optLong("startMs"), candidate.optLong("startMs")))
                val shorter = min(existing.optLong("endMs") - existing.optLong("startMs"),
                    candidate.optLong("endMs") - candidate.optLong("startMs"))
                shorter > 0 && intersection.toDouble() / shorter > .35
            }
            if (!overlaps) selected.add(candidate)
            if (selected.size >= requested) break
        }
        selected.sortBy { it.optLong("startMs") }
        val hooks = JSONArray()
        val emotions = JSONArray()
        selected.filter { it.optInt("hookScore") >= 40 }.sortedByDescending { it.optInt("hookScore") }.take(10).forEach {
            hooks.put(JSONObject().put("startMs",it.optLong("hookStartMs")).put("endMs",it.optLong("hookEndMs"))
                .put("sourceStartMs",it.optLong("hookStartMs")).put("sourceEndMs",it.optLong("hookEndMs"))
                .put("text",it.optString("hookText")).put("score",it.optInt("hookScore"))
                .put("reasons",it.optJSONArray("hookReasons")))
        }
        selected.filter { it.getJSONObject("emotion").optInt("score") >= 20 }
            .sortedByDescending { it.getJSONObject("emotion").optInt("score") }.take(10).forEach {
                val e=it.getJSONObject("emotion")
                emotions.put(JSONObject().put("startMs",it.optLong("startMs")).put("endMs",it.optLong("endMs"))
                    .put("sourceStartMs",it.optLong("sourceStartMs")).put("sourceEndMs",it.optLong("sourceEndMs"))
                    .put("text",it.optString("text")).put("title",it.optString("title"))
                    .put("score",e.optInt("score")).put("level",e.optString("level")).put("signals",e.optJSONArray("signals")))
            }
        val result = JSONObject().put("schemaVersion",1).put("method","transcript-heuristics-v1")
            .put("rankingVersion","weighted-multisignal-v1")
            .put("rankingWeights",JSONObject().put("transcriptSignals",45).put("openingHook",20)
                .put("storyOrExplanation",15).put("emotionalEngagement",10).put("pacingAndCompleteness",10))
            .put("generatedAt",java.time.Instant.now().toString()).put("transcriptLanguage",transcript.optString("language"))
            .put("candidateCount",candidates.size).put("selectedCount",selected.size)
            .put("qualityFilter",JSONObject().put("evaluatedCount",candidates.size).put("keptCount",filtered.size)
                .put("duplicateRemovedCount",duplicateRemoved).put("lowValueRemovedCount",lowValueRemoved))
            .put("candidates",JSONArray(selected)).put("hooks",hooks).put("hookCount",hooks.length())
            .put("emotionalMoments",emotions).put("emotionalMomentCount",emotions.length())
            .put("notice","Suggestions are ranked from transcript wording and timing only. They are not semantic judgments; review the original video and audio before selecting clips.")
        val file=File(outputDirectory,"highlights.json")
        file.writeText(result.toString(),Charsets.UTF_8)
        return file
    }

    private data class Segment(val start:Long,val end:Long,val text:String)
    private fun cueScore(text:String):Pair<List<String>,Int> {
        val cues=listOf(
            "story" to Regex("\\b(when i|i remember|the day|one time|years ago|my story|we started|the first time)\\b",RegexOption.IGNORE_CASE) to 12,
            "contrast" to Regex("\\b(but|however|instead|although|the truth is|the problem is|on the other hand)\\b",RegexOption.IGNORE_CASE) to 10,
            "insight" to Regex("\\b(the reason|because|what matters|the key|the lesson|here is why|the point is|in other words)\\b",RegexOption.IGNORE_CASE) to 12,
            "strong claim" to Regex("\\b(always|never|everyone|nobody|biggest mistake|changed everything|the most important)\\b",RegexOption.IGNORE_CASE) to 8,
            "question" to Regex("[?]") to 7,
            "specific detail" to Regex("\\b\\d+(?:[.,]\\d+)?%?\\b") to 5,
            "emotion" to Regex("\\b(excited|afraid|terrible|amazing|surprised|shocked|love|hate|frustrat|incredible|worried)\\w*\\b",RegexOption.IGNORE_CASE) to 7,
            "takeaway" to Regex("\\b(remember|you should|you need to|my advice|the takeaway|here is what)\\b",RegexOption.IGNORE_CASE) to 8,
            "actionable" to Regex("\\b(step one|first,|next,|try this|how to|you can start)\\b",RegexOption.IGNORE_CASE) to 8
        )
        val hits=cues.filter { it.first.second.containsMatchIn(text) }
        return hits.map { it.first.first } to hits.sumOf { it.second }
    }
    private fun hookScore(text:String,duration:Long):Pair<Int,JSONArray> {
        val cues=listOf(
            "direct question" to Regex("^(why|how|what if|what would you do|have you ever|did you know|are you|do you)\\b",RegexOption.IGNORE_CASE) to 18,
            "counterintuitive opening" to Regex("\\b(the opposite|not what you think|everyone thinks|most people get this wrong|the truth is|here is the catch)\\b",RegexOption.IGNORE_CASE) to 20,
            "curiosity gap" to Regex("\\b(the secret|what happened next|the one thing|here is what nobody|you will not believe|the reason might surprise)\\b",RegexOption.IGNORE_CASE) to 18,
            "strong claim" to Regex("\\b(the biggest|the worst|the best|never do|stop doing|this changed|this is why)\\b",RegexOption.IGNORE_CASE) to 15,
            "specific stakes" to Regex("\\b\\d+(?:[.,]\\d+)?%?\\b") to 10,
            "audience relevance" to Regex("\\b(if you|for anyone|you need to|you are probably|every creator|most people)\\b",RegexOption.IGNORE_CASE) to 10,
            "conflict or tension" to Regex("\\b(failed|lost|risk|mistake|problem|danger|wrong|struggle|almost)\\b",RegexOption.IGNORE_CASE) to 10
        )
        var score=18
        val reasons=JSONArray()
        cues.filter { it.first.second.containsMatchIn(text) }.forEach { score+=it.second; reasons.put(it.first.first) }
        if (Regex("^(so yeah|okay so|um[, ]|hello everyone|welcome back|today we are going to talk about|today i want to talk about)\\b",RegexOption.IGNORE_CASE).containsMatchIn(text)) {
            score-=18; reasons.put("slow or generic introduction")
        }
        if (text.split(Regex("\\s+")).size<5) { score-=8; reasons.put("too little opening context") }
        if (text.contains('?')||text.contains('!')) { score+=5; reasons.put("attention-grabbing punctuation") }
        if (duration>15_000) score-=5
        return score.coerceIn(0,100) to reasons
    }
    private fun narrative(text:String):Pair<String,Int> {
        val story=Regex("\\b(i remember|when i was|my first|my experience|we were|i used to|my story|then|after that|eventually|suddenly|but then|that changed|realized|discovered|failed|lost|struggle|in the end|learned that)\\b",RegexOption.IGNORE_CASE).findAll(text).count()*12
        val explain=Regex("\\b(why|how|problem|because|the reason|this is why|which means|in other words|for example|for instance|therefore|the takeaway)\\b",RegexOption.IGNORE_CASE).findAll(text).count()*12
        val s=story.coerceAtMost(100); val e=explain.coerceAtMost(100)
        return when { s>=25 && s>=e+8 -> "story" to s; e>=25 && e>=s+8 -> "explanation" to e; s>=25 && e>=25 -> "story and explanation" to max(s,e); else -> "unclear" to max(s,e) }
    }
    private fun emotion(text:String):Triple<Int,String,JSONArray> {
        val cues=listOf(
            "joy or excitement" to Regex("\\b(excited|thrilled|delighted|amazing|wonderful|love this|so happy|incredible)\\b",RegexOption.IGNORE_CASE) to 14,
            "fear or anxiety" to Regex("\\b(afraid|scared|worried|anxious|terrified|nervous|panic|uncertain)\\b",RegexOption.IGNORE_CASE) to 13,
            "anger or frustration" to Regex("\\b(angry|furious|frustrated|annoyed|outraged|unfair|ridiculous)\\b",RegexOption.IGNORE_CASE) to 13,
            "sadness or disappointment" to Regex("\\b(sad|heartbroken|disappointed|regret|devastated|unfortunate)\\b",RegexOption.IGNORE_CASE) to 13,
            "surprise or disbelief" to Regex("\\b(surprised|shocked|unbelievable|unexpected|astonished)\\b",RegexOption.IGNORE_CASE) to 15,
            "tension or conflict" to Regex("\\b(at risk|danger|threat|struggle|fight|conflict|crisis)\\b",RegexOption.IGNORE_CASE) to 12,
            "relief or hope" to Regex("\\b(relieved|hopeful|recovered|overcame|made it|there is hope)\\b",RegexOption.IGNORE_CASE) to 12,
            "humor or playfulness" to Regex("\\b(funny|hilarious|laughed|joke|comedy)\\b",RegexOption.IGNORE_CASE) to 10
        )
        val hits=cues.filter { it.first.second.containsMatchIn(text) }
        val score=(hits.sumOf { it.second } + if(hits.size>=2) 8 else 0).coerceAtMost(100)
        return Triple(score,level(score),JSONArray(hits.map { it.first.first }))
    }
    private fun level(score:Int)=when { score>=45->"strong"; score>=20->"moderate"; else->"subtle" }
    private fun tokens(text:String)=Regex("[a-z0-9']+").findAll(text.lowercase(Locale.ROOT))
        .map { it.value }.filter { it.length>2 && it !in setOf("the","and","that","this","with","from","have","was","were","are","you","your","for","but","not","they","them","their","when","what","how","why","because","into","about","there","here","just","like","some","would","could","should","will","can","our","out","all","one","its","two") }.toSet()
}
