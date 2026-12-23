package com.promethean.tdiab

internal class SenderRetryBackoff(
    private val initialMs: Long = 1_500,
    private val maximumMs: Long = 30_000
) {
    private var nextMs = initialMs

    fun nextDelayMs(): Long {
        val result = nextMs
        nextMs = if (nextMs >= maximumMs / 2) maximumMs else nextMs * 2
        return result
    }

    fun reset() {
        nextMs = initialMs
    }
}
