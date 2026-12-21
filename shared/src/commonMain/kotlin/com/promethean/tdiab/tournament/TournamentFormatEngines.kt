package com.promethean.tdiab.tournament

import com.promethean.tdiab.domain.DomainError
import com.promethean.tdiab.domain.DomainResult
import com.promethean.tdiab.domain.Match
import com.promethean.tdiab.domain.MatchResult
import com.promethean.tdiab.domain.MatchStage
import com.promethean.tdiab.domain.MatchState
import com.promethean.tdiab.domain.Player
import com.promethean.tdiab.domain.PlayerStatus
import com.promethean.tdiab.domain.RegistrationState
import com.promethean.tdiab.domain.CheckInState
import com.promethean.tdiab.domain.Tournament
import com.promethean.tdiab.domain.TournamentFormat
import com.promethean.tdiab.domain.TournamentPhase
import com.promethean.tdiab.domain.TournamentResult
import com.promethean.tdiab.domain.TournamentStatus

internal const val CHIP_STARTING_STACK = 100

interface TournamentFormatEngine {
    fun generateBracket(tournament: Tournament): DomainResult<Tournament>
    fun completeMatch(tournament: Tournament, matchId: String, winnerId: String, score: String = ""): DomainResult<Tournament>
    fun correctMatchResult(tournament: Tournament, matchId: String, winnerId: String, score: String = ""): DomainResult<Tournament>
}

object TournamentFormatEngineRegistry {
    fun forFormat(format: TournamentFormat): TournamentFormatEngine? {
        return when (format) {
            TournamentFormat.SINGLE_ELIMINATION -> SingleEliminationFormatEngine
            TournamentFormat.DOUBLE_ELIMINATION -> DoubleEliminationFormatEngine
            TournamentFormat.RESET_FINAL -> null
            TournamentFormat.MODIFIED_ELIMINATION -> ModifiedEliminationFormatEngine
            TournamentFormat.CHIP_TOURNAMENT -> ChipTournamentFormatEngine
        }
    }
}

object SingleEliminationFormatEngine : TournamentFormatEngine {
    override fun generateBracket(tournament: Tournament): DomainResult<Tournament> {
        if (tournament.players.size < 2) {
            return DomainResult.Failure(DomainError.InvalidTournamentConfiguration("At least two players are required to generate a bracket."))
        }

        val players = tournament.players.sortedWith(compareBy<Player> { it.seed }.thenBy { it.id })
        var matches = buildWinnersBracket(players)
        matches.filter { it.winnerId != null }.forEach { matches = routeWinner(matches, it) }

        return DomainResult.Success(
            tournament.copy(
                players = players,
                seedOrder = players.map { it.id },
                matches = matches,
                bracketGenerated = true,
                currentRound = 1,
                status = TournamentStatus.READY,
                tournamentPhase = TournamentPhase.BRACKET,
                result = TournamentResult()
            )
        )
    }

