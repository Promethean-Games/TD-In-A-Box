package com.promethean.tdiab.domain

data class PayoutGroupAllocation(val recipients: Int, val allocation: Long)
data class CalculatedPayoutGroup(val firstPosition: Int, val recipients: Int, val individualCents: Long, val totalCents: Long)
sealed class PayoutCalculation {
    data class Valid(val groups: List<CalculatedPayoutGroup>, val firstAdjustmentCents: Long, val totalCents: Long) : PayoutCalculation()
    data class Invalid(val message: String) : PayoutCalculation()
}

object PayoutCalculator {
    fun calculate(poolCents: Long, groups: List<PayoutGroupAllocation>, fixed: Boolean = false): PayoutCalculation {
        if (poolCents !in 0..1_000_000_000L) return PayoutCalculation.Invalid("Invalid prize pool.")
        if (groups.isEmpty() || groups.first().recipients != 1 ||
            groups.any { it.recipients !in 1..128 || it.allocation < 0 || it.allocation > 1_000_000_000L }
        ) return PayoutCalculation.Invalid("Invalid payout groups.")
        val total = groups.sumOf { it.allocation }
        if (total != if (fixed) poolCents else 10_000L) return PayoutCalculation.Invalid("Allocations do not match the prize pool.")
        var position = 1
        val result = groups.mapIndexed { index, group ->
            val numerator = if (fixed) group.allocation else poolCents * group.allocation
            val denominator = (if (fixed) 1L else 10_000L) * group.recipients
            val cents = if (index == 0) 0L else ((numerator + denominator * 50) / (denominator * 100)) * 100
            CalculatedPayoutGroup(position, group.recipients, cents, cents * group.recipients).also {
                position += group.recipients
            }
        }.toMutableList()
        val first = poolCents - result.drop(1).sumOf { it.totalCents }
        if (first < 0) return PayoutCalculation.Invalid("Rounded payouts exceed the prize pool.")
        result[0] = result[0].copy(individualCents = first, totalCents = first)
        if (poolCents > 0 && result.any { it.individualCents == 0L }) {
            return PayoutCalculation.Invalid("The prize pool is too small to pay every selected position.")
        }
        if (result.zipWithNext().any { (higher, lower) -> higher.individualCents < lower.individualCents }) {
            return PayoutCalculation.Invalid("Rounded payouts do not preserve placement order.")
        }
        val numerator = if (fixed) groups[0].allocation else poolCents * groups[0].allocation
        val denominator = if (fixed) 1L else 10_000L
        val intendedFirst = (numerator + denominator / 2) / denominator
        return PayoutCalculation.Valid(result, first - intendedFirst, poolCents)
    }
}
