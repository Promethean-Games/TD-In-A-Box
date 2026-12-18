package com.promethean.tdiab.replay

import java.io.File

internal data class ReplaySegment(
    val file: File,
    val startUs: Long,
    val endUs: Long,
    val bytes: Long
)

/**
 * Owns completed, independently playable segments. In-progress files are never published.
 * All operations, including copying a segment, are serialized against eviction.
 */
internal class ReplayWindow(
    private val maxDurationUs: Long,
    private val maxBytes: Long
) {
    private val segments = ArrayDeque<ReplaySegment>()
    private var bytes = 0L

    init {
        require(maxDurationUs > 0 && maxBytes > 0)
    }

    @Synchronized
    fun add(segment: ReplaySegment): Boolean {
        if (segment.bytes <= 0 || segment.bytes > maxBytes ||
            segment.endUs <= segment.startUs ||
            segment.endUs - segment.startUs > maxDurationUs ||
            (segments.isNotEmpty() && segment.startUs < segments.last().endUs)
        ) {
            check(!segment.file.exists() || segment.file.delete()) { "Cannot remove rejected replay segment" }
            return false
        }
        segments.addLast(segment)
        bytes += segment.bytes
        while (bytes > maxBytes ||
            segments.last().endUs - segments.first().startUs > maxDurationUs
        ) {
            val removed = segments.removeFirst()
            bytes -= removed.bytes
            check(!removed.file.exists() || removed.file.delete()) { "Cannot evict replay segment" }
        }
        return true
    }

    @Synchronized
    fun snapshot(): List<ReplaySegment> = segments.toList()

    @Synchronized
    fun copyLatest(destination: File): Boolean {
        val latest = segments.lastOrNull() ?: return false
        return try {
            if (latest.file.canonicalFile == destination.canonicalFile) return false
            latest.file.inputStream().use { input ->
                destination.outputStream().use { output -> input.copyTo(output) }
            }
            true
        } catch (_: Exception) {
            destination.delete()
            false
        }
    }

    @Synchronized
    fun clear() {
        segments.forEach { it.file.delete() }
        segments.clear()
        bytes = 0
    }
}