    override fun completeMatch(tournament: Tournament, matchId: String, winnerId: String, score: String): DomainResult<Tournament> {
        val match = tournament.matches.firstOrNull { it.id == matchId }
            ?: return DomainResult.Failure(DomainError.InvalidMatch())

        val validEntrants = match.entrants.filter { it.isNotBlank() }
        if (winnerId !in validEntrants) {
            return DomainResult.Failure(DomainError.InvalidResult())
        }
        if (match.winnerId != null && match.winnerId != winnerId) {
            return DomainResult.Failure(DomainError.InvalidResult())
        }
        if (match.winnerId == winnerId && match.state == MatchState.COMPLETE) {
            return DomainResult.Success(tournament)
        }

        val loserId = validEntrants.firstOrNull { it != winnerId }
        val completedMatch = match.copy(
            winnerId = winnerId,
            loserId = loserId,
            state = MatchState.COMPLETE,
            result = MatchResult(winnerId = winnerId, loserId = loserId, score = score)
        )

        var updatedMatches = tournament.matches.map { if (it.id == matchId) completedMatch else it }
        updatedMatches = routeWinner(updatedMatches, completedMatch)

        val updatedPlayers = tournament.players.map { player ->
            when (player.id) {
                winnerId -> player.copy(
                    wins = player.wins + 1,
                    eliminated = false,
                    status = PlayerStatus.ACTIVE,
                    registrationState = RegistrationState.ACTIVE,
                    checkInState = if (player.checkInState == CheckInState.NOT_CHECKED_IN) CheckInState.CHECKED_IN else player.checkInState,
                    state = player.state
                )
                loserId -> player.copy(
                    losses = player.losses + 1,
                    eliminated = true,
                    status = PlayerStatus.ELIMINATED,
                    registrationState = RegistrationState.ELIMINATED
                )
                else -> player
            }
        }

        val finalMatch = updatedMatches.lastOrNull { it.winnerDestination == null }
        val tournamentCompleted = finalMatch != null && finalMatch.id == matchId && completedMatch.winnerId != null
        val result = if (tournamentCompleted) {
            TournamentResult(
                winnerId = winnerId,
                standings = buildStandings(updatedPlayers, winnerId)
            )
        } else {
            tournament.result
        }

        val status = if (tournamentCompleted) TournamentStatus.COMPLETED else tournament.status
        val phase = if (tournamentCompleted) TournamentPhase.RESULTS else TournamentPhase.MATCHES

        return DomainResult.Success(
            tournament.copy(
                matches = updatedMatches,
                players = updatedPlayers,
                result = result,
                status = status,
                tournamentPhase = phase,
                currentRound = maxOf(tournament.currentRound, match.round)
            )
        )
    }

    override fun correctMatchResult(tournament: Tournament, matchId: String, winnerId: String, score: String): DomainResult<Tournament> {
        return completeMatch(tournament, matchId, winnerId, score)
    }

    private fun buildWinnersBracket(players: List<Player>): List<Match> {
        val bracketSize = nextPowerOfTwo(players.size)
        val slots = players.map { it.id } + List(bracketSize - players.size) { null }
        val roundCount = roundCount(bracketSize)
        val matches = mutableListOf<Match>()

        for (round in 1..roundCount) {
            val matchCount = bracketSize / pow2(round)
            for (position in 1..matchCount) {
                val entrants = if (round == 1) {
                    val left = slots[position - 1]
                    val right = slots[bracketSize - position]
                    listOfNotNull(left, right)
                } else {
                    emptyList()
                }

                val byeWinner = if (round == 1 && entrants.size == 1) entrants.firstOrNull() else null
                val match = Match(
                    id = matchId(round, position),
                    round = round,
                    entrants = entrants,
                    winnerId = byeWinner,
                    loserId = null,
                    state = when {
                        byeWinner != null -> MatchState.COMPLETE
                        entrants.size >= 2 -> MatchState.PENDING
                        else -> MatchState.PENDING
                    },
                    stage = MatchStage.WINNERS,
                    result = if (byeWinner != null) MatchResult(winnerId = byeWinner, score = "BYE") else null,
                    winnerDestination = if (round < roundCount) matchId(round + 1, (position + 1) / 2) else null,
                    loserDestination = null
                )
                matches += match
            }
        }

        return matches
    }

    private fun routeWinner(matches: List<Match>, sourceMatch: Match): List<Match> {
        val winnerId = sourceMatch.winnerId ?: return matches
        val destinationId = sourceMatch.winnerDestination ?: return matches

        return matches.map { match ->
            if (match.id != destinationId) {
                match
            } else {
                val entrants = (match.entrants + winnerId).distinct()
                match.copy(
                    entrants = entrants,
                    state = if (match.state == MatchState.COMPLETE) {
                        match.state
                    } else if (entrants.size >= 2) {
                        MatchState.READY
                    } else {
                        match.state
                    }
                )
            }
        }
    }

