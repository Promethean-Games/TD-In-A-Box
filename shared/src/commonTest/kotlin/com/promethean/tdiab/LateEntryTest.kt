package com.promethean.tdiab

import com.promethean.tdiab.domain.*
import com.promethean.tdiab.tournament.LateEntry
import com.promethean.tdiab.tournament.TournamentStateEngine
import kotlin.test.*

class LateEntryTest {
    private val engine = TournamentStateEngine()

    private fun generated(format: TournamentFormat, count: Int = 5): TournamentState {
        val tournament = Tournament(
            id = "test", name = "Test", format = format,
            players = (1..count).map { Player("p$it", "Player $it", it) },
            entryFee = 25.0, payoutStructure = mapOf(1 to 100.0)
        )
        return (engine.generateBracket(TournamentState(tournament)) as DomainResult.Success).value
    }

    private fun add(state: TournamentState, id: String, bye: String): TournamentState =
        (engine.addLatePlayer(state, Player(id, id), bye) as DomainResult.Success).value

    @Test
    fun selectedByeReopensInEverySupportedFormatAndPreservesResults() {
        for (format in listOf(TournamentFormat.SINGLE_ELIMINATION, TournamentFormat.DOUBLE_ELIMINATION,
            TournamentFormat.MODIFIED_ELIMINATION, TournamentFormat.CHIP_TOURNAMENT)) {
            var state = generated(format)
            state = (engine.startTournament(state) as DomainResult.Success).value
            val played = state.tournament.matches.first { it.round == 1 && it.entrants.size == 2 }
            state = (engine.completeMatch(state, played.id, played.entrants.first(), "7-2") as DomainResult.Success).value
            val before = state.tournament
            val bye = LateEntry.eligibleByes(before).first()
            val next = add(state, "late", bye.id).tournament
            val reopened = next.matches.first { it.id == bye.id }
            assertEquals(bye.entrants + "late", reopened.entrants, "$format")
            assertEquals(MatchState.READY, reopened.state)
            assertNull(reopened.result)
            assertEquals(before.matches.first { it.id == played.id }, next.matches.first { it.id == played.id })
            assertEquals(before.players, next.players.dropLast(1))
            assertEquals(before.entryFee, next.entryFee)
            assertEquals(before.payoutStructure, next.payoutStructure)
            assertEquals(before.status, next.status)
            assertEquals(before.tournamentPhase, next.tournamentPhase)
            assertEquals("late", next.entries.last().playerId)
            if (format == TournamentFormat.CHIP_TOURNAMENT) assertEquals(100, next.players.last().chips)
            assertTrue(engine.completeMatch(TournamentState(next), bye.id, "late") is DomainResult.Success)
        }
    }

    @Test
    fun doubleEliminationRetractsAutomaticLosersAdvancesAndCanFinish() {
        var state = generated(TournamentFormat.DOUBLE_ELIMINATION)
        val bye = LateEntry.eligibleByes(state.tournament).first()
        val oldLosers = state.tournament.matches.first { it.id == bye.loserDestination }
        assertTrue("${bye.id}:L" in oldLosers.resolvedDependencies)
        state = add(state, "late", bye.id)
        val losers = state.tournament.matches.first { it.id == bye.loserDestination }
        assertFalse("${bye.id}:L" in losers.resolvedDependencies)
        assertEquals(MatchState.PENDING, losers.state)
        assertFalse(state.tournament.matches.any { it.id != bye.id && bye.winnerId in it.entrants })

        repeat(30) {
            val match = state.tournament.matches.firstOrNull {
                it.state == MatchState.READY && it.entrants.size == 2
            } ?: return@repeat
            state = (engine.completeMatch(state, match.id, match.entrants.first()) as DomainResult.Success).value
        }
        assertEquals(TournamentStatus.COMPLETED, state.tournament.status)
    }

    @Test
    fun doubleEliminationReopensMultipleSlotsAcrossAutomaticByeChains() {
        var state = generated(TournamentFormat.DOUBLE_ELIMINATION, 9)
        repeat(5) { index ->
            val bye = LateEntry.eligibleByes(state.tournament).first()
            val old = state.tournament
            state = add(state, "late$index", bye.id)
            assertEquals(old.matches.count(), state.tournament.matches.count())
            assertEquals(2, state.tournament.matches.first { it.id == bye.id }.entrants.size)
        }
        repeat(80) {
            val match = state.tournament.matches.firstOrNull {
                it.state == MatchState.READY && it.entrants.size == 2
            } ?: return@repeat
            state = (engine.completeMatch(state, match.id, match.entrants.first()) as DomainResult.Success).value
        }
        assertEquals(TournamentStatus.COMPLETED, state.tournament.status)
        assertEquals(14, state.tournament.players.size)
    }

