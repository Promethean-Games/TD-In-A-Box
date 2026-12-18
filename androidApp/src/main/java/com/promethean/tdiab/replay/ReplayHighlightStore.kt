package com.promethean.tdiab.replay

import java.io.File
import java.io.OutputStream
import java.util.UUID

/**
 * Private on-device storage for explicitly saved finalized segments.
 * The owner is responsible for entitlement checks and account isolation.
 */
internal class ReplayHighlightStore(private val directory: File) {
    init {
        require(directory.isDirectory || directory.mkdirs())
        directory.listFiles { file -> file.name.endsWith(".pending") }?.forEach { it.delete() }
    }

    @Synchronized
    fun list(): List<File> = directory.listFiles { file ->
        file.isFile && file.name.matches(HIGHLIGHT_NAME)
    }?.sortedBy { it.name } ?: emptyList()

    @Synchronized
    fun saveLatest(recorder: NativeReplayRecorder): File? {
        val saved = list()
        if (saved.size >= MAX_HIGHLIGHTS || saved.sumOf { it.length() } + MAX_SEGMENT_BYTES > MAX_BYTES) {
            return null
        }
        val id = UUID.randomUUID().toString()
        val pending = File(directory, "$id.pending")
        val result = File(directory, "$id.mp4")
        try {
            if (!recorder.copyLatest(pending) || pending.length() <= 0 ||
                pending.length() > MAX_SEGMENT_BYTES || !pending.renameTo(result)
            ) return null
            return result
        } finally {
            pending.delete()
        }
    }

    @Synchronized
    fun export(name: String, output: OutputStream): Boolean {
        val file = list().firstOrNull { it.name == name } ?: return false
        return try {
            file.inputStream().use { it.copyTo(output) }
            true
        } catch (_: Exception) {
            false
        }
    }

    @Synchronized
    fun delete(name: String): Boolean =
        list().firstOrNull { it.name == name }?.delete() == true

    private companion object {
        val HIGHLIGHT_NAME = Regex("[0-9a-f-]{36}\\.mp4")
        const val MAX_HIGHLIGHTS = 16
        const val MAX_SEGMENT_BYTES = 8L * 1024 * 1024
        const val MAX_BYTES = 128L * 1024 * 1024
    }
}