    private fun buildStandings(players: List<Player>, winnerId: String): List<String> {
        val winnerFirst = listOf(winnerId)
        val rest = players.filter { it.id != winnerId }
            .sortedWith(
                compareByDescending<Player> { it.wins }
                    .thenByDescending { it.losses }
                    .thenBy { it.seed }
                    .thenBy { it.id }
            )
            .map { it.id }
        return winnerFirst + rest
    }

    private fun nextPowerOfTwo(value: Int): Int {
        var size = 1
        while (size < value) {
            size *= 2
        }
        return size
    }

    private fun roundCount(bracketSize: Int): Int {
        var rounds = 0
        var currentSize = 1
        while (currentSize < bracketSize) {
            currentSize *= 2
            rounds += 1
        }
        return rounds
    }

    private fun pow2(exponent: Int): Int {
        var value = 1
        repeat(exponent) {
            value *= 2
        }
        return value
    }

    private fun matchId(round: Int, position: Int): String = "match-r${round}-${position}"
}

object DoubleEliminationFormatEngine : TournamentFormatEngine {
    override fun generateBracket(tournament: Tournament): DomainResult<Tournament> {
        if (tournament.players.size < 2) {
            return DomainResult.Failure(DomainError.InvalidTournamentConfiguration("At least two players are required to generate a bracket."))
        }

        val players = tournament.players.sortedWith(compareBy<Player> { it.seed }.thenBy { it.id })
        val bracketSize = nextPowerOfTwo(players.size)
        val roundCount = roundCount(bracketSize)
        val grandFinalId = grandFinalId()
        val winners = buildWinnersBracket(players, bracketSize, roundCount, grandFinalId)
        val losers = buildLosersBracket(bracketSize, roundCount)
        val matches = configureDependencies(winners + losers + Match(
            id = grandFinalId,
            round = roundCount + 1,
            stage = MatchStage.FINAL,
            state = MatchState.PENDING
        ), roundCount)
        val initialized = resolveAutomaticMatches(matches)
        return DomainResult.Success(
            tournament.copy(
                players = players,
                seedOrder = players.map { it.id },
                matches = initialized,
                bracketGenerated = true,
                currentRound = 1,
                status = TournamentStatus.READY,
                tournamentPhase = TournamentPhase.BRACKET,
                result = TournamentResult()
            )
        )
    }

