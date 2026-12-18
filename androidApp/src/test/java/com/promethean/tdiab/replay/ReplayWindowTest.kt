package com.promethean.tdiab.replay

import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import java.io.File
import java.util.UUID

class ReplayWindowTest {
    private val directory = File("build/replay-window-test-${UUID.randomUUID()}")

    @Before
    fun setUp() {
        check(directory.mkdirs())
    }

    @After
    fun tearDown() {
        directory.deleteRecursively()
    }

    private fun segment(name: String, start: Long, end: Long, bytes: Int): ReplaySegment {
        val file = File(directory, name).apply { writeBytes(ByteArray(bytes) { 42 }) }
        return ReplaySegment(file, start, end, bytes.toLong())
    }

    @Test
    fun evictsByBytesAndDeletesOldFiles() {
        val window = ReplayWindow(30, 10)
        val first = segment("first", 0, 5, 6)
        val second = segment("second", 5, 10, 6)
        assertTrue(window.add(first))
        assertTrue(window.add(second))
        assertEquals(listOf(second), window.snapshot())
        assertFalse(first.file.exists())
        window.clear()
        assertFalse(second.file.exists())
    }

    @Test
    fun evictsByTimeIncludingGaps() {
        val window = ReplayWindow(10, 100)
        val first = segment("first", 0, 5, 1)
        val second = segment("second", 12, 15, 1)
        window.add(first)
        window.add(second)
        assertEquals(listOf(second), window.snapshot())
        assertFalse(first.file.exists())
    }

    @Test
    fun rejectsInvalidOversizedAndOverlappingSegments() {
        val window = ReplayWindow(10, 10)
        val valid = segment("valid", 0, 5, 3)
        assertTrue(window.add(valid))
        for (invalid in listOf(
            segment("oversized", 5, 10, 11),
            segment("too-long", 5, 16, 1),
            segment("overlap", 4, 8, 1),
            segment("empty-duration", 5, 5, 1),
            segment("empty-file", 5, 6, 0)
        )) {
            assertFalse(window.add(invalid))
            assertFalse(invalid.file.exists())
        }
        assertEquals(listOf(valid), window.snapshot())
    }

    @Test
    fun copiesOnlyCompletedSegmentAndSurvivesEviction() {
        val window = ReplayWindow(10, 10)
        val copy = File(directory, "saved")
        assertFalse(window.copyLatest(copy))
        val first = segment("first", 0, 5, 6)
        window.add(first)
        assertFalse(window.copyLatest(first.file))
        assertTrue(window.copyLatest(copy))
        window.add(segment("second", 5, 10, 6))
        assertEquals(6, copy.length())
        assertArrayEquals(ByteArray(6) { 42 }, copy.readBytes())
    }
}
