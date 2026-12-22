/**
 * Court fee from a rate per court-hour. The hours come from the session's own LINE list
 * (Session.rawImportText), so nothing extra is typed. A list that cannot be read with
 * confidence gives null: a blank fee the host fills in beats a wrong one that looks right.
 */
import { parseLineRosterMessage, type ParsedTimeSlot } from './parser.ts';

export interface CourtTime {
  /** Court-minutes summed over the list's time lines; null when they cannot be read. */
  minutes: number | null;
  /** The largest court count the list itself states, else null. */
  listCourtCount: number | null;
}

const DAY = 24 * 60;
/** Longer than this is more likely 12-hour writing ("11.00-1.00") than a real booking. */
const MAX_SLOT_MINUTES = 12 * 60;
const RANGE = /\d{1,2}[.:]\d{2}\s*-\s*\d{1,2}[.:]\d{2}/g;

interface Span {
  start: number;
  length: number;
  courts: number | null;
}

export function courtTimeFromRoster(text: string, sessionCourtCount: number | null): CourtTime {
  const slots = parseLineRosterMessage(text).header.timeSlots;
  const spans = slots.map(toSpan);
  const stated = spans.flatMap((s) => (s?.courts ?? null) === null ? [] : [s!.courts!]);
  const listCourtCount = stated.length > 0 ? Math.max(...stated) : null;
  const unknown = { minutes: null, listCourtCount };

  if (slots.length === 0 || spans.some((s) => s === null)) return unknown;
  // The parser reads only the first range on a line, so a second one would be lost.
  if (text.split('\n').some((line) => (line.match(RANGE)?.length ?? 0) > 1)) return unknown;

  const known = spans as Span[];
  const counted = known.filter(
    (s) => s.courts !== null || !known.some((o) => o !== s && o.courts !== null && overlaps(s, o))
  );
  let minutes = 0;
  for (const s of counted) {
    const courts = s.courts ?? sessionCourtCount;
    if (courts === null) return unknown;
    minutes += s.length * courts;
  }
  return { minutes: minutes > 0 ? minutes : null, listCourtCount };
}

export function courtFeeSatang(rateSatang: number, courtMinutes: number): number {
  return Math.round((rateSatang * courtMinutes) / 60);
}

function toSpan(slot: ParsedTimeSlot): Span | null {
  const start = toMinutes(slot.startTime);
  const end = toMinutes(slot.endTime);
  if (start === null || end === null) return null;
  const length = (end - start + DAY) % DAY;
  if (length === 0 || length > MAX_SLOT_MINUTES) return null;
  return { start, length, courts: slot.courtCount ?? slot.courtNumbers?.length ?? null };
}

function toMinutes(time: string): number | null {
  const [hour, minute] = time.split(':').map(Number);
  if (hour > 24 || minute > 59) return null;
  return hour * 60 + minute;
}

/** On a 24-hour circle, so a slot past midnight still meets the ones it covers. */
function overlaps(a: Span, b: Span): boolean {
  return [-DAY, 0, DAY].some((shift) => a.start < b.start + shift + b.length && b.start + shift < a.start + a.length);
}
