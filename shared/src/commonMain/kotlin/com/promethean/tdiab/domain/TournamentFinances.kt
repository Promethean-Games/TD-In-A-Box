package com.promethean.tdiab.domain

import kotlin.math.abs
import kotlin.math.round

data class TournamentFinances(
    val entryFeesCents: Long,
    val greenFeesCents: Long,
    val prizePoolCents: Long,
    val percentagePayouts: PayoutCalculation?,
    val fixedPayoutsCents: Map<Int, Long>
)

/**
 * Roster-based projections, not payment records. Green fees are included in the entry fee
 * and excluded from the prize pool. Legacy payoutStructure amounts remain fixed.
 */
object TournamentFinanceCalculator {
    fun calculate(tournament: Tournament, participantCount: Int = tournament.players.size): DomainResult<TournamentFinances> {
        fun invalid(message: String): DomainResult.Failure =
            DomainResult.Failure(DomainError.InvalidTournamentConfiguration(message))
        fun cents(amount: Double): Long? {
            val scaled = amount * 100
            if (!scaled.isFinite() || scaled < 0 || scaled > 1_000_000_000 ||
                abs(scaled - round(scaled)) > 0.000001) return null
            return round(scaled).toLong()
        }
        val entry = cents(tournament.entryFee) ?: return invalid("Entry fee must be non-negative whole cents.")
        val green = cents(tournament.greenFee) ?: return invalid("Green fee must be non-negative whole cents.")
        val added = cents(tournament.addedMoney) ?: return invalid("Added money must be non-negative whole cents.")
        val deductions = cents(tournament.deductions) ?: return invalid("Deductions must be non-negative whole cents.")
        if (green > entry) return invalid("Green fee cannot exceed the entry fee.")
        if (participantCount < 0 || participantCount > 1_000_000) return invalid("Invalid participant count.")
        val count = participantCount.toLong()
        val pool = (entry - green) * count + added - deductions
        if (pool !in 0..1_000_000_000L) return invalid("Prize pool is negative or exceeds the supported limit.")
        val fixed = mutableMapOf<Int, Long>()
        for ((position, amount) in tournament.payoutStructure) {
            if (position < 1) return invalid("Invalid fixed payout position.")
            fixed[position] = cents(amount) ?: return invalid("Fixed payouts must be non-negative whole cents.")
        }

        if (fixed.isNotEmpty() && tournament.payoutBasisPoints.isNotEmpty()) {
            return invalid("Choose either fixed or percentage payouts.")
        }
        val percentages = tournament.payoutBasisPoints
        val payout = if (percentages.isEmpty()) null else {
            if (percentages.any { it !in 0..10_000 } || percentages.sumOf { it.toLong() } != 10_000L) {
                PayoutCalculation.Invalid("Payout percentages must total 100%.")
            } else if (count == 0L) {
                null
            } else if (percentages.size > count) {
                PayoutCalculation.Invalid("Paid positions cannot exceed registered participants.")
            } else {
                val groups = mutableListOf<PayoutGroupAllocation>()
                var remaining = count.toInt()
                var groupSize = 1
                var position = 0
                while (remaining > 0 && position < percentages.size) {
                    val size = minOf(groupSize, remaining)
                    if (position + size > percentages.size) break
                    groups.add(PayoutGroupAllocation(size, percentages.subList(position, position + size).sumOf { it.toLong() }))
                    position += size
                    remaining -= size
                    if (tournament.format == TournamentFormat.DOUBLE_ELIMINATION) {
                        if (groups.size >= 4 && groups.size % 2 == 0) groupSize *= 2
                    } else if (groups.size >= 2) groupSize *= 2
                }
                if (position != percentages.size) {
                    PayoutCalculation.Invalid("Payout cutoff splits a tied placement group.")
                } else PayoutCalculator.calculate(pool, groups)
            }
        }
        return DomainResult.Success(TournamentFinances(entry * count, green * count, pool, payout, fixed))
    }
}

data class TournamentPayoutSettings(
    val entryFee: Double,
    val greenFee: Double,
    val payoutBasisPoints: List<Int>
)

/** Changes financial settings only; validation may use the roster or a projected late entrant. */
object TournamentPayoutSettingsService {
    fun update(
        tournament: Tournament,
        settings: TournamentPayoutSettings,
        validateNextEntrant: Boolean = false,
        replaceFixedPayouts: Boolean = false
    ): DomainResult<Tournament> {
        if (tournament.status == TournamentStatus.COMPLETED) {
            return DomainResult.Failure(DomainError.TournamentConfigurationLocked("Completed tournament payouts cannot be edited."))
        }
        if (tournament.payoutStructure.isNotEmpty()) {
            if (!replaceFixedPayouts && settings.payoutBasisPoints.isNotEmpty()) {
                return DomainResult.Failure(DomainError.InvalidTournamentConfiguration("Confirm replacing fixed payouts before adding percentages."))
            }
            if (replaceFixedPayouts && settings.payoutBasisPoints.isEmpty()) {
                return DomainResult.Failure(DomainError.InvalidTournamentConfiguration("Enter percentages to replace fixed payouts."))
            }
        }
        val updated = tournament.copy(
            entryFee = settings.entryFee,
            greenFee = settings.greenFee,
            payoutBasisPoints = settings.payoutBasisPoints.toList(),
            payoutStructure = if (replaceFixedPayouts) emptyMap() else tournament.payoutStructure
        )
        val count = tournament.players.size + if (validateNextEntrant) 1 else 0
        return when (val result = TournamentFinanceCalculator.calculate(updated, count)) {
            is DomainResult.Failure -> result
            is DomainResult.Success -> {
                val payouts = result.value.percentagePayouts
                if (payouts is PayoutCalculation.Invalid) {
                    DomainResult.Failure(DomainError.InvalidTournamentConfiguration(payouts.message))
                } else DomainResult.Success(updated)
            }
        }
    }
}
