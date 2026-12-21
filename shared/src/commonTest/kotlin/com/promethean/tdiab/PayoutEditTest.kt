package com.promethean.tdiab

import com.promethean.tdiab.domain.*
import com.promethean.tdiab.tournament.LateEntry
import com.promethean.tdiab.tournament.TournamentStateEngine
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.encodeToString
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.json.Json
import kotlin.test.*

class PayoutEditTest {
    private val engine = TournamentStateEngine()

    private fun bracket(format: TournamentFormat = TournamentFormat.SINGLE_ELIMINATION): TournamentState {
        val source = Tournament(
            id = "event", name = "Event", format = format,
            entryFee = 10.0, greenFee = 2.0, payoutBasisPoints = listOf(5000, 3000, 2000),
            players = (1..3).map { Player("p$it", "Player $it", it) }
        )
        return (engine.generateBracket(TournamentState(source)) as DomainResult.Success).value
    }

    @Test
    fun projectedPayoutEditUnblocksLateEntryWithoutResettingAndSurvivesPersistence() = runBlocking {
        var state = (engine.startTournament(bracket()) as DomainResult.Success).value
        val played = state.tournament.matches.first { it.round == 1 && it.entrants.size == 2 }
        state = (engine.completeMatch(state, played.id, played.entrants.first(), "7-2") as DomainResult.Success).value
        val before = state.tournament
        val bye = LateEntry.eligibleByes(before).single()
        assertIs<DomainResult.Failure>(engine.addLatePlayer(state, Player("late", "Late"), bye.id))

        val settings = TournamentPayoutSettings(10.0, 2.0, listOf(4000, 3000, 1500, 1500))
        assertIs<DomainResult.Failure>(TournamentPayoutSettingsService.update(before, settings))
        val edited = assertIs<DomainResult.Success<Tournament>>(
            TournamentPayoutSettingsService.update(before, settings, validateNextEntrant = true)
        ).value
        assertEquals(before.copy(payoutBasisPoints = settings.payoutBasisPoints), edited)
        assertIs<PayoutCalculation.Invalid>(
            (TournamentFinanceCalculator.calculate(edited) as DomainResult.Success).value.percentagePayouts
        )
        val store = InMemoryWorkspaceStore()
        val saved = WorkspaceSnapshot(edited, listOf(Player("late", "Late")))
        val serialized = Json.encodeToString(saved)
        assertIs<DomainResult.Success<Unit>>(store.save(Json.decodeFromString(serialized)))
        val restored = (store.load() as DomainResult.Success).value
        assertEquals(saved, restored)
        state = (engine.addLatePlayer(TournamentState(restored.tournament), restored.players.single(), bye.id) as DomainResult.Success).value
        assertEquals(before.matches.first { it.id == played.id }, state.tournament.matches.first { it.id == played.id })
        val finances = (TournamentFinanceCalculator.calculate(state.tournament) as DomainResult.Success).value
        assertEquals(3200L, finances.prizePoolCents)
        assertIs<PayoutCalculation.Valid>(finances.percentagePayouts)
        Unit
    }

    @Test
    fun invalidEditsAndUnconfirmedFixedReplacementDoNotModifyTournament() {
        val state = bracket()
        val original = state.tournament
        val invalid = listOf(
            TournamentPayoutSettings(10.0, 11.0, listOf(10000)),
            TournamentPayoutSettings(10.001, 0.0, listOf(10000)),
            TournamentPayoutSettings(10.0, 0.0, listOf(9000))
        )
        invalid.forEach { assertIs<DomainResult.Failure>(TournamentPayoutSettingsService.update(original, it, true)) }
        val fixed = original.copy(payoutBasisPoints = emptyList(), payoutStructure = mapOf(1 to 25.0))
        val replacement = TournamentPayoutSettings(10.0, 2.0, listOf(10000))
        assertIs<DomainResult.Failure>(TournamentPayoutSettingsService.update(fixed, replacement))
        val preserved = (TournamentPayoutSettingsService.update(
            fixed, TournamentPayoutSettings(12.0, 2.0, emptyList())
        ) as DomainResult.Success).value
        assertEquals(fixed.payoutStructure, preserved.payoutStructure)
        assertEquals(fixed.matches, preserved.matches)
        val replaced = (TournamentPayoutSettingsService.update(fixed, replacement, replaceFixedPayouts = true) as DomainResult.Success).value
        assertTrue(replaced.payoutStructure.isEmpty())
        assertEquals(listOf(10000), replaced.payoutBasisPoints)
        assertIs<DomainResult.Failure>(TournamentPayoutSettingsService.update(
            fixed, TournamentPayoutSettings(10.0, 2.0, emptyList()), replaceFixedPayouts = true
        ))
        assertIs<DomainResult.Failure>(TournamentPayoutSettingsService.update(
            original.copy(status = TournamentStatus.COMPLETED), replacement
        ))
        assertEquals(state.tournament, original)
    }

    @Test
    fun chipLateEntryUsesStartingStackInsteadOfExistingProfileChips() {
        val state = bracket(TournamentFormat.CHIP_TOURNAMENT).let {
            it.copy(tournament = it.tournament.copy(payoutBasisPoints = listOf(10000)))
        }
        val bye = LateEntry.eligibleByes(state.tournament).single()
        for (oldChips in listOf(0, -10, 250)) {
            val profile = Player("player_existing", "Existing", chips = oldChips, location = "Austin")
            val next = (engine.addLatePlayer(state, profile, bye.id) as DomainResult.Success).value.tournament
            assertEquals(100, next.players.last().chips)
            assertEquals("Austin", next.players.last().location)
            assertEquals(oldChips, profile.chips)
        }
    }
}
