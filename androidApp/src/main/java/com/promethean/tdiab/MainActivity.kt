package com.promethean.tdiab

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.sp
import com.promethean.tdiab.domain.DomainResult
import com.promethean.tdiab.domain.Match
import com.promethean.tdiab.domain.MatchState
import com.promethean.tdiab.domain.Player
import com.promethean.tdiab.domain.PlayerIdentityDecision
import com.promethean.tdiab.domain.PlayerSelectionWorkflow
import com.promethean.tdiab.domain.PayoutCalculation
import com.promethean.tdiab.domain.Tournament
import com.promethean.tdiab.domain.TournamentConfiguration
import com.promethean.tdiab.domain.TournamentEntry
import com.promethean.tdiab.domain.TournamentFormat
import com.promethean.tdiab.domain.TournamentFinanceCalculator
import com.promethean.tdiab.domain.TournamentPayoutSettings
import com.promethean.tdiab.domain.TournamentPayoutSettingsService
import com.promethean.tdiab.domain.TournamentRosterService
import com.promethean.tdiab.tournament.LateEntry
import com.promethean.tdiab.domain.TournamentState
import com.promethean.tdiab.domain.TournamentStatus
import com.promethean.tdiab.domain.WorkspaceSnapshot
import com.promethean.tdiab.domain.WorkspaceStore
import com.promethean.tdiab.broadcast.FeaturedTableScoringMode
import com.promethean.tdiab.broadcast.FeaturedTableScoringService
import com.promethean.tdiab.broadcast.FeaturedTableScoringState
import com.promethean.tdiab.persistence.AndroidFileWorkspaceStore
import com.promethean.tdiab.tournament.TournamentStateEngine
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.round

enum class WorkspaceTab {
    SETUP,
    ROSTER,
    BRACKET,
    MATCHES
}

private fun parsePayoutPercentages(value: String): List<Int>? {
    if (value.isBlank()) return emptyList()
    return value.split(",").map { part ->
        val number = part.trim().toDoubleOrNull() ?: return null
        val basisPoints = number * 100
        if (!basisPoints.isFinite() || basisPoints < 0 || basisPoints > 10_000 ||
            abs(basisPoints - round(basisPoints)) > 0.000001) return null
        round(basisPoints).toInt()
    }
}

private val featuredScoringStateSaver = listSaver<FeaturedTableScoringState, Any?>(
    save = { state ->
        listOf(
            state.enabled,
            state.featuredTableId,
            state.matchId,
            state.playerAId,
            state.playerAName,
            state.playerAScore,
            state.playerBId,
            state.playerBName,
            state.playerBScore,
            state.targetScore,
            state.currentRack,
            state.matchStatus,
            state.status.name,
            state.mode.name
        )
    },
    restore = { values ->
        FeaturedTableScoringState(
            enabled = values[0] as Boolean,
            featuredTableId = values[1] as String?,
            matchId = values[2] as String?,
            playerAId = values[3] as String?,
            playerAName = values[4] as String,
            playerAScore = values[5] as Int,
            playerBId = values[6] as String?,
            playerBName = values[7] as String,
            playerBScore = values[8] as Int,
            targetScore = values[9] as Int?,
            currentRack = values[10] as Int,
            matchStatus = values[11] as String,
            status = enumValueOf(values[12] as String),
            mode = enumValueOf(values[13] as String)
        )
    }
)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val workspaceStore = AndroidFileWorkspaceStore(applicationContext)
        setContent { TdiabApp(workspaceStore) }
    }
}