    @Test
    fun allOpeningSlotsCanBeFilledAndEverySingleStyleBracketFinishes() {
        for (format in listOf(TournamentFormat.SINGLE_ELIMINATION, TournamentFormat.MODIFIED_ELIMINATION,
            TournamentFormat.CHIP_TOURNAMENT)) {
            for (count in 3..15) {
                var state = generated(format, count)
                val size = generateSequence(1) { it * 2 }.first { it >= count }
                val context = "$format $count"
                val byes = LateEntry.eligibleByes(state.tournament)
                assertEquals(size - count, byes.size, context)
                for ((index, bye) in byes.withIndex()) {
                    assertTrue(LateEntry.eligibleByes(state.tournament).any { it.id == bye.id }, context)
                    state = add(state, "late$index", bye.id)
                }
                assertTrue(LateEntry.eligibleByes(state.tournament).isEmpty(), context)
                assertEquals(size, state.tournament.players.size, context)
                assertTrue(state.tournament.matches.filter { it.round == 1 }.all { it.entrants.size == 2 }, context)
                state = (engine.startTournament(state) as DomainResult.Success).value
                repeat(size - 1) {
                    val match = state.tournament.matches.firstOrNull {
                        it.entrants.size == 2 && it.state != MatchState.COMPLETE
                    } ?: error("$context stalled")
                    state = (engine.completeMatch(state, match.id, match.entrants.first()) as DomainResult.Success).value
                }
                assertEquals(TournamentStatus.COMPLETED, state.tournament.status, context)
                assertEquals(size, state.tournament.result.standings.size, context)
            }
        }
    }

    @Test
    fun legacyCompactOrMismatchedSingleStyleGraphsAreNotRewritten() {
        val state = generated(TournamentFormat.SINGLE_ELIMINATION, 5)
        val restored = (TournamentInterchange.importJson(TournamentInterchange.exportJson(state.tournament)) as DomainResult.Success).value
        assertEquals(3, LateEntry.eligibleByes(restored).size)
        assertEquals(state.tournament, restored)
        val legacy = state.tournament.copy(matches = state.tournament.matches.dropLast(1))
        assertTrue(LateEntry.eligibleByes(legacy).isEmpty())
        assertIs<DomainResult.Failure>(engine.addLatePlayer(TournamentState(legacy), Player("late", "Late"), "match-r1-1"))
        assertEquals(state.tournament.matches.dropLast(1), legacy.matches)
    }

    @Test
    fun oldSerializedSingleStyleBracketLoadsWithoutMigratingOrRebuilding() {
        val oldJson = """
            {"tournament": {
              "id":"old", "name":"Old",
              "players":[{"id":"p1","name":"One"},{"id":"p2","name":"Two"},{"id":"p3","name":"Three"}],
              "status":"READY", "bracketGenerated":true,
              "matches":[
                {"id":"match-r1-1","round":1,"entrants":["p1"],"winnerId":"p1","state":"COMPLETE",
                 "result":{"winnerId":"p1","score":"BYE"},"winnerDestination":"match-r2-1"},
                {"id":"match-r1-2","round":1,"entrants":["p2","p3"],"winnerDestination":"match-r2-1"},
                {"id":"match-r2-1","round":2,"entrants":["p1"]}
              ]
            }, "exportedAtUtc":"2026-01-01T00:00:00Z"}
        """.trimIndent()
        val tournament = (TournamentInterchange.importJson(oldJson) as DomainResult.Success).value
        val snapshot = tournament.matches.toList()
        assertEquals(listOf("match-r1-1"), LateEntry.eligibleByes(tournament).map { it.id })
        assertEquals(snapshot, tournament.matches)
        val after = add(TournamentState(tournament), "late", "match-r1-1").tournament
        assertEquals(2, after.matches.first().entrants.size)
        assertEquals(snapshot[1], after.matches[1])
        assertEquals(0.0, tournament.greenFee)
        assertTrue(tournament.payoutBasisPoints.isEmpty())
    }

