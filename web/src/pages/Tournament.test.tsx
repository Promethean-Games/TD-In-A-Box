import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { Route, Routes } from 'react-router-dom';
import { StaticRouter } from 'react-router-dom/server';
import { describe, expect, it } from 'vitest';
import { TournamentEngine, type Tournament as TournamentModel } from '../lib/tournament';
import Tournament, { ReplayErrorMessage, WinnerShareLabel } from './Tournament';

describe('Tournament page', () => {
  it('recommends another browser in bold when replay capture is unsupported', () => {
    const markup = renderToString(createElement(ReplayErrorMessage, {
      error: 'Instant replay is unavailable in this browser.',
      captureSupported: false
    }));
    expect(markup).toContain('Instant replay is unavailable in this browser.');
    expect(markup).toContain('<strong class="replay-browser-advice"> Use another browser, such as Chrome, for instant replay.</strong>');
  });

  it('does not recommend a different browser for other replay errors', () => {
    const markup = renderToString(createElement(ReplayErrorMessage, {
      error: 'Unable to capture replay.',
      captureSupported: true
    }));
    expect(markup).not.toContain('Chrome');
  });

  it('renders the tournament route without a runtime initialization error', () => {
    const markup = renderToString(
      createElement(
        StaticRouter,
        { location: '/tournament/test' },
        createElement(
          Routes,
          null,
          createElement(Route, { path: '/tournament/:id', element: createElement(Tournament) })
        )
      )
    );

    expect(markup).toContain('Draft Roster');
    expect(markup).toContain('images/tdtv-header-logo.png');
    expect(markup).toContain('images/promethean-header-logo.png');
    expect(markup).toContain('Live Billiards Tournaments');
    expect(markup).not.toContain('TDIAB');
    expect(markup).toContain('Player email (optional for account)');
    expect(markup).toContain('Add Player');
  });

  it('displays the rounded payout preview for each winner share', () => {
    const preview = TournamentEngine.calculatePayouts({
      players: Array.from({ length: 4 }, () => ({})),
      entryFee: 15, greenFee: 0, format: 'DOUBLE_ELIMINATION',
      payoutPositions: 3, payoutPercentages: [72, 15, 13]
    } as TournamentModel);
    const formatter = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
    const labels = [72, 15, 13].map((share, index) => renderToString(
      createElement(WinnerShareLabel, {
        position: index + 1, share, amount: preview.payouts[index]?.amount, formatter
      })
    ));

    expect(labels[0]).toContain('$43.00');
    expect(labels[1]).toContain('$9.00');
    expect(labels[2]).toContain('$8.00');
    expect(preview.payouts.reduce((sum, payout) => sum + payout.amount, 0)).toBe(60);
  });

  it('does not display a fabricated amount when the payout preview is invalid', () => {
    const preview = TournamentEngine.calculatePayouts({
      players: [{}, {}], entryFee: 0.5, greenFee: 0, format: 'DOUBLE_ELIMINATION',
      payoutPositions: 2, payoutPercentages: [50, 50]
    } as TournamentModel);
    const markup = renderToString(createElement(WinnerShareLabel, {
      position: 1,
      share: 50,
      amount: preview.payouts[0]?.amount,
      formatter: new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
    }));

    expect(preview.calculation?.ok).toBe(false);
    expect(markup).toContain('Unavailable');
  });

  it('shows equal tied payouts and gives the remaining cents to first place', () => {
    const preview = TournamentEngine.calculatePayouts({
      players: Array.from({ length: 8 }, () => ({})),
      entryFee: 10, greenFee: 0, addedMoney: 0.37, format: 'DOUBLE_ELIMINATION',
      payoutPositions: 6, payoutPercentages: [40, 20, 10, 10, 12, 8]
    } as TournamentModel);
    const formatter = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
    const labels = [40, 20, 10, 10, 12, 8].map((share, index) => renderToString(
      createElement(WinnerShareLabel, {
        position: index + 1, share, amount: preview.payouts[index]?.amount, formatter
      })
    ));

    expect(preview.calculation?.ok).toBe(true);
    expect(labels[0]).toContain('$32.37');
    expect(labels[4]).toContain('$8.00');
    expect(labels[5]).toContain('$8.00');
    expect(Math.round(preview.payouts.reduce((sum, payout) => sum + payout.amount, 0) * 100)).toBe(8037);
  });
});