@Composable
fun TdiabApp(workspaceStore: WorkspaceStore) {
    val stateEngine = remember { TournamentStateEngine() }
    val initialPlayers = listOf(
        Player("player_01", "John Smith", displayName = "John Smith", normalizedName = "john smith", location = "Austin, TX", createdBy = "td-austin"),
        Player("player_02", "John Smith", displayName = "John Smith", normalizedName = "john smith", location = "Tulsa, OK", createdBy = "td-tulsa"),
        Player("player_03", "John Smith", displayName = "John Smith", normalizedName = "john smith", location = "Dallas, TX", createdBy = "td-dallas"),
        Player("player_04", "Sarah Johnson", displayName = "Sarah Johnson", normalizedName = "sarah johnson", location = "Houston, TX", createdBy = "td-houston"),
        Player("player_05", "Mike Davis", displayName = "Mike Davis", normalizedName = "mike davis", location = "Tulsa, OK", createdBy = "td-tulsa")
    )

    var universalPlayers by remember { mutableStateOf(initialPlayers) }
    var selectedTab by rememberSaveable { mutableStateOf(WorkspaceTab.SETUP) }
    var tournamentName by rememberSaveable { mutableStateOf("Riverside 9-Ball Open") }
    var tournamentCapacity by rememberSaveable { mutableStateOf("32") }
    var tournamentTables by rememberSaveable { mutableStateOf("8") }
    var entryFeeInput by rememberSaveable { mutableStateOf("0") }
    var greenFeeInput by rememberSaveable { mutableStateOf("0") }
    var payoutInput by rememberSaveable { mutableStateOf("") }
    var editEntryFee by rememberSaveable { mutableStateOf("0") }
    var editGreenFee by rememberSaveable { mutableStateOf("0") }
    var editPayout by rememberSaveable { mutableStateOf("") }
    var validateNextEntrant by rememberSaveable { mutableStateOf(true) }
    var replaceFixedPayouts by rememberSaveable { mutableStateOf(false) }
    var showPayoutEditor by rememberSaveable { mutableStateOf(false) }
    var tournamentState by remember {
        mutableStateOf(
            stateEngine.createTournament(
                TournamentConfiguration(
                    name = tournamentName,
                    format = TournamentFormat.SINGLE_ELIMINATION,
                    playerCapacity = 32,
                    numberOfTables = 8
                )
            )
        )
    }
    var query by rememberSaveable { mutableStateOf("John Smith") }
    var locationInput by rememberSaveable { mutableStateOf("Austin, TX") }
    var decision by rememberSaveable { mutableStateOf(PlayerIdentityDecision.SELECT_EXISTING_PLAYER) }
    var selectedPlayerId by rememberSaveable { mutableStateOf<String?>(initialPlayers.first().id) }
    var creationConfirmed by rememberSaveable { mutableStateOf(false) }
    var lastAddedPlayerId by rememberSaveable { mutableStateOf<String?>(null) }
    var selectedMatchId by rememberSaveable { mutableStateOf<String?>(null) }
    var selectedByeId by rememberSaveable { mutableStateOf<String?>(null) }
    var featuredScoringState by rememberSaveable(stateSaver = featuredScoringStateSaver) {
        mutableStateOf(FeaturedTableScoringState())
    }
    var featuredTarget by rememberSaveable { mutableStateOf("") }
    var feedbackMessage by rememberSaveable { mutableStateOf<String?>(null) }
    val coroutineScope = rememberCoroutineScope()

    val tournament = tournamentState.tournament
    LaunchedEffect(tournament.id, tournament.entryFee, tournament.greenFee, tournament.payoutBasisPoints, tournament.payoutStructure) {
        editEntryFee = tournament.entryFee.toString()
        editGreenFee = tournament.greenFee.toString()
        editPayout = tournament.payoutBasisPoints.joinToString(", ") { basisPoints ->
            if (basisPoints % 100 == 0) (basisPoints / 100).toString()
            else "${basisPoints / 100}.${(basisPoints % 100).toString().padStart(2, '0')}"
        }
        replaceFixedPayouts = false
    }
    val selectionState = remember(query, universalPlayers, selectedPlayerId, decision) {
        PlayerSelectionWorkflow.evaluate(
            query = query,
            knownPlayers = universalPlayers,
            selectedPlayerId = selectedPlayerId,
            decision = decision
        )
    }
    val selectedPlayer = universalPlayers.firstOrNull { it.id == selectedPlayerId }
    val lastAddedPlayer = universalPlayers.firstOrNull { it.id == lastAddedPlayerId }
    val selectedMatch = tournament.matches.firstOrNull { it.id == selectedMatchId } ?: tournament.matches.firstOrNull()

    fun persistWorkspace(
        currentTournament: Tournament = tournamentState.tournament,
        currentPlayers: List<Player> = universalPlayers,
        savedMessage: String = "Workspace saved."
    ) {
        coroutineScope.launch {
            when (val saved = workspaceStore.save(WorkspaceSnapshot(tournament = currentTournament, players = currentPlayers))) {
                is DomainResult.Success -> feedbackMessage = savedMessage
                is DomainResult.Failure -> feedbackMessage = saved.error.message
            }
        }
    }

    LaunchedEffect(Unit) {
        when (val loaded = workspaceStore.load()) {
            is DomainResult.Success -> {
                val snapshot = loaded.value
                universalPlayers = if (snapshot.players.isNotEmpty()) snapshot.players else universalPlayers
                tournamentState = TournamentState(snapshot.tournament)
                selectedPlayerId = snapshot.players.firstOrNull()?.id ?: selectedPlayerId
                feedbackMessage = "Workspace loaded."
            }
            is DomainResult.Failure -> {
                feedbackMessage = loaded.error.message
            }
        }
    }

    val eligibleByes = remember(tournament) { LateEntry.eligibleByes(tournament) }

    fun addPlayerToRoster(player: Player, currentPlayers: List<Player> = universalPlayers): Boolean {
        val result = if (tournament.bracketGenerated || tournament.matches.isNotEmpty()) {
            when (val late = stateEngine.addLatePlayer(tournamentState, player, selectedByeId)) {
                is DomainResult.Success -> DomainResult.Success(late.value.tournament)
                is DomainResult.Failure -> late
            }
        } else TournamentRosterService.addPlayerToTournament(tournament, player)
        return when (result) {
            is DomainResult.Success -> {
                tournamentState = TournamentState(result.value)
                selectedByeId = null
                lastAddedPlayerId = player.id
                feedbackMessage = "${player.displayName} added to the roster."
                decision = PlayerIdentityDecision.SELECT_EXISTING_PLAYER
                selectedPlayerId = player.id
                creationConfirmed = false
                persistWorkspace(result.value, currentPlayers)
                true
            }

            is DomainResult.Failure -> {
                feedbackMessage = result.error.message
                false
            }
        }
    }

    fun savePayoutSettings() {
        val entry = editEntryFee.toDoubleOrNull()
        val green = editGreenFee.toDoubleOrNull()
        val percentages = parsePayoutPercentages(editPayout)
        if (entry == null || green == null || percentages == null) {
            feedbackMessage = "Enter valid fees and payout percentages with at most two decimal places."
            return
        }
        when (val result = TournamentPayoutSettingsService.update(
            tournamentState.tournament,
            TournamentPayoutSettings(entry, green, percentages),
            validateNextEntrant = validateNextEntrant,
            replaceFixedPayouts = replaceFixedPayouts
        )) {
            is DomainResult.Failure -> feedbackMessage = result.error.message
            is DomainResult.Success -> {
                tournamentState = tournamentState.copy(tournament = result.value)
                showPayoutEditor = false
                val message = if (validateNextEntrant) {
                    "Payout settings saved for the next entrant. Current payouts may differ."
                } else "Payout settings saved."
                feedbackMessage = message
                persistWorkspace(result.value, universalPlayers, message)
            }
        }
    }

    fun createTournamentShell() {
        val capacity = tournamentCapacity.toIntOrNull() ?: 32
        val tables = tournamentTables.toIntOrNull() ?: 8
        val entryFee = entryFeeInput.toDoubleOrNull()
        val greenFee = greenFeeInput.toDoubleOrNull()
        val percentages = if (payoutInput.isBlank()) emptyList() else payoutInput.split(",").map { part ->
            val percentage = part.trim().toIntOrNull()
            percentage?.takeIf { it in 0..100 }?.times(100)
        }
        if (entryFee == null || greenFee == null || percentages.any { it == null }) {
            feedbackMessage = "Enter valid fees and whole-number payout percentages."
            return
        }
        val created = stateEngine.createTournament(
            TournamentConfiguration(
                name = tournamentName.ifBlank { "Untitled Tournament" },
                format = TournamentFormat.SINGLE_ELIMINATION,
                playerCapacity = capacity,
                numberOfTables = tables,
                entryFee = entryFee,
                greenFee = greenFee,
                payoutBasisPoints = percentages.filterNotNull()
            )
        )
        when (val finances = TournamentFinanceCalculator.calculate(created.tournament)) {
            is DomainResult.Failure -> {
                feedbackMessage = finances.error.message
                return
            }
            is DomainResult.Success -> {
                val payouts = finances.value.percentagePayouts
                if (payouts is PayoutCalculation.Invalid) {
                    feedbackMessage = payouts.message
                    return
                }
            }
        }
        tournamentState = created
        feedbackMessage = "Tournament shell created."
        selectedTab = WorkspaceTab.ROSTER
        persistWorkspace(tournamentState.tournament, universalPlayers)
    }

    fun applyResult(result: DomainResult<TournamentState>, successMessage: String) {
        when (result) {
            is DomainResult.Success -> {
                tournamentState = result.value
                feedbackMessage = successMessage
                persistWorkspace(result.value.tournament, universalPlayers)
            }

            is DomainResult.Failure -> feedbackMessage = result.error.message
        }
    }

    fun createAndAddPlayer() {
        if (query.isBlank()) {
            feedbackMessage = "Enter a player name before creating a new player."
            return
        }
        val updatedPlayers = universalPlayers
        val createdState = PlayerSelectionWorkflow.createPlayerWithSelection(
            query = query,
            knownPlayers = updatedPlayers,
            createdBy = "td-ui",
            location = locationInput
        )
        createdState.createdPlayer?.let { createdPlayer ->
            val nextPlayers = updatedPlayers + createdPlayer
            if (addPlayerToRoster(createdPlayer, nextPlayers)) {
                universalPlayers = nextPlayers
                selectedPlayerId = createdPlayer.id
                selectedTab = WorkspaceTab.ROSTER
            }
        }
    }

    fun assignTable(matchId: String, tableId: String) {
        applyResult(stateEngine.assignTable(tournamentState, matchId, tableId), "Table assigned.")
    }

    fun startMatch(matchId: String) {
        applyResult(stateEngine.startMatch(tournamentState, matchId), "Match started.")
    }

    MaterialTheme(colorScheme = darkColorScheme(), typography = MaterialTheme.typography) {
        Surface(modifier = Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.background) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(
                        Brush.verticalGradient(
                            colors = listOf(Color(0xFF0E1117), Color(0xFF0A0D12), Color(0xFF05070B))
                        )
                    )
            ) {
                BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
                    val compact = maxWidth < 900.dp
                    Row(modifier = Modifier.fillMaxSize()) {
                        if (!compact) Sidebar()

                        Column(
                            modifier = Modifier
                                .weight(1f)
                                .fillMaxHeight()
                                .verticalScroll(rememberScrollState())
                                .imePadding()
                                .padding(if (compact) 16.dp else 24.dp)
                        ) {
                            TopBar(tournament = tournament, compact = compact)
                            Spacer(modifier = Modifier.height(14.dp))
                            WorkspaceTabs(selectedTab = selectedTab, compact = compact, onSelect = { selectedTab = it })
                        Spacer(modifier = Modifier.height(18.dp))

                        when (selectedTab) {
                            WorkspaceTab.SETUP -> SetupScreen(
                                tournamentName = tournamentName,
                                onTournamentNameChange = { tournamentName = it },
                                tournamentCapacity = tournamentCapacity,
                                onTournamentCapacityChange = { tournamentCapacity = it },
                                tournamentTables = tournamentTables,
                                onTournamentTablesChange = { tournamentTables = it },
                                entryFeeInput = entryFeeInput,
                                onEntryFeeChange = { entryFeeInput = it },
                                greenFeeInput = greenFeeInput,
                                onGreenFeeChange = { greenFeeInput = it },
                                payoutInput = payoutInput,
                                onPayoutChange = { payoutInput = it },
                                onCreateTournament = ::createTournamentShell,
                                tournament = tournament,
                                feedbackMessage = feedbackMessage,
                                onGenerateBracket = {
                                    applyResult(stateEngine.generateBracket(tournamentState), "Bracket generated from the current roster.")
                                },
                                onStartTournament = {
                                    applyResult(stateEngine.startTournament(tournamentState), "Tournament started.")
                                }
                            )

                            WorkspaceTab.ROSTER -> RosterScreen(
                                query = query,
                                onQueryChange = {
                                    query = it
                                    decision = PlayerIdentityDecision.SELECT_EXISTING_PLAYER
                                    selectedPlayerId = null
                                    creationConfirmed = false
                                    feedbackMessage = null
                                },
                                locationInput = locationInput,
                                onLocationChange = { locationInput = it },
                                players = selectionState.results.map { it.player },
                                selectedPlayer = selectedPlayer,
                                selectedPlayerId = selectedPlayerId,
                                onSelect = {
                                    selectedPlayerId = it.id
                                    decision = PlayerIdentityDecision.SELECT_EXISTING_PLAYER
                                    creationConfirmed = false
                                    feedbackMessage = null
                                },
                                onAddSelected = { selectedPlayer?.let { addPlayerToRoster(it) } },
                                onCreateNew = {
                                    decision = PlayerIdentityDecision.CREATE_NEW_PLAYER
                                    selectedPlayerId = null
                                    feedbackMessage = null
                                },
                                showWarning = selectionState.hasDuplicateWarning,
                                confirmed = creationConfirmed,
                                onConfirmedChange = { creationConfirmed = it },
                                onCancelCreate = {
                                    decision = PlayerIdentityDecision.SELECT_EXISTING_PLAYER
                                    creationConfirmed = false
                                    feedbackMessage = null
                                },
                                onCreatePlayer = ::createAndAddPlayer,
                                entries = tournament.entries,
                                rosterPlayers = universalPlayers,
                                bracketGenerated = tournament.bracketGenerated || tournament.matches.isNotEmpty(),
                                eligibleByes = eligibleByes,
                                selectedByeId = selectedByeId,
                                onSelectBye = { selectedByeId = it },
                                showPayoutEditor = showPayoutEditor,
                                onShowPayoutEditor = { showPayoutEditor = it },
                                editEntryFee = editEntryFee,
                                onEditEntryFee = { editEntryFee = it },
                                editGreenFee = editGreenFee,
                                onEditGreenFee = { editGreenFee = it },
                                editPayout = editPayout,
                                onEditPayout = { editPayout = it },
                                validateNextEntrant = validateNextEntrant,
                                onValidateNextEntrant = { validateNextEntrant = it },
                                hasFixedPayouts = tournament.payoutStructure.isNotEmpty(),
                                replaceFixedPayouts = replaceFixedPayouts,
                                onReplaceFixedPayouts = {
                                    replaceFixedPayouts = it
                                    if (!it && tournament.payoutStructure.isNotEmpty()) editPayout = ""
                                },
                                onSavePayoutSettings = ::savePayoutSettings,
                                canEditPayouts = tournament.status != TournamentStatus.COMPLETED,
                                lastAddedPlayer = lastAddedPlayer,
                                errorMessage = feedbackMessage ?: selectionState.error
                            )

                            WorkspaceTab.BRACKET -> BracketScreen(
                                tournament = tournament,
                                feedbackMessage = feedbackMessage,
                                onGenerateBracket = {
                                    applyResult(stateEngine.generateBracket(tournamentState), "Bracket generated from the current roster.")
                                },
                                onStartTournament = {
                                    applyResult(stateEngine.startTournament(tournamentState), "Tournament started.")
                                }
                            )

                            WorkspaceTab.MATCHES -> MatchScreen(
                                tournament = tournament,
                                selectedMatchId = selectedMatchId,
                                onSelectMatch = { selectedMatchId = it },
                                onAssignTable = ::assignTable,
                                onStartMatch = {
                                    selectedMatch?.let { match ->
                                        applyResult(stateEngine.startMatch(tournamentState, match.id), "Match started.")
                                    }
                                },
                                onCompleteMatch = { matchId, winnerId ->
                                    applyResult(stateEngine.completeMatch(tournamentState, matchId, winnerId), "Match completed.")
                                },
                                onCorrectMatch = { matchId, winnerId ->
                                    applyResult(stateEngine.correctMatchResult(tournamentState, matchId, winnerId), "Match corrected.")
                                },
                                feedbackMessage = feedbackMessage,
                                featuredScoringState = featuredScoringState,
                                featuredTarget = featuredTarget,
                                onFeaturedTargetChange = { featuredTarget = it },
                                onEnableFeaturedScoring = {
                                    selectedMatch?.let { match ->
                                        if (match.entrants.size >= 2) {
                                            val playerA = tournament.players.firstOrNull { it.id == match.entrants[0] }
                                            val playerB = tournament.players.firstOrNull { it.id == match.entrants[1] }
                                            featuredScoringState = FeaturedTableScoringService.enable(
                                                currentTableId = match.tableId,
                                                matchId = match.id,
                                                playerAId = match.entrants[0],
                                                playerAName = playerA?.displayName ?: match.entrants[0],
                                                playerBId = match.entrants[1],
                                                playerBName = playerB?.displayName ?: match.entrants[1],
                                                targetScore = featuredTarget.toIntOrNull(),
                                                source = FeaturedTableScoringMode.MANUAL
                                            )
                                        }
                                    }
                                },
                                onTapRackWinner = { playerId ->
                                    featuredScoringState = FeaturedTableScoringService.recordRackWinner(featuredScoringState, playerId)
                                },
                                onResetFeaturedScoring = {
                                        featuredScoringState = FeaturedTableScoringService.reset(featuredScoringState)
                                    }
                                )
                        }
                    }
            }
        }
    }
}
    }
}

