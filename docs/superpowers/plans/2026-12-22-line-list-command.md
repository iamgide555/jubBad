# `/list` Command Implementation Plan (stage 2)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `/list` in LINE replies with this week's sign-up list, regulars already in it.

**Architecture:** A pure engine picks the date and writes the text. A new `LineListService` in the LINE module decides what to reply and saves the starter list in its own table; the webhook only routes and rate-limits. Group settings hold the list defaults, the players page holds the ขาประจำ checkbox.

**Tech Stack:** engines (TS, node:test), NestJS + Prisma 7 + SQLite (vitest), Angular standalone/signals (vitest), LINE Messaging API reply messages.

**Spec:** `docs/superpowers/specs/2026-12-22-list-command-and-court-rate-design.md` (stage 2)

## Global Constraints

- Reply only, never push: no quota is used. Message text is never logged.
- Commands: `/list` or `/ลิสต์` as the whole message, optionally with `24/12` or `24/12/2026`.
- `/list` needs the Host plan; silent in a group that is not linked or below Host. Settings and ขาประจำ are on every plan.
- List defaults: size 12 (4 to 60), up to 4 time rows, play days 0 (Sunday) to 6, four-digit year, no group name in the heading, no `@All`.
- Dates are Bangkok (UTC+7). Date picker: today to one year ahead.
- A starter list is never read by the start page ("latest roster").
- In a group the group comes only from the event's LINE group id, never from button data.
- One additive migration, no backfill. Money and existing behaviour untouched.
- UI strings: add trans-units by hand to `web/src/locale/messages.xlf` (source) and `messages.en.xlf` (source + target); never run `ng extract-i18n` into `src/locale`.
- Branch `feat/line-list`. No merge, push or deploy until asked.

## Review Focus

1. Two members tap ใช่ together, or LINE redelivers: one starter row, no error (Task 3).
2. A member posts the list with a Buddhist two-digit year `24/12/69`: it counts as that date's list (Task 1).
3. A regular named `@Bee` with no venue set: must not become the venue (Task 1).
4. `/list 1/1` typed in late December means next January; `/list 31/2` is refused (Task 1).
5. A button from an old message whose date has passed: the date question again, nothing saved (Task 3).

## Files

| File | Responsibility |
|---|---|
| Create `engines/list-post.ts` + test | Play date, date argument, list text, date of a posted list |
| Modify `server/prisma/schema.prisma`; one migration | `Player.regular`, four `Group` list columns, `LineStarterList` |
| Create `server/src/groups/dto/set-list-settings.dto.ts`, `set-player-regular.dto.ts`; modify groups controller/service | Settings and regular APIs, export |
| Create `server/src/line/line-list.service.ts` + spec; modify `line-link.service.ts`, `line-host.service.ts`, `groups.service.ts`, `line.module.ts` | Replies, starter storage and deletion |
| Modify `server/src/line/line-webhook.service.ts` + `line-webhook.spec.ts` | Routing and cooldown |
| Create `web/src/app/pages/group-settings-detail/list-settings-panel/*`; modify settings detail, group home, `roster.service.ts` | Settings UI |
| Modify `web/src/app/pages/player-roster/*` | ขาประจำ column |

---

### Task 1: List engine

**Files:** Create `engines/list-post.ts`, `engines/list-post.test.ts`

**Interfaces:**
- Produces:
  - `interface ListSlot { start: string; end: string; courts: number }` (`HH:MM`)
  - `bangkokToday(now: Date): string` (ISO date)
  - `addDays(isoDate: string, days: number): string`
  - `suggestPlayDate(now: Date, playDays: number[], slots: ListSlot[]): string | null`
  - `parseDateArg(arg: string, now: Date): string | null`
  - `dateLabel(isoDate: string): string` → `พฤหัส 24/12/2026`
  - `buildList(input: { date: string; venue: string | null; slots: ListSlot[]; regulars: string[]; size: number }): string`
  - `listDateOf(text: string): string | null` (`parseLineRosterMessage(text).header.isoDate`)

- [ ] **Step 1: Write the failing tests**

```ts
const at = (s: string) => new Date(`${s}+07:00`);
const slot = { start: '19:00', end: '22:00', courts: 2 };

// suggestPlayDate: 2026-12-22 is a Tuesday
assert.equal(suggestPlayDate(at('2026-12-22T10:00:00'), [0], [slot]), '2026-12-27');
assert.equal(suggestPlayDate(at('2026-12-24T18:59:00'), [4], [slot]), '2026-12-24'); // play day, before start
assert.equal(suggestPlayDate(at('2026-12-24T19:00:00'), [4], [slot]), '2026-12-31'); // started
assert.equal(suggestPlayDate(at('2026-12-24T23:00:00'), [4], []), '2026-12-24');     // no times: today counts
assert.equal(suggestPlayDate(at('2026-12-25T10:00:00'), [4, 0], [slot]), '2026-12-27'); // two play days
assert.equal(suggestPlayDate(at('2026-12-31T20:00:00'), [4], [slot]), '2027-01-07'); // month and year
assert.equal(suggestPlayDate(at('2026-12-22T10:00:00'), [], [slot]), null);
// Bangkok day, not UTC: 22 Dec 18:00Z is already Wednesday the 23rd
assert.equal(bangkokToday(new Date('2026-12-22T18:00:00Z')), '2026-12-23');

// parseDateArg, today = 2026-12-22
const now = at('2026-12-22T10:00:00');
assert.equal(parseDateArg('24/12', now), '2026-12-24');
assert.equal(parseDateArg('22/12', now), '2026-12-22');
assert.equal(parseDateArg('1/1', now), '2027-01-01');
assert.equal(parseDateArg('24/12/2026', now), '2026-12-24');
for (const bad of ['31/2', '21/12/2026', '24/12/2029', '24/12/26', '24-12', 'x']) assert.equal(parseDateArg(bad, now), null, bad);

// buildList
assert.equal(
  buildList({ date: '2026-12-24', venue: 'KIP Complex', slots: [slot], regulars: ['ปอม', 'ตี๋'], size: 4 }),
  'แบดวันพฤหัส 24/12/2026\n@ KIP Complex\n19.00-22.00  2 คอร์ท\n1. ตี๋\n2. ปอม\n3.\n4.\nสำรอง\n1.\n2.\n3.',
);
```

Also: no venue and no slots leaves only title + numbers; 5 regulars with `size: 4` gives 5 numbered lines; `regulars: ['@Bee', 'a', 'b']` with `venue: null` parses (real `parseLineRosterMessage`) with `header.venue === null` and the line reads `1. Bee`; round trip: `parseLineRosterMessage(buildList(...))` gives the same `isoDate`, venue, `startTime`/`endTime`/`courtCount`, roster names and `size` places, `warnings` empty; `isRosterMessage(output)` true even with no regulars; `courtTimeFromRoster(output, null).minutes === 360`; `listDateOf('วัน "พฤ" 24/12/69 …\n1. A\n2. B\n3. C') === '2026-12-24'`.

- [ ] **Step 2: Run** `node --experimental-strip-types --test engines/list-post.test.ts` — Expected: FAIL, module not found
- [ ] **Step 3: Implement.** Do date arithmetic on `YYYY-MM-DD` with `Date.UTC`; Bangkok "now" is `now + 7h` read with UTC getters. Day names: `อาทิตย์ จันทร์ อังคาร พุธ พฤหัส ศุกร์ เสาร์`. Sort regulars with `localeCompare(b, 'th')`, strip `@` and newlines from names. `parseDateArg` without a year takes this year, or next when already past; accept only today … today+365.
- [ ] **Step 4: Run** `npm run test:engines` — Expected: PASS
- [ ] **Step 5: Commit** `feat: pick the play date and write the sign-up list`

### Task 2: Data and settings API

**Files:** `server/prisma/schema.prisma`, new migration `line_list`; `server/src/groups/{groups.controller,groups.service}.ts`; `dto/set-list-settings.dto.ts`, `dto/set-player-regular.dto.ts`; `groups.controller.spec.ts`

**Interfaces:**
- Consumes: `ListSlot`.
- Produces:
  - Schema: `Player.regular Boolean @default(false)`; `Group.defaultVenue String?`, `playDays String @default("[]")`, `listSlots String @default("[]")`, `listSize Int @default(12)`; `model LineStarterList { id String @id @default(cuid()); groupId; group (onDelete: Cascade); date String; text String; createdAt; updatedAt @updatedAt; @@unique([groupId, date]) }`
  - `GET|POST /groups/:code/list-settings` ↔ `{ defaultVenue: string | null; playDays: number[]; slots: ListSlot[]; size: number }`
  - `PUT /groups/:code/players/:playerId/regular` body `{ regular: boolean }` → `{ id, regular }`
  - `listPlayersManage` rows and export players gain `regular`; export group gains the four fields.

- [ ] **Step 1: Write the failing tests** (in `groups.controller.spec.ts`, following its court-rate block)
  - fresh group GET → `{ defaultVenue: null, playDays: [], slots: [], size: 12 }`
  - POST then GET round trips; `'  '` venue becomes null; playDays come back sorted
  - 400 for: day 7, repeated day, 5 slots, `'24:00'`, `start === end`, courts 0 and 21, size 3 and 61, venue of 121 chars; a slot `22:00`→`01:00` is accepted
  - non-owner 404 on both routes and on the regular route; a player of another group 404
  - regular defaults false, saves true, shows in `players/manage` and in export
- [ ] **Step 2: Run** `npm --prefix server test -- src/groups/groups.controller.spec.ts` — Expected: FAIL, 404
- [ ] **Step 3: Implement.** Back up first (`cd server && DATABASE_URL=file:./prisma/dev.db npm run db:backup`), then `DATABASE_URL=file:./prisma/dev.db npx prisma migrate dev --name line_list` and `npx prisma generate`. Check the SQL only adds columns and one table. DTO with `class-validator` (`@ValidateNested`, `@ArrayMaxSize(4)`); JSON columns are read and written only in `groups.service.ts` and `line-list.service.ts`.
- [ ] **Step 4: Run** the same test, then `npm --prefix server run build` — Expected: PASS, no errors
- [ ] **Step 5: Commit** `feat: list defaults and regular players`

### Task 3: `LineListService`

**Files:** Create `server/src/line/line-list.service.ts`, `line-list.spec.ts`; modify `line.module.ts`, `line-link.service.ts` (`unlink`, `markLeft`), `line-host.service.ts` (`setEnabled(false)`, `unlink`), `groups.service.ts` (`buildDeleteGroupOps`)

**Interfaces:**
- Consumes: Task 1 functions, Task 2 schema.
- Produces:
  - `type ListAction = { kind: 'yes' | 'pick' | 'remake' | 'confirm'; date: string | null; groupCode: string | null }`
  - `parseListData(data: string, pickedDate?: string): ListAction | { kind: 'group'; groupCode: string; date: string | null } | null` — data: `ls:y:<date>`, `ls:p`, `ls:n:<date>`, `ls:nc:<date>`, `ls:g:<code>:<date or empty>`; direct-chat buttons append `:<code>`
  - `ask(groupCode: string, arg: string | null, now: Date, direct: boolean): Promise<unknown[]>`
  - `act(groupCode: string, action: ListAction, now: Date, direct: boolean): Promise<unknown[]>`
  - `groupFor(lineGroupId: string): Promise<string | null>` (linked and Host or above)
  - `direct(lineUserId: string, arg: string | null, now: Date): Promise<unknown[] | null>` (null = not a linked host)
  - `directTap(lineUserId: string, data: string, pickedDate: string | undefined, now: Date): Promise<unknown[]>`

