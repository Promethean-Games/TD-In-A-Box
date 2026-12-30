// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Tournament } from '@/lib/tournament';
import RaceSettingsEditor from './RaceSettingsEditor';
import RaceSettingsFields, { type RaceSettings } from './RaceSettingsFields';

function Harness() {
  const [value, setValue] = useState<RaceSettings>({ independent: false, winners: 3, losers: 3 });
  return <RaceSettingsFields twoSided value={value} onChange={setValue} />;
}

const tournament = { format: 'DOUBLE_ELIMINATION', winnersRaceTo: 3, losersRaceTo: 2 } as Tournament;

describe('race settings controls', () => {
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('switches between one and two dropdowns offering 1 through 11', () => {
    render(<Harness />);
    expect(screen.getByLabelText('Race To').querySelectorAll('option')).toHaveLength(11);
    fireEvent.click(screen.getByLabelText('Independent Races'));
    expect(screen.queryByLabelText('Race To')).toBeNull();
    fireEvent.change(screen.getByLabelText("Losers' Side"), { target: { value: '2' } });
    expect((screen.getByLabelText("Winners' Side") as HTMLSelectElement).value).toBe('3');
    fireEvent.click(screen.getByLabelText('Same Race'));
    expect((screen.getByLabelText('Race To') as HTMLSelectElement).value).toBe('3');
  });

  it('only applies a live change after confirmation', () => {
    const onApply = vi.fn();
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<RaceSettingsEditor tournament={tournament} onApply={onApply} />);
    fireEvent.change(screen.getByLabelText("Winners' Side"), { target: { value: '5' } });
    fireEvent.click(screen.getByText('Apply race change'));
    expect(onApply).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByText('Apply race change'));
    expect(onApply).toHaveBeenCalledWith(5, 2);
  });
});