package com.promethean.tdiab

import com.promethean.tdiab.domain.DomainResult
import com.promethean.tdiab.domain.MatchStage
import com.promethean.tdiab.domain.MatchState
import com.promethean.tdiab.domain.Player
import com.promethean.tdiab.domain.Tournament
import com.promethean.tdiab.domain.TournamentCommand
import com.promethean.tdiab.domain.TournamentEngine
import com.promethean.tdiab.domain.TournamentFormat
import com.promethean.tdiab.domain.TournamentState
import com.promethean.tdiab.domain.TournamentStatus
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlin.random.Random
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

class DoubleEliminationSimulationTest {
    @Test
    fun fivePlayerSeedPlacementMatchesTheCanonicalCrossPlatformGraph() {
        val generated = TournamentEngine().process(
            TournamentState(
                Tournament(
                    id = "canonical-five",
                    name = "Canonical Five",
                    format = TournamentFormat.DOUBLE_ELIMINATION,
                    players = (1..5).map { Player("p$it", "Player $it", it) }
                )
            ),
            TournamentCommand.GenerateBracket
        ).success().tournament
        val opening = generated.matches.filter { it.stage == MatchStage.WINNERS && it.round == 1 }
            .sortedBy { it.id.substringAfterLast('-').toInt() }

        assertEquals(
            listOf(
                "wb-r1-1" to listOf("p1"),
                "wb-r1-2" to listOf("p2"),
                "wb-r1-3" to listOf("p3"),
                "wb-r1-4" to listOf("p4", "p5")
            ),
            opening.map { it.id to it.entrants }
        )
        assertEquals("lb-s1-2", opening.last().loserDestination)
        assertEquals(
            listOf("wb-r1-1:L", "wb-r1-2:L"),
            generated.matches.first { it.id == "lb-s1-1" }.sourceDependencies
        )
    }

    @Test
    fun allFieldsFromTwoThroughOneHundredCompleteAcrossDeterministicAndRandomOutcomes() {
        var simulations = 0
        for (size in 2..100) {
            listOf(
                OutcomePolicy.HIGH_SEED,
                OutcomePolicy.LOW_SEED,
                OutcomePolicy.RANDOM,
                OutcomePolicy.RESET
            ).forEachIndexed { index, policy ->
                simulate(size, policy, seed = size * 31 + index, reverseReadyOrder = index % 2 == 1)
                simulations += 1
            }
        }
        assertEquals(396, simulations)
    }

    @Test
    fun doubleEliminationDoesNotAllowUnresolvedOrByeMatchesToBePlayed() {
        val engine = TournamentEngine()
        val initial = TournamentState(
            Tournament(
                id = "unresolved-match-guard",
                name = "Unresolved Match Guard",
                format = TournamentFormat.DOUBLE_ELIMINATION,
                players = (1..5).map { Player("p$it", "Player $it", it) }
            )
        )
        val generated = engine.process(initial, TournamentCommand.GenerateBracket).success()
        val bye = generated.tournament.matches.first { it.stage == MatchStage.WINNERS && it.state == MatchState.BYE }
        val assignment = engine.process(generated, TournamentCommand.AssignTable(bye.id, "table-1"))
        assertTrue(assignment is DomainResult.Failure)
        val completion = engine.process(generated, TournamentCommand.CompleteMatch(bye.id, bye.winnerId!!))
        assertTrue(completion is DomainResult.Failure)
        val unresolved = generated.tournament.matches.first { it.stage == MatchStage.LOSERS }
        val premature = engine.process(generated, TournamentCommand.CompleteMatch(unresolved.id, "p1"))
        assertTrue(premature is DomainResult.Failure)
    }

    @Test
    fun duplicateResultsAreIdempotentAndNewRoutingFieldsRemainBackwardCompatible() {
        val engine = TournamentEngine()
        val tournament = Tournament(
            id = "duplicate-result",
            name = "Duplicate Result",
            format = TournamentFormat.DOUBLE_ELIMINATION,
            players = (1..5).map { Player("p$it", "Player $it", it) }
        )
        val generated = engine.process(TournamentState(tournament), TournamentCommand.GenerateBracket).success()
        val firstMatch = generated.tournament.matches.first { it.stage == MatchStage.WINNERS && it.round == 1 && it.entrants.size == 2 }
        val completed = engine.process(
            generated,
            TournamentCommand.CompleteMatch(firstMatch.id, firstMatch.entrants.first(), "5-3")
        ).success()
        val duplicate = engine.process(completed, TournamentCommand.CompleteMatch(firstMatch.id, firstMatch.entrants.first())).success()
        assertEquals(completed.tournament, duplicate.tournament)

        val correctedScore = engine.process(
            completed,
            TournamentCommand.CorrectMatchResult(firstMatch.id, firstMatch.entrants.first(), "5-2")
        ).success()
        assertEquals("5-2", correctedScore.tournament.matches.first { it.id == firstMatch.id }.result?.score)
        assertEquals(completed.tournament.players, correctedScore.tournament.players)
        assertTrue(
            engine.process(
                completed,
                TournamentCommand.CorrectMatchResult(firstMatch.id, firstMatch.entrants.last(), "5-2")
            ) is DomainResult.Failure
        )

        val encoded = Json.encodeToString(generated.tournament)
        assertEquals(generated.tournament, Json.decodeFromString<Tournament>(encoded))
        val root = Json.parseToJsonElement(encoded).jsonObject.toMutableMap()
        root["matches"] = JsonArray(
            root.getValue("matches").jsonArray.map { element ->
                JsonObject(element.jsonObject.toMutableMap().apply {
                    remove("sourceDependencies")
                    remove("resolvedDependencies")
                })
            }
        )
        val legacy = Json.decodeFromString<Tournament>(JsonObject(root).toString())
        assertTrue(legacy.matches.all { it.sourceDependencies.isEmpty() && it.resolvedDependencies.isEmpty() })
    }

