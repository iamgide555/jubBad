# `/list` in LINE, and court fee from a rate per hour: design

Status: **approved by the owner 2026-12-22; stage 1 (court fee) deployed 2026-12-22; stage 2 (`/list`) built on `feat/line-list`, not merged or deployed.** Items marked **(my call)** were decided by the
writer, not the owner. Replaces `2026-10-26-line-bot-weekly-post-design.md` (automatic weekly post), which was
never built.

## Intent and why

1. **The weekly sign-up list.** Someone has to write the LINE sign-up list every week. The bot should write it when
   asked, with the regulars already in it.
2. **The court fee.** A new bill copies last session's court fee as one total. 3 courts for 2 hours is 1440; when the
   next week is 2 courts, the host has to work out 960 and retype it. The app should do that sum.

They share one new settings page and ship in two stages, court fee first. Stage 1 adds the page with only the rate;
stage 2 adds the list fields. Each stage works without the other.

## Goals

- Anyone in a linked LINE group types `/list` and gets a ready sign-up list. A linked host can do the same in the
  direct chat with the bot.
- The bot suggests the date: the group's next play day, counted from today.
- A session's court fee starts as rate x hours x courts, and the host can always change it.

## Non-goals

- Posting on a schedule. The bot only answers, so this uses no push quota.
- A rate per venue, or peak and off-peak rates. One rate per group.
- Tagging everyone (`@All`) in the bot's list **(my call)**.
- Collecting sign-ups by button. People still copy the list and add their name.
- Fixing the parser for hand-written headings such as "Bad@Mama ..." (see "The list text").

## Anti-goals

- A bill that has been saved, confirmed or sent never changes by itself.
- The bot's empty list never replaces a real list as "latest roster" on the start page.

## Approaches

**The list.** (A) The bot sends the host a list by direct message each week and the host shares it. (B) The bot
posts in the group on a schedule, costing one quota message per member. (C) The bot answers a command.
**The owner picked C**: it is free and needs no timer. Its cost is that someone must remember to type it.

**The suggested date.** Last session's date plus 7 days, or the next play day set in group settings. **The owner
picked the play day**: it needs no earlier session and is not thrown off by a skipped week.

**Time and courts in the list.** From group settings, or copied from the last captured list. **The owner picked
settings**: predictable, and one-off changes are not repeated.

**Hours for the court fee (my call).**

- *Read them from the session's own LINE list (chosen).* `Session.rawImportText` already stores it and the parser
  already reads its time lines, so the host types nothing extra. A 2-court week is right because that week's list
  says 2 courts.
- *Ask for hours on the start page.* Works without a pasted list, but adds a step every week.
- *Use the hours in group settings.* Wrong in exactly the week the booking changes, which is the problem being fixed.

## Settings

A new group settings section, **ลิสต์และค่าคอร์ท**:

| Field | Notes |
|---|---|
| สนามประจำ | The existing venue search field. Stored as text; a new venue joins the shared list only when a session is created, as today. |
| วันที่เล่นประจำ | Day of the week. More than one can be ticked, for a group that plays twice a week **(my call)**. |
| เวลาและคอร์ท | Up to 4 rows of start, end, number of courts. |
| จำนวนที่รับ | Numbered places in the list. Default 12, 4 to 60 **(my call)**. |
| ค่าคอร์ทต่อชั่วโมง (บาท) | Per court. Blank means the bill works as it does today. |

The players page gets a **ขาประจำ** column: a checkbox per player, off by default, saved on tap.

The settings and the court fee are on every plan. `/list` needs the Host plan, like the other bot features
**(my call)**.

## Stage 1: court fee

- The rate is copied onto the session when it is created. Changing the rate affects later sessions only, so an old
  bill cannot move.
- On a bill not saved yet, a session with a rate gets:
  `court fee = rate x sum over time lines of (hours x courts)`.
  - 240 x (2 h x 2 courts) = 960.
  - 19.00-20.00 with 1 court plus 20.00-22.00 with 3 courts = 7 court-hours = 1680.
  - A line past midnight (22.00-01.00) counts as 3 hours.
  - A time line with no court count uses its listed court numbers, else the session's court count (as created).
  - Tightened after review: only lines above player 1 are read, and anything about time or courts that is not
    fully understood gives a blank fee.
- This replaces only the court fee copied from the previous session. Every other copied value stays as today.
- **The list has no times** (a manual roster, say): the court fee starts blank and the existing "ยังไม่ได้ใส่ค่าคอร์ท"
  warning shows. Last week's total is not used, because it would look right and be wrong **(my call)**.
- The bill page shows the sum above the total:

  ```
  ค่าคอร์ท
  240 ฿  x  [ 4 ] ชั่วโมงคอร์ท   =  960 ฿
  ค่าคอร์ททั้งหมด (บาท)  [ 960 ]
  ```

  Changing the court-hours updates the total: this covers a court added or dropped during the night, the reason a
  rate was rejected on 2026-10-18. Typing a total by hand always wins, and the sum line then goes away.
