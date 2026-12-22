# Court Fee From a Rate Per Hour (Stage 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new session's court fee starts as rate x hours x courts, read from that night's LINE list, instead of last session's total.

**Architecture:** A pure engine module turns the stored LINE text into court-minutes and a fee. The group's rate is copied onto the session at creation. `loadBillSnapshot` fills the fee while the bill is unsaved, so the bill and early checkout agree. `computeBill` does not change: it still reads `courtFeeSatang`.

**Tech Stack:** TypeScript engines (node:test), NestJS + Prisma + SQLite (vitest), Angular signals (vitest).

**Spec:** `docs/superpowers/specs/2026-12-22-list-command-and-court-rate-design.md` ("Stage 1: court fee"). Stage 2 (`/list`) gets its own plan.

## Global Constraints

- Money is integer satang, time is integer minutes. 240฿ = `24000`.
- A saved, confirmed or sent bill never changes by itself. A session with a null rate behaves exactly as today.
- Rate is per group, on every plan (no plan check). Blank means off.
- With a rate but no readable times, the fee is null (the existing `MISSING_COURT_FEE` warning shows). Never last session's total.
- Engines stay dependency-free. `engines/parser.ts` is not modified.
- Thai is the source locale. Add each new string by hand to **both** `web/src/locale/messages.xlf` and `messages.en.xlf`, before `</body>`. Never run `ng extract-i18n` into `src/locale`.
- Do not turn on `fileParallelism` in server tests. The server suite needs `SESSION_SECRET` set.
- Work on branch `feat/court-rate`. Do not push, merge or deploy unless the owner asks.

## Review Focus

Doubtful times give a blank fee, not a wrong one.

1. 12-hour writing, `11.00-1.00`: would read as 14 hours. Expect blank (Task 1).
2. Two time ranges on one line: the parser reads only the first, so the fee would be too low. Expect blank (Task 1).
3. A summary line (`19.00-22.00`) above detailed lines with court counts: must not be counted twice (Task 1).
4. An old browser tab saves the bill without the new fields: the calculation stays, unless that tab changed the total (Task 3).
5. The host types a total by mistake: clearing the box brings the calculation back (Task 5).

## Files

| File | Responsibility |
|---|---|
| Create `engines/court-fee.ts`, `engines/court-fee.test.ts` | LINE text to court-minutes; rate x minutes |
| Modify `server/prisma/schema.prisma`; create one migration | `Group.courtRateSatang`, `Session.courtRateSatang` |
| Create `server/src/groups/dto/set-court-rate.dto.ts`; modify `groups.controller.ts`, `groups.service.ts` | Read and save the rate; export |
| Modify `server/src/sessions/sessions.service.ts` | Copy the rate at creation |
| Modify `engines/bill.ts` (types and default only), `server/src/sessions/{bill-config,bill-snapshot,bill.service}.ts`, `dto/set-bill-config.dto.ts` | Fill, keep and save the calculation |
| Modify `web/src/app/core/{roster.service,settings-sections,bill.model}.ts`, group home, group settings detail | Rate setting |
| Modify `web/src/app/shared/bill-settings/*`, `session-bill.html` | The sum line on the bill |

---

### Task 1: Court-minutes engine

**Files:** Create `engines/court-fee.ts`; Test `engines/court-fee.test.ts`

**Interfaces — Produces:**
```ts
export interface CourtTime { minutes: number | null; listCourtCount: number | null }
export function courtTimeFromRoster(text: string, sessionCourtCount: number | null): CourtTime;
export function courtFeeSatang(rateSatang: number, courtMinutes: number): number;
```
`minutes` is summed court-minutes. `listCourtCount` is the largest court count the list itself states, else null.

- [ ] **Step 1: Write the failing tests**

```ts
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
  assert.deepEqual(courtTimeFromRoster(list('19.00-20.00  1 คอร์ท', '20.00-22.00  3 คอร์ท 10+11+12'), 1),
    { minutes: 420, listCourtCount: 3 });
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
});
test('a fee with odd minutes rounds to a whole satang', () => assert.equal(courtFeeSatang(10001, 90), 15002));
```

