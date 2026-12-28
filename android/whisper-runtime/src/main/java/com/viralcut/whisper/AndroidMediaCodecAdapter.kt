package com.viralcut.whisper

import android.content.Context
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaFormat
import android.media.MediaMuxer
import android.os.Build
import android.view.Surface
import java.io.File
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Android MP4/H.264 encoder and muxer groundwork for ViralCut Phase 8, Step 76.
 *
 * This is a native adapter building block, not a complete frame renderer. The future
 * compositor supplies timestamped frames to [inputSurface] and drains encoded output.
 * No source video is played in real time by this class.
 */
data class AndroidRenderRequest(
    val width: Int,
    val height: Int,
    val frameRate: Int,
    val videoBitrate: Int,
    val iFrameIntervalSeconds: Int = 2
) {
    init {
        require(width >= 2 && width % 2 == 0)
        require(height >= 2 && height % 2 == 0)
        require(frameRate in 1..120)
        require(videoBitrate in 250_000..100_000_000)
        require(iFrameIntervalSeconds in 1..10)
    }
}

data class AndroidEncoderCapability(
    val codecName: String,
    val mimeType: String,
    val supportsSurfaceInput: Boolean,
    val supportsRequestedSize: Boolean,
    val supportsRequestedFrameRate: Boolean,
    val bitrateRange: IntRange,
    val profile: String
) {
    val usable: Boolean
        get() = supportsSurfaceInput && supportsRequestedSize && supportsRequestedFrameRate
}

/** Capability report is based on Android codec declarations, not a performance benchmark. */
object AndroidMediaCodecAdapter {
    fun findH264Encoder(request: AndroidRenderRequest): AndroidEncoderCapability? {
        require(Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            "MediaCodec surface encoding requires Android 5.0 or newer."
        }
        val codecs = MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos
        return codecs.asSequence()
            .filter { it.isEncoder && it.supportedTypes.any { type -> type.equals(MediaFormat.MIMETYPE_VIDEO_AVC, true) } }
            .mapNotNull { info -> inspect(info, request) }
            .filter { it.usable && request.videoBitrate in it.bitrateRange }
            .firstOrNull()
    }

    private fun inspect(
        info: MediaCodecInfo,
        request: AndroidRenderRequest
    ): AndroidEncoderCapability? {
        val type = info.supportedTypes.firstOrNull {
            it.equals(MediaFormat.MIMETYPE_VIDEO_AVC, true)
        } ?: return null
        val caps = try {
            info.getCapabilitiesForType(type)
        } catch (_: Exception) {
            return null
        }
        val video = try {
            caps.videoCapabilities
        } catch (_: Exception) {
            null
        } ?: return null
        val surface = caps.colorFormats.contains(MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
        val size = try {
            video.areSizeAndRateSupported(request.width, request.height, request.frameRate.toDouble())
        } catch (_: Exception) {
            false
        }
        val bitrate = video.bitrateRange
        val highProfile = caps.profileLevels.any {
            it.profile == MediaCodecInfo.CodecProfileLevel.AVCProfileHigh
        }
        return AndroidEncoderCapability(
            codecName = info.name,
            mimeType = type,
            supportsSurfaceInput = surface,
            supportsRequestedSize = size,
            supportsRequestedFrameRate = size,
            bitrateRange = bitrate.lower..bitrate.upper,
            profile = if (highProfile) "high" else "baseline_or_main"
        )
    }

    /**
     * Creates a hardware/software encoder session only when Android advertises
     * the requested dimensions, frame rate, surface input and bitrate.
     */
    fun createH264Session(
        context: Context,
        request: AndroidRenderRequest,
        outputName: String
    ): AndroidH264RenderSession {
        val capability = findH264Encoder(request)
            ?: throw UnsupportedOperationException("No MediaCodec H.264 encoder advertises this output profile.")
        require(capability.usable) { "Selected encoder does not support the requested surface profile." }
        require(request.videoBitrate in capability.bitrateRange) {
            "Requested bitrate is outside the selected encoder's declared range."
        }

        val exportDirectory = File(context.applicationContext.filesDir, "exports")
        if (!exportDirectory.exists() && !exportDirectory.mkdirs()) {
            throw IllegalStateException("Could not create the app-private export directory.")
        }
        val safeName = outputName.trim()
        require(safeName.matches(Regex("[A-Za-z0-9][A-Za-z0-9._-]{0,100}")) &&
            safeName.endsWith(".mp4", ignoreCase = true)) {
            "Output name must be a safe MP4 filename."
        }
        val finalFile = File(exportDirectory, safeName).canonicalFile
        require(finalFile.parentFile == exportDirectory.canonicalFile) { "Output must remain inside app-private storage." }
        require(!finalFile.exists()) { "Existing exports are never overwritten." }
        val partialFile = File(exportDirectory, safeName + ".partial")
        require(!partialFile.exists()) { "A partial output with this name already exists." }

        val muxer = MediaMuxer(partialFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
        var encoder: MediaCodec? = null
        var surface: Surface? = null
        try {
            encoder = MediaCodec.createByCodecName(capability.codecName)
            val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, request.width, request.height).apply {
                setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
                setInteger(MediaFormat.KEY_BIT_RATE, request.videoBitrate)
                setInteger(MediaFormat.KEY_FRAME_RATE, request.frameRate)
                setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, request.iFrameIntervalSeconds)
                if (capability.profile == "high") {
                    setInteger(MediaFormat.KEY_PROFILE, MediaCodecInfo.CodecProfileLevel.AVCProfileHigh)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    setInteger(MediaFormat.KEY_BITRATE_MODE, MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_VBR)
                }
            }
            encoder.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            surface = encoder.createInputSurface()
            encoder.start()
            return AndroidH264RenderSession(encoder, surface, muxer, partialFile, finalFile, capability)
        } catch (error: Exception) {
            try { encoder?.stop() } catch (_: Exception) { }
            try { encoder?.release() } catch (_: Exception) { }
            try { surface?.release() } catch (_: Exception) { }
            try { muxer.release() } catch (_: Exception) { }
            partialFile.delete()
            throw error
        }
    }
}

