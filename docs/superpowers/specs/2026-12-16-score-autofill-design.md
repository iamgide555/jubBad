# Score auto-fill on finish — design + plan

## Context

When a court finishes, the host types both scores and taps the winning team's ชนะ.
Real data (prod, read-only, 2026-12-16): scores are typed on ~96% of games
(Bad@Mama 288/300, วันพฤหัส 271/279), so the double-typing hits nearly every game.
Owner wants: a per-group game length (default 21), and typing the loser's score fills
the winner's score and picks the winner, with a confirm.

Data that shaped the rules:
- Deuce games always end at loser+2 (22-20 ×12, 23-21 ×9, 24-22 ×6, 25-23, 26-24).
- Owner rejected auto-filling at 20+: the host may type the winner's score first, and
  22 is ambiguous (winner of 22-20 or loser of 24-22).
- Game length does change: วันพฤหัส played a whole night to 11 (2026-09-24), ตีชิล played a night to 15,
  and a few single 11/15 games turn up on 21-point nights.

## Decisions (owner-approved)

- **Approach A:** one group setting `Group.gamePoints` (11 / 15 / 21, default 21), read
  live. It is not saved per session. For a whole night to 11, the host changes the group setting.
- **Confirm = the existing ชนะ button highlighted** for the picked team. No popup.
  The other team's ชนะ is disabled while the scores say otherwise.
- **Deuce zone is manual.** Nothing is filled when the typed number is T−1 or above T.

### Approaches considered
- **A (picked).** Group setting read live. Smallest change. A rare whole night to 11
  means flipping the group setting.
- **B.** Group default plus a per-night copy and a "tonight" chip on the dashboard. Handles an
  11-point night cleanly, but adds more UI to a crowded dashboard. Rejected for now: about 1 in 20 nights in the data.
- No setting, guessing the length from history: rejected, too fragile, and the owner asked for a setting.

## Auto-fill rules (T = group's gamePoints)

Runs when the host **leaves** a score box (blur/change), not on every keystroke,
so typing "21" doesn't fire on the "2".

| Host leaves a box holding | Other box empty or app-filled | Other box host-typed |
|---|---|---|
| 0 … T−2 | fill other = T (marked app-filled) | leave it |
| T | clear the other box if app-filled | leave it |
| T−1, or > T | clear the other box if app-filled | leave it |

- The app never overwrites a number the host typed. If the host edits an app-filled box, it counts as host-typed.
- **Winner pick:** both boxes filled and unequal → the higher side wins. Anything else → no pick.
  One number alone picks nothing, even T: the server refuses a half-entered score, so a
  highlighted button there would only error.
- **ชนะ buttons:** the picked side's ชนะ gets a highlight class. The other side's ชนะ is disabled
  while a pick exists. With no pick, both behave as they do today, so the winner-only one-tap finish still works.
- The scores reset after finishing, as they do now (court-panel.ts:785). The app-filled markers reset too.
- **Scope:** the live court panel only. The result-correction dialog stays manual (owner's call: it's rarely used).
- **Server:** the result check is unchanged. `assertCoherentResult` already rejects a winner whose score is lower,
  and a half-entered score.

## Implementation

Branch first: `feat/score-autofill`. Main runs real weekly sessions.

0. Write the spec to `docs/superpowers/specs/2026-12-16-score-autofill-design.md`
   (this design) and commit.

**Server**
1. `server/prisma/schema.prisma`: `Group.gamePoints Int @default(21)` with a doc comment.
   Migration via `prisma migrate dev`. Check the migration folder order (Group table redefine gotcha).
2. `server/src/groups/`: a GET/POST `:code/game-points` pair, modelled on the
   `shuttle-tools` endpoints (`groups.controller.ts:119-124`, `groups.service.ts:173-182`).
   DTO `@IsIn([11, 15, 21])`. Owner guard, the same as the other group settings. **Not** plan-locked.
3. `sessions.service.ts` `getSession` (~line 765): add `gamePoints` from the session's
   group, read live, so the dashboard has it without a second call.
4. Specs: endpoint validation (rejects 20 and "21"), the default of 21, and getSession including gamePoints.

**Web**
5. A pure helper `web/src/app/shared/score-autofill.ts`: `applyScoreLeave(state, side, T)`
   → new `{scoreA, scoreB, autoA, autoB}`, and `pickWinner(state, T)` → `'A'|'B'|null`.
   Full table-driven unit spec covering every row above, T = 11/15/21, winner-first and deuce entry.
6. `court-panel.ts/.html`: track `autoA/autoB` signals. Call the helper on `(change)`/blur of each
   score input. Compute `picked`. Add `[class.picked]` and disabled-state binding on the `.win-a/.win-b` buttons.
   Take `gamePoints` as an input from session-dashboard (passed from the session payload).
   Reset the markers in `finish()`.
7. CSS: a picked-button highlight using existing tokens, with the 44px targets kept.
8. Group settings: a new section `game` at `/g/:code/settings/game`. Add a row on group home
   (`group-home.html`, next to the advanced row) reading "คะแนนต่อเกม · 21". The section shows
   three choice buttons (11 / 15 / 21), saves immediately, and shows "บันทึกแล้ว". Its hint says it takes
   effect immediately, including the night in progress. That's unlike the advanced page.
9. i18n: hand-add the trans-units to `messages.xlf` and `messages.en.xlf`. Never run extract-i18n.
10. `docs/overview.md`: a short "Score auto-fill" note under the session lifecycle,
    covering why the deuce zone is manual and why the setting is live rather than saved per session.

## Verification

- `npm run test:engines` stays green (no engine change). `cd server && npm test` covers the endpoint and payload.
  `cd web && npm test` covers the helper table and the court-panel spec: type 14 into A → B shows 21, B ชนะ highlighted,
  A ชนะ disabled. Type 21 into A, then 19 into B → A picked. Type 22 → nothing filled.
  The winner-only tap with empty boxes still finishes.
- E2E in a browser against an isolated scratch DB on separate ports (never the owner's dev servers):
  set the group to 15, run a court, type 9 → 15 filled, tap the highlighted ชนะ, and check
  the summary shows 15–9.
- Before deploy: check for undeployed migrations, apply them, then rebuild.
  Commit and deploy only when the owner asks.