- [ ] **Step 2: Run, expect FAIL (module not found)** — `node --experimental-strip-types --test engines/court-fee.test.ts`
- [ ] **Step 3: Implement both functions** on top of `parseLineRosterMessage(text).header.timeSlots`. Rules:
  - Courts for a slot: `courtCount`, else `courtNumbers.length`, else `sessionCourtCount`.
  - A slot that states no courts and overlaps one that does is a summary line: skip it.
  - Length is `(end - start + 1440) % 1440`. Return `minutes: null` if any used slot has unknown courts, length 0 or over 720, an hour over 24 or a minute over 59, or if the source line of any slot holds more than one time range.
  - `courtFeeSatang` is `Math.round(rateSatang * courtMinutes / 60)`.
- [ ] **Step 4: Run again, expect PASS.** Then `npm run test:engines`, expect all PASS.
- [ ] **Step 5: Commit** — `feat: read court hours from a LINE list`

---

### Task 2: Save the rate, copy it to new sessions

**Files:** Modify `server/prisma/schema.prisma`, `groups.controller.ts`, `groups.service.ts`, `sessions.service.ts` (`createSession`); Create migration `group_court_rate`, `dto/set-court-rate.dto.ts`; Test `groups.controller.spec.ts`, `sessions.controller.spec.ts`

**Interfaces — Produces:** `GET` and `POST /groups/:code/court-rate`, both returning `{ courtRateSatang: number | null }`; nullable columns `Group.courtRateSatang`, `Session.courtRateSatang`.

- [ ] **Step 1: Add both `Int?` columns with a doc comment** ("Court price per court per hour in satang; null means off." and, on Session, "Copied from the group at creation."). Create the migration with `npx prisma migrate dev --name group_court_rate`. Open the SQL: it must only add the two columns, and its folder must sort after `20261216075741_group_game_points`.
- [ ] **Step 2: Write the failing tests**
  - `groups.controller.spec.ts`, beside the game-points tests:
    - reads `{ courtRateSatang: null }`; POST `24000` answers 201 with it; GET returns it; the export has `group.courtRateSatang === 24000`; POST `null` clears it.
    - `undefined`, `0`, `-1`, `1.5`, `'240'` and `10000001` are each a 400.
  - `sessions.controller.spec.ts`: with a group at 24000, `POST /sessions` stores `courtRateSatang: 24000`; after the group changes to 30000 the first session still has 24000 and a new one has 30000.
- [ ] **Step 3: Run, expect FAIL** — from `server/`: `npx vitest run src/groups/groups.controller.spec.ts src/sessions/sessions.controller.spec.ts`
- [ ] **Step 4: Implement**
  - `SetCourtRateDto.courtRateSatang: number | null`: null, or an integer from 1 to 10_000_000. A missing field is a 400.
  - `GroupsService.getCourtRate(code)` and `setCourtRate(code, courtRateSatang)`, following `getGamePoints` and `setGamePoints` (404 for an unknown group).
  - `createSession` copies `group.courtRateSatang`, on every plan.
  - Export the group's rate, and each session's.
- [ ] **Step 5: Run again, expect PASS. Commit** — `feat: group court rate, copied to each new session`

---

### Task 3: Fill the court fee on an unsaved bill

**Files:** Modify `engines/bill.ts`, `bill-config.ts`, `bill-snapshot.ts`, `bill.service.ts`, `dto/set-bill-config.dto.ts` (all but the first in `server/src/sessions`); Test `bill-config.spec.ts`, `bill.controller.spec.ts`

**Interfaces**
- Consumes: Task 1 functions; `Session.courtRateSatang`.
- Produces, on `BillConfig`: `courtRateSatang: number | null; courtMinutes: number | null` (both default null).
- Produces, on `BillResponse.session`: `courtRateSatang: number | null; courtCount: number | null; listCourtCount: number | null`.

The pair has three states:

| rate | minutes | Meaning |
|---|---|---|
| set | set | The server calculates the fee |
| set | null | Hours unknown; the fee is null |
| null | null | The total was typed by hand, or there is no rate |

- [ ] **Step 1: Write the failing tests**
  - `bill-config.spec.ts`: a stored config without the fields reads both as null; `-1`, `1.5` and `'x'` read as null; valid values round-trip.
  - `bill.controller.spec.ts`, new `describe('court rate')`. Rate 24000 and `rawImportText` set directly on the session:
    1. `2 คอร์ท`, 2 h, previous session saved at 144000: fee `96000`, rate `24000`, minutes `240`, and the previous session's other values (such as `hostFeeSatang`) still copied.
    2. Empty `rawImportText`, same previous session: fee `null`, rate `24000`, minutes `null`, warnings include `MISSING_COURT_FEE`.
    3. Null session rate, same previous session: fee `144000`, and both fields null even when the previous config had them.
    4. Save with minutes `360`: fee `144000` whatever `courtFeeSatang` was sent, and unchanged on the next GET.
    5. Save fee `100000` with both fields null: stays `100000`, both null.
    6. Old tab, both fields left out: with the fee unchanged the pair is kept; with a different fee that fee is stored and the pair is null.
    7. Rate set, minutes null, fee `50000` sent: fee saved as null.
    8. Changing the session's `rawImportText` after a save does not move the fee.
    9. `session` in the response carries `courtRateSatang`, `courtCount` and `listCourtCount`.
- [ ] **Step 2: Run, expect FAIL** — `npx vitest run src/sessions/bill-config.spec.ts src/sessions/bill.controller.spec.ts`
- [ ] **Step 3: Implement**
  - `loadBillSnapshot`, only where no config is saved, after the free-plan strip. With a session rate, set rate, minutes and fee from Task 1. Without one, set both fields to null and keep the copied fee.
  - `SetBillConfigDto`: both optional; null or an integer; rate 1 to 10_000_000, minutes 1 to 100_000.
  - `setBillConfigExclusively`: resolve the pair by the table and test 6, then derive the fee, before the config is written.
- [ ] **Step 4: Run again, expect PASS.** Also run `npx vitest run src/sessions/checkout.controller.spec.ts src/sessions/payment-card.spec.ts src/sessions/slips`, expect PASS, since checkout and payment read the same bill.
- [ ] **Step 5: Commit** — `feat: start the court fee from the session rate and list hours`

---

### Task 4: Rate in group settings

**Files:** Modify `web/src/app/core/roster.service.ts`, `core/settings-sections.ts`, `pages/group-home/group-home.{html,ts}`, `pages/group-settings-detail/group-settings-detail.{html,ts}`, both locale files; Test the two pages' specs

**Interfaces**
- Consumes: the Task 2 routes.
- Produces: `RosterService.getCourtRate(groupCode)`, `setCourtRate(groupCode, courtRateSatang: number | null)`; section id `'court'`, placed after `'payment'` in both section lists.

| Id | Thai | English |
|---|---|---|
| `group.row.court` | ค่าคอร์ท | Court fee |
| `group.row.courtDesc` | ราคาต่อคอร์ทต่อชั่วโมง ใช้คิดเงินให้อัตโนมัติ | Price per court per hour, used to work out the bill |
| `group.courtRate` | ค่าคอร์ทต่อชั่วโมง (บาท) | Court price per hour (baht) |
| `group.courtHint` | มีผลกับรอบที่สร้างหลังจากนี้ เว้นว่างไว้ถ้าไม่ใช้ | Applies to sessions created from now on. Leave blank to turn off. |

- [ ] **Step 1: Write the failing tests**
  - Group home: the row is always a link (never plan-locked), sits between `payment` and `game`, shows `240 ฿` for 24000 and no value for null. Add the new request to `flushValues` and the new row to every list of rows in the spec.
  - Settings detail: loads `24000` as `240`; changing to `250.50` posts `25050`; clearing posts `null`; `abc` and `0` post nothing and show the `bill.badAmount` message; a failed save shows `group.gameSaveFailed` and puts the saved value back.
- [ ] **Step 2: Run, expect FAIL** — from `web/`: `npm test`
- [ ] **Step 3: Implement** like the `game` section, using the `money-field` markup from `bill-settings.html`, `appSelectOnFocus`, and `parseShuttlePriceInput` / `formatShuttlePriceInput`. Save on `change`.
- [ ] **Step 4: Run again, expect PASS. Commit** — `feat: court price per hour in group settings`

---

### Task 5: The sum on the bill page

