import { test } from 'node:test';
import assert from 'node:assert/strict';
import { courtFeeSatang, courtTimeFromRoster } from './court-fee.ts';

const list = (...times: string[]) => ['แบดวันพฤหัส 24/12/2026', '@ KIP', ...times, '1. A', '2. B'].join('\n');
const minutes = (courts: number | null, ...times: string[]) => courtTimeFromRoster(list(...times), courts).minutes;

test('the owner example: 3 courts x 2 h is 1440, 2 courts x 2 h is 960', () => {
  assert.equal(courtFeeSatang(24000, minutes(null, '19.00-21.00  3 คอร์ท')!), 144000);
  assert.equal(courtFeeSatang(24000, minutes(null, '19.00-21.00  2 คอร์ท')!), 96000);
});

test('a split booking adds up, and the largest count is reported', () => {
  assert.deepEqual(courtTimeFromRoster(list('19.00-20.00  1 คอร์ท', '20.00-22.00  3 คอร์ท 10+11+12'), 1), {
    minutes: 420,
    listCourtCount: 3,
  });
});

test('past midnight', () => assert.equal(minutes(null, '22.00-01.00  2 คอร์ท'), 360));

test('no court count: listed court numbers, then the session count, then unknown', () => {
  assert.equal(minutes(5, '19.00-21.00 10+11'), 240);
  assert.equal(minutes(2, '19.00-21.00'), 240);
  assert.equal(minutes(null, '19.00-21.00'), null);
});

test('nothing to read is unknown, not zero', () => {
  assert.deepEqual(courtTimeFromRoster('', 2), { minutes: null, listCourtCount: null });
  assert.equal(minutes(2), null);
});

test('a summary line over detailed lines is not counted twice', () => {
  assert.equal(minutes(3, '19.00-22.00', '19.00-20.00  1 คอร์ท', '20.00-22.00  3 คอร์ท'), 420);
});

test('doubtful times are unknown', () => {
  assert.equal(minutes(2, '11.00-1.00  2 คอร์ท'), null); // 12-hour writing, would read as 14 h
  assert.equal(minutes(2, '19.00-20.00 1 คอร์ท, 20.00-22.00 3 คอร์ท'), null); // parser reads one range per line
  assert.equal(minutes(2, '19.00-19.00  2 คอร์ท'), null);
  assert.equal(minutes(2, '19.75-21.00  2 คอร์ท'), null);
  assert.equal(minutes(2, '25.00-26.00  2 คอร์ท'), null);
});

test('a fee with odd minutes rounds to a whole satang', () => assert.equal(courtFeeSatang(10001, 90), 15002));