Behaviour:
- `ask`: valid `arg` → show that date. No arg and a suggested date → buttons template `สร้างลิสต์วัน{dateLabel} ใช่ไหม` with ใช่ (postback `ls:y`) and เลือกวันอื่น (`datetimepicker`, `data: 'ls:p'`, `mode: 'date'`, `initial` suggested, `min` today, `max` today+365). No play days, or a bad arg → `เลือกวันที่จะเล่น` with only เลือกวัน. `altText` ends with `หรือพิมพ์ /list 24/12`.
- show: current = newest `LineRosterMessage` of the group whose `listDateOf` is the date, else the starter row. None → build, upsert, reply `[text]`. Exists → `[text "วันนี้มีลิสต์แล้ว (พฤหัส 24/12/2026)", text current, buttons with สร้างใหม่ (ls:n)]`.
- `remake`: a member post exists → buttons `รายชื่อที่โพสต์ไว้จะไม่ถูกย้ายมา สร้างใหม่?` with สร้างใหม่ (`ls:nc`); otherwise same as `confirm`. `confirm`: rebuild, upsert, reply `[text]`.
- Any action with a date before today, after today+365, or malformed → the date question; nothing saved.
- `direct`: groups `ownerId = user, lineDmEnabled = true` (newest first, 13 max). None → `ยังไม่มีก๊วนที่เปิดรับรายชื่อทางแชตนี้ เปิดได้ที่ JubBad > ตั้งค่ากลุ่ม > LINE`. Plan below Host → `คำสั่ง /list ใช้ได้กับแพ็กเกจ Host ขึ้นไป`. One → `ask`. More → `groupChoiceMessage('ลิสต์ของก๊วนไหน', …ls:g…)`.
- `directTap`: every tap re-checks owner, `lineDmEnabled` and plan; refusal is `ทำรายการไม่สำเร็จ พิมพ์ /list ใหม่`.
- Upsert drops the group's starter rows dated more than 30 days before today.

- [ ] **Step 1: Write the failing tests** (`line-list.spec.ts`, module setup as `line-host-roster.spec.ts`; `now = 2026-12-22T10:00+07:00`)
  - question carries the suggested date and both actions; no play days → picker only
  - yes → text equals `buildList` with that group's regulars (non-regulars absent) and one starter row
  - second yes → "มีลิสต์แล้ว", same text even after a regular is added, still one row
  - two concurrent `act` yes calls → both resolve, one row
  - a stored member post for the date beats the starter; a post for another date does not
  - `LineRosterService.latest(groupCode)` returns null when only a starter exists
  - remake with no post replaces the text; with a post warns and saves nothing until confirm
  - past and malformed dates → question, no row
  - direct: 0, 1, 2 groups; free plan; tap for another owner's group or DM switched off refused
  - rows gone after `unlink`, `markLeft`, `setEnabled(code, false)`, host unlink and group delete
- [ ] **Step 2: Run** `npm --prefix server test -- src/line/line-list.spec.ts` — Expected: FAIL, module missing
- [ ] **Step 3: Implement.** `upsert` on `groupId_date`; on `P2002` read the row back. Add the four `lineStarterList.deleteMany` calls beside the existing `lineRosterMessage.deleteMany` ones, and one in `buildDeleteGroupOps`.
- [ ] **Step 4: Run** `npm --prefix server test -- src/line src/groups` — Expected: PASS
- [ ] **Step 5: Commit** `feat: build and keep the /list reply`

### Task 4: Webhook routing

**Files:** `server/src/line/line-webhook.service.ts`, `line-webhook.spec.ts`

**Interfaces:**
- Consumes: Task 3 service.
- Produces: `LineEvent.postback?: { data?: string; params?: { date?: string } }`; `LIST_COMMAND = /^\/(?:list|ลิสต์)(?:\s+([\d/]+))?$/i`

Behaviour: group `message` matching the command → `groupFor`, `ask`, reply; never captured. Group `postback` starting `ls:` → `groupFor`, `act` (any group code in the data is ignored). Direct: a linked host's command goes to `direct` **before** roster handling; a guest's falls through to the welcome as today. Direct `postback` starting `ls:` → `directTap`, others → `hostRoster.choose` as today.

Cooldown (group only, 60 s, stamped only when something was replied), one map keyed: question `<lineGroupId>:ask`; list `<lineGroupId>:y:<date>`; remake `<lineGroupId>:<n|nc>:<date>`. `/list 24/12` uses the list key.

- [ ] **Step 1: Write the failing tests:** `/list` and `/ลิสต์` reply in a linked group; `/list please` and unlinked or free groups are silent; second `/list` within a minute silent, after it replies; `ใช่` then the same list again within a minute silent, but สร้างใหม่ right after ใช่ answers; picker postback uses `params.date`; a group postback with another group's code appended acts on the event's group; direct `/list` from a host answers and stores no roster; from a guest gets the welcome; existing `pr:` tap still works.
- [ ] **Step 2: Run** `npm --prefix server test -- src/line/line-webhook.spec.ts` — Expected: FAIL, no reply
- [ ] **Step 3: Implement** as above.
- [ ] **Step 4: Run** `npm --prefix server test` and `npm --prefix server run lint` — Expected: PASS
- [ ] **Step 5: Commit** `feat: /list in LINE groups and the host chat`

