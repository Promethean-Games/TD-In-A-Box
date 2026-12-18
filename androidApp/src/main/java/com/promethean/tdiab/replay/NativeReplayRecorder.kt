package com.promethean.tdiab.replay

import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMuxer
import org.webrtc.VideoFrame
import org.webrtc.VideoSink
import java.io.File
import java.nio.ByteBuffer
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.UUID

/**
 * Experimental second encoder; not attached to the live sender. Retaining a WebRTC
 * texture can stall its source, so this must not be enabled without a non-blocking
 * frame-copy path and device validation. The owner must detach it before closing.
 * No entitlement is inferred here.
 */
internal class NativeReplayRecorder(
    private val directory: File,
    private val onFailure: (String) -> Unit
) : VideoSink, AutoCloseable {
    private val running = AtomicBoolean(true)
    private val pending = ArrayBlockingQueue<VideoFrame>(1)
    private val window = ReplayWindow(30_000_000L, 32L * 1024 * 1024)
    private val worker: Thread

    init {
        require(directory.isDirectory || directory.mkdirs())
        // This directory is exclusively owned by one recorder session.
        require(directory.listFiles()?.isEmpty() == true)
        worker = Thread(::runEncoder, "TDIAB-ReplayEncoder").apply { start() }
    }

    override fun onFrame(frame: VideoFrame) {
        if (!running.get()) return
        frame.retain()
        if (!pending.offer(frame)) {
            frame.release()
        } else if (!running.get() && pending.remove(frame)) {
            frame.release()
        }
    }

    fun availableSegments(): List<ReplaySegment> = window.snapshot()

    /** Copies only a finalized segment, never the active encoder output. */
    fun copyLatest(destination: File): Boolean = window.copyLatest(destination)

    override fun close() {
        running.set(false)
        // The worker owns the encoder and releases it without blocking the camera or UI.
    }

    private fun runEncoder() {
        var writer: SegmentWriter? = null
        try {
            while (running.get()) {
                val frame = pending.poll(100, TimeUnit.MILLISECONDS) ?: continue
                try {
                    if (!running.get()) continue
                    val width = frame.buffer.width
                    val height = frame.buffer.height
                    val nowUs = frame.timestampNs / 1_000
                    val current = writer
                    if (current != null &&
                        (nowUs - current.startUs >= SEGMENT_US ||
                            nowUs <= current.lastInputUs ||
                            width != current.width || height != current.height ||
                            frame.rotation != current.rotation)
                    ) {
                        finish(current)
                        writer = null
                    }
                    if (writer == null) {
                        writer = SegmentWriter(directory, width, height, frame.rotation, nowUs)
                    }
                    writer.encode(frame, nowUs)
                } finally {
                    frame.release()
                }
            }
        } catch (error: Exception) {
            running.set(false)
            runCatching { onFailure(error.message ?: "Replay encoder unavailable") }
        } finally {
            pending.poll()?.release()
            writer?.abort()
            window.clear()
            directory.listFiles()?.forEach { it.delete() }
            directory.delete()
        }
    }

    private fun finish(writer: SegmentWriter) {
        val segment = writer.finish()
        if (segment != null) window.add(segment)
    }

    private companion object {
        const val SEGMENT_US = 5_000_000L
    }
}

