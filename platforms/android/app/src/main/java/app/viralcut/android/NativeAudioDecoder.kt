package app.viralcut.android

import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * Decodes one selected audio track locally with Android MediaCodec and writes
 * signed 16-bit little-endian PCM. The WAV header is finalized after decoding.
 */
internal class NativeAudioDecoder {
    data class Result(
        val pcmFile: File,
        val sampleRate: Int,
        val channelCount: Int,
        val frames: Long,
        val durationUs: Long,
        val pcmBytes: Long
    )

    interface Callbacks {
        fun onProgress(percent: Int, stage: String)
        fun isCancelled(): Boolean
    }

    fun decode(source: File, outputDirectory: File, callbacks: Callbacks): Result {
        require(source.isFile && source.length() > 0L) { "The source video is missing or empty." }
        require(outputDirectory.exists() || outputDirectory.mkdirs()) { "Could not create audio output directory." }
        val extractor = MediaExtractor()
        var codec: MediaCodec? = null
        val wavFile = File(outputDirectory, "audio-pcm.wav")
        var completed = false
        var output: BufferedOutputStream? = null
        try {
            extractor.setDataSource(source.absolutePath)
            val audioTrack = (0 until extractor.trackCount).firstOrNull { index ->
                extractor.getTrackFormat(index).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true
            } ?: error("No supported audio track was found in the imported video.")
            val format = extractor.getTrackFormat(audioTrack)
            val mime = format.getString(MediaFormat.KEY_MIME) ?: error("Audio codec information is missing.")
            val durationUs = if (format.containsKey(MediaFormat.KEY_DURATION)) format.getLong(MediaFormat.KEY_DURATION) else 0L
            extractor.selectTrack(audioTrack)
            codec = MediaCodec.createDecoderByType(mime)
            codec.configure(format, null, null, 0)
            codec.start()

            val pcm = FileOutputStream(wavFile)
            output = BufferedOutputStream(pcm, OUTPUT_BUFFER_BYTES)
            output.write(ByteArray(WAV_HEADER_BYTES))
            val info = MediaCodec.BufferInfo()
            var inputEnded = false
            var outputEnded = false
            var sampleRate = format.getInteger(MediaFormat.KEY_SAMPLE_RATE)
            var channels = format.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
            var pcmBytes = 0L
            var lastProgress = -1
            var idlePolls = 0

            while (!outputEnded) {
                if (callbacks.isCancelled() || Thread.currentThread().isInterrupted) {
                    throw InterruptedException("Native audio decoding was cancelled.")
                }
                var madeProgress = false
                if (!inputEnded) {
                    val inputIndex = codec.dequeueInputBuffer(CODEC_TIMEOUT_US)
                    if (inputIndex >= 0) {
                        val inputBuffer = codec.getInputBuffer(inputIndex) ?: error("Audio decoder input buffer is unavailable.")
                        inputBuffer.clear()
                        val sampleSize = extractor.readSampleData(inputBuffer, 0)
                        if (sampleSize < 0) {
                            codec.queueInputBuffer(inputIndex, 0, 0, 0L, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                            inputEnded = true
                        } else {
                            val timeUs = extractor.sampleTime.coerceAtLeast(0L)
                            codec.queueInputBuffer(inputIndex, 0, sampleSize, timeUs, extractor.sampleFlags and MediaCodec.BUFFER_FLAG_KEY_FRAME)
                            extractor.advance()
                        }
                        madeProgress = true
                    }
                }

                val outputIndex = codec.dequeueOutputBuffer(info, CODEC_TIMEOUT_US)
                when {
                    outputIndex >= 0 -> {
                        val buffer = codec.getOutputBuffer(outputIndex)
                        if (buffer != null && info.size > 0) {
                            buffer.position(info.offset)
                            buffer.limit(info.offset + info.size)
                            val outFormat = codec.outputFormat
                            sampleRate = outFormat.intOr(MediaFormat.KEY_SAMPLE_RATE, sampleRate)
                            channels = outFormat.intOr(MediaFormat.KEY_CHANNEL_COUNT, channels)
                            val encoding = outFormat.intOr(MediaFormat.KEY_PCM_ENCODING, android.media.AudioFormat.ENCODING_PCM_16BIT)
                            pcmBytes += writePcm16(buffer.slice(), encoding, output)
                            val percent = if (durationUs > 0L) ((info.presentationTimeUs * 100L / durationUs).coerceIn(0L, 99L)).toInt() else -1
                            if (percent >= 0 && percent != lastProgress) {
                                lastProgress = percent
                                callbacks.onProgress(percent, "Decoding audio to local PCM")
                            }
                        }
                        outputEnded = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
                        codec.releaseOutputBuffer(outputIndex, false)
                        madeProgress = true
                    }
                    outputIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                        val outFormat = codec.outputFormat
                        sampleRate = outFormat.intOr(MediaFormat.KEY_SAMPLE_RATE, sampleRate)
                        channels = outFormat.intOr(MediaFormat.KEY_CHANNEL_COUNT, channels)
                        madeProgress = true
                    }
                    outputIndex == MediaCodec.INFO_TRY_AGAIN_LATER -> Unit
                }
                if (madeProgress) idlePolls = 0 else {
                    idlePolls++
                    if (idlePolls > MAX_IDLE_POLLS) error("Audio decoder stopped producing data before reaching end of stream.")
                }
            }

            output.flush()
            output.close()
            output = null
            require(sampleRate in 8_000..192_000) { "The decoded audio sample rate is not supported." }
            require(channels in 1..8) { "The decoded audio channel count is not supported." }
            require(pcmBytes > 0L && pcmBytes <= MAX_WAV_DATA_BYTES) { "The decoded PCM audio is empty or exceeds the WAV size limit." }
            writeWavHeader(wavFile, pcmBytes, sampleRate, channels)
            val frames = pcmBytes / (channels.toLong() * 2L)
            callbacks.onProgress(100, "Local audio decoding complete")
            completed = true
            return Result(wavFile, sampleRate, channels, frames, durationUs, pcmBytes)
        } finally {
            try { output?.close() } catch (_: Exception) {}
            try { codec?.stop() } catch (_: Exception) {}
            try { codec?.release() } catch (_: Exception) {}
            extractor.release()
            if (!completed) wavFile.delete()
        }
    }