@Composable
private fun WorkspaceTabs(
    selectedTab: WorkspaceTab,
    compact: Boolean,
    onSelect: (WorkspaceTab) -> Unit
) {
    val tabs = listOf(
        "Setup" to WorkspaceTab.SETUP,
        "Roster" to WorkspaceTab.ROSTER,
        "Bracket" to WorkspaceTab.BRACKET,
        "Matches" to WorkspaceTab.MATCHES
    )
    if (compact) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            tabs.chunked(2).forEach { rowTabs ->
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    rowTabs.forEach { (label, tab) ->
                        WorkspaceTabChip(
                            label = label,
                            selected = selectedTab == tab,
                            modifier = Modifier.weight(1f),
                            onClick = { onSelect(tab) }
                        )
                    }
                }
            }
        }
    } else {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            tabs.forEach { (label, tab) ->
                WorkspaceTabChip(label, selectedTab == tab, onClick = { onSelect(tab) })
            }
        }
    }
}

@Composable
private fun WorkspaceTabChip(
    label: String,
    selected: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit
) {
    Button(
        onClick = onClick,
        modifier = modifier
            .heightIn(min = 48.dp)
            .semantics { this.selected = selected },
        colors = ButtonDefaults.buttonColors(
            containerColor = if (selected) Color(0xFFDF1E2D) else Color(0xFF1B2029)
        ),
        border = BorderStroke(1.dp, if (selected) Color(0xFFDF1E2D) else Color(0xFF2B3440))
    ) {
        Text(label)
    }
}

private typealias ResponsivePanel = @Composable (Modifier) -> Unit