private class SegmentWriter(
    directory: File,
    val width: Int,
    val height: Int,
    val rotation: Int,
    val startUs: Long
) {
    var lastInputUs: Long = startUs - 1
        private set
    private val file = File(directory, "segment-${UUID.randomUUID()}.mp4")
    private var codec: MediaCodec? = null
    private var muxer: MediaMuxer? = null
    private var muxerStarted = false
    private var trackIndex = -1
    private var lastOutputUs = -1L
    private var samples = 0
    private var bytes = 0L

    init {
        try {
            require(width > 0 && height > 0 && width % 2 == 0 && height % 2 == 0)
            val name = MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos.firstOrNull { info ->
                info.isEncoder && info.supportedTypes.any { it.equals(MIME, ignoreCase = true) } &&
                    info.getCapabilitiesForType(MIME).colorFormats.contains(
                        MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible
                    )
            }?.name ?: error("No compatible AVC encoder")
            val format = MediaFormat.createVideoFormat(MIME, width, height).apply {
                setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatYUV420Flexible)
                setInteger(MediaFormat.KEY_BIT_RATE, 2_000_000)
                setInteger(MediaFormat.KEY_FRAME_RATE, 30)
                setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
            }
            codec = MediaCodec.createByCodecName(name).also {
                it.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
                it.start()
            }
            muxer = MediaMuxer(file.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4).also {
                it.setOrientationHint(rotation)
            }
        } catch (error: Exception) {
            abort()
            throw error
        }
    }

    fun encode(frame: VideoFrame, timestampUs: Long) {
        val encoder = checkNotNull(codec)
        drain(false)
        val index = encoder.dequeueInputBuffer(0)
        if (index < 0) return
        val image = encoder.getInputImage(index) ?: error("Encoder does not expose YUV input planes")
        val i420 = frame.buffer.toI420() ?: error("Cannot convert camera frame")
        try {
            val source = arrayOf(i420.dataY, i420.dataU, i420.dataV)
            val strides = intArrayOf(i420.strideY, i420.strideU, i420.strideV)
            for (plane in 0..2) {
                val planeWidth = if (plane == 0) width else width / 2
                val planeHeight = if (plane == 0) height else height / 2
                val dest = image.planes[plane]
                copyPlane(source[plane], strides[plane], dest.buffer, dest.rowStride, dest.pixelStride, planeWidth, planeHeight)
            }
        } finally {
            i420.release()
            image.close()
        }
        encoder.queueInputBuffer(index, 0, width * height * 3 / 2, timestampUs - startUs, 0)
        lastInputUs = timestampUs
        drain(false)
    }

    fun finish(): ReplaySegment? {
        try {
            val encoder = checkNotNull(codec)
            val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(750)
            var input = encoder.dequeueInputBuffer(10_000)
            while (input < 0 && System.nanoTime() < deadline) {
                drain(false)
                input = encoder.dequeueInputBuffer(10_000)
            }
            check(input >= 0) { "Replay encoder did not accept end of stream" }
            encoder.queueInputBuffer(input, 0, 0, (lastInputUs - startUs + 1).coerceAtLeast(0), MediaCodec.BUFFER_FLAG_END_OF_STREAM)
            while (!drain(true) && System.nanoTime() < deadline) { }
            check(sawEnd) { "Replay encoder did not finish" }
            release()
            if (samples < 2 || lastOutputUs <= 0 || file.length() > MAX_SEGMENT_BYTES || !isPlayable(file)) {
                file.delete()
                return null
            }
            return ReplaySegment(file, startUs, startUs + lastOutputUs, file.length())
        } catch (error: Exception) {
            abort()
            throw error
        }
    }

    private var sawEnd = false
    private fun drain(wait: Boolean): Boolean {
        val encoder = checkNotNull(codec)
        val info = MediaCodec.BufferInfo()
        while (true) {
            when (val index = encoder.dequeueOutputBuffer(info, if (wait) 10_000 else 0)) {
                MediaCodec.INFO_TRY_AGAIN_LATER -> return sawEnd
                MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                    check(!muxerStarted)
                    trackIndex = checkNotNull(muxer).addTrack(encoder.outputFormat)
                    checkNotNull(muxer).start()
                    muxerStarted = true
                }
                else -> if (index >= 0) {
                    try {
                        if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
                            check(muxerStarted)
                            check(samples > 0 || info.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME != 0) {
                                "Replay segment does not start with a keyframe"
                            }
                            check(info.presentationTimeUs > lastOutputUs)
                            bytes += info.size
                            check(bytes <= MAX_SEGMENT_BYTES) { "Replay segment exceeded its size limit" }
                            val buffer = checkNotNull(encoder.getOutputBuffer(index))
                            checkNotNull(muxer).writeSampleData(trackIndex, buffer, info)
                            lastOutputUs = info.presentationTimeUs
                            samples++
                        }
                        if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) sawEnd = true
                    } finally {
                        encoder.releaseOutputBuffer(index, false)
                    }
                    if (sawEnd) return true
                }
            }
        }
    }

    fun abort() {
        release()
        file.delete()
    }

    private fun release() {
        codec?.let { runCatching { it.stop() }; runCatching { it.release() } }
        codec = null
        muxer?.let {
            if (muxerStarted) runCatching { it.stop() }
            runCatching { it.release() }
        }
        muxer = null
        muxerStarted = false
    }

    private companion object {
        const val MIME = "video/avc"
        const val MAX_SEGMENT_BYTES = 8L * 1024 * 1024

        fun copyPlane(src: ByteBuffer, srcStride: Int, dst: ByteBuffer, dstStride: Int, pixelStride: Int, width: Int, height: Int) {
            val sourceOffset = src.position()
            val destinationOffset = dst.position()
            for (row in 0 until height) {
                for (column in 0 until width) {
                    dst.put(destinationOffset + row * dstStride + column * pixelStride, src.get(sourceOffset + row * srcStride + column))
                }
            }
        }

        fun isPlayable(file: File): Boolean {
            val extractor = MediaExtractor()
            return try {
                extractor.setDataSource(file.absolutePath)
                val index = (0 until extractor.trackCount).firstOrNull {
                    extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("video/") == true
                } ?: return false
                extractor.selectTrack(index)
                extractor.sampleTime >= 0 && extractor.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC != 0
            } catch (_: Exception) {
                false
            } finally {
                extractor.release()
            }
        }
    }
}
