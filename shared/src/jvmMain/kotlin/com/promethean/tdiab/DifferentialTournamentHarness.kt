package com.promethean.tdiab

import com.promethean.tdiab.domain.DomainResult
import com.promethean.tdiab.domain.Match
import com.promethean.tdiab.domain.MatchState
import com.promethean.tdiab.domain.Player
import com.promethean.tdiab.domain.Table
import com.promethean.tdiab.domain.Tournament
import com.promethean.tdiab.domain.TournamentCommand
import com.promethean.tdiab.domain.TournamentEngine
import com.promethean.tdiab.domain.TournamentFormat
import com.promethean.tdiab.domain.TournamentState
import com.promethean.tdiab.domain.TournamentStatus
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import java.io.File

fun main(args: Array<String>) {
    require(args.size == 1) { "Expected a tournament differential fixture path." }
    val fixture = Json.parseToJsonElement(File(args.single()).readText()).jsonObject
    require(fixture.getValue("format").toString().trim('"') == "DOUBLE_ELIMINATION")
    require(fixture.getValue("finalsConfiguration").toString().trim('"') == "RESET_IF_NEEDED")
    require(fixture.getValue("completionOrder").toString().trim('"') == "READY_MATCH_ID_ASC")
    require(fixture.getValue("winnerPolicy").toString().trim('"') == "HIGH_SEED_WITH_LOSERS_FINAL_RESET")
    val participantCount = fixture.getValue("participantCount").toString().toInt()
    val tableCount = fixture.getValue("tableCount").toString().toInt()
    val players = (1..participantCount).map { seed ->
        Player(id = "p$seed", name = "Player $seed", seed = seed)
    }
    val tournament = Tournament(
        id = fixture.getValue("id").toString().trim('"'),
        name = fixture.getValue("name").toString().trim('"'),
        format = TournamentFormat.DOUBLE_ELIMINATION,
        players = players,
        tables = (1..tableCount).map { Table("table-$it", "Table $it") },
        seedOrder = players.map { it.id }
    )
    val engine = TournamentEngine()
    var state = engine.process(TournamentState(tournament), TournamentCommand.GenerateBracket).success()
    state = engine.process(state, TournamentCommand.StartTournament).success()
    val snapshots = mutableListOf<JsonElement>()
    snapshots += normalize(state.tournament)

    var steps = 0
    while (state.tournament.status != TournamentStatus.COMPLETED && steps < participantCount * 8) {
        val ready = state.tournament.matches
            .filter { match ->
                match.entrants.size == 2 &&
                    match.state in setOf(MatchState.READY, MatchState.PENDING) &&
                    match.sourceDependencies.all { it in match.resolvedDependencies }
            }
            .sortedBy { it.id }
        check(ready.isNotEmpty()) { "Tournament stalled before completion at step $steps." }
        val match = ready.first()
        val winner = when (match.stage.name) {
            "FINAL" -> match.entrants.first { id -> state.tournament.players.first { it.id == id }.losses == 1 }
            else -> match.entrants.minBy { id -> state.tournament.players.first { it.id == id }.seed }
        }
        state = engine.process(state, TournamentCommand.CompleteMatch(match.id, winner, "5-3")).success()
        snapshots += normalize(state.tournament)
        steps += 1
    }
    check(state.tournament.status == TournamentStatus.COMPLETED) { "Tournament did not complete." }
    println(Json.encodeToString(JsonArray.serializer(), JsonArray(snapshots)))
}

private fun normalize(tournament: Tournament): JsonObject = buildJsonObject {
    put("status", tournament.status.name)
    put("champion", tournament.result.winnerId)
    put("standings", JsonArray(tournament.result.standings.map { kotlinx.serialization.json.JsonPrimitive(it) }))
    put("players", buildJsonArray {
        tournament.players.sortedBy { it.id }.forEach { player ->
            add(buildJsonObject {
                put("id", player.id)
                put("seed", player.seed)
                put("wins", player.wins)
                put("losses", player.losses)
                put("eliminated", player.eliminated)
                put("status", player.status.name)
            })
        }
    })
    put("matches", buildJsonArray {
        tournament.matches.sortedBy { it.id }.forEach { match ->
            add(match.normalize())
        }
    })
}

private fun Match.normalize(): JsonObject = buildJsonObject {
    put("id", id)
    put("round", round)
    put("stage", stage.name)
    put("state", normalizedState(this@normalize))
    put(
        "eligible",
        this@normalize.entrants.size == 2 &&
            this@normalize.sourceDependencies.all { it in this@normalize.resolvedDependencies }
    )
    put("entrants", JsonArray(entrants.map { kotlinx.serialization.json.JsonPrimitive(it) }))
    put("winnerId", winnerId)
    put("loserId", loserId)
    put("winnerDestination", winnerDestination)
    put("loserDestination", loserDestination)
    put("sourceDependencies", JsonArray(sourceDependencies.map { kotlinx.serialization.json.JsonPrimitive(it) }))
    put("resolvedDependencies", JsonArray(resolvedDependencies.map { kotlinx.serialization.json.JsonPrimitive(it) }))
    put("score", result?.score)
}

private fun normalizedState(match: Match): String = when (match.state) {
    MatchState.PENDING, MatchState.READY, MatchState.CALLED, MatchState.IN_PROGRESS ->
        if (match.entrants.size == 2 && match.sourceDependencies.all { it in match.resolvedDependencies }) "PLAYABLE" else "WAITING"
    else -> match.state.name
}

private fun DomainResult<TournamentState>.success(): TournamentState = when (this) {
    is DomainResult.Success -> value
    is DomainResult.Failure -> error("Tournament engine failed: ${error.message}")
}