    override fun completeMatch(tournament: Tournament, matchId: String, winnerId: String, score: String): DomainResult<Tournament> {
        if (tournament.matches.none { it.sourceDependencies.isNotEmpty() }) {
            return completeLegacyMatch(tournament, matchId, winnerId, score)
        }
        val match = tournament.matches.firstOrNull { it.id == matchId }
            ?: return DomainResult.Failure(DomainError.InvalidMatch())

        if (match.state == MatchState.COMPLETE) {
            return if (match.winnerId == winnerId) DomainResult.Success(tournament)
            else DomainResult.Failure(DomainError.InvalidResult())
        }
        val validEntrants = match.entrants.filter { it.isNotBlank() }.distinct()
        if (match.state == MatchState.BYE || validEntrants.size != 2 || winnerId !in validEntrants ||
            match.sourceDependencies.any { it !in match.resolvedDependencies }
        ) {
            return DomainResult.Failure(DomainError.InvalidResult())
        }
        val loserId = validEntrants.first { it != winnerId }
        if (tournament.players.none { it.id == winnerId && it.losses < 2 } ||
            tournament.players.none { it.id == loserId && it.losses < 2 } ||
            winnerId == loserId
        ) {
            return DomainResult.Failure(DomainError.InvalidResult())
        }

        val completedMatch = match.copy(
            winnerId = winnerId,
            loserId = loserId,
            state = MatchState.COMPLETE,
            result = MatchResult(winnerId = winnerId, loserId = loserId, score = score)
        )
        var updatedMatches = tournament.matches.map { if (it.id == matchId) completedMatch else it }
        updatedMatches = routeOutcome(updatedMatches, completedMatch, winnerId, loserId)

        val updatedPlayers = tournament.players.map { player ->
            when (player.id) {
                winnerId -> player.copy(
                    wins = player.wins + 1,
                    eliminated = false,
                    status = PlayerStatus.ACTIVE,
                    registrationState = RegistrationState.ACTIVE,
                    checkInState = if (player.checkInState == CheckInState.NOT_CHECKED_IN) CheckInState.CHECKED_IN else player.checkInState
                )
                loserId -> {
                    val nextLosses = player.losses + 1
                    player.copy(
                        losses = nextLosses,
                        eliminated = nextLosses >= 2,
                        status = if (nextLosses >= 2) PlayerStatus.ELIMINATED else PlayerStatus.ACTIVE,
                        registrationState = if (nextLosses >= 2) RegistrationState.ELIMINATED else RegistrationState.ACTIVE
                    )
                }
                else -> player
            }
        }
        updatedMatches = resolveAutomaticMatches(updatedMatches)

        return when (match.stage) {
            MatchStage.FINAL -> {
                val winnerLosses = updatedPlayers.first { it.id == winnerId }.losses
                val loserLosses = loserId?.let { updatedPlayers.first { player -> player.id == it }.losses } ?: 0
                if (winnerLosses == 1 && loserLosses == 1) {
                    val resetMatch = Match(
                        id = resetFinalId(),
                        round = match.round + 1,
                        entrants = listOfNotNull(winnerId, loserId),
                        stage = MatchStage.RESET_FINAL,
                        state = MatchState.READY,
                        winnerDestination = null,
                        loserDestination = null,
                        sourceDependencies = emptyList()
                    )
                    DomainResult.Success(
                        tournament.copy(
                            matches = updatedMatches.filterNot { it.id == resetMatch.id } + resetMatch,
                            players = updatedPlayers,
                            status = TournamentStatus.ACTIVE,
                            tournamentPhase = TournamentPhase.MATCHES,
                            result = tournament.result,
                            currentRound = maxOf(tournament.currentRound, match.round)
                        )
                    )
                } else {
                    val completedPlayers = updatedPlayers.map { player ->
                        if (player.id == winnerId) {
                            player.copy(status = PlayerStatus.COMPLETE, registrationState = RegistrationState.COMPLETE)
                        } else player
                    }
                    DomainResult.Success(
                        tournament.copy(
                            matches = updatedMatches,
                            players = completedPlayers,
                            result = TournamentResult(
                                winnerId = winnerId,
                                standings = buildStandings(completedPlayers, winnerId)
                            ),
                            status = TournamentStatus.COMPLETED,
                            tournamentPhase = TournamentPhase.RESULTS,
                            currentRound = maxOf(tournament.currentRound, match.round)
                        )
                    )
                }
            }

            MatchStage.RESET_FINAL -> {
                val completedPlayers = updatedPlayers.map { player ->
                    if (player.id == winnerId) {
                        player.copy(status = PlayerStatus.COMPLETE, registrationState = RegistrationState.COMPLETE)
                    } else player
                }
                DomainResult.Success(
                    tournament.copy(
                        matches = updatedMatches,
                        players = completedPlayers,
                        result = TournamentResult(
                            winnerId = winnerId,
                            standings = buildStandings(completedPlayers, winnerId)
                        ),
                        status = TournamentStatus.COMPLETED,
                        tournamentPhase = TournamentPhase.RESULTS,
                        currentRound = maxOf(tournament.currentRound, match.round)
                    )
                )
            }

            else -> {
                DomainResult.Success(
                    tournament.copy(
                        matches = updatedMatches,
                        players = updatedPlayers,
                        status = tournament.status,
                        tournamentPhase = TournamentPhase.MATCHES,
                        currentRound = maxOf(tournament.currentRound, match.round)
                    )
                )
            }
        }
    }

