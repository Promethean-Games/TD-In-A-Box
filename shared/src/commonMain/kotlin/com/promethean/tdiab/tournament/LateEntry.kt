package com.promethean.tdiab.tournament

import com.promethean.tdiab.domain.*

/** Reopens only an automatic first-round bye and retracts its automatic advances. */
object LateEntry {
    fun eligibleByes(tournament: Tournament): List<Match> {
        if (!hasSupportedGraph(tournament)) return emptyList()
        return tournament.matches.filter { reopen(tournament, it.id) != null }
    }

    fun add(tournament: Tournament, player: Player, matchId: String?): DomainResult<Tournament> {
        if (player.id.isBlank() || player.displayName.isBlank()) {
            return DomainResult.Failure(DomainError.InvalidPlayer())
        }
        if (tournament.players.any { it.id == player.id } || tournament.entries.any { it.playerId == player.id }) {
            return DomainResult.Failure(DomainError.PlayerAlreadyAssigned("Player is already on this tournament roster."))
        }
        if (tournament.playerCapacity > 0 && tournament.players.size >= tournament.playerCapacity) {
            return DomainResult.Failure(DomainError.InvalidLateEntry("Tournament player capacity has been reached."))
        }
        if (!hasSupportedGraph(tournament) || matchId == null) {
            return DomainResult.Failure(DomainError.InvalidLateEntry("Select an eligible first-round BYE in a supported, generated bracket."))
        }
        val reopened = reopen(tournament, matchId)
            ?: return DomainResult.Failure(DomainError.InvalidLateEntry("This BYE is no longer available for late entry."))
        val entrant = if (tournament.format == TournamentFormat.CHIP_TOURNAMENT) {
            player.copy(chips = CHIP_STARTING_STACK)
        } else player
        val withMatch = tournament.copy(matches = reopened.map {
            if (it.id == matchId) it.copy(entrants = it.entrants + entrant.id, state = MatchState.READY) else it
        })
        val updated = TournamentRosterService.addLatePlayerToRoster(withMatch, entrant)
        if (updated is DomainResult.Failure) return updated
        val registered = (updated as DomainResult.Success).value
        return when (val finances = TournamentFinanceCalculator.calculate(registered)) {
            is DomainResult.Failure -> DomainResult.Failure(DomainError.InvalidLateEntry("Adjust the payout settings: ${finances.error.message}"))
            is DomainResult.Success -> {
                val payouts = finances.value.percentagePayouts
                if (payouts is PayoutCalculation.Invalid) {
                    DomainResult.Failure(DomainError.InvalidLateEntry("Adjust the payout settings: ${payouts.message}"))
                } else updated
            }
        }
    }

    private fun hasSupportedGraph(tournament: Tournament): Boolean {
        if (!tournament.bracketGenerated || tournament.status !in setOf(TournamentStatus.READY, TournamentStatus.ACTIVE) ||
            tournament.result != TournamentResult() || tournament.players.size < 2
        ) return false
        val engine = TournamentFormatEngineRegistry.forFormat(tournament.format) ?: return false
        val expected = (engine.generateBracket(tournament) as? DomainResult.Success)?.value ?: return false
        if (expected.matches.size != tournament.matches.size ||
            tournament.matches.map { it.id }.distinct().size != tournament.matches.size
        ) return false
        val actual = tournament.matches.associateBy { it.id }
        return expected.matches.all { reference ->
            val match = actual[reference.id] ?: return@all false
            match.round == reference.round && match.stage == reference.stage &&
                match.winnerDestination == reference.winnerDestination &&
                match.loserDestination == reference.loserDestination &&
                match.sourceDependencies == reference.sourceDependencies &&
                match.resolvedDependencies.distinct().size == match.resolvedDependencies.size &&
                match.resolvedDependencies.all { it in match.sourceDependencies }
        }
    }