    private fun writePcm16(input: ByteBuffer, encoding: Int, output: BufferedOutputStream): Long {
        input.order(ByteOrder.LITTLE_ENDIAN)
        val converted = ByteBuffer.allocate(minOf(input.remaining() * 2, CONVERSION_BUFFER_BYTES)).order(ByteOrder.LITTLE_ENDIAN)
        var written = 0L
        when (encoding) {
            android.media.AudioFormat.ENCODING_PCM_16BIT -> {
                val chunk = ByteArray(minOf(input.remaining(), COPY_BUFFER_BYTES))
                while (input.hasRemaining()) {
                    val count = minOf(input.remaining(), chunk.size)
                    input.get(chunk, 0, count)
                    output.write(chunk, 0, count)
                    written += count
                }
            }
            android.media.AudioFormat.ENCODING_PCM_FLOAT -> {
                while (input.remaining() >= 4) {
                    converted.clear()
                    val count = minOf(input.remaining() / 4, converted.capacity() / 2)
                    repeat(count) {
                        val sample = input.float.coerceIn(-1f, 1f)
                        val value = (sample * if (sample < 0f) 32768f else 32767f).toInt()
                        converted.putShort(value.toShort())
                    }
                    output.write(converted.array(), 0, count * 2)
                    written += count * 2L
                }
            }
            android.media.AudioFormat.ENCODING_PCM_8BIT -> {
                val chunk = ByteArray(minOf(input.remaining(), COPY_BUFFER_BYTES))
                while (input.hasRemaining()) {
                    val count = minOf(input.remaining(), chunk.size)
                    input.get(chunk, 0, count)
                    converted.clear()
                    repeat(count) { index -> converted.putShort((((chunk[index].toInt() and 0xff) - 128) shl 8).toShort()) }
                    output.write(converted.array(), 0, count * 2)
                    written += count * 2L
                }
            }
            else -> error("The device decoder returned an unsupported PCM encoding: $encoding")
        }
        return written
    }

    private fun writeWavHeader(file: File, dataBytes: Long, sampleRate: Int, channels: Int) {
        val byteRate = sampleRate.toLong() * channels * 2L
        val header = ByteBuffer.allocate(WAV_HEADER_BYTES).order(ByteOrder.LITTLE_ENDIAN)
        header.put("RIFF".toByteArray(Charsets.US_ASCII))
        header.putInt((36L + dataBytes).toInt())
        header.put("WAVE".toByteArray(Charsets.US_ASCII))
        header.put("fmt ".toByteArray(Charsets.US_ASCII))
        header.putInt(16)
        header.putShort(1)
        header.putShort(channels.toShort())
        header.putInt(sampleRate)
        header.putInt(byteRate.toInt())
        header.putShort((channels * 2).toShort())
        header.putShort(16)
        header.put("data".toByteArray(Charsets.US_ASCII))
        header.putInt(dataBytes.toInt())
        java.io.RandomAccessFile(file, "rw").use { raf ->
            raf.seek(0)
            raf.write(header.array())
            raf.fd.sync()
        }
    }

    private fun MediaFormat.intOr(key: String, fallback: Int): Int =
        if (containsKey(key)) getInteger(key) else fallback

    companion object {
        private const val CODEC_TIMEOUT_US = 10_000L
        private const val MAX_IDLE_POLLS = 30_000
        private const val WAV_HEADER_BYTES = 44
        private const val OUTPUT_BUFFER_BYTES = 256 * 1024
        private const val COPY_BUFFER_BYTES = 64 * 1024
        private const val CONVERSION_BUFFER_BYTES = 256 * 1024
        private const val MAX_WAV_DATA_BYTES = 0xffff_ffffL - WAV_HEADER_BYTES
    }
}