    private fun completeLegacyMatch(tournament: Tournament, matchId: String, winnerId: String, score: String): DomainResult<Tournament> {
        val match = tournament.matches.firstOrNull { it.id == matchId }
            ?: return DomainResult.Failure(DomainError.InvalidMatch())
        if (match.state == MatchState.COMPLETE) {
            return if (match.winnerId == winnerId) DomainResult.Success(tournament)
            else DomainResult.Failure(DomainError.InvalidResult())
        }
        val entrants = match.entrants.distinct()
        if (entrants.size != 2 || winnerId !in entrants) {
            return DomainResult.Failure(DomainError.InvalidResult())
        }
        val loserId = entrants.first { it != winnerId }
        val completed = match.copy(
            winnerId = winnerId,
            loserId = loserId,
            state = MatchState.COMPLETE,
            result = MatchResult(winnerId = winnerId, loserId = loserId, score = score)
        )
        var matches = tournament.matches.map { if (it.id == matchId) completed else it }
        matches = routeWinner(matches, completed)
        matches = routeLoser(matches, match, loserId)
        val players = tournament.players.map { player ->
            when (player.id) {
                winnerId -> player.copy(wins = player.wins + 1, eliminated = false, status = PlayerStatus.ACTIVE)
                loserId -> {
                    val losses = player.losses + 1
                    player.copy(
                        losses = losses,
                        eliminated = losses >= 2,
                        status = if (losses >= 2) PlayerStatus.ELIMINATED else PlayerStatus.ACTIVE,
                        registrationState = if (losses >= 2) RegistrationState.ELIMINATED else RegistrationState.ACTIVE
                    )
                }
                else -> player
            }
        }
        if (match.stage == MatchStage.FINAL) {
            val winnerLosses = players.first { it.id == winnerId }.losses
            val loserLosses = players.first { it.id == loserId }.losses
            if (winnerLosses == 1 && loserLosses == 1) {
                val reset = Match(
                    id = resetFinalId(),
                    round = match.round + 1,
                    entrants = listOf(winnerId, loserId),
                    stage = MatchStage.RESET_FINAL,
                    state = MatchState.READY
                )
                return DomainResult.Success(tournament.copy(
                    matches = matches.filterNot { it.id == reset.id } + reset,
                    players = players,
                    status = TournamentStatus.ACTIVE,
                    tournamentPhase = TournamentPhase.MATCHES
                ))
            }
            return DomainResult.Success(tournament.copy(
                matches = matches,
                players = players,
                result = TournamentResult(winnerId, buildStandings(players, winnerId)),
                status = TournamentStatus.COMPLETED,
                tournamentPhase = TournamentPhase.RESULTS
            ))
        }
        if (match.stage == MatchStage.RESET_FINAL) {
            return DomainResult.Success(tournament.copy(
                matches = matches,
                players = players,
                result = TournamentResult(winnerId, buildStandings(players, winnerId)),
                status = TournamentStatus.COMPLETED,
                tournamentPhase = TournamentPhase.RESULTS
            ))
        }
        return DomainResult.Success(tournament.copy(matches = matches, players = players, tournamentPhase = TournamentPhase.MATCHES))
    }

    override fun correctMatchResult(tournament: Tournament, matchId: String, winnerId: String, score: String): DomainResult<Tournament> {
        val match = tournament.matches.firstOrNull { it.id == matchId }
            ?: return DomainResult.Failure(DomainError.InvalidMatch())
        if (match.state != MatchState.COMPLETE) {
            return completeMatch(tournament, matchId, winnerId, score)
        }
        if (match.winnerId != winnerId) {
            return DomainResult.Failure(DomainError.InvalidResult("Correcting the winner would invalidate subsequent bracket progression."))
        }
        val result = match.result ?: return DomainResult.Failure(DomainError.InvalidResult())
        if (result.score == score) return DomainResult.Success(tournament)
        val corrected = match.copy(result = result.copy(score = score))
        return DomainResult.Success(tournament.copy(matches = tournament.matches.map {
            if (it.id == matchId) corrected else it
        }))
    }

    private fun buildWinnersBracket(
        players: List<Player>,
        bracketSize: Int,
        roundCount: Int,
        grandFinalId: String
    ): List<Match> {
        val slots = players.map { it.id } + List(bracketSize - players.size) { null }
        val matches = mutableListOf<Match>()

        for (round in 1..roundCount) {
            val matchCount = bracketSize / pow2(round)
            for (position in 1..matchCount) {
                val entrants = if (round == 1) listOfNotNull(slots[position - 1], slots[bracketSize - position]) else emptyList()

                val byeWinner = if (round == 1 && entrants.size == 1) entrants.firstOrNull() else null
                matches += Match(
                    id = winnersMatchId(round, position),
                    round = round,
                    entrants = entrants,
                    winnerId = byeWinner,
                    loserId = null,
                    state = when {
                        byeWinner != null -> MatchState.BYE
                        round == 1 && entrants.size == 2 -> MatchState.READY
                        else -> MatchState.PENDING
                    },
                    stage = MatchStage.WINNERS,
                    result = if (byeWinner != null) MatchResult(winnerId = byeWinner, score = "BYE") else null,
                    winnerDestination = if (round < roundCount) winnersMatchId(round + 1, (position + 1) / 2) else grandFinalId,
                    loserDestination = if (roundCount == 1) grandFinalId else losersDestinationForWinnerRound(round, position, roundCount)
                )
            }
        }

        return matches
    }

    private fun buildLosersBracket(bracketSize: Int, roundCount: Int): List<Match> {
        if (roundCount < 2) {
            return emptyList()
        }

        val totalStages = (roundCount - 1) * 2
        val matches = mutableListOf<Match>()

        for (stage in 1..totalStages) {
            val count = losersStageCount(bracketSize, stage)
            for (position in 1..count) {
                val destination = if (stage == totalStages) grandFinalId() else losersMatchId(stage + 1, if (stage % 2 == 1) position else (position + 1) / 2)
                matches += Match(
                    id = losersMatchId(stage, position),
                    round = stage,
                    entrants = emptyList(),
                    stage = MatchStage.LOSERS,
                    state = MatchState.PENDING,
                    winnerDestination = destination,
                    loserDestination = null
                )
            }
        }

        return matches
    }

    private fun configureDependencies(matches: List<Match>, roundCount: Int): List<Match> {
        val dependencies = matches.associate { it.id to mutableListOf<String>() }
        matches.forEach { source ->
            source.winnerDestination?.let { dependencies[it]?.add("${source.id}:W") }
            source.loserDestination?.let { dependencies[it]?.add("${source.id}:L") }
        }
        return matches.map { match ->
            val incoming = dependencies[match.id].orEmpty()
            val seededMatch = match.copy(sourceDependencies = incoming)
            if (seededMatch.stage == MatchStage.FINAL && roundCount == 1) {
                seededMatch.copy(state = MatchState.PENDING)
            } else seededMatch
        }
    }

    private fun resolveAutomaticMatches(initialMatches: List<Match>): List<Match> {
        var matches = initialMatches
        var changed: Boolean
        do {
            changed = false
            matches.toList().forEach { source ->
                if (source.state == MatchState.BYE && source.id !in matches.flatMap { it.resolvedDependencies }.map { it.substringBeforeLast(':') }.toSet()) {
                    matches = routeOutcome(matches, source, source.winnerId, null)
                    changed = true
                }
            }
            matches.toList().forEach { match ->
                if (match.state != MatchState.PENDING || match.sourceDependencies.isEmpty() ||
                    match.sourceDependencies.any { it !in match.resolvedDependencies }
                ) return@forEach
                val entrants = match.entrants.distinct()
                val resolved = when (entrants.size) {
                    0 -> match.copy(state = MatchState.BYE, winnerId = null, loserId = null, result = null)
                    1 -> match.copy(
                        state = MatchState.BYE,
                        winnerId = entrants.single(),
                        loserId = null,
                        result = MatchResult(winnerId = entrants.single(), score = "BYE")
                    )
                    2 -> match.copy(state = MatchState.READY)
                    else -> return@forEach
                }
                if (resolved != match) {
                    matches = matches.map { if (it.id == match.id) resolved else it }
                    changed = true
                }
            }
        } while (changed)
        return matches
    }