### Task 5: Settings page

**Files:** Create `web/src/app/pages/group-settings-detail/list-settings-panel/list-settings-panel.{ts,html,spec.ts}`; modify `group-settings-detail.{ts,html}`, `pages/group-home/group-home.{ts,html,spec.ts}`, `core/roster.service.ts`, `field-clearing.coverage.spec.ts`, both `.xlf`

**Interfaces:**
- Consumes: Task 2 routes.
- Produces: `RosterService.getListSettings(code)`, `setListSettings(code, settings)`; `<app-list-settings-panel [groupCode]>`

Behaviour: section `court` keeps its URL; title and group-home row become `ลิสต์และค่าคอร์ท` / "List and court fee". The rate box stays as is (saves on change). Below it the panel: สนามประจำ (`app-venue-search`), วันที่เล่นประจำ (7 checkboxes), เวลาและคอร์ท (up to 4 rows: two `type="time"` inputs, courts box, remove; เพิ่มช่วงเวลา), จำนวนที่รับ, one บันทึก button with saved/failed messages. Hint under it: `พิมพ์ /list ในกลุ่ม LINE เพื่อให้บอทสร้างลิสต์`. Controls 44px.

- [ ] **Step 1: Write the failing tests:** loads saved values; save posts `{defaultVenue:'KIP', playDays:[0,4], slots:[{start:'19:00',end:'22:00',courts:2}], size:12}`; add stops at 4 rows; a half-filled row or bad size shows an error and posts nothing; load failure disables save; group home row shows the new label.
- [ ] **Step 2: Run** `npm --prefix web test` — Expected: FAIL
- [ ] **Step 3: Implement**, following `pay-account-panel`; number boxes get `appSelectOnFocus`; add their counts to the coverage spec.
- [ ] **Step 4: Run** `npm --prefix web test` and `npm --prefix web run build` — Expected: PASS
- [ ] **Step 5: Commit** `feat: list defaults in group settings`

### Task 6: ขาประจำ column

**Files:** `web/src/app/pages/player-roster/player-roster.{ts,html,spec.ts}`, `core/roster.service.ts`, both `.xlf`

**Interfaces:**
- Consumes: regular route.
- Produces: `ManagedPlayer.regular: boolean`; `RosterService.setRegular(code, playerId, regular)`

- [ ] **Step 1: Write the failing tests:** column ขาประจำ / "Regular" with a checkbox per row, labelled with the player's name; ticking sends `{regular:true}`; a failed save puts the box back and shows an error; edit mode `colspan` covers the new column (8 paid, 5 free).
- [ ] **Step 2: Run** `npm --prefix web test` — Expected: FAIL
- [ ] **Step 3: Implement**; the box is a 44px target and the table still scrolls sideways on a phone.
- [ ] **Step 4: Run** `npm --prefix web test` — Expected: PASS
- [ ] **Step 5: Commit** `feat: mark regular players`

### Task 7: Docs and checks

- [ ] **Step 1:** `docs/overview.md`: a `/list` part under the LINE bot (date rule, starter list kept apart, member post wins, Host plan).
- [ ] **Step 2:** Move `docs/superpowers/specs/2026-10-26-line-bot-weekly-post-design.md` to `docs/archive/specs/` with a line saying `/list` replaced it, never built. Spec status → "stage 1 deployed, stage 2 built".
- [ ] **Step 3:** `npm test`; `npm --prefix server run lint` and `run build`; `npm --prefix web run build` — Expected: all pass
- [ ] **Step 4:** Browser check at 390px on a scratch DB copy and own ports (never the owner's dev servers): settings save and reload, ขาประจำ tick survives reload, both languages.
- [ ] **Step 5: Commit** `docs: /list command`

**Left for the owner (real LINE):** `/list` in a group, the date picker on a phone and on LINE for PC, the direct chat with two groups.
