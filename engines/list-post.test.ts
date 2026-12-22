import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, bangkokToday, buildList, dateLabel, listDateOf, parseDateArg, suggestPlayDate } from './list-post.ts';
import { parseLineRosterMessage } from './parser.ts';
import { isRosterMessage } from './line-roster.ts';
import { courtTimeFromRoster } from './court-fee.ts';

const at = (s: string) => new Date(`${s}+07:00`);
const slot = { start: '19:00', end: '22:00', courts: 2 };

test('the suggested date is the next play day, today only before the first start', () => {
  // 2026-12-22 is a Tuesday
  assert.equal(suggestPlayDate(at('2026-12-22T10:00:00'), [0], [slot]), '2026-12-27');
  assert.equal(suggestPlayDate(at('2026-12-24T18:59:00'), [4], [slot]), '2026-12-24');
  assert.equal(suggestPlayDate(at('2026-12-24T19:00:00'), [4], [slot]), '2026-12-31');
  assert.equal(suggestPlayDate(at('2026-12-24T23:00:00'), [4], []), '2026-12-24');
  assert.equal(suggestPlayDate(at('2026-12-25T10:00:00'), [4, 0], [slot]), '2026-12-27');
  assert.equal(suggestPlayDate(at('2026-12-31T20:00:00'), [4], [slot]), '2027-01-07');
  assert.equal(suggestPlayDate(at('2026-12-22T10:00:00'), [], [slot]), null);
});

test('days are Bangkok days', () => {
  assert.equal(bangkokToday(new Date('2026-12-22T18:00:00Z')), '2026-12-23');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(dateLabel('2026-12-24'), 'พฤหัส 24/12/2026');
});

test('a typed date: this year or next, never past, never more than a year ahead', () => {
  const now = at('2026-12-22T10:00:00');
  assert.equal(parseDateArg('24/12', now), '2026-12-24');
  assert.equal(parseDateArg('22/12', now), '2026-12-22');
  assert.equal(parseDateArg('1/1', now), '2027-01-01');
  assert.equal(parseDateArg('24/12/2026', now), '2026-12-24');
  for (const bad of ['31/2', '21/12/2026', '24/12/2029', '24/12/26', '24-12', 'x']) {
    assert.equal(parseDateArg(bad, now), null, bad);
  }
});

const base = { date: '2026-12-24', venue: 'KIP Complex', slots: [slot], regulars: ['ปอม', 'ตี๋'], size: 4 };

test('the list text', () => {
  assert.equal(
    buildList(base),
    'แบดวันพฤหัส 24/12/2026\n@ KIP Complex\n19.00-22.00  2 คอร์ท\n1. ตี๋\n2. ปอม\n3.\n4.\nสำรอง\n1.\n2.\n3.',
  );
});

test('no venue or times leaves the lines out; the list grows for more regulars than places', () => {
  const text = buildList({ ...base, venue: null, slots: [], regulars: ['a', 'b', 'c', 'd', 'e'] });
  assert.equal(text, 'แบดวันพฤหัส 24/12/2026\n1. a\n2. b\n3. c\n4. d\n5. e\nสำรอง\n1.\n2.\n3.');
});

test('a name with @ cannot become the venue, and a newline cannot add a line', () => {
  const text = buildList({ ...base, venue: null, regulars: ['@Bee', 'a\nb'] });
  assert.equal(parseLineRosterMessage(text).header.venue, null);
  assert.match(text, /\d\. Bee$/m);
  assert.match(text, /\d\. a b$/m);
});

test('the parser reads the list back with no warnings', () => {
  const text = buildList(base);
  const read = parseLineRosterMessage(text);
  assert.equal(read.header.isoDate, '2026-12-24');
  assert.equal(read.header.venue, 'KIP Complex');
  assert.deepEqual(
    read.header.timeSlots.map((s) => [s.startTime, s.endTime, s.courtCount]),
    [['19:00', '22:00', 2]],
  );
  assert.deepEqual(read.roster.map((r) => r.name).filter(Boolean), ['ตี๋', 'ปอม']);
  assert.equal(read.roster.length, 4);
  assert.deepEqual(read.warnings, []);
  assert.equal(courtTimeFromRoster(text, null).minutes, 360);
  assert.ok(isRosterMessage(buildList({ ...base, regulars: [] })));
});

test('the date of a posted list, two-digit Buddhist year included', () => {
  assert.equal(listDateOf('วัน "พฤ" 24/12/69 , 2 คอร์ด เวลา 20.00 - 22.00 @ KIP\n1. A\n2. B\n3. C'), '2026-12-24');
  assert.equal(listDateOf('1. A\n2. B'), null);
});
