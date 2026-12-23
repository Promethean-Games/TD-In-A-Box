package com.promethean.tdiab

import org.junit.Assert.assertEquals
import org.junit.Test

class SenderRetryBackoffTest {
    @Test
    fun increasesAndCapsRepeatedRetries() {
        val backoff = SenderRetryBackoff()
        assertEquals(
            listOf(1_500L, 3_000L, 6_000L, 12_000L, 24_000L, 30_000L, 30_000L),
            List(7) { backoff.nextDelayMs() }
        )
    }

    @Test
    fun resetRestartsDelayAfterRecovery() {
        val backoff = SenderRetryBackoff()
        repeat(5) { backoff.nextDelayMs() }
        backoff.reset()
        assertEquals(1_500L, backoff.nextDelayMs())
        assertEquals(3_000L, backoff.nextDelayMs())
    }
}