@Composable
private fun ResponsivePanels(
    panels: List<ResponsivePanel>,
    minPanelWidth: Dp = 320.dp,
    spacing: Dp = 18.dp,
    compactOrder: List<Int>? = null
) {
    BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
        val columnCount = ((maxWidth + spacing) / (minPanelWidth + spacing))
            .toInt()
            .coerceIn(1, panels.size)
        val orderedPanels = if (columnCount == 1 && compactOrder != null) {
            compactOrder.mapNotNull(panels::getOrNull)
        } else {
            panels
        }

        Column(verticalArrangement = Arrangement.spacedBy(spacing)) {
            orderedPanels.chunked(columnCount).forEach { rowPanels ->
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(spacing),
                    verticalAlignment = Alignment.Top
                ) {
                    if (rowPanels.size == 1) {
                        rowPanels.single()(Modifier.fillMaxWidth())
                    } else {
                        rowPanels.forEach { panel ->
                            panel(Modifier.weight(1f))
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SetupScreen(
    tournamentName: String,
    onTournamentNameChange: (String) -> Unit,
    tournamentCapacity: String,
    onTournamentCapacityChange: (String) -> Unit,
    tournamentTables: String,
    onTournamentTablesChange: (String) -> Unit,
    entryFeeInput: String,
    onEntryFeeChange: (String) -> Unit,
    greenFeeInput: String,
    onGreenFeeChange: (String) -> Unit,
    payoutInput: String,
    onPayoutChange: (String) -> Unit,
    onCreateTournament: () -> Unit,
    tournament: Tournament,
    feedbackMessage: String?,
    onGenerateBracket: () -> Unit,
    onStartTournament: () -> Unit
) {
    ResponsivePanels(
        panels = listOf(
            { panelModifier ->
                StageCard(modifier = panelModifier, step = "A", title = "Create Tournament") {
            Text("Tournament name", color = Color(0xFFB2BDD0), fontSize = 12.sp)
            OutlinedTextField(value = tournamentName, onValueChange = onTournamentNameChange, singleLine = true, modifier = Modifier.fillMaxWidth(), colors = fieldColors())
            Spacer(modifier = Modifier.height(12.dp))
            BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
                val compactFields = maxWidth < 440.dp
                val playerCapacityField: @Composable ColumnScope.() -> Unit = {
                    Text("Player cap", color = Color(0xFFB2BDD0), fontSize = 12.sp)
                    OutlinedTextField(
                        value = tournamentCapacity,
                        onValueChange = onTournamentCapacityChange,
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        modifier = Modifier.fillMaxWidth(),
                        colors = fieldColors()
                    )
                }
                val tablesField: @Composable ColumnScope.() -> Unit = {
                    Text("Tables", color = Color(0xFFB2BDD0), fontSize = 12.sp)
                    OutlinedTextField(
                        value = tournamentTables,
                        onValueChange = onTournamentTablesChange,
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                        modifier = Modifier.fillMaxWidth(),
                        colors = fieldColors()
                    )
                }
                if (compactFields) {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Column(content = playerCapacityField)
                        Column(content = tablesField)
                    }
                } else {
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Column(modifier = Modifier.weight(1f), content = playerCapacityField)
                        Column(modifier = Modifier.weight(1f), content = tablesField)
                    }
                }
            }
            Spacer(modifier = Modifier.height(14.dp))
            Text("Entry fee (includes green fee)", color = Color(0xFFB2BDD0), fontSize = 12.sp)
            OutlinedTextField(value = entryFeeInput, onValueChange = onEntryFeeChange, singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.fillMaxWidth(), colors = fieldColors())
            Text("Green fee per player", color = Color(0xFFB2BDD0), fontSize = 12.sp)
            OutlinedTextField(value = greenFeeInput, onValueChange = onGreenFeeChange, singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.fillMaxWidth(), colors = fieldColors())
            Text("Payout percentages (e.g. 60, 40; blank for none)", color = Color(0xFFB2BDD0), fontSize = 12.sp)
            OutlinedTextField(value = payoutInput, onValueChange = onPayoutChange, singleLine = true,
                modifier = Modifier.fillMaxWidth(), colors = fieldColors())
            Spacer(modifier = Modifier.height(14.dp))
            Button(onClick = onCreateTournament, colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFDF1E2D)), modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                Text("Create Tournament Shell")
            }
                }
            },

            { panelModifier ->
                StageCard(modifier = panelModifier, step = "B", title = "Tournament Status") {
            MetricRow("Status", tournament.status.name)
            MetricRow("Roster", "${tournament.entries.size} players")
            MetricRow("Bracket", if (tournament.bracketGenerated) "Generated" else "Pending")
            MetricRow("Matches", tournament.matches.size.toString())
            when (val finances = TournamentFinanceCalculator.calculate(tournament)) {
                is DomainResult.Failure -> Text(finances.error.message, color = Color(0xFFFFB4B8))
                is DomainResult.Success -> {
                    fun money(cents: Long) = "$${cents / 100}.${(cents % 100).toString().padStart(2, '0')}"
                    MetricRow("Entry fees due", money(finances.value.entryFeesCents))
                    MetricRow("Green fees included", money(finances.value.greenFeesCents))
                    MetricRow("Prize pool", money(finances.value.prizePoolCents))
                    when (val payouts = finances.value.percentagePayouts) {
                        is PayoutCalculation.Valid -> payouts.groups.forEach {
                            MetricRow("Place ${it.firstPosition}${if (it.recipients > 1) "–${it.firstPosition + it.recipients - 1}" else ""}", "${money(it.individualCents)} each")
                        }
                        is PayoutCalculation.Invalid -> Text(payouts.message, color = Color(0xFFFFB4B8))
                        null -> finances.value.fixedPayoutsCents.forEach { (position, amount) ->
                            MetricRow("Fixed place $position", money(amount))
                        }
                    }
                    Text("Projected amounts; payments are not tracked.", color = Color(0xFF9BA8BA), fontSize = 12.sp)
                }
            }
            if (!feedbackMessage.isNullOrBlank()) {
                Spacer(modifier = Modifier.height(12.dp))
                Text(feedbackMessage, color = Color(0xFFB5C2D3), fontSize = 12.sp)
            }
            Spacer(modifier = Modifier.height(14.dp))
            BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
                if (maxWidth < 440.dp) {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = onGenerateBracket, colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF1F6ECF)), modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                            Text("Generate Bracket")
                        }
                        Button(onClick = onStartTournament, enabled = tournament.bracketGenerated && tournament.status == TournamentStatus.READY, colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFDF1E2D)), modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                            Text("Start Tournament")
                        }
                    }
                } else {
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Button(onClick = onGenerateBracket, colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF1F6ECF)), modifier = Modifier.weight(1f).heightIn(min = 48.dp)) {
                            Text("Generate Bracket")
                        }
                        Button(onClick = onStartTournament, enabled = tournament.bracketGenerated && tournament.status == TournamentStatus.READY, colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFDF1E2D)), modifier = Modifier.weight(1f).heightIn(min = 48.dp)) {
                            Text("Start Tournament")
                        }
                    }
                }
            }
            Spacer(modifier = Modifier.height(14.dp))
            HorizontalDivider(color = Color(0xFF273244), thickness = 1.dp)
            Spacer(modifier = Modifier.height(12.dp))
            if (tournament.matches.isEmpty()) {
                Text("No bracket yet. Create a shell, add players, then generate the bracket.", color = Color(0xFF8F9BAB), fontSize = 12.sp)
            } else {
                tournament.matches.take(4).forEach { match ->
                    MetricRow(match.id, "${match.stage.name} • ${match.state.name}")
                }
            }
                }
            },
        )
    )
}

