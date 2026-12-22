/**
 * The weekly sign-up list the LINE bot writes for `/list`: which date it is for and what it says.
 * No framework and no I/O. Dates are `YYYY-MM-DD` Bangkok days.
 */
import { isValidIsoDate, parseLineRosterMessage } from './parser.ts';

export interface ListSlot {
  /** `HH:MM`; an end before the start runs past midnight. */
  start: string;
  end: string;
  courts: number;
}

export interface ListInput {
  date: string;
  venue: string | null;
  slots: ListSlot[];
  regulars: string[];
  size: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const BANGKOK_MS = 7 * 60 * 60 * 1000;
const DAY_NAMES = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัส', 'ศุกร์', 'เสาร์'];
const WAITLIST_PLACES = 3;

const bangkok = (now: Date) => new Date(now.getTime() + BANGKOK_MS).toISOString();
const utc = (isoDate: string) => Date.parse(`${isoDate}T00:00:00Z`);
const weekday = (isoDate: string) => new Date(utc(isoDate)).getUTCDay();

export function bangkokToday(now: Date): string {
  return bangkok(now).slice(0, 10);
}

export function addDays(isoDate: string, days: number): string {
  return new Date(utc(isoDate) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The nearest play day; today only until the first start time, so a `/list` after the game is for next week. */
export function suggestPlayDate(now: Date, playDays: number[], slots: ListSlot[]): string | null {
  const today = bangkokToday(now);
  const time = bangkok(now).slice(11, 16);
  const firstStart = slots.map((s) => s.start).sort()[0];
  for (let ahead = 0; ahead <= 7; ahead++) {
    const date = addDays(today, ahead);
    if (!playDays.includes(weekday(date))) continue;
    if (ahead === 0 && firstStart !== undefined && time >= firstStart) continue;
    return date;
  }
  return null;
}

/** `24/12` or `24/12/2026`, from today up to a year ahead; anything else is null. */
export function parseDateArg(arg: string, now: Date): string | null {
  const match = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/.exec(arg);
  if (!match) return null;
  const [, day, month, year] = match;
  const today = bangkokToday(now);
  const inYear = (y: number) => `${y}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  const thisYear = Number(today.slice(0, 4));
  let date = inYear(year === undefined ? thisYear : Number(year));
  if (year === undefined && isValidIsoDate(date) && date < today) date = inYear(thisYear + 1);
  return isValidIsoDate(date) && date >= today && date <= addDays(today, 365) ? date : null;
}

export function dateLabel(isoDate: string): string {
  const [year, month, day] = isoDate.split('-');
  return `${DAY_NAMES[weekday(isoDate)]} ${Number(day)}/${Number(month)}/${year}`;
}

export function buildList({ date, venue, slots, regulars, size }: ListInput): string {
  // "@" starts the venue for the parser, and a line break would add a player.
  const clean = (value: string) => value.replace(/@/g, '').replace(/\s+/g, ' ').trim();
  const names = regulars.map(clean).filter(Boolean).sort((a, b) => a.localeCompare(b, 'th'));
  const place = (i: number, name?: string) => `${i + 1}.${name ? ` ${name}` : ''}`;
  const where = venue === null ? '' : clean(venue);
  return [
    `แบดวัน${dateLabel(date)}`,
    ...(where ? [`@ ${where}`] : []),
    ...slots.map((s) => `${s.start.replace(':', '.')}-${s.end.replace(':', '.')}  ${s.courts} คอร์ท`),
    ...Array.from({ length: Math.max(size, names.length) }, (_, i) => place(i, names[i])),
    'สำรอง',
    ...Array.from({ length: WAITLIST_PLACES }, (_, i) => place(i)),
  ].join('\n');
}

/** The date a posted list is for, read the way the start page reads it. */
export function listDateOf(text: string): string | null {
  return parseLineRosterMessage(text).header.isoDate;
}