    @Test
    fun lateAndNormalEntriesRecalculateFeeAndPercentagePayoutProjections() {
        val configured = Tournament(
            id = "fees", name = "Fees", entryFee = 10.01, greenFee = 0.01,
            addedMoney = 5.37, deductions = 1.02, payoutBasisPoints = listOf(6000, 4000)
        )
        var state = TournamentState(configured)
        repeat(3) { index ->
            state = (engine.addPlayer(state, Player("p$index", "Player $index")) as DomainResult.Success).value
        }
        fun finance(tournament: Tournament) =
            (TournamentFinanceCalculator.calculate(tournament) as DomainResult.Success).value
        val before = finance(state.tournament)
        assertEquals(3003L, before.entryFeesCents)
        assertEquals(3L, before.greenFeesCents)
        assertEquals(3435L, before.prizePoolCents)
        val normal = (engine.addPlayer(state, Player("late", "Late")) as DomainResult.Success).value.tournament
        state = (engine.generateBracket(state) as DomainResult.Success).value
        val bye = LateEntry.eligibleByes(state.tournament).single()
        val after = add(state, "late", bye.id).tournament
        val lateFinances = finance(after)
        assertEquals(finance(normal), lateFinances)
        assertEquals(4004L, lateFinances.entryFeesCents)
        assertEquals(4L, lateFinances.greenFeesCents)
        assertEquals(4435L, lateFinances.prizePoolCents)
        val payout = assertIs<PayoutCalculation.Valid>(lateFinances.percentagePayouts)
        assertEquals(4435L, payout.totalCents)
        assertEquals(4435L, payout.groups.sumOf { it.totalCents })
        val imported = (TournamentInterchange.importJson(TournamentInterchange.exportJson(after)) as DomainResult.Success).value
        assertEquals(lateFinances, finance(imported))
    }

    @Test
    fun invalidFeesOrNewTieCutoffRejectLateEntryWithoutMutatingBracket() {
        val state = generated(TournamentFormat.SINGLE_ELIMINATION, 3)
        val bye = LateEntry.eligibleByes(state.tournament).single()
        val invalidFees = state.copy(tournament = state.tournament.copy(entryFee = 10.0, greenFee = 11.0))
        assertIs<DomainResult.Failure>(engine.addLatePlayer(invalidFees, Player("late", "Late"), bye.id))
        val tied = state.copy(tournament = state.tournament.copy(
            payoutStructure = emptyMap(), payoutBasisPoints = listOf(5000, 3000, 2000)
        ))
        assertIs<PayoutCalculation.Valid>((TournamentFinanceCalculator.calculate(tied.tournament) as DomainResult.Success).value.percentagePayouts)
        val rejected = engine.addLatePlayer(tied, Player("late", "Late"), bye.id)
        assertIs<DomainResult.Failure>(rejected)
        assertTrue(rejected.error.message.contains("splits"))
        assertEquals(3, tied.tournament.players.size)
        assertEquals(bye, tied.tournament.matches.first { it.id == bye.id })
    }

    @Test
    fun lateEntryUpdatesPrizePoolInEverySupportedFormat() {
        for (format in listOf(TournamentFormat.SINGLE_ELIMINATION, TournamentFormat.DOUBLE_ELIMINATION,
            TournamentFormat.MODIFIED_ELIMINATION, TournamentFormat.CHIP_TOURNAMENT)) {
            val state = generated(format).let {
                it.copy(tournament = it.tournament.copy(
                    entryFee = 10.0, greenFee = 2.0, payoutStructure = emptyMap(),
                    payoutBasisPoints = listOf(10_000)
                ))
            }
            val bye = LateEntry.eligibleByes(state.tournament).first()
            val after = add(state, "late", bye.id).tournament
            val finances = (TournamentFinanceCalculator.calculate(after) as DomainResult.Success).value
            assertEquals(6_000L, finances.entryFeesCents, "$format")
            assertEquals(1_200L, finances.greenFeesCents, "$format")
            assertEquals(4_800L, finances.prizePoolCents, "$format")
            assertEquals(4_800L, assertIs<PayoutCalculation.Valid>(finances.percentagePayouts).totalCents, "$format")
        }
    }

    @Test
    fun legacyFixedPayoutsRemainFixedAndAreNotMisreadAsPercentages() {
        val state = generated(TournamentFormat.SINGLE_ELIMINATION, 3)
        val bye = LateEntry.eligibleByes(state.tournament).single()
        val after = add(state, "late", bye.id).tournament
        val finances = (TournamentFinanceCalculator.calculate(after) as DomainResult.Success).value
        assertEquals(mapOf(1 to 10_000L), finances.fixedPayoutsCents)
        assertNull(finances.percentagePayouts)
        assertEquals(10_000L, finances.prizePoolCents)
    }