@Composable
private fun RosterScreen(
    query: String,
    onQueryChange: (String) -> Unit,
    locationInput: String,
    onLocationChange: (String) -> Unit,
    players: List<Player>,
    selectedPlayer: Player?,
    selectedPlayerId: String?,
    onSelect: (Player) -> Unit,
    onAddSelected: () -> Unit,
    onCreateNew: () -> Unit,
    showWarning: Boolean,
    confirmed: Boolean,
    onConfirmedChange: (Boolean) -> Unit,
    onCancelCreate: () -> Unit,
    onCreatePlayer: () -> Unit,
    entries: List<TournamentEntry>,
    rosterPlayers: List<Player>,
    bracketGenerated: Boolean,
    eligibleByes: List<Match>,
    selectedByeId: String?,
    onSelectBye: (String) -> Unit,
    showPayoutEditor: Boolean,
    onShowPayoutEditor: (Boolean) -> Unit,
    editEntryFee: String,
    onEditEntryFee: (String) -> Unit,
    editGreenFee: String,
    onEditGreenFee: (String) -> Unit,
    editPayout: String,
    onEditPayout: (String) -> Unit,
    validateNextEntrant: Boolean,
    onValidateNextEntrant: (Boolean) -> Unit,
    hasFixedPayouts: Boolean,
    replaceFixedPayouts: Boolean,
    onReplaceFixedPayouts: (Boolean) -> Unit,
    onSavePayoutSettings: () -> Unit,
    canEditPayouts: Boolean,
    lastAddedPlayer: Player?,
    errorMessage: String?
) {
    Column(verticalArrangement = Arrangement.spacedBy(18.dp)) {
        if (bracketGenerated) {
            StageCard(step = "•", title = "Select a first-round BYE") {
                if (eligibleByes.isEmpty()) {
                    Text("No safe late-entry BYE slots are available.", color = Color(0xFFFFB4B8))
                } else {
                    Text("Choose the player whose BYE will become a match.", color = Color(0xFF9BA8BA))
                    eligibleByes.forEach { bye ->
                        val name = rosterPlayers.firstOrNull { it.id == bye.winnerId }?.displayName ?: bye.winnerId.orEmpty()
                        OutlinedButton(onClick = { onSelectBye(bye.id) }, modifier = Modifier.fillMaxWidth()) {
                            Text("${if (selectedByeId == bye.id) "Selected: " else ""}$name • ${bye.id}")
                        }
                    }
                }
                if (canEditPayouts) {
                    OutlinedButton(onClick = { onShowPayoutEditor(!showPayoutEditor) }, modifier = Modifier.fillMaxWidth()) {
                        Text(if (showPayoutEditor) "Close payout editor" else "Edit existing tournament fees and payouts")
                    }
                }
            }
        }
        if (bracketGenerated && showPayoutEditor && canEditPayouts) {
            StageCard(step = "$", title = "Edit existing tournament fees and payouts") {
                Text("Updates this tournament without rebuilding the bracket.", color = Color(0xFF9BA8BA))
                Text("Fee changes apply to all roster players in the projection.", color = Color(0xFF9BA8BA), fontSize = 12.sp)
                Text("Entry fee (includes green fee)", color = Color(0xFFB2BDD0))
                OutlinedTextField(value = editEntryFee, onValueChange = onEditEntryFee, singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.fillMaxWidth(), colors = fieldColors())
                Text("Green fee per player", color = Color(0xFFB2BDD0))
                OutlinedTextField(value = editGreenFee, onValueChange = onEditGreenFee, singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), modifier = Modifier.fillMaxWidth(), colors = fieldColors())
                if (hasFixedPayouts) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Checkbox(checked = replaceFixedPayouts, onCheckedChange = onReplaceFixedPayouts)
                        Text("Replace existing fixed payouts with percentages", color = Color(0xFFE7EDF5))
                    }
                    Text("Fixed payouts remain unchanged unless replaced.", color = Color(0xFF9BA8BA), fontSize = 12.sp)
                }
                Text("Payout percentages (e.g. 60, 40; blank for none)", color = Color(0xFFB2BDD0))
                OutlinedTextField(value = editPayout, onValueChange = onEditPayout, singleLine = true,
                    enabled = !hasFixedPayouts || replaceFixedPayouts, modifier = Modifier.fillMaxWidth(), colors = fieldColors())
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(checked = validateNextEntrant, onCheckedChange = onValidateNextEntrant)
                    Text("Validate for one additional entrant", color = Color(0xFFE7EDF5))
                }
                Text("Current payout projections may be invalid until the next player is added.", color = Color(0xFF9BA8BA), fontSize = 12.sp)
                Button(onClick = onSavePayoutSettings, modifier = Modifier.fillMaxWidth()) { Text("Save payout settings") }
                if (!errorMessage.isNullOrBlank()) {
                    Text(errorMessage, color = Color(0xFFFFB4B8), fontSize = 12.sp)
                }
            }
        }
        ResponsivePanels(
            panels = listOf(
                { panelModifier ->
                    StageCard(modifier = panelModifier, step = "1", title = "Search for Player") {
                OutlinedTextField(value = query, onValueChange = onQueryChange, singleLine = true, placeholder = { Text("Type a player name") }, modifier = Modifier.fillMaxWidth(), colors = fieldColors())
                Spacer(modifier = Modifier.height(12.dp))
                HorizontalDivider(color = Color(0xFF273244), thickness = 1.dp)
                Spacer(modifier = Modifier.height(12.dp))
                Text(if (query.isBlank()) "Start typing to search the universal database." else "${players.size} possible matches", color = Color(0xFF9BA8BA), fontSize = 12.sp)
                Spacer(modifier = Modifier.height(16.dp))
                OutlinedButton(onClick = onCreateNew, border = BorderStroke(1.dp, Color(0xFF3A465B)), modifier = Modifier.fillMaxWidth()) {
                    Text("+ Create New Player", color = Color(0xFFE5EAF2))
                }
                    }
                },

                { panelModifier ->
                    StageCard(modifier = panelModifier, step = "2", title = "Review Results") {
                if (players.isEmpty()) {
                    Text("No existing players match this search yet.", color = Color(0xFF9BA8BA), fontSize = 13.sp)
                } else {
                    players.forEach { player ->
                        val active = player.id == selectedPlayerId
                        Card(
                            modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp),
                            colors = CardDefaults.cardColors(containerColor = if (active) Color(0xFF1A1F29) else Color(0xFF101821)),
                            border = BorderStroke(1.dp, if (active) Color(0xFFDF1E2D) else Color(0xFF2D3847))
                        ) {
                            BoxWithConstraints(modifier = Modifier.fillMaxWidth().padding(12.dp)) {
                                if (maxWidth < 420.dp) {
                                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                        Text(player.displayName, color = Color.White, fontWeight = FontWeight.Bold)
                                        Text(player.location ?: "Unknown location", color = Color(0xFF9BA8BA), fontSize = 12.sp)
                                        Button(onClick = { onSelect(player) }, colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF1B242F)), shape = RoundedCornerShape(10.dp), modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                                            Text(if (active) "Selected" else "Select")
                                        }
                                    }
                                } else {
                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                                        Column(modifier = Modifier.weight(1f)) {
                                            Text(player.displayName, color = Color.White, fontWeight = FontWeight.Bold)
                                            Text(player.location ?: "Unknown location", color = Color(0xFF9BA8BA), fontSize = 12.sp)
                                        }
                                        Button(onClick = { onSelect(player) }, colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF1B242F)), shape = RoundedCornerShape(10.dp), modifier = Modifier.heightIn(min = 48.dp)) {
                                            Text(if (active) "Selected" else "Select")
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                Spacer(modifier = Modifier.height(10.dp))
                OutlinedButton(onClick = onAddSelected, border = BorderStroke(1.dp, Color(0xFF3A465B)), modifier = Modifier.fillMaxWidth()) {
                    Text("Add Selected to Roster", color = Color(0xFFE5EAF2))
                }
                    }
                }
            )
        )

        ResponsivePanels(
            panels = listOf(
                { panelModifier ->
                    StageCard(modifier = panelModifier, step = "3", title = "Create New Player") {
                if (showWarning) {
                    Box(modifier = Modifier.fillMaxWidth().background(Color(0xFF3E2A10), RoundedCornerShape(10.dp)).padding(12.dp)) {
                        Text("Possible existing players found. Confirm before creating a new universal player.", color = Color(0xFFFFE79C), fontSize = 12.sp)
                    }
                    Spacer(modifier = Modifier.height(12.dp))
                }
                Text("Full Name", color = Color(0xFFB2BDD0), fontSize = 12.sp)
                OutlinedTextField(value = query, onValueChange = {}, enabled = false, modifier = Modifier.fillMaxWidth(), colors = fieldColors())
                Spacer(modifier = Modifier.height(12.dp))
                Text("Location", color = Color(0xFFB2BDD0), fontSize = 12.sp)
                OutlinedTextField(value = locationInput, onValueChange = onLocationChange, modifier = Modifier.fillMaxWidth(), colors = fieldColors())
                Spacer(modifier = Modifier.height(12.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(
                        checked = confirmed,
                        onCheckedChange = onConfirmedChange,
                        colors = CheckboxDefaults.colors(checkedColor = Color(0xFFDF1E2D), uncheckedColor = Color(0xFF65748B))
                    )
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("I confirm this is a new player.", color = Color(0xFFE7EDF5), fontSize = 12.sp)
                }
                Spacer(modifier = Modifier.height(18.dp))
                BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
                    if (maxWidth < 420.dp) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(onClick = onCancelCreate, border = BorderStroke(1.dp, Color(0xFF2B3440)), modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text("Cancel") }
                            Button(onClick = onCreatePlayer, enabled = confirmed && query.isNotBlank(), colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFDF1E2D)), modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                                Text("Create + Add")
                            }
                        }
                    } else {
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            OutlinedButton(onClick = onCancelCreate, border = BorderStroke(1.dp, Color(0xFF2B3440)), modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text("Cancel") }
                            Button(onClick = onCreatePlayer, enabled = confirmed && query.isNotBlank(), colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFDF1E2D)), modifier = Modifier.weight(1f).heightIn(min = 48.dp)) {
                                Text("Create + Add")
                            }
                        }
                    }
                }
                    }
                },

                { panelModifier ->
                    StageCard(modifier = panelModifier, step = "4", title = "Roster Added") {
                if (lastAddedPlayer != null) {
                    Box(modifier = Modifier.fillMaxWidth().background(Color(0xFF17372A), RoundedCornerShape(12.dp)).padding(16.dp)) {
                        Column {
                            Text("${lastAddedPlayer.displayName} has been added!", color = Color(0xFFBFF2CC), fontWeight = FontWeight.Bold)
                            Text("The roster stores the universal Player ID plus a display-name snapshot.", color = Color(0xFFD7FBE0), fontSize = 12.sp)
                        }
                    }
                    Spacer(modifier = Modifier.height(16.dp))
                }
                if (!errorMessage.isNullOrBlank()) {
                    Text(errorMessage, color = Color(0xFFFFB4B8), fontSize = 12.sp)
                    Spacer(modifier = Modifier.height(10.dp))
                }
                entries.forEach { entry ->
                    val player = rosterPlayers.firstOrNull { it.id == entry.playerId }
                    BoxWithConstraints(modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
                        if (maxWidth < 420.dp) {
                            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                Text(entry.displayName, color = Color.White)
                                Text(player?.location ?: "Unknown", color = Color(0xFFB2BDD0), fontSize = 12.sp)
                                Text("ID ${entry.playerId.takeLast(8)}", color = Color(0xFF9AA7B9), fontSize = 11.sp)
                            }
                        } else {
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                Text(entry.displayName, color = Color.White, modifier = Modifier.weight(1f))
                                Text(player?.location ?: "Unknown", color = Color.White, modifier = Modifier.weight(1f))
                                Text(entry.playerId.takeLast(8), color = Color(0xFF9AA7B9))
                            }
                        }
                    }
                }
                    }
                }
            )
        )
    }
}

