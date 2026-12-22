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

test('the end of the range is never read as a court count', () => {
  assert.deepEqual(courtTimeFromRoster(list('19.00-21.30 คอร์ท 5'), 1), { minutes: 150, listCourtCount: null });
  assert.equal(minutes(1, '19.00-21.30 คอร์ท 5+6'), 300);
  assert.equal(minutes(null, '19.00-21.00 คอร์ท 5+6'), 240);
  assert.equal(minutes(2, '18.00-19.00 2 คอร์ท', '19.00-21.00 คอร์ท 5+6'), 360);
  assert.equal(minutes(2, '19.00-21.00 0 คอร์ท'), 240);
});

test('other spellings of court state a count', () => {
  assert.equal(minutes(2, '19.00-20.00 1 คอร์ต', '20.00-22.00 3 คอร์ต'), 420);
  assert.equal(minutes(1, '19.00-21.00 2 สนาม'), 240);
});

test('several lines where one states no courts are unknown', () => {
  assert.equal(minutes(2, 'ก๊วน 19.00-21.00', '19.00-21.00 น.'), null);
  assert.equal(minutes(2, 'คอร์ท 5 19.00-21.00', 'คอร์ท 6 19.00-21.00'), null);
  assert.equal(minutes(2, '18.00-19.00', '19.00-21.00 2 คอร์ท'), null);
});

test('a line about time or courts that cannot be read makes the whole list unknown', () => {
  const first = '19.00-21.00 2 คอร์ท';
  for (const other of [
    '21-22 น. 1 คอร์ท',
    '21.00–22.00 1 คอร์ท',
    '21.00น.-22.00น.',
    '21.00 ถึง 22.00',
    '3 ทุ่ม เพิ่ม 1 คอร์ท',
    'คอร์ท 7 สามทุ่ม',
  ]) {
    assert.equal(minutes(2, first, other), null, other);
  }
  assert.equal(minutes(2, '19.00-20.00 1 คอร์ท, 20.00–22.00 3 คอร์ท'), null);
});

test('only the header above player 1 is read: notes and schedules below the list are not bookings', () => {
  const real = `${list('19.00-21.00 2 คอร์ท')}\n\n- วันพฤหัสบดี ที่ 1,8,22 ตค เวลา 20.00-22.00  2 คอร์ด\nหมายเหตุ จอง 3 สนาม\nมีใครมาทุ่มนึงได้อีกไหมครับ`;
  assert.equal(courtTimeFromRoster(real, 2).minutes, 240);
  // A header line that starts with another number is still header.
  assert.equal(minutes(2, '24 ธันวา 19.00-21.00 2 คอร์ท'), 240);
});

test('a summary line that states a count over the detail is unknown', () => {
  assert.equal(minutes(3, '19.00-22.00 3 คอร์ท', '19.00-20.00 1 คอร์ท', '20.00-22.00 3 คอร์ท'), null);
});