- If the session's court count differs from the list's, a hint asks the host to check the hours. The app does not
  guess, because a host also lowers the count when courts close late in the night.
- A session without a rate, including every existing one, behaves exactly as today.

## Stage 2: `/list`

`/list` or `/ลิสต์`, as the whole message, optionally with a date (`/list 24/12` or `/list 24/12/2026`).

**In a linked group**

1. The bot replies with a buttons message: "สร้างลิสต์วันพฤหัส 24/12/2026 ใช่ไหม" with **ใช่** and **เลือกวันอื่น**.
   The second opens LINE's date picker, from today up to one year ahead.
2. With no play day set, the message asks for a date and has only the picker button.
3. Choosing a date, or giving one in the command, makes the bot reply with the list.

**Suggested date:** the nearest ticked play day, counted from today in Bangkok time. On Tuesday 22/12/2026 a Sunday
group gets 27/12/2026. On the play day itself it is today until the first start time, then the next play day, so a
`/list` typed after the game is for next week **(my call)**. With no times set, the play day counts as today.

**In the direct chat:** for a linked host, about their groups with direct messages switched on. With two or more,
the bot asks which group first. The host copies the list into the LINE group, so this also works for a group that
uses another bot.

**Who:** any member of the linked group, as with `/bill`. Silent when the group is not linked or the plan is below
Host. In the group, one question per 10 seconds, and the same date's list at most once per 10 seconds.

**A list already exists for that date** (added by the owner 2026-12-22, so the bot knows this week has its first
list). The bot says so and shows the current one instead of making a new regulars-only list:

- The current list is the newest captured member post for that date; if there is none, the bot's saved starter list.
  Sign-ups the bot did not capture are not in it.
- **สร้างใหม่** (wrong time, court or venue) is a separate button, so a list is never remade by accident **(my call)**.
  If a member post exists for the date, the bot first warns that its names will not carry over.
- A different date makes a new list as normal.

**Changed 2026-12-22 (owner, after real use):** in the group, the question, the remake warning and the
"already exists" answer are one text line with quick-reply chips. The last says who started the list and offers
ดูลิสต์ / สร้างใหม่ without reposting it. The host chat keeps cards and the full list.

### The list text

```
แบดวันพฤหัส 24/12/2026
@ KIP Complex
19.00-22.00  2 คอร์ท
1. ตี๋
2. ปอม
3.
...
12.
สำรอง
1.
2.
3.
```

- Regulars first, in Thai name order. The list grows if there are more regulars than places.
- A missing venue or missing times leaves that line out.
- The year has four digits, so the parser does not warn about it.
- The group's name is left out on purpose. The parser reads the venue after the first `@`, so "Bad@Mama พฤหัส ..."
  gives the venue "Mama พฤหัส ...". The members are already in that chat.
- **The bot saves the list it made**, one per group and date, apart from captured member posts. The start page's
  "latest roster" never reads it, so it cannot hide the list with real sign-ups. Remaking replaces it. It is deleted
  wherever the group's captured posts are deleted, and with the group.

## Safety

- A button carries only an action, a date and, in the direct chat, a group code. In a group chat the group always
  comes from the LINE group that sent the event. In the direct chat, ownership, the switch and the plan are checked
  again on every tap.
- A past or malformed date from a button gets the date question again.
- Message text is never logged, as today.

## Data

One additive migration per stage, with no backfill:

- Stage 1: `Group.courtRateSatang`, `Session.courtRateSatang`. The bill config JSON gains optional court minutes and rate.
- Stage 2: `Player.regular` (default false), `Group.defaultVenue`, `Group.playDays` (JSON), `Group.listSlots` (JSON), `Group.listSize` (default 12), and a new table
  for the starter list (group, date, text; unique on group and date).

## Left to the builder

- Routes, component split, exact copy and English strings.
- An open old browser tab sends a bill without the new fields: keep the stored ones, unless it changed the total,
  which then counts as typed by hand.
- Early checkout must quote from the same calculated court fee (both load through `loadBillSnapshot`).
- Whether the date picker opens on LINE for PC. `/list 24/12` is the fallback either way.

## Done when

- Tests cover: 3 x 2 h = 1440 and 2 x 2 h = 960 at 240; the split booking; past midnight; no times; a hand-typed
  total; a rate change leaving existing sessions alone.
- Suggested date: before, on (before and after the start time) and after the play day; two play days; none set; a
  month and year change.
- The generated list, read back by the real parser, gives the same date, venue, times, names and places with no
  warnings when there is one time line. (Two lines with different court counts give the existing court-count warning.)
- A second `/list` for the same date shows the current list (a member post beats the starter); remake replaces only
  the starter; the start page never shows a starter list.
- On real LINE: `/list` in a group, the date picker on a phone, and the direct chat with two groups.
- `docs/overview.md` is updated, and the replaced weekly-post spec is archived with a note.