@Composable
private fun BracketScreen(
    tournament: Tournament,
    feedbackMessage: String?,
    onGenerateBracket: () -> Unit,
    onStartTournament: () -> Unit
) {
    val bracketSize = if (tournament.players.size >= 2) {
        var size = 1
        while (size < tournament.players.size) size *= 2
        size
    } else 0
    val automaticByes = if (tournament.format == TournamentFormat.DOUBLE_ELIMINATION) {
        (bracketSize - tournament.players.size).coerceAtLeast(0)
    } else 0
    ResponsivePanels(
        panels = listOf(
            { panelModifier ->
                StageCard(modifier = panelModifier, step = "A", title = "Bracket Status") {
            MetricRow("Players", tournament.players.size.toString())
            MetricRow("Matches", tournament.matches.size.toString())
            MetricRow("Status", tournament.status.name)
            MetricRow("Phase", tournament.tournamentPhase.name)
            if (tournament.format == TournamentFormat.DOUBLE_ELIMINATION) {
                Spacer(modifier = Modifier.height(8.dp))
                Text(
                    "${tournament.players.size} Registered Players • ${bracketSize.takeIf { it > 0 } ?: "—"}-Player Bracket • $automaticByes Automatic Byes",
                    color = Color(0xFFBFD8FF),
                    fontSize = 13.sp
                )
            }
            if (!feedbackMessage.isNullOrBlank()) {
                Spacer(modifier = Modifier.height(12.dp))
                Text(feedbackMessage, color = Color(0xFFB5C2D3), fontSize = 12.sp)
            }
            Spacer(modifier = Modifier.height(14.dp))
            BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
                if (maxWidth < 440.dp) {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = onGenerateBracket, colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF1F6ECF)), modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text("Generate Bracket") }
                        Button(onClick = onStartTournament, enabled = tournament.bracketGenerated && tournament.status == TournamentStatus.READY, colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFDF1E2D)), modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text("Start Tournament") }
                    }
                } else {
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Button(onClick = onGenerateBracket, colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF1F6ECF)), modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text("Generate Bracket") }
                        Button(onClick = onStartTournament, enabled = tournament.bracketGenerated && tournament.status == TournamentStatus.READY, colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFDF1E2D)), modifier = Modifier.weight(1f).heightIn(min = 48.dp)) { Text("Start Tournament") }
                    }
                }
            }
                }
            },

            { panelModifier ->
                StageCard(modifier = panelModifier, step = "B", title = "Match Graph") {
            if (tournament.matches.isEmpty()) {
                Text("No bracket generated yet.", color = Color(0xFF9BA8BA), fontSize = 13.sp)
            } else {
                tournament.matches.forEach { match ->
                    Card(
                        modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp),
                        colors = CardDefaults.cardColors(containerColor = Color(0xFF101821)),
                        border = BorderStroke(1.dp, Color(0xFF2D3847))
                    ) {
                        Column(modifier = Modifier.padding(12.dp)) {
                            Row(horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                                Text(match.id, color = Color.White, fontWeight = FontWeight.Bold)
                                Text(match.state.name, color = Color(0xFF9AA7B9))
                            }
                            Spacer(modifier = Modifier.height(6.dp))
                            Text(
                                if (match.state == MatchState.BYE && match.entrants.isEmpty()) {
                                    "BYE position • no entrant"
                                } else {
                                    match.entrants.joinToString(" vs ") { id ->
                                        tournament.players.firstOrNull { player -> player.id == id }?.displayName ?: "Player"
                                    }.ifBlank { "Awaiting entrants" }
                                },
                                color = Color(0xFFBFC8D6),
                                fontSize = 12.sp
                            )
                        }
                    }
                }
                    }
                }
                }
        )
        )
}

