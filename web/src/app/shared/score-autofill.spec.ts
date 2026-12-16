import { describe, expect, it } from 'vitest';
import { EMPTY_SCORES, applyScoreLeave, pickWinner, typeScore, type ScoreEntry } from './score-autofill';

/** Type a number into one box and leave it, as the host does. */
function enter(state: ScoreEntry, side: 'A' | 'B', value: number | null, target = 21): ScoreEntry {
  return applyScoreLeave(typeScore(state, side, value), side, target);
}

const scores = (s: ScoreEntry) => [s.a, s.b];

describe('score auto-fill', () => {
  for (const target of [11, 15, 21]) {
    it(`fills the winner with ${target} for any loser score up to ${target - 2}`, () => {
      for (const loser of [0, 1, target - 2]) {
        const state = enter(EMPTY_SCORES, 'A', loser, target);
        expect(scores(state)).toEqual([loser, target]);
        expect(pickWinner(state)).toBe('B');
      }
      expect(scores(enter(EMPTY_SCORES, 'B', 4, target))).toEqual([target, 4]);
    });

    it(`fills nothing in the deuce zone of a ${target}-point game`, () => {
      for (const value of [target - 1, target + 1, target + 3]) {
        const state = enter(EMPTY_SCORES, 'A', value, target);
        expect(scores(state)).toEqual([value, null]);
        expect(pickWinner(state)).toBeNull();
      }
    });
  }

  it('picks no winner while only one box is filled, since that cannot be saved', () => {
    const state = enter(EMPTY_SCORES, 'A', 21);
    expect(scores(state)).toEqual([21, null]);
    expect(pickWinner(state)).toBeNull();
  });

  it('handles the winner typed first', () => {
    const state = enter(enter(EMPTY_SCORES, 'A', 21), 'B', 19);
    expect(scores(state)).toEqual([21, 19]);
    expect(pickWinner(state)).toBe('A');
  });

  it('lets the host type both deuce scores', () => {
    const state = enter(enter(EMPTY_SCORES, 'A', 21), 'B', 23);
    expect(scores(state)).toEqual([21, 23]);
    expect(pickWinner(state)).toBe('B');
  });

  it('never overwrites a number the host typed', () => {
    const state = enter(enter(EMPTY_SCORES, 'B', 22), 'A', 14);
    expect(scores(state)).toEqual([14, 22]);
  });

  it('treats an edited auto-filled box as typed', () => {
    const edited = enter(enter(EMPTY_SCORES, 'A', 14), 'B', 25);
    expect(scores(edited)).toEqual([14, 25]);
    expect(scores(enter(edited, 'A', 3))).toEqual([3, 25]);
  });

  it('withdraws the filled number when the loser score moves into the deuce zone or is erased', () => {
    const filled = enter(EMPTY_SCORES, 'A', 14);
    expect(scores(enter(filled, 'A', 20))).toEqual([20, null]);
    expect(scores(enter(filled, 'A', 21))).toEqual([21, null]);
    expect(scores(enter(filled, 'A', 23))).toEqual([23, null]);
    expect(scores(enter(filled, 'A', null))).toEqual([null, null]);
  });

  it('keeps the filled number when the host only passes through that box', () => {
    const filled = enter(EMPTY_SCORES, 'A', 14);
    expect(applyScoreLeave(filled, 'B', 21)).toEqual(filled);
  });

  it('picks no winner for equal or empty scores', () => {
    expect(pickWinner(EMPTY_SCORES)).toBeNull();
    expect(pickWinner(enter(enter(EMPTY_SCORES, 'A', 20), 'B', 20))).toBeNull();
  });
});