**Files:** Modify `web/src/app/core/bill.model.ts`, `shared/bill-settings/bill-settings.{ts,html}`, `pages/session-bill/session-bill.html`, both locale files; Create `shared/bill-settings/bill-settings.spec.ts`; Test `session-bill.spec.ts`

**Interfaces — Consumes:** the Task 3 fields. Declare them optional in the web model, so an older response or fixture reads as "no rate". Widen the `session` input of `BillSettings` with the three session fields, also optional: the checkout dialog passes the same input.

```
ค่าคอร์ท 240฿ × [ 4 ] ชั่วโมงคอร์ท
ค่าคอร์ททั้งหมด (บาท)  [ 960 ]
รอบนี้เปิด 3 คอร์ท แต่ในลิสต์มี 2 คอร์ท เช็คชั่วโมงคอร์ทอีกครั้ง
```

| Id | Thai | English |
|---|---|---|
| `bill.courtHours` | ชั่วโมงคอร์ท | Court-hours |
| `bill.courtHoursHint` | รวมทุกคอร์ท เช่น 2 คอร์ท 2 ชั่วโมง = 4 | All courts added up, e.g. 2 courts for 2 hours = 4 |
| `bill.courtCountDiffers` | รอบนี้เปิด … คอร์ท แต่ในลิสต์มี … คอร์ท เช็คชั่วโมงคอร์ทอีกครั้ง | This session has … courts but the list says …. Check the court-hours. |

- [ ] **Step 1: Write the failing tests**
  - `bill-settings.spec.ts`:
    - rate 24000 and minutes 240: the line shows with `240` and `4`; minutes 90 shows `1.5`; minutes null shows an empty box.
    - config rate null, or the `checkout` variant: no line.
    - hours to `6` emits `{ courtMinutes: 360 }`; to `1.5` emits 90; cleared emits null; `abc`, `0` and `-1` emit `invalid('amount')`.
    - total typed as `1000` emits `{ courtFeeSatang: 100000, courtRateSatang: null, courtMinutes: null }`.
    - total cleared with a session rate of 24000 emits `{ courtFeeSatang: null, courtRateSatang: 24000, courtMinutes: null }`; with no session rate it emits all three as null.
    - the court-count hint shows only with the line, when both counts are known and differ.
  - `session-bill.spec.ts`: changing the hours posts the whole config with `courtMinutes: 360`, and the total then shows the server's answer.
- [ ] **Step 2: Run, expect FAIL** — `npm test`
- [ ] **Step 3: Implement.** Hours to minutes is `Math.round(hours * 60)`, with at most 2 decimals accepted. The server owns the fee: the page never multiplies.
- [ ] **Step 4: Bring the hours back after a cleared total.** In `setBillConfigExclusively`: when the saved rate is null, the request sends the session's own rate, null minutes and a null fee, fill the minutes from the session's list. Test in `bill.controller.spec.ts`: fee 100000 saved by hand, then that request, gives fee `96000` and minutes `240`. A host who clears only the hours (saved rate not null) keeps blank hours; test that too.
- [ ] **Step 5: Run both suites again, expect PASS. Commit** — `feat: show and edit court hours on the bill`

---

### Task 6: Docs and full check

**Files:** Modify `docs/overview.md`; the spec's status line; this plan's checkboxes

- [ ] **Step 1: `docs/overview.md`.** In "Bill (C3)", add why hours come from the session's own list, why a missing time leaves the fee blank, why the rate is copied at creation, and the hand-typed total rule. In "Venues", note that the per-court-hour rate dropped in October came back as a group rate with editable hours.
- [ ] **Step 2: Full check.** Root `npm test`; `npm run lint` and `npm run build` in `server/`; `npm run build` in `web/`. All pass.
- [ ] **Step 3: Try it in a browser at phone width**, on a scratch database and separate ports, never the owner's dev servers. Set 240, start a session from a 2-court 2-hour list, and see 960. Change hours to 6 and see 1440. Type 1000, clear it, and see 960 again. Check the English build too.
- [ ] **Step 4: Commit** — `docs: court fee from a rate per hour`. Set the spec's status to "stage 1 built, stage 2 not built". Do not archive it: stage 2 is open.