@Composable
private fun MatchScreen(
    tournament: Tournament,
    selectedMatchId: String?,
    onSelectMatch: (String) -> Unit,
    onAssignTable: (String, String) -> Unit,
    onStartMatch: () -> Unit,
    onCompleteMatch: (String, String) -> Unit,
    onCorrectMatch: (String, String) -> Unit,
    feedbackMessage: String?,
    featuredScoringState: FeaturedTableScoringState,
    featuredTarget: String,
    onFeaturedTargetChange: (String) -> Unit,
    onEnableFeaturedScoring: () -> Unit,
    onTapRackWinner: (String) -> Unit,
    onResetFeaturedScoring: () -> Unit
) {
    val selectedMatch = tournament.matches.firstOrNull { it.id == selectedMatchId } ?: tournament.matches.firstOrNull()
    val canOperateSelectedMatch = selectedMatch != null &&
        selectedMatch.state !in setOf(MatchState.BYE, MatchState.COMPLETE) &&
        selectedMatch.entrants.distinct().size == 2 &&
        selectedMatch.sourceDependencies.all { it in selectedMatch.resolvedDependencies }
    fun playerName(playerId: String): String =
        tournament.players.firstOrNull { it.id == playerId }?.displayName ?: "Player"

    ResponsivePanels(
        panels = listOf(
            { panelModifier ->
                StageCard(modifier = panelModifier, step = "A", title = "Matches") {
            tournament.matches.forEach { match ->
                val active = match.id == selectedMatch?.id
                Card(
                    modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp),
                    colors = CardDefaults.cardColors(containerColor = if (active) Color(0xFF1A1F29) else Color(0xFF101821)),
                    border = BorderStroke(1.dp, if (active) Color(0xFFDF1E2D) else Color(0xFF2D3847))
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(12.dp),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(match.id, color = Color.White, fontWeight = FontWeight.Bold)
                            Text(
                                if (match.state == MatchState.BYE && match.entrants.isEmpty()) "BYE position • no entrant"
                                else match.entrants.joinToString(" vs ", transform = ::playerName).ifBlank { "Awaiting entrants" },
                                color = Color(0xFF9BA8BA),
                                fontSize = 12.sp
                            )
                        }
                        Button(onClick = { onSelectMatch(match.id) }, colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF1B242F)), shape = RoundedCornerShape(10.dp), modifier = Modifier.heightIn(min = 48.dp)) {
                            Text(if (active) "Selected" else "Select")
                        }
                    }
                }
            }
                }
            },

            { panelModifier ->
                StageCard(modifier = panelModifier, step = "B", title = "Match Control") {
            if (selectedMatch == null) {
                Text("No match selected.", color = Color(0xFF9BA8BA), fontSize = 13.sp)
            } else {
                MetricRow("State", selectedMatch.state.name)
                MetricRow("Table", selectedMatch.tableId ?: "Unassigned")
                MetricRow("Round", selectedMatch.round.toString())
                Spacer(modifier = Modifier.height(10.dp))
                Text("Entrants", color = Color(0xFF9BA7B9), fontSize = 12.sp)
                selectedMatch.entrants.forEach { entrant ->
                    Text(entrant, color = Color.White, fontSize = 13.sp)
                }
                Spacer(modifier = Modifier.height(14.dp))
                BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
                    val tableColumnCount = ((maxWidth + 8.dp) / 136.dp)
                        .toInt()
                        .coerceAtLeast(1)
                        .coerceAtMost(maxOf(tournament.tables.size, 1))
                    tournament.tables.chunked(tableColumnCount).forEach { tableRow ->
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            tableRow.forEach { table ->
                                OutlinedButton(
                                    onClick = { onAssignTable(selectedMatch.id, table.id) },
                                    enabled = canOperateSelectedMatch,
                                    modifier = Modifier.weight(1f).heightIn(min = 48.dp)
                                ) {
                                    Text(table.label)
                                }
                            }
                        }
                    }
                }
                Spacer(modifier = Modifier.height(14.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = onStartMatch, enabled = canOperateSelectedMatch, colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF1F6ECF)), modifier = Modifier.weight(1f)) {
                        Text("Start Match")
                    }
                }
                Spacer(modifier = Modifier.height(14.dp))
                if (selectedMatch.entrants.size >= 2) {
                    BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
                        if (maxWidth < 440.dp) {
                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Button(onClick = { onCompleteMatch(selectedMatch.id, selectedMatch.entrants[0]) }, colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFDF1E2D)), modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                                    Text("Winner: ${playerName(selectedMatch.entrants[0])}")
                                }
                                Button(onClick = { onCompleteMatch(selectedMatch.id, selectedMatch.entrants[1]) }, colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFDF1E2D)), modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                                    Text("Winner: ${playerName(selectedMatch.entrants[1])}")
                                }
                            }
                        } else {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Button(onClick = { onCompleteMatch(selectedMatch.id, selectedMatch.entrants[0]) }, colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFDF1E2D)), modifier = Modifier.weight(1f).heightIn(min = 48.dp)) {
                                    Text("Winner: 1")
                                }
                                Button(onClick = { onCompleteMatch(selectedMatch.id, selectedMatch.entrants[1]) }, colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFDF1E2D)), modifier = Modifier.weight(1f).heightIn(min = 48.dp)) {
                                    Text("Winner: 2")
                                }
                            }
                        }
                    }
                    Spacer(modifier = Modifier.height(10.dp))
                    OutlinedButton(onClick = { onCorrectMatch(selectedMatch.id, selectedMatch.entrants[0]) }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                        Text("Correct Result")
                    }
                }
            }

            if (!feedbackMessage.isNullOrBlank()) {
                Spacer(modifier = Modifier.height(12.dp))
                Text(feedbackMessage, color = Color(0xFFB5C2D3), fontSize = 12.sp)
            }
                }
            },

            { panelModifier ->
                StageCard(modifier = panelModifier, step = "C", title = "Featured Table Scoring") {
            Text(
                "Pro+ / Venue only. This scoring is independent from core tournament scoring and follows only the featured match.",
                color = Color(0xFF9BA8BA),
                fontSize = 12.sp
            )
            Spacer(modifier = Modifier.height(12.dp))
            Text("Target / race length (optional)", color = Color(0xFFB2BDD0), fontSize = 12.sp)
            OutlinedTextField(
                value = featuredTarget,
                onValueChange = onFeaturedTargetChange,
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                modifier = Modifier.fillMaxWidth(),
                colors = fieldColors()
            )
            Spacer(modifier = Modifier.height(12.dp))
            Button(
                onClick = onEnableFeaturedScoring,
                enabled = selectedMatch != null && selectedMatch.entrants.size >= 2,
                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF1F6ECF)),
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)
            ) {
                Text("Enable Featured Scoring")
            }
            Spacer(modifier = Modifier.height(14.dp))
            if (!featuredScoringState.enabled) {
                Text("Scoring is off until enabled for the featured match.", color = Color(0xFF9BA8BA), fontSize = 12.sp)
            } else {
                MetricRow("Players", "${featuredScoringState.playerAName} vs ${featuredScoringState.playerBName}")
                MetricRow("Score", "${featuredScoringState.playerAScore} - ${featuredScoringState.playerBScore}")
                MetricRow("Rack", featuredScoringState.currentRack.toString())
                MetricRow("Target", featuredScoringState.targetScore?.toString() ?: "None")
                MetricRow("Status", featuredScoringState.matchStatus)
                Spacer(modifier = Modifier.height(14.dp))
                BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
                    if (maxWidth < 440.dp) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(onClick = { featuredScoringState.playerAId?.let(onTapRackWinner) }, colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFDF1E2D)), modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                                Text(featuredScoringState.playerAName.ifBlank { "Player A" })
                            }
                            Button(onClick = { featuredScoringState.playerBId?.let(onTapRackWinner) }, colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFDF1E2D)), modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                                Text(featuredScoringState.playerBName.ifBlank { "Player B" })
                            }
                        }
                    } else {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(
                                onClick = { featuredScoringState.playerAId?.let(onTapRackWinner) },
                                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFDF1E2D)),
                                modifier = Modifier.weight(1f).heightIn(min = 48.dp)
                            ) {
                                Text(featuredScoringState.playerAName.ifBlank { "Player A" })
                            }
                            Button(
                                onClick = { featuredScoringState.playerBId?.let(onTapRackWinner) },
                                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFDF1E2D)),
                                modifier = Modifier.weight(1f).heightIn(min = 48.dp)
                            ) {
                                Text(featuredScoringState.playerBName.ifBlank { "Player B" })
                            }
                        }
                    }
                }
                Spacer(modifier = Modifier.height(10.dp))
                OutlinedButton(onClick = onResetFeaturedScoring, modifier = Modifier.fillMaxWidth()) {
                    Text("Reset Featured Score")
                }
            }
                }
            },
        ),
        compactOrder = listOf(1, 0, 2)
    )
}

