import { useCallback, useReducer } from 'react';
import './ReplayStinger.css';

interface StingerState {
  sequence: number;
  active: boolean;
}

type StingerAction =
  | { type: 'start' }
  | { type: 'reset' }
  | { type: 'finished'; sequence: number };

export const initialStingerState: StingerState = { sequence: 0, active: false };

export function replayStingerReducer(state: StingerState, action: StingerAction): StingerState {
  if (action.type === 'reset') return { ...state, active: false };
  if (action.type === 'finished') {
    return action.sequence === state.sequence ? { ...state, active: false } : state;
  }
  return { sequence: state.sequence + 1, active: true };
}

export function useReplayStinger() {
  const [state, dispatch] = useReducer(replayStingerReducer, initialStingerState);
  const start = useCallback(() => dispatch({ type: 'start' }), []);
  const reset = useCallback(() => dispatch({ type: 'reset' }), []);
  const finish = useCallback((sequence: number) => dispatch({ type: 'finished', sequence }), []);
  return { state, start, reset, finish };
}

export function ReplayStinger({ state, onFinish }: {
  state: StingerState;
  onFinish: (sequence: number) => void;
}) {
  return (
    <div className="replay-stinger" aria-hidden="true">
      <div
        key={state.sequence}
        className={`replay-stinger__sweep${state.active ? ' replay-stinger__sweep--active' : ''}`}
        onAnimationEnd={(event) => {
          if (event.target === event.currentTarget) onFinish(state.sequence);
        }}
      >
        <img src={`${import.meta.env.BASE_URL}images/instant-replay-stinger.png`} alt="" draggable={false} />
      </div>
    </div>
  );
}