    @Test
    fun rejectsStartedOrCompletedDescendantsAndStaleOrInvalidSelection() {
        for (format in listOf(TournamentFormat.SINGLE_ELIMINATION, TournamentFormat.DOUBLE_ELIMINATION)) {
            val state = generated(format)
            val bye = LateEntry.eligibleByes(state.tournament).first()
            val nextId = bye.winnerDestination!!
            for (locked in listOf(MatchState.CALLED, MatchState.IN_PROGRESS, MatchState.COMPLETE)) {
                val changed = state.copy(tournament = state.tournament.copy(matches = state.tournament.matches.map {
                    if (it.id == nextId) it.copy(state = locked) else it
                }))
                assertFalse(LateEntry.eligibleByes(changed.tournament).any { it.id == bye.id })
                assertIs<DomainResult.Failure>(engine.addLatePlayer(changed, Player("late", "Late"), bye.id))
            }
            assertIs<DomainResult.Failure>(engine.addLatePlayer(state, Player("late", "Late"), null))
            assertIs<DomainResult.Failure>(engine.addLatePlayer(state, Player("p1", "Duplicate"), bye.id))
            assertIs<DomainResult.Failure>(engine.addLatePlayer(state, Player("late", "Late"), "missing"))
            val full = state.copy(tournament = state.tournament.copy(playerCapacity = 5))
            assertIs<DomainResult.Failure>(engine.addLatePlayer(full, Player("late", "Late"), bye.id))
            val completed = state.copy(tournament = state.tournament.copy(status = TournamentStatus.COMPLETED))
            assertIs<DomainResult.Failure>(engine.addLatePlayer(completed, Player("late", "Late"), bye.id))
            val after = add(state, "late", bye.id)
            assertIs<DomainResult.Failure>(engine.addLatePlayer(after, Player("late2", "Late 2"), bye.id))
        }
    }

    @Test
    fun losersPathAndAssignedNextMatchAreHandledSafely() {
        val state = generated(TournamentFormat.DOUBLE_ELIMINATION)
        val bye = LateEntry.eligibleByes(state.tournament).first()
        val lockedLosers = state.copy(tournament = state.tournament.copy(matches = state.tournament.matches.map {
            if (it.id == bye.loserDestination) it.copy(state = MatchState.IN_PROGRESS) else it
        }))
        assertIs<DomainResult.Failure>(engine.addLatePlayer(lockedLosers, Player("late", "Late"), bye.id))

        val single = generated(TournamentFormat.SINGLE_ELIMINATION)
        val singleBye = LateEntry.eligibleByes(single.tournament).first()
        val assigned = single.copy(tournament = single.tournament.copy(matches = single.tournament.matches.map {
            if (it.id == singleBye.winnerDestination) it.copy(tableId = "table-1", state = MatchState.READY) else it
        }))
        val after = add(assigned, "late", singleBye.id)
        val destination = after.tournament.matches.first { it.id == singleBye.winnerDestination }
        assertNull(destination.tableId)
        assertEquals(MatchState.PENDING, destination.state)
        assertFalse(singleBye.winnerId in destination.entrants)
        val restored = TournamentInterchange.importJson(TournamentInterchange.exportJson(after.tournament))
        assertEquals(after.tournament, (restored as DomainResult.Success).value)
    }

    @Test
    fun rejectsUnsupportedLegacyAndProtectsExistingBrackets() {
        val state = generated(TournamentFormat.DOUBLE_ELIMINATION)
        val legacy = state.copy(tournament = state.tournament.copy(matches = state.tournament.matches.map {
            it.copy(sourceDependencies = emptyList(), resolvedDependencies = emptyList())
        }))
        assertTrue(LateEntry.eligibleByes(legacy.tournament).isEmpty())
        assertIs<DomainResult.Failure>(engine.addLatePlayer(legacy, Player("late", "Late"), "wb-r1-1"))
        assertIs<DomainResult.Failure>(engine.addPlayer(state, Player("late", "Late")))
        assertIs<DomainResult.Failure>(engine.generateBracket(state))
        assertIs<DomainResult.Failure>(TournamentRosterService.addPlayerToTournament(state.tournament, Player("late", "Late")))
        val unsupported = state.copy(tournament = state.tournament.copy(format = TournamentFormat.RESET_FINAL))
        assertTrue(LateEntry.eligibleByes(unsupported.tournament).isEmpty())
    }
}
