package com.promethean.tdiab

import com.promethean.tdiab.domain.DomainResult
import com.promethean.tdiab.domain.MatchState
import com.promethean.tdiab.domain.Player
import com.promethean.tdiab.domain.Table
import com.promethean.tdiab.domain.Tournament
import com.promethean.tdiab.domain.TournamentCommand
import com.promethean.tdiab.domain.TournamentEngine
import com.promethean.tdiab.domain.TournamentFormat
import com.promethean.tdiab.domain.TournamentState
import com.promethean.tdiab.domain.TournamentStatus
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

class TournamentSimulationTest {
    @Test
    fun supportedFormatsProgressFromRegistrationThroughCompletion() {
        val sizes = listOf(4, 5, 8, 13, 16, 31, 32)
        val formatsWithByes = listOf(
            TournamentFormat.SINGLE_ELIMINATION,
            TournamentFormat.MODIFIED_ELIMINATION,
            TournamentFormat.CHIP_TOURNAMENT
        )
        formatsWithByes.forEach { format -> sizes.forEach { simulateTournament(format, it) } }
        (101..128).forEach { simulateTournament(TournamentFormat.SINGLE_ELIMINATION, it) }
        (2..64).forEach { simulateTournament(TournamentFormat.DOUBLE_ELIMINATION, it) }
    }

    private fun simulateTournament(format: TournamentFormat, playerCount: Int) {
        val engine = TournamentEngine()
        val tournament = Tournament(
            id = "simulation-${format.name.lowercase()}-$playerCount",
            name = "Simulation $format $playerCount",
            format = format,
            tables = listOf(Table(id = "table-1", label = "Table 1"))
        )
        var state = TournamentState(tournament)

        repeat(playerCount) { index ->
            state = engine.process(
                state,
                TournamentCommand.AddPlayer(Player("p${index + 1}", "Player ${index + 1}", index + 1))
            ).success()
        }
        assertEquals(playerCount, state.tournament.entries.size, "$format with $playerCount players")

        state = engine.process(state, TournamentCommand.GenerateBracket).success()
        assertTrue(state.tournament.bracketGenerated, "$format with $playerCount players")
        if (format == TournamentFormat.SINGLE_ELIMINATION && playerCount in 101..128) {
            val opening = state.tournament.matches.filter { it.round == 1 }
            assertEquals(64, opening.size)
            assertEquals(128 - playerCount, opening.count { it.result?.score == "BYE" })
            assertEquals(playerCount, opening.flatMap { it.entrants }.distinct().size)
        }
        if (format != TournamentFormat.DOUBLE_ELIMINATION && playerCount and (playerCount - 1) != 0) {
            assertTrue(state.tournament.matches.any { it.state == MatchState.COMPLETE }, "Expected byes for $format with $playerCount players")
        }
        state = engine.process(state, TournamentCommand.StartTournament).success()

        var completedMatches = 0
        while (state.tournament.status != TournamentStatus.COMPLETED && completedMatches < 200) {
            val match = state.tournament.matches.firstOrNull {
                it.entrants.size == 2 && it.state != MatchState.COMPLETE
            }
                ?: error(
                    "$format with $playerCount players stalled after $completedMatches matches: " +
                        state.tournament.matches.joinToString { "${it.id}:${it.state}:${it.entrants}" }
                )
            assertEquals(2, match.entrants.size, "$format with $playerCount players, match ${match.id}")

            state = engine.process(state, TournamentCommand.AssignTable(match.id, "table-1")).success()
            assertEquals("table-1", state.tournament.matches.first { it.id == match.id }.tableId)
            state = engine.process(state, TournamentCommand.StartMatch(match.id)).success()
            state = engine.process(
                state,
                TournamentCommand.CompleteMatch(match.id, match.entrants.first(), score = "5-3")
            ).success()
            assertEquals("5-3", state.tournament.matches.first { it.id == match.id }.result?.score)
            completedMatches += 1
        }

        assertEquals(TournamentStatus.COMPLETED, state.tournament.status, "$format with $playerCount players")
        if (format == TournamentFormat.SINGLE_ELIMINATION) {
            assertEquals(playerCount - 1, completedMatches)
            assertEquals(playerCount - 1, state.tournament.players.count { it.eliminated })
        }
        assertNotNull(state.tournament.result.winnerId, "$format with $playerCount players")
        assertEquals(playerCount, state.tournament.result.standings.size, "$format with $playerCount players")
        assertEquals(
            state.tournament.result.winnerId,
            state.tournament.players.firstOrNull { it.id == state.tournament.result.winnerId }?.id,
            "$format with $playerCount players"
        )
    }

    private fun DomainResult<TournamentState>.success(): TournamentState = when (this) {
        is DomainResult.Success -> value
        is DomainResult.Failure -> error("Tournament simulation failed: ${error.message}")
    }
}
