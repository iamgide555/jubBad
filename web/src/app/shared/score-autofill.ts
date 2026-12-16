/** The two score boxes on a court, and which of them the app filled. */
export interface ScoreEntry {
  a: number | null;
  b: number | null;
  autoA: boolean;
  autoB: boolean;
}

export const EMPTY_SCORES: ScoreEntry = { a: null, b: null, autoA: false, autoB: false };

type Side = 'A' | 'B';

/** A keystroke: whatever the host touches is theirs, never app-filled again. */
export function typeScore(state: ScoreEntry, side: Side, value: number | null): ScoreEntry {
  return side === 'A' ? { ...state, a: value, autoA: false } : { ...state, b: value, autoB: false };
}

/**
 * The host left a box. A score of `target - 2` or less can only be the losing
 * side's, so the other box gets `target`. Anything higher is ambiguous (deuce,
 * or the winner typed first) and fills nothing. A number the host typed is
 * never overwritten; a number the app filled is withdrawn once it stops
 * following from what is typed.
 */
export function applyScoreLeave(state: ScoreEntry, side: Side, target: number): ScoreEntry {
  const [value, auto] = side === 'A' ? [state.a, state.autoA] : [state.b, state.autoB];
  if (auto) return state;
  const [other, otherAuto] = side === 'A' ? [state.b, state.autoB] : [state.a, state.autoA];
  if (other !== null && !otherAuto) return state;

  const loser = value !== null && Number.isInteger(value) && value >= 0 && value <= target - 2;
  const filled = loser ? target : null;
  return side === 'A' ? { ...state, b: filled, autoB: loser } : { ...state, a: filled, autoA: loser };
}

/** The winner the typed scores point to, or null while they do not say. */
export function pickWinner({ a, b }: ScoreEntry): Side | null {
  // One number alone picks nothing: the server refuses a half-entered score.
  if (a === null || b === null || a === b) return null;
  return a > b ? 'A' : 'B';
}