    private fun routeOutcome(matches: List<Match>, source: Match, winnerId: String?, loserId: String?): List<Match> {
        var updated = matches
        updated = deliver(updated, source.winnerDestination, "${source.id}:W", winnerId)
        updated = deliver(updated, source.loserDestination, "${source.id}:L", loserId)
        return updated
    }

    private fun deliver(matches: List<Match>, destinationId: String?, dependency: String, entrantId: String?): List<Match> {
        if (destinationId == null) return matches
        return matches.map { match ->
            if (match.id != destinationId) return@map match
            val resolved = (match.resolvedDependencies + dependency).distinct()
            val entrants = if (entrantId == null) match.entrants else (match.entrants + entrantId).distinct()
            match.copy(
                entrants = entrants,
                resolvedDependencies = resolved,
                state = when {
                    match.state == MatchState.COMPLETE || match.state == MatchState.BYE -> match.state
                    entrants.size == 2 && match.sourceDependencies.all { it in resolved } -> MatchState.READY
                    else -> MatchState.PENDING
                }
            )
        }
    }

    private fun losersDestinationForWinnerRound(round: Int, position: Int, roundCount: Int): String? {
        return when {
            roundCount < 2 -> null
            round == 1 -> losersMatchId(1, (position + 1) / 2)
            round < roundCount -> losersMatchId(2 * round - 2, position)
            else -> losersMatchId((roundCount - 1) * 2, 1)
        }
    }

    private fun routeWinner(matches: List<Match>, sourceMatch: Match): List<Match> {
        val winnerId = sourceMatch.winnerId ?: return matches
        return addEntrant(matches, sourceMatch.winnerDestination, winnerId)
    }

    private fun routeLoser(matches: List<Match>, sourceMatch: Match, loserId: String?): List<Match> {
        if (loserId == null) {
            return matches
        }
        return addEntrant(matches, sourceMatch.loserDestination, loserId)
    }

    private fun addEntrant(matches: List<Match>, destinationId: String?, entrantId: String): List<Match> {
        if (destinationId == null) {
            return matches
        }

        return matches.map { match ->
            if (match.id != destinationId) {
                match
            } else {
                val entrants = (match.entrants + entrantId).distinct()
                match.copy(
                    entrants = entrants,
                    state = if (match.state == MatchState.COMPLETE) {
                        match.state
                    } else if (entrants.size >= 2) {
                        MatchState.READY
                    } else {
                        match.state
                    }
                )
            }
        }
    }

    private fun buildStandings(players: List<Player>, winnerId: String): List<String> {
        val winnerFirst = listOf(winnerId)
        val rest = players.filter { it.id != winnerId }
            .sortedWith(
                compareByDescending<Player> { it.wins }
                    .thenByDescending { it.losses }
                    .thenBy { it.seed }
                    .thenBy { it.id }
            )
            .map { it.id }
        return winnerFirst + rest
    }

    private fun winnersMatchId(round: Int, position: Int): String = "wb-r${round}-${position}"
    private fun losersMatchId(stage: Int, position: Int): String = "lb-s${stage}-${position}"
    private fun grandFinalId(): String = "final-grand"
    private fun resetFinalId(): String = "final-reset"
}

object ModifiedEliminationFormatEngine : TournamentFormatEngine {
    override fun generateBracket(tournament: Tournament): DomainResult<Tournament> {
        return SingleEliminationFormatEngine.generateBracket(tournament).mapTournament { updated ->
            updated.copy(
                matches = updated.matches.map { it.copy(stage = MatchStage.MODIFIED) },
                tournamentPhase = TournamentPhase.BRACKET
            )
        }
    }

    override fun completeMatch(tournament: Tournament, matchId: String, winnerId: String, score: String): DomainResult<Tournament> {
        return SingleEliminationFormatEngine.completeMatch(tournament, matchId, winnerId, score).mapTournament { updated ->
            val modificationPoint = tournament.formatSettings["modificationPoint"]?.toIntOrNull()
            if (modificationPoint != null && modificationPoint > 0) {
                val completedMatches = updated.matches.count { it.state == MatchState.COMPLETE }
                if (completedMatches >= modificationPoint && updated.status != TournamentStatus.COMPLETED) {
                    val reseeded = updated.players.sortedWith(compareByDescending<Player> { it.wins }.thenBy { it.seed }.thenBy { it.id })
                    updated.copy(
                        players = reseeded,
                        seedOrder = reseeded.map { it.id }
                    )
                } else {
                    updated
                }
            } else {
                updated
            }
        }
    }

    override fun correctMatchResult(tournament: Tournament, matchId: String, winnerId: String, score: String): DomainResult<Tournament> {
        return completeMatch(tournament, matchId, winnerId, score)
    }
}

object ChipTournamentFormatEngine : TournamentFormatEngine {
    override fun generateBracket(tournament: Tournament): DomainResult<Tournament> {
        return SingleEliminationFormatEngine.generateBracket(tournament).mapTournament { updated ->
            updated.copy(
                matches = updated.matches.map { it.copy(stage = MatchStage.CHIP) },
                players = updated.players.map { if (it.chips <= 0) it.copy(chips = CHIP_STARTING_STACK) else it },
                tournamentPhase = TournamentPhase.BRACKET
            )
        }
    }

    override fun completeMatch(tournament: Tournament, matchId: String, winnerId: String, score: String): DomainResult<Tournament> {
        return SingleEliminationFormatEngine.completeMatch(tournament, matchId, winnerId, score).mapTournament { updated ->
            val match = updated.matches.firstOrNull { it.id == matchId } ?: return@mapTournament updated
            val loserId = match.loserId
            updated.copy(
                players = updated.players.map { player ->
                    when (player.id) {
                        winnerId -> player.copy(chips = player.chips + 10, status = PlayerStatus.ACTIVE)
                        loserId -> {
                            val nextChips = maxOf(0, player.chips - 10)
                            player.copy(
                                chips = nextChips,
                                eliminated = nextChips == 0,
                                status = if (nextChips == 0) PlayerStatus.ELIMINATED else PlayerStatus.ACTIVE
                            )
                        }
                        else -> player
                    }
                },
                matches = updated.matches.map { if (it.id == matchId) it.copy(stage = MatchStage.CHIP) else it },
                tournamentPhase = if (updated.status == TournamentStatus.COMPLETED) TournamentPhase.RESULTS else TournamentPhase.MATCHES
            )
        }
    }

    override fun correctMatchResult(tournament: Tournament, matchId: String, winnerId: String, score: String): DomainResult<Tournament> {
        return completeMatch(tournament, matchId, winnerId, score)
    }
}

private inline fun DomainResult<Tournament>.mapTournament(transform: (Tournament) -> Tournament): DomainResult<Tournament> {
    return when (this) {
        is DomainResult.Success -> DomainResult.Success(transform(value))
        is DomainResult.Failure -> this
    }
}

private fun nextPowerOfTwo(value: Int): Int {
    var size = 1
    while (size < value) {
        size *= 2
    }
    return size
}

private fun roundCount(bracketSize: Int): Int {
    var rounds = 0
    var currentSize = 1
    while (currentSize < bracketSize) {
        currentSize *= 2
        rounds += 1
    }
    return rounds
}

private fun losersStageCount(bracketSize: Int, stage: Int): Int {
    val exponent = ((stage + 1) / 2) + 1
    return bracketSize / pow2(exponent)
}

private fun pow2(exponent: Int): Int {
    var value = 1
    repeat(exponent) {
        value *= 2
    }
    return value
}