/**
 * Owns one encoder, its input Surface and an MP4 muxer.
 * The host must drain encoder output, register output formats as tracks, and write
 * encoded samples with their original presentation timestamps.
 */
class AndroidH264RenderSession internal constructor(
    private val encoder: MediaCodec,
    val inputSurface: Surface,
    private val muxer: MediaMuxer,
    private val partialFile: File,
    private val finalFile: File,
    val capability: AndroidEncoderCapability
) : AutoCloseable {
    private val closed = AtomicBoolean(false)
    private var muxerStarted = false
    private val trackIndexes = mutableSetOf<Int>()

    @Synchronized
    fun addTrack(format: MediaFormat): Int {
        check(!closed.get()) { "Render session is closed." }
        check(!muxerStarted) { "All muxer tracks must be registered before muxing starts." }
        val track = muxer.addTrack(format)
        trackIndexes.add(track)
        return track
    }

    @Synchronized
    fun startMuxer() {
        check(!closed.get()) { "Render session is closed." }
        check(!muxerStarted) { "Muxer has already started." }
        check(trackIndexes.isNotEmpty()) { "At least one encoded track is required." }
        muxer.start()
        muxerStarted = true
    }

    @Synchronized
    fun writeSample(trackIndex: Int, encodedData: ByteBuffer, bufferInfo: MediaCodec.BufferInfo) {
        check(!closed.get() && muxerStarted) { "Muxer is not ready for samples." }
        require(trackIndex in trackIndexes) { "Track index was not registered by this session." }
        require(bufferInfo.offset >= 0 && bufferInfo.size >= 0)
        require(bufferInfo.offset + bufferInfo.size <= encodedData.capacity())
        muxer.writeSampleData(trackIndex, encodedData, bufferInfo)
    }

    /** Stops and publishes only a non-empty MP4. Caller must have drained EOS first. */
    @Synchronized
    fun finish(): File {
        check(!closed.get()) { "Render session is closed." }
        check(muxerStarted) { "Muxer was never started." }
        muxer.stop()
        muxerStarted = false
        releaseCodecs()
        check(partialFile.isFile && partialFile.length() > 0L) { "Muxer produced no output." }
        check(!finalFile.exists()) { "Refusing to overwrite an existing export." }
        check(partialFile.renameTo(finalFile)) { "Could not atomically publish the completed MP4." }
        closed.set(true)
        return finalFile
    }

    @Synchronized
    override fun close() {
        if (!closed.compareAndSet(false, true)) return
        if (muxerStarted) {
            try { muxer.stop() } catch (_: Exception) { }
            muxerStarted = false
        }
        releaseCodecs()
        partialFile.delete()
    }

    private fun releaseCodecs() {
        try { encoder.stop() } catch (_: Exception) { }
        try { encoder.release() } catch (_: Exception) { }
        try { inputSurface.release() } catch (_: Exception) { }
        try { muxer.release() } catch (_: Exception) { }
    }
}