@Composable
private fun Sidebar() {
    Column(
        modifier = Modifier
            .width(220.dp)
            .fillMaxHeight()
            .background(Color(0xFF0A0C10))
            .border(1.dp, Color(0xFF1A1E26))
            .padding(vertical = 18.dp, horizontal = 12.dp),
        verticalArrangement = Arrangement.SpaceBetween
    ) {
        Column {
            Image(painter = painterResource(R.drawable.tdtv_header_logo), contentDescription = "TDTV",
                contentScale = ContentScale.Fit, modifier = Modifier.fillMaxWidth().height(52.dp))
            Text("Live Billiards Tournaments", color = Color(0xFF8F97A5), fontSize = 10.sp, modifier = Modifier.padding(top = 4.dp))
            Image(painter = painterResource(R.drawable.promethean_header_logo), contentDescription = "Promethean Games",
                contentScale = ContentScale.Fit, modifier = Modifier.fillMaxWidth().height(50.dp).padding(top = 8.dp))
            Spacer(modifier = Modifier.height(24.dp))
            MenuItem("Dashboard")
            MenuItem("Tournaments")
            MenuItem("Players", selected = true)
            MenuItem("Broadcast")
            MenuItem("Sponsors")
            MenuItem("Reports")
            MenuItem("Venue")
            MenuItem("Settings")
        }

        Card(
            colors = CardDefaults.cardColors(containerColor = Color(0xFF12151D)),
            border = BorderStroke(1.dp, Color(0xFF2A303C)),
            shape = RoundedCornerShape(16.dp),
            modifier = Modifier.fillMaxWidth()
        ) {
            Column(modifier = Modifier.padding(16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Text("TD Pro+", color = Color(0xFFF6F6F6), fontWeight = FontWeight.Bold)
                Text("Universal player identity, TDTV, sponsors, and branding.", color = Color(0xFF9AA4B2), textAlign = TextAlign.Center, fontSize = 12.sp, modifier = Modifier.padding(top = 6.dp))
                Button(onClick = {}, colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFDF1E2D)), modifier = Modifier.fillMaxWidth().padding(top = 12.dp)) {
                    Text("Upgrade Now")
                }
            }
        }
    }
}

@Composable
private fun MenuItem(label: String, selected: Boolean = false) {
    val background = if (selected) Color(0xFF241214) else Color.Transparent
    val foreground = if (selected) Color(0xFFF6F7F9) else Color(0xFFB7C0CD)
    val outline = if (selected) Color(0xFFDF1E2D) else Color.Transparent

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp)
            .background(background, RoundedCornerShape(10.dp))
            .border(1.dp, outline, RoundedCornerShape(10.dp))
            .padding(horizontal = 12.dp, vertical = 10.dp),
        contentAlignment = Alignment.CenterStart
    ) {
        Text(label, color = foreground, fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium, fontSize = 15.sp)
    }
}

@Composable
private fun TopBar(tournament: Tournament, compact: Boolean) {
    if (compact) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                ContentBadge("Tournament Progress", selected = true)
                TdTvStatusBadge()
            }
            Text(tournament.name, color = Color(0xFFC2CAD6), fontSize = 18.sp, fontWeight = FontWeight.Bold)
            Text(
                "${tournament.status.name} • ${tournament.entries.size} rostered • ${tournament.matches.size} matches",
                color = Color(0xFF7C8799),
                fontSize = 12.sp
            )
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("AA", color = Color(0xFFF5F5F5), fontWeight = FontWeight.Bold)
                Text("Alan A.", color = Color(0xFFAAB1C0), modifier = Modifier.padding(start = 10.dp))
            }
        }
    } else {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                ContentBadge("Tournament Progress", selected = true)
                Spacer(modifier = Modifier.width(10.dp))
                Text(tournament.name, color = Color(0xFFC2CAD6), fontSize = 13.sp)
                Text("• ${tournament.status.name} • ${tournament.entries.size} rostered • ${tournament.matches.size} matches", color = Color(0xFF7C8799), fontSize = 12.sp, modifier = Modifier.padding(start = 8.dp))
            }

            Row(verticalAlignment = Alignment.CenterVertically) {
                TdTvStatusBadge()
                Spacer(modifier = Modifier.width(12.dp))
                Text("AA", color = Color(0xFFF5F5F5), fontWeight = FontWeight.Bold)
                Text("Alan A.", color = Color(0xFFAAB1C0), modifier = Modifier.padding(start = 10.dp))
            }
        }
    }
}

@Composable
private fun TdTvStatusBadge() {
    Box(modifier = Modifier.clip(RoundedCornerShape(18.dp)).background(Color(0xFF1B1F27)).padding(horizontal = 12.dp, vertical = 8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(modifier = Modifier.size(10.dp).background(Color(0xFF31D17B), CircleShape))
            Spacer(modifier = Modifier.width(8.dp))
            Text("TDTV", color = Color(0xFFFDFDFD), fontWeight = FontWeight.Bold)
            Text(" LIVE", color = Color(0xFFFF4B53), fontWeight = FontWeight.Bold, modifier = Modifier.padding(start = 4.dp))
        }
    }
}

@Composable
private fun ContentBadge(label: String, selected: Boolean = false) {
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(8.dp))
            .background(if (selected) Color(0xFF1B2029) else Color.Transparent)
            .border(1.dp, if (selected) Color(0xFF2B3440) else Color.Transparent, RoundedCornerShape(8.dp))
            .padding(horizontal = 8.dp, vertical = 4.dp)
    ) {
        Text(label, color = Color(0xFF9FA9BA), fontSize = 10.sp, letterSpacing = 1.sp)
    }
}

@Composable
private fun MetricRow(label: String, value: String) {
    Row(modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(label, color = Color(0xFF9AA7B9), fontSize = 12.sp)
        Text(value, color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Medium)
    }
}

@Composable
private fun StageCard(
    modifier: Modifier = Modifier,
    step: String,
    title: String,
    content: @Composable ColumnScope.() -> Unit
) {
    Card(
        modifier = modifier,
        colors = CardDefaults.cardColors(containerColor = Color(0xFF121922)),
        border = BorderStroke(1.dp, Color(0xFF2C3645)),
        shape = RoundedCornerShape(18.dp)
    ) {
        Column(modifier = Modifier.padding(18.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                StepPill(step)
                Spacer(modifier = Modifier.width(10.dp))
                Text(title, color = Color(0xFFF3F6FB), fontWeight = FontWeight.Bold, fontSize = 18.sp)
            }
            Spacer(modifier = Modifier.height(12.dp))
            content()
        }
    }
}

@Composable
private fun StepPill(value: String) {
    Box(modifier = Modifier.size(28.dp).background(Color(0xFFDF1E2D), CircleShape), contentAlignment = Alignment.Center) {
        Text(value, color = Color.White, fontWeight = FontWeight.Bold)
    }
}

@Composable
private fun fieldColors() = TextFieldDefaults.colors(
    focusedContainerColor = Color(0xFF0F151B),
    unfocusedContainerColor = Color(0xFF0F151B),
    disabledContainerColor = Color(0xFF0F151B),
    focusedIndicatorColor = Color(0xFFDF1E2D),
    unfocusedIndicatorColor = Color(0xFF394860),
    disabledIndicatorColor = Color(0xFF394860),
    focusedTextColor = Color.White,
    unfocusedTextColor = Color.White,
    disabledTextColor = Color(0xFFDDE4EE)
)

@Composable
private fun darkColorScheme() = MaterialTheme.colorScheme.copy(
    background = Color(0xFF0B0D12),
    surface = Color(0xFF101821),
    onSurface = Color(0xFFF2F4F7),
    primary = Color(0xFFDF1E2D),
    secondary = Color(0xFF1F6ECF),
    tertiary = Color(0xFF31D17B)
)
