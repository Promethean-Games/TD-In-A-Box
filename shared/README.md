# Tournament late entry and finances

Generated single, modified, chip and dependency-aware double-elimination brackets
can accept a player into an eligible first-round BYE selected by the director.
A BYE is unavailable once any affected downstream match has been called, started
or completed. Legacy or malformed graphs are not rebuilt or migrated. The
standalone `RESET_FINAL` format is unavailable; a reset final is instead a match
stage generated when needed by double elimination.

Financial totals are **projections**, not evidence of payment or transactions.
The entry fee includes the green fee; each roster player contributes
`entryFee - greenFee` to the prize pool. Added money and deductions are then
applied. `TournamentFinanceCalculator` computes in cents from the current roster,
so both ordinary registration and late entry update the same totals. Optional
`payoutBasisPoints` specifies per-position percentage shares totaling 10,000;
tied groups and rounding use `PayoutCalculator`. Late entry is rejected if the
resulting fee configuration or percentage payout is invalid. The older
`payoutStructure` remains a set of fixed currency amounts and is never silently
reinterpreted as percentages. Empty payout settings mean no payouts are configured.
The Android setup accepts entry and green fees and optional whole-number payout
percentages; its status screen displays the projection.

On a generated tournament, the roster's fee/payout editor changes only those
settings and saves the existing workspace. The director can validate against one
additional entrant; current-roster projections may then be invalid until that
entrant is added. Fee edits apply to all roster players in the projection.
Replacing legacy fixed payouts requires explicit confirmation.
Late chip entrants receive the normal 100-chip starting stack regardless of the
chip balance stored on an existing player profile.
