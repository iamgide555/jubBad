/**
 * Court fee from a rate per court-hour. The hours come from the session's own LINE list
 * (Session.rawImportText), so nothing extra is typed. A list that cannot be read with
 * confidence gives null: a blank fee the host fills in beats a wrong one that looks right.
 */

export interface CourtTime {
  /** Court-minutes summed over the list's time lines; null when they cannot be read. */
  minutes: number | null;
  /** The largest court count the list itself states, else null. */
  listCourtCount: number | null;
}

const DAY = 24 * 60;
/** Longer than this is more likely 12-hour writing ("11.00-1.00") than a real booking. */
const MAX_SLOT_MINUTES = 12 * 60;
const RANGE = /(\d{1,2})[.:](\d{2})\s*-\s*(\d{1,2})[.:](\d{2})/g;
/**
 * Player 1. Everything from here down is names, then notes and often next month's schedule:
 * only the header above states this session's booking.
 */
const ROSTER_START = /^\s*1(?:\s*[.)](?!\d{2})|\s+(?!คอร์|สนาม|ทุ่ม|[-–—~])|\s*$)/;
/** Time writing that RANGE did not take: other dashes, "น." or "ถึง" between, bare hours, "3 ทุ่ม". */
const UNREAD_TIME =
  /\d{1,2}[.:]\d{2}\s*(?:น\.?)?\s*(?:[-–—~]|ถึง)|(?:[-–—~]|ถึง)\s*\d{1,2}[.:]\d{2}|\d\s*(?:[-–—~]|ถึง)\s*\d{1,2}\s*(?:น\.|โมง|ทุ่ม)|ทุ่ม/;
const COUNT = /(\d{1,2})\s*(?:คอร์[ทดต]|สนาม)/;
const NUMBERS = /\d{1,2}(?:\s*\+\s*\d{1,2})+/;
/** A court count or court number outside a time line. "ค่าคอร์ท 240" is a price, not one. */
const COURT_MENTION = /\d{1,2}\s*(?:คอร์[ทดต]|สนาม)|(?:คอร์[ทดต]|สนาม)\s*\d{1,2}(?!\d)/;

interface Span {
  start: number;
  length: number;
  courts: number | null;
}

export function courtTimeFromRoster(text: string, sessionCourtCount: number | null): CourtTime {
  const spans: Span[] = [];
  let doubtful = false;
  for (const line of text.split('\n')) {
    if (ROSTER_START.test(line)) break;
    const ranges = [...line.matchAll(RANGE)];
    // Counts are read with the times taken out, so "21.30 คอร์ท 5" is not 30 courts.
    const rest = line.replace(RANGE, ' ');
    if (ranges.length > 1 || UNREAD_TIME.test(rest)) doubtful = true;
    else if (ranges.length === 0) doubtful ||= COURT_MENTION.test(rest);
    else {
      const span = toSpan(ranges[0], rest);
      if (span) spans.push(span);
      else doubtful = true;
    }
  }
  const stated = spans.flatMap((s) => (s.courts === null ? [] : [s.courts]));
  const listCourtCount = stated.length > 0 ? Math.max(...stated) : null;
  const unknown = { minutes: null, listCourtCount };
  if (doubtful || spans.length === 0) return unknown;

  const counted = spans.filter(
    (s) => s.courts !== null || !spans.some((o) => o !== s && o.courts !== null && overlaps(s, o))
  );
  // With several lines, "no count" could be one court each or all of them: do not guess.
  if (counted.length > 1 && counted.some((s) => s.courts === null)) return unknown;
  // A line spanning two others is probably their summary, even with a count on it.
  if (counted.some((s) => counted.filter((o) => o !== s && covers(s, o)).length > 1)) return unknown;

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

function toSpan([, h1, m1, h2, m2]: RegExpMatchArray, rest: string): Span | null {
  const start = toMinutes(Number(h1), Number(m1));
  const end = toMinutes(Number(h2), Number(m2));
  if (start === null || end === null) return null;
  const length = (end - start + DAY) % DAY;
  if (length === 0 || length > MAX_SLOT_MINUTES) return null;
  const count = Number(COUNT.exec(rest)?.[1] ?? 0);
  return { start, length, courts: count || (NUMBERS.exec(rest)?.[0].split('+').length ?? null) };
}

function toMinutes(hour: number, minute: number): number | null {
  if (hour > 24 || minute > 59) return null;
  return hour * 60 + minute;
}

/** On a 24-hour circle, so a slot past midnight still meets the ones it covers. */
function overlaps(a: Span, b: Span): boolean {
  return [-DAY, 0, DAY].some((shift) => a.start < b.start + shift + b.length && b.start + shift < a.start + a.length);
}

function covers(a: Span, b: Span): boolean {
  return [-DAY, 0, DAY].some((shift) => a.start <= b.start + shift && b.start + shift + b.length <= a.start + a.length);
}
