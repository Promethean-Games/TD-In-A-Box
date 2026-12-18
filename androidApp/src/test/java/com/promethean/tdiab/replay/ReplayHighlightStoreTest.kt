package com.promethean.tdiab.replay

import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.UUID

class ReplayHighlightStoreTest {
    private val directory = File("build/replay-highlight-test-${UUID.randomUUID()}")

    @Before
    fun setUp() {
        check(directory.mkdirs())
    }

    @After
    fun tearDown() {
        directory.deleteRecursively()
    }

    @Test
    fun listsExportsAndDeletesOnlyNamedHighlights() {
        val name = "${UUID.randomUUID()}.mp4"
        File(directory, name).writeBytes(byteArrayOf(1, 2, 3))
        File(directory, "unfinished.pending").writeText("incomplete")
        File(directory, "other.txt").writeText("not a highlight")
        val store = ReplayHighlightStore(directory)

        assertFalse(File(directory, "unfinished.pending").exists())
        assertEquals(listOf(name), store.list().map { it.name })
        val output = ByteArrayOutputStream()
        assertTrue(store.export(name, output))
        assertArrayEquals(byteArrayOf(1, 2, 3), output.toByteArray())
        assertFalse(store.export("../other.txt", output))
        assertFalse(store.delete("../other.txt"))
        assertTrue(store.delete(name))
        assertTrue(store.list().isEmpty())
    }
}