    private fun reopen(tournament: Tournament, matchId: String): List<Match>? {
        val byId = tournament.matches.associateBy { it.id }
        val source = byId[matchId] ?: return null
        val stage = when (tournament.format) {
            TournamentFormat.SINGLE_ELIMINATION, TournamentFormat.DOUBLE_ELIMINATION -> MatchStage.WINNERS
            TournamentFormat.MODIFIED_ELIMINATION -> MatchStage.MODIFIED
            TournamentFormat.CHIP_TOURNAMENT -> MatchStage.CHIP
            else -> return null
        }
        val byeState = if (tournament.format == TournamentFormat.DOUBLE_ELIMINATION) MatchState.BYE else MatchState.COMPLETE
        if (source.round != 1 || source.stage != stage || source.state != byeState ||
            source.entrants.size != 1 || source.winnerId != source.entrants.single() ||
            source.loserId != null || source.result?.score != "BYE" ||
            source.result.winnerId != source.winnerId || source.result.loserId != null ||
            source.tableId != null || tournament.players.none { it.id == source.winnerId }
        ) return null

        // Any played or called descendant makes this slot unsafe, even through the losers bracket.
        val descendants = mutableSetOf<String>()
        val pending = listOfNotNull(source.winnerDestination, source.loserDestination).toMutableList()
        while (pending.isNotEmpty()) {
            val id = pending.removeAt(pending.lastIndex)
            if (!descendants.add(id)) continue
            val match = byId[id] ?: return null
            if (match.state in setOf(MatchState.CALLED, MatchState.IN_PROGRESS, MatchState.COMPLETE)) return null
            if (match.entrants.distinct().size != match.entrants.size || match.entrants.size > 2) return null
            if (match.state == MatchState.BYE) {
                if (tournament.format != TournamentFormat.DOUBLE_ELIMINATION ||
                    match.sourceDependencies.isEmpty() || match.sourceDependencies.any { it !in match.resolvedDependencies } ||
                    match.entrants.size > 1 || match.winnerId != match.entrants.singleOrNull() || match.loserId != null ||
                    (match.winnerId == null && match.result != null) ||
                    (match.winnerId != null && (match.result?.score != "BYE" || match.result.winnerId != match.winnerId))
                ) return null
            } else if (match.winnerId != null || match.loserId != null || match.result != null) return null
            match.winnerDestination?.let { pending.add(it) }
            match.loserDestination?.let { pending.add(it) }
        }

        val matches = byId.toMutableMap()
        if (tournament.format == TournamentFormat.DOUBLE_ELIMINATION) {
            val retract = mutableListOf(source)
            val visited = mutableSetOf<String>()
            while (retract.isNotEmpty()) {
                val old = retract.removeAt(retract.lastIndex)
                if (!visited.add(old.id)) continue
                for ((destination, suffix, entrant) in listOf(
                    Triple(old.winnerDestination, "W", old.winnerId),
                    Triple(old.loserDestination, "L", old.loserId)
                )) {
                    if (destination == null) continue
                    val target = matches[destination] ?: return null
                    val dependency = "${old.id}:$suffix"
                    if (dependency !in target.resolvedDependencies || (entrant != null && entrant !in target.entrants)) return null
                    if (target.state == MatchState.BYE) retract.add(target)
                    matches[destination] = target.copy(
                        entrants = if (entrant == null) target.entrants else target.entrants - entrant,
                        resolvedDependencies = target.resolvedDependencies - dependency,
                        winnerId = null, loserId = null, result = null, tableId = null, state = MatchState.PENDING
                    )
                }
            }
        } else {
            val destination = source.winnerDestination ?: return null
            val target = matches[destination] ?: return null
            if (source.winnerId !in target.entrants) return null
            matches[destination] = target.copy(
                entrants = target.entrants - source.winnerId,
                state = MatchState.PENDING,
                tableId = null
            )
        }
        matches[source.id] = source.copy(winnerId = null, loserId = null, result = null, state = MatchState.PENDING)
        return tournament.matches.map { matches.getValue(it.id) }
    }
}
