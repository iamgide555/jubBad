# Clearing a filled field: design

Date: 2026-12-15. Size: small change, web only.

## Why

To replace a value (a score, a name, a venue) the host has to tap the box and
backspace it character by character, often one-handed courtside.

## Approaches

| | Trade-off |
|---|---|
| A. Select all on focus | No new UI, but invisible; does not suit fixing a typo in a long name on the first tap |
| B. × button in every field | Obvious, but costs about 44px per field and crowds the score boxes, which sit just above the winner buttons |
| **C. Mix (chosen)** | Numbers select all on focus; text fields get a × button |

Also rejected: native `type="search"` (tiny tap target, no × in Firefox, odd on
rename fields) and a UI library (nothing here needs one).

## Behaviour

**Numbers: focusing the box selects the whole value.** Typing replaces it, one
backspace empties it. A second tap places the cursor as usual.

- Score, both teams: court panel and result correction dialog
- Court count (session start), player age (roster edit), level Elo
- Bill settings: every money and count box
- Shuttle details dialog (count, price), bill override amount, slip review amount

**Text: a × inside the right edge of the box.**

- Shown only when the box has text and is not disabled
- 44px tap target; the typed text never runs under it
- Tapping it empties the box and keeps focus and the keyboard open. It must not
  trigger the field's blur handling (the roster review search cancels on blur)
- Emptying behaves exactly like deleting by hand: same suggestions, validation
  and disabled save button
- Label in Thai and English

Fields:

- Player search: roster review row, manual add, walk-in dialog, early checkout
  (becomes a normal text box so it does not show two ×), rule dialog filter,
  LINE account filter
- Venue search, bank name, court label
- Names and contact details: new group, group rename, level name, player edit
  (name, email, phone), payment account name and number (both places)

## Not changing

- Login, sign-up, reset password, LINE link and admin fields (autofill and
  passwords)
- Delete-confirm boxes: retyping is the point
- LINE roster paste box: already has ล้างรายชื่อ with undo
- Date fields, checkboxes, radios, read-only boxes
- No server or engine changes; nothing saves differently

## Left to the builder

One shared piece for each behaviour (a select-on-focus directive and a clearable
wrapper), rather than per-field code.

## Checks

- Unit tests for both shared pieces, plus one for the blur case above
- English translations added to the xlf by hand
- Look at the score boxes and two or three × fields at phone width
- **Real iPhone:** select on focus can be dropped by iOS Safari on number boxes.
  A desktop browser will not show this, so the owner needs to tap a score box on
  a phone before this counts as verified