    private fun simulate(size: Int, policy: OutcomePolicy, seed: Int, reverseReadyOrder: Boolean) {
        val engine = TournamentEngine()
        val players = (1..size).map { Player("p$it", "Player $it", it) }
        val tournament = Tournament(
            id = "de-$size-${policy.name}-$seed",
            name = "Double elimination $size",
            format = TournamentFormat.DOUBLE_ELIMINATION,
            players = players
        )
        var state = engine.process(TournamentState(tournament), TournamentCommand.GenerateBracket).success()
        val bracketSize = nextPowerOfTwo(size)
        val openingWinnersMatches = state.tournament.matches.filter {
            it.stage == MatchStage.WINNERS && it.round == 1
        }
        assertEquals(bracketSize / 2, openingWinnersMatches.size)
        assertEquals(bracketSize - size, openingWinnersMatches.count { it.state == MatchState.BYE })
        assertTrue(openingWinnersMatches.none { it.entrants.isEmpty() })
        assertTrue(openingWinnersMatches.filter { it.state == MatchState.BYE }.all { it.loserId == null && it.result?.score == "BYE" })

        state = engine.process(state, TournamentCommand.StartTournament).success()
        val random = Random(seed)
        var actualMatches = 0
        var steps = 0
        while (state.tournament.status != TournamentStatus.COMPLETED && steps < size * 4) {
            val ready = state.tournament.matches.filter {
                it.entrants.distinct().size == 2 &&
                    it.state in setOf(MatchState.READY, MatchState.PENDING) &&
                    it.sourceDependencies.all { dependency -> dependency in it.resolvedDependencies }
            }
            assertTrue(ready.isNotEmpty(), "Stalled for n=$size, policy=$policy: ${describe(state)}")
            val match = if (reverseReadyOrder) ready.last() else ready.first()
            val winnerId = when {
                policy == OutcomePolicy.RESET && match.stage == MatchStage.FINAL ->
                    match.entrants.first { entrant -> state.tournament.players.first { it.id == entrant }.losses == 1 }
                policy == OutcomePolicy.RESET && match.stage == MatchStage.RESET_FINAL -> match.entrants.first()
                policy == OutcomePolicy.HIGH_SEED -> match.entrants.minBy { id -> state.tournament.players.first { it.id == id }.seed }
                policy == OutcomePolicy.LOW_SEED -> match.entrants.maxBy { id -> state.tournament.players.first { it.id == id }.seed }
                else -> match.entrants[random.nextInt(match.entrants.size)]
            }
            val next = engine.process(state, TournamentCommand.CompleteMatch(match.id, winnerId, "5-3"))
            state = next.success()
            actualMatches += 1
            steps += 1
        }

        val result = state.tournament
        assertEquals(TournamentStatus.COMPLETED, result.status, "n=$size, policy=$policy: ${describe(state)}")
        val championId = assertNotNull(result.result.winnerId)
        assertEquals(1, result.players.count { it.id == championId && !it.eliminated })
        assertEquals(size - 1, result.players.count { it.eliminated })
        assertTrue(result.players.first { it.id == championId }.losses in 0..1)
        assertTrue(result.players.filter { it.id != championId }.all { it.losses == 2 })
        assertEquals(size, result.result.standings.size)
        assertEquals(size, result.result.standings.distinct().size)
        assertEquals(actualMatches, result.matches.count { it.state == MatchState.COMPLETE })
        assertTrue(actualMatches == 2 * size - 2 || actualMatches == 2 * size - 1, "n=$size played=$actualMatches")
        assertTrue(result.matches.filter { it.state == MatchState.BYE }.all {
            it.result?.score == null || it.result.score == "BYE"
        })
        assertTrue(result.matches.none { it.state in setOf(MatchState.PENDING, MatchState.READY, MatchState.IN_PROGRESS) })
        result.matches.forEach { match ->
            assertEquals(match.entrants.size, match.entrants.distinct().size, "Duplicate/self entrants in ${match.id}")
            if (match.state == MatchState.COMPLETE) {
                assertEquals(2, match.entrants.size, "Played bye/empty match ${match.id}")
                assertNotNull(match.winnerId)
                assertNotNull(match.loserId)
                assertFalse(match.winnerId == match.loserId)
                assertFalse(match.result?.score == "BYE")
            }
            match.resolvedDependencies.forEach { dependency ->
                val sourceId = dependency.substringBeforeLast(':')
                assertTrue(result.matches.any { it.id == sourceId && it.state in setOf(MatchState.COMPLETE, MatchState.BYE) })
            }
        }
        if (policy == OutcomePolicy.RESET) {
            assertTrue(result.matches.any { it.stage == MatchStage.RESET_FINAL && it.state == MatchState.COMPLETE })
        }
        if (policy == OutcomePolicy.HIGH_SEED) {
            assertTrue(result.matches.none { it.stage == MatchStage.RESET_FINAL })
            assertEquals(0, result.players.first { it.id == championId }.losses)
        }
    }

    private fun describe(state: TournamentState): String =
        state.tournament.matches.joinToString { "${it.id}:${it.state}:${it.entrants}:${it.resolvedDependencies}" }

    private fun nextPowerOfTwo(value: Int): Int {
        var result = 1
        while (result < value) result *= 2
        return result
    }

    private fun DomainResult<TournamentState>.success(): TournamentState = when (this) {
        is DomainResult.Success -> value
        is DomainResult.Failure -> error("Simulation failed: ${error.message}")
    }

    private enum class OutcomePolicy { HIGH_SEED, LOW_SEED, RANDOM, RESET }
}
