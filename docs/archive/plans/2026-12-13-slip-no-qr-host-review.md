# Unreadable slips: retry and send-to-host — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** A genuine slip is read more often, and one that still cannot be read can be sent to the host.

**Architecture:** `decodeSlipQr` retries on area-averaged smaller copies. The upload route takes `review=1`, which holds an unreadable picture as a `noqr` pending slip through the existing review queue.

**Spec:** `docs/archive/specs/2026-12-13-slip-no-qr-host-review-design.md`

## Global Constraints

- A slip without a readable QR never marks anyone paid by itself.
- No new library, no database migration.
- Retry widths 1000 then 700, only when the image is wider.
- Reference `noqr-<sha256 hex of the file>`; at most 3 unhandled `noqr` slips per LINE account per session.
- New texts go by hand into both `messages.xlf` and `messages.en.xlf`.
- Commits, merge and deploy only when the owner asks.

## Review Focus

- Confirmed then undone `noqr` slip: must still carry the `noqr` warning, not turn into `undone`.
- Same unreadable file sent twice: "already sent", one row.
- `review=1` on a readable slip: normal matching, not held as `noqr`.
- Review request that fails on the network: button stays so the player can try again.
- Non-image bytes with `review=1`: refused, nothing stored.

---

### Task 1: QR retry on smaller copies

**Files:** Modify `server/src/sessions/slips/slip-qr.ts`; test `server/src/sessions/slips/slip-qr.spec.ts`

**Interfaces:** Produces: `decodeSlipQr(image: Buffer): SlipQr | null` (signature unchanged).

- [x] Find a synthetic image the current decoder misses at full size and reads at 1000px (no real slip in the repo)
- [x] Test `reads a QR that only shows up on a smaller copy`: expects `{ bankCode: '004', reference: 'RETRY123' }`; run, expect FAIL
- [x] Implement `shrink(pixels, width)` (area average) and the 1000 / 700 retry
- [x] Run `npx vitest run src/sessions/slips/slip-qr.spec.ts`, expect PASS; re-run the size/quality sweep on the two real slips, expect 0 failures

### Task 2: Server holds an unreadable slip on request

**Files:** Modify `slip-reader.ts`, `slip-payments.service.ts`, `slip-pay.controller.ts`; test `slip-reader.spec.ts`, `slip-payments.submit.spec.ts`, `slip-pay.controller.spec.ts`

**Interfaces:**
- Produces: `SlipReader.readUnverified(image: Buffer): Promise<SlipOcrResult | null>` (null: not a sizeable JPEG/PNG)
- Produces: `submitSlip(code, token, user, image, now = new Date(), options: { review?: boolean } = {})`
- Produces: `WaitingReason` gains `'noqr'`; `POST .../slip-pay/upload?review=1`

- [x] Failing tests: held as `noqr` with OCR amount and never paid; not held without `review`; same file twice → `already-sent`; fourth → `already-sent` with 3 rows; non-image → `not-slip`; readable QR → normal flow; undo keeps `noqr`; controller passes `review=1`
- [x] Implement; `reopenWrite` keeps `noqr` for `noqr-` references
- [x] Run `npx vitest run src/sessions/slips`, expect PASS

### Task 3: Pay page button

**Files:** Modify `web/src/app/core/slip-pay.service.ts`, `web/src/app/pages/slip-pay/slip-pay.{ts,html}`, both xlf; test `slip-pay.service.spec.ts`, `slip-pay.spec.ts`

**Interfaces:** Produces: `upload(code, token, accessToken, file, review = false)`; `review` appends `&review=1`. Button `[data-slip-to-host]`, text `ส่งรูปนี้ให้โฮสต์ตรวจ` / `Send this photo to the host`, id `slipPay.sendToHost`.

- [x] Failing tests: shows only after `not-slip`; sends the same blob with `review`; shows the waiting result; hides on a new pick and after a second `not-slip`; stays after a network error
- [x] Implement
- [x] Run `npm test` in `web/`, expect PASS

### Task 4: Host review line, docs

**Files:** Modify `web/src/app/core/slip-host.model.ts`, `web/src/app/shared/slip-review/slip-review.{ts,html}`, both xlf, `docs/overview.md`; test `slip-review.spec.ts`

**Interfaces:** Consumes reason `'noqr'`. Text `อ่าน QR ไม่ได้ เช็กยอดเข้าในแอปธนาคารก่อนยืนยัน` / `No readable QR. Check the money arrived in your bank app before confirming`, id `slipReview.reason.noqr`.

- [x] Failing tests: `noqr` line; sender pre-filled like `unmapped`
- [x] Implement; `senderWarning` covers `noqr` too
- [x] Update the slip section of `docs/overview.md`
- [x] Run `npm test` at the root and `npm run build` in `web/`, expect PASS
