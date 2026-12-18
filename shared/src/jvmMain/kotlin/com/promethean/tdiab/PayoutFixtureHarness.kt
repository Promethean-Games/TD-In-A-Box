package com.promethean.tdiab

import com.promethean.tdiab.domain.PayoutCalculation
import com.promethean.tdiab.domain.PayoutCalculator
import com.promethean.tdiab.domain.PayoutGroupAllocation
import kotlinx.serialization.json.*
import java.io.File

fun main(args: Array<String>) {
    val fixtures = Json.parseToJsonElement(File(args.single()).readText()).jsonArray
    for (item in fixtures) {
        val fixture = item.jsonObject
        val groups = fixture.getValue("groups").jsonArray.map {
            PayoutGroupAllocation(it.jsonObject.getValue("recipients").jsonPrimitive.int, it.jsonObject.getValue("allocation").jsonPrimitive.long)
        }
        val result = PayoutCalculator.calculate(
            fixture.getValue("poolCents").jsonPrimitive.long,
            groups,
            fixture.getValue("mode").jsonPrimitive.content == "fixed"
        )
        val label = fixture.getValue("name").jsonPrimitive.content
        if (fixture["error"]?.jsonPrimitive?.boolean == true) {
            check(result is PayoutCalculation.Invalid) { "$label should be invalid" }
        } else {
            check(result is PayoutCalculation.Valid) { "$label should be valid: $result" }
            val expected = fixture.getValue("expectedCents").jsonArray.map { it.jsonPrimitive.long }
            check(result.groups.map { it.individualCents } == expected) { "$label: ${result.groups}" }
            check(result.firstAdjustmentCents == fixture.getValue("adjustmentCents").jsonPrimitive.long) { label }
        }
    }
    println("Validated ${fixtures.size} shared payout fixtures.")
}
