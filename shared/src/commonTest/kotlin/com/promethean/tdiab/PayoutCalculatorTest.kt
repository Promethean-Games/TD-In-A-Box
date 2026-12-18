package com.promethean.tdiab

import com.promethean.tdiab.domain.PayoutCalculation
import com.promethean.tdiab.domain.PayoutCalculator
import com.promethean.tdiab.domain.PayoutGroupAllocation
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs

class PayoutCalculatorTest {
    @Test
    fun allPositionCountsReconcile() {
        for (count in 1..24) {
            val groups = (0 until count).map {
                PayoutGroupAllocation(1, if (it == 0) 10_000L - (count - 1) * 100L else 100L)
            }
            val result = assertIs<PayoutCalculation.Valid>(PayoutCalculator.calculate(1_280_000, groups))
            assertEquals(1_280_000L, result.groups.sumOf { it.totalCents })
            assertEquals(count, result.groups.size)
        }
    }

    @Test
    fun tiedGroupsAreEqualAndAdjustmentGoesToFirst() {
        val result = assertIs<PayoutCalculation.Valid>(PayoutCalculator.calculate(
            25_000,
            listOf(PayoutGroupAllocation(1, 12_500), PayoutGroupAllocation(2, 12_500)),
            fixed = true
        ))
        assertEquals(6_300L, result.groups[1].individualCents)
        assertEquals(12_600L, result.groups[1].totalCents)
        assertEquals(12_400L, result.groups[0].individualCents)
        assertEquals(-100L, result.firstAdjustmentCents)
    }

    @Test
    fun invalidRoundingOrderIsRejected() {
        assertIs<PayoutCalculation.Invalid>(PayoutCalculator.calculate(
            100, listOf(PayoutGroupAllocation(1, 5000), PayoutGroupAllocation(1, 5000))
        ))
    }
}
