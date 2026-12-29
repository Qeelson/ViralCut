package app.viralcut.android

import android.media.MediaMetadataRetriever
import android.graphics.Bitmap
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt

/** Samples decoded source frames and produces local visual metrics plus a crop guide. */
internal class NativeVideoFrameAnalyzer {
    interface Callbacks { fun onProgress(percent: Int, stage: String); fun isCancelled(): Boolean }

    fun analyze(source: File, outputDirectory: File, targetAspectRatio: String, callbacks: Callbacks): File {
        require(source.isFile && source.length() > 0L) { "The local source video is unavailable for frame analysis." }
        val retriever = MediaMetadataRetriever()
        val frames = JSONArray()
        var width = 0
        var height = 0
        var durationMs = 0L
        try {
            retriever.setDataSource(source.absolutePath)
            width = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
            height = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
            durationMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
            require(width > 0 && height > 0 && durationMs > 0) { "Could not read source video dimensions or duration." }
            val count = min(24, max(2, (durationMs / 30_000L + 1).toInt()))
            var previousGrid: IntArray? = null
            for (index in 0 until count) {
                if (callbacks.isCancelled()) throw InterruptedException("Video frame analysis was cancelled.")
                val timestampMs = durationMs * index / (count - 1)
                val original = retriever.getFrameAtTime(timestampMs * 1000L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                    ?: continue
                val sample = Bitmap.createScaledBitmap(original, SAMPLE_WIDTH, SAMPLE_HEIGHT, true)
                try {
                    val pixels = IntArray(SAMPLE_WIDTH * SAMPLE_HEIGHT)
                    sample.getPixels(pixels, 0, SAMPLE_WIDTH, 0, 0, SAMPLE_WIDTH, SAMPLE_HEIGHT)
                    val frame = analyzePixels(pixels, timestampMs, previousGrid)
                    previousGrid = frame.getJSONArray("lumaGrid").let { a -> IntArray(a.length()) { i -> a.getInt(i) } }
                    frames.put(frame)
                } finally {
                    if (sample !== original) sample.recycle()
                    original.recycle()
                }
                callbacks.onProgress((index + 1) * 100 / count, "Analyzing decoded video frames ${index + 1} of $count")
            }
        } finally { retriever.release() }
        require(frames.length() >= 2) { "Android could not decode enough video frames for analysis." }
        val result = summarize(frames, width, height, durationMs, targetAspectRatio)
        val output = File(outputDirectory, "video-analysis.json")
        output.writeText(result.toString(), Charsets.UTF_8)
        return output
    }

    private fun analyzePixels(pixels: IntArray, timestampMs: Long, previous: IntArray?): JSONObject {
        val grid = JSONArray()
        val lumas = IntArray(64)
        var brightness = 0.0; var square = 0.0; var saturation = 0.0
        for (gy in 0 until 8) for (gx in 0 until 8) {
            val x = min(SAMPLE_WIDTH - 1, ((gx + .5) * SAMPLE_WIDTH / 8).toInt())
            val y = min(SAMPLE_HEIGHT - 1, ((gy + .5) * SAMPLE_HEIGHT / 8).toInt())
            val color = pixels[y * SAMPLE_WIDTH + x]
            val red=(color shr 16) and 255; val green=(color shr 8) and 255; val blue=color and 255
            val luma=(.2126*red+.7152*green+.0722*blue).toInt().coerceIn(0,255)
            lumas[gy*8+gx]=luma; grid.put(luma); brightness+=luma; square+=luma*luma
            saturation+=max(red,max(green,blue))-min(red,min(green,blue))
        }
        brightness/=64.0
        val contrast=sqrt(max(0.0,square/64.0-brightness*brightness))
        val sceneChange=previous?.let { old -> old.indices.sumOf { abs(lumas[it]-old[it]) }.toDouble()/64.0 } ?: 0.0
        val ranked=mutableListOf<JSONObject>()
        for(gy in 0 until 8 step 2) for(gx in 0 until 8 step 2) {
            val values=mutableListOf<Int>(); val colors=mutableListOf<Int>()
            for(dy in 0..1) for(dx in 0..1) {
                val color=pixels[(gy+dy)*SAMPLE_WIDTH+gx+dx]
                val r=(color shr 16) and 255; val g=(color shr 8) and 255; val b=color and 255
                values.add((.2126*r+.7152*g+.0722*b).toInt()); colors.add(max(r,max(g,b))-min(r,min(g,b)))
            }
            val mean=values.average(); val variance=values.map { abs(it-mean) }.average()
            val score=min(100.0,variance*.65+colors.average()*.2+abs(mean-127)*.15).toInt()
            ranked.add(JSONObject().put("x",gx/8.0).put("y",gy/8.0).put("width",.25).put("height",.25).put("score",score))
        }
        val regions=JSONArray()
        ranked.sortedByDescending { it.optInt("score") }.take(5).forEach { regions.put(it) }
        return JSONObject().put("timestampMs",timestampMs).put("brightness",round2(brightness))
            .put("contrast",round2(contrast)).put("colorfulness",round2(saturation/64.0))
            .put("sceneChangeScore",round2(sceneChange)).put("lumaGrid",grid)
            .put("faces",JSONArray()).put("faceDetectionStatus","unsupported").put("salientRegions",regions)
    }

    private fun summarize(frames:JSONArray,width:Int,height:Int,durationMs:Long,ratio:String):JSONObject {
        val values=(0 until frames.length()).map { frames.getJSONObject(it) }
        val changes=values.drop(1).map { JSONObject().put("timestampMs",it.optLong("timestampMs")).put("score",it.optDouble("sceneChangeScore")) }
        val strongest=JSONArray()
        changes.sortedByDescending { it.optDouble("score") }.take(8).forEach { strongest.put(it) }
        val parts=ratio.split(":").mapNotNull { it.toDoubleOrNull() }
        require(parts.size==2 && parts.all { it>0 }) { "Unsupported target aspect ratio for reframe guide." }
        val target=parts[0]/parts[1]; val source=width.toDouble()/height
        val cropW=if(source>target) target/source else 1.0
        val cropH=if(source>target) 1.0 else source/target
        val maxX=1-cropW; val maxY=1-cropH
        var px=maxX/2; var py=maxY/2
        val plans=JSONArray()
        values.forEach { frame ->
            val regions=frame.getJSONArray("salientRegions")
            val focus=if(regions.length()>0) regions.getJSONObject(0) else JSONObject()
            val fx=if(regions.length()>0) focus.optDouble("x")+.125 else .5
            val fy=if(regions.length()>0) focus.optDouble("y")+.125 else .5
            px=(px*.55+(fx-cropW/2).coerceIn(0.0,maxX)*.45).coerceIn(0.0,maxX)
            py=(py*.55+(fy-cropH/2).coerceIn(0.0,maxY)*.45).coerceIn(0.0,maxY)
            plans.put(JSONObject().put("timestampMs",frame.optLong("timestampMs")).put("x",round4(px)).put("y",round4(py))
                .put("width",round4(cropW)).put("height",round4(cropH)).put("focusX",round4(fx)).put("focusY",round4(fy))
                .put("focusSource",if(regions.length()>0) "visual-saliency" else "center"))
        }
        return JSONObject().put("schemaVersion",1).put("method","local-frame-sampling-v1")
            .put("frameCount",frames.length()).put("durationMs",durationMs).put("sourceWidth",width).put("sourceHeight",height)
            .put("sampleWidth",SAMPLE_WIDTH).put("sampleHeight",SAMPLE_HEIGHT)
            .put("averageBrightness",round2(values.map { it.optDouble("brightness") }.average()))
            .put("averageContrast",round2(values.map { it.optDouble("contrast") }.average()))
            .put("averageColorfulness",round2(values.map { it.optDouble("colorfulness") }.average()))
            .put("strongestSceneChanges",strongest).put("faceDetectionStatus","unsupported").put("frames",frames)
            .put("subjectTracks",JSONObject().put("method","adjacent-frame-box-association-v1").put("faceTracks",JSONArray()).put("visualRegionTracks",JSONArray()))
            .put("reframePlan",JSONObject().put("schemaVersion",1).put("method","smoothed-saliency-reframe-guide-v1")
                .put("targetAspectRatio",ratio).put("sourceAspectRatio",round4(source)).put("frames",plans))
    }
    private fun round2(v:Double)=kotlin.math.round(v*100.0)/100.0
    private fun round4(v:Double)=kotlin.math.round(v*10000.0)/10000.0
    companion object { private const val SAMPLE_WIDTH=160; private const val SAMPLE_HEIGHT=90 }
}
