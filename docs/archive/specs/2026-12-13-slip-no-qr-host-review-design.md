# Unreadable slips: retry, then let the player send it to the host

## Why

On 2026-12-13 ตี๋ (5 tries) and probably ปอม (1 try) got "no slip in this picture" for genuine SCB
slips. A real payer must not hit a dead end.

Cause, reproduced with copies of both slips: the QR library (`jsQR`) misses the QR at some pixel
sizes and JPEG qualities (80 of 420 re-encodes). Reading again at 1000px wide recovered all 80.

## Goals

- A genuine slip is read automatically far more often.
- A slip that still cannot be read reaches the host, by the player's choice.

## Non-goals

- A slip without a readable QR never marks anyone paid by itself.
- No paid slip-verification service, no new library, no database migration.
- No detection of a reused no-QR slip that was saved again as a different file.

## Approaches considered

| | Trade-off |
|---|---|
| A. Retry only | No host work, but any other failure is still a dead end |
| B. Retry, and queue every unreadable image | No extra tap, but wrong photos land on the host |
| **C. Retry, plus a "send to host" button** (chosen) | One extra tap; only what the player insists on reaches the host |

## Part 1: retry the QR read

In `server/src/sessions/slips/slip-qr.ts`, when the first read finds no valid slip QR, read again on a
copy scaled down to 1000px wide, then 700px. A copy is only made when the image is wider than that
size. A slip that reads today behaves exactly as before. Everything after the QR (OCR, matching) still
gets the original image.

## Part 2: send to host

### Player page

After "not a slip", a second button appears under the existing one:

```
ไม่พบสลิปในรูปนี้ ลองเลือกรูปสลิปอีกครั้ง
[ ส่งสลิป ]
[ ส่งรูปนี้ให้โฮสต์ตรวจ ]
```

It sends the same picture again, marked for review. It disappears when another picture is picked. It
is not shown for "too big", rate-limit or network errors. Success shows the existing "waiting for the
host" screen. If the server still refuses the picture, the "not a slip" message stays and the button
goes.

### Server

`POST /sessions/:code/slip-pay/upload?token=…&review=1`, behind the same identity check, size limit and
rate limits as today.

- The picture must be a JPEG or PNG whose size can be read and is within the current pixel limit;
  otherwise "not a slip".
- If the QR reads after all, the normal flow runs and `review` is ignored.
- Otherwise the slip is **always held**, never auto-paid, with reason `noqr`. OCR still runs to
  pre-fill the amount for the host; if it fails, the amount is empty.
- With no bank reference, the reference is `noqr-` plus a SHA-256 of the file. Sending the exact same
  file again is answered as "already sent" (or "duplicate" once handled).
- One LINE account can have at most 3 unhandled `noqr` slips per session. A fourth is not stored and
  is answered "already sent". *(my call)*

### Host and collector review

The slip appears in the existing waiting list with its picture and the line:

```
อ่าน QR ไม่ได้ เช็กยอดเข้าในแอปธนาคารก่อนยืนยัน
```

Confirm, reject and restore work as for any held slip. When the sender's LINE account is not linked to
a player, "sender is" is pre-filled as it is for an unknown sender. *(my call)*

It counts toward "everyone has paid or sent a slip", as other held slips do.

## Accepted risk

Someone can send an old or edited slip saved as a new file. Only the host's check catches it, which is
why the warning asks them to look in the bank app.

## Tests

- A generated slip image that fails at full size and reads after scaling (failing first).
- Review upload: held as `noqr`, never paid even when amount and receiver match; same file twice;
  the cap of 3; non-image refused; readable QR takes the normal flow.
- Pay page: the button appears only after "not a slip" and sends the same picture.
- Review list: the `noqr` line and the sender pre-fill.

## Shipping

Own branch. New texts added by hand to both `.xlf` files. `docs/overview.md` slip section updated.
Merge and deploy only when asked; server and web deploy together, no migration.
