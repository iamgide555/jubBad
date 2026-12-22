# JubBad — overview

A badminton court-pairing app for casual Thai groups. The host pastes the
week's roster out of LINE, the app fuzzy-matches the names against players it
already knows, and then runs the night: each court proposes its own fair
doubles pairing, the host confirms it, plays, and records who won.

This file is the durable part of the project — what it is, what was decided,
and why. It is not a status log: `git log`, `docs/archive/plans/` and
`docs/archive/specs/` record how it got built, and
`docs/archive/2026-09-27-real-host-feedback.md` records firsthand host feedback (all items done, archived);
`docs/2026-09-25-engine-evidence-gaps.md` tracks questions awaiting real-session
evidence. The completed competitor review is in
`docs/archive/2026-09-21-feature-review-and-roadmap.md`.

## The gap this fills

*Revised 2026-09-21. The original premise here turned out to be wrong, and
what it got wrong is the useful part.*

Existing apps (Racket Social, Kiki-match, Badminton Match Manager, Qcourt,
GroupSlam, ShuttleFlow, Shuttl) already solve fair doubles pairing, rotation,
sit-out balancing and cost splitting — well. Rebuilding those is not the point.

This section used to claim that nothing Thai-language existed for running a
session for a group that already exists, and that localization was therefore
the differentiator. That is no longer true, and may not have been true when it
was written. A competitor review on 2026-09-21 found at least three Thai tools
built for exactly this job:

- **T-BAD** (tbadapp.com): free with no paid tier. Imports the roster from a
  pasted LINE message, tags skill levels (ระดับมือ), keeps singles and doubles
  Elo separate, and has fixed pairs, a TV display, voice announcements and
  offline use.
- **PlayMatch**: says it serves 550+ ก๊วน, with paid tiers at 149 and
  219 THB/month. Splits the court fee and shuttle cost, generates a PromptPay
  QR, tracks payments, and shows the live queue on players' phones.
- **BC COURT**: queue, skill-level checks, duplicate-pair checks, shuttle
  stock and a wallet. Tiers at 99, 199 and 599 THB.

Being in Thai and friendly to LINE is now the minimum any competitor offers,
not a moat. What still separates this app:

- **Pairing quality.** Partner and opponent history is counted across the
  group's whole life. The search is exact for up to eight players on court,
  and above that a local search is checked against the exact result on every
  test run (see "Pairing"). The competitors advertise a duplicate-pair check.
- **Thai nickname matching.** It suggests a match but never merges on its
  own.
- **Per-court singles/doubles**, per-court undo, and a rest toggle that credits
  missed games.
- **Correctness.** The server serializes court fills, so no two devices can
  put one player on two courts.

The historical comparison, proposed features and their original priorities
are in `docs/archive/2026-09-21-feature-review-and-roadmap.md`. Later
firsthand host feedback (items A–G, all done) is recorded in `docs/archive/2026-09-27-real-host-feedback.md`.

## Product decisions (and why)

| Decision | Why |
|---|---|
| No bot in the LINE group chat, ever | A posting bot notifies people who aren't even playing that day — spammy. **Narrowed 2026-10-26 (LINE bot, phase 1).** A roster-only bot now exists, and the only things it ever posts are replies to what someone types: a one-line reply to `/link`, and (since 2026-11-16) the bill card for `/bill` / `/บิล`, plus (2026-12-22) the sign-up list for `/list` / `/ลิสต์`. A scheduled weekly template post was never built: `/list` replaced it, since a reply costs no push quota. **Extended 2026-10-28 (host DM).** LINE allows one Official Account per group chat, so a group that already has a bot (most real ก๊วน have ขุนทอง) can never also have this one. The way in for those groups is a direct message with the bot instead of a bot in the chat: the host links their own LINE account once, then DMs or forwards the roster to the bot. A DM is a one-to-one chat, so nothing is posted to or read from any group. The bot's DM replies are free reply messages, never pushes. **Extended 2026-10-28 (host share card).** The summary card is no longer group-only. A group with no bot in its LINE group can still get the card: the bot DMs it to the linked host with a "ส่งเข้ากลุ่ม" button, and the host posts it into the group from their own account (LIFF share picker), so nothing is ever posted by the bot into a chat it is not in. This reverses the earlier "no push to the host DM" decision for this one card (one push per night, approved by the owner 2026-10-28); the DM replies to roster messages stay free reply messages. See "Summary card" under "LINE bot" below |
| No passive "listener" bot | Even listen-only, it technically sees the *entire* conversation; the host's consent doesn't cover the other ~15-20 people in the chat. Bigger trust risk than the convenience is worth for a casual friend group. **Reversed in part 2026-10-26, by the owner's decision, with the retention risk designed out.** For a group a host has linked (opt-in, paid, a host-only code typed into the chat), LINE delivers every message to the server, but anything that is not a roster is dropped before it reaches the database; only roster messages are stored (text, sender id and display name, time), at most the newest 20 and nothing older than 30 days, and the `/link` reply tells the chat exactly that. The owner judged the members fine with it. See "LINE bot" below. **Extended 2026-10-28 (host DM).** The DM path needs no consent from anyone else, because it listens to nobody: the only text it ever sees is what the linked host themselves sends to the bot one-to-one, and the same roster-only filter applies (a DM that is not roster-shaped is answered and dropped, never stored). It exists because LINE allows one Official Account per group, so groups that already have another bot cannot use the group listener at all |
| Import is paste-based | The app's data footprint = exactly what the host explicitly hands over. No infra (no webhook server, no persistent message store) — **that part no longer holds for a linked group (2026-10-26): a signed LINE webhook and a roster-message table exist. The principle still does: start only pre-fills a box the host still reads and parses, and every failure falls back to a plain manual paste.** **A host with nothing to paste (ad-hoc night, no LINE message) can still start a session via "เพิ่มรายชื่อเอง" on the roster screen (2026-09-24) — it lands on the same confirm step empty and reuses the existing manual add field; the principle is unchanged, since a manual roster is still exactly what the host typed in, not something the app fetched or inferred.** **The host DM path (2026-10-28) keeps the same principle: the roster is what the host themselves sent to the bot, it only pre-fills the same box, and a pending roster waiting for a group choice is held at most 10 minutes** |
| No LIFF / LINE Login / LINE platform integration | Paste-based import plus manual share means zero technical touchpoint with LINE's platform is needed. Pure UX polish, addable later. **Reversed in part 2026-10-28 (host share card), and only in part.** One LIFF app exists, used as a *share channel* and nothing else: its one page calls `liff.shareTargetPicker` so LINE sends the summary card from the host's own account. LIFF is not an identity provider here and nothing logs the host in to JubBad; a LINE Login appears only when the page is opened outside the LINE app (an iPad), and only to let LINE's picker run. No JubBad login is required on the host's phone. The reason it exists: LINE does not let a bot's Flex card be forwarded (the owner tried it 2026-10-28), so a forward was not an option. Setup: `docs/line-liff-setup.md`. **Extended 2026-11-16 (host sign-up).** A verified LINE identity can now be *recorded* on a host account: at sign-up (`/line-share/signup`) or when an existing account is linked (`/line-share/link`). The server asks LINE who the LIFF access token belongs to, the same check the slip pay page uses, and it still never logs anyone in: the session is the email-and-password cookie, as before. LINE is only a proof of who is signing up or linking, and what makes the 30-day trial one per LINE account. Design: `docs/superpowers/specs/2026-11-16-host-self-signup-design.md` |
| Per-user accounts for hosts, not player accounts | Administrative screens and writes require signing in as a real user (email + password, session cookie signed server-side). Each user owns the groups they create; an admin role sees and manages every user and group. There are still no individual *player* accounts or profiles — this is identity for whoever runs a session, not for who plays in one. Superseded the earlier one-shared-token design (backlog B12, done 2026-09-12); see the per-user-login design doc for the schema and guard design. **Extended 2026-11-16.** A host can now create their own account (website `/signup`, free plan; or through the LINE bot, which starts the 30-day trial) as well as the admin making one in `/admin`. `POST /auth/register` is open to anyone, so it is limited per address and has a hidden bot-trap field; it sends no email and checks none. |
| Trigger-word LINE bot (reconsidered, still rejected) | The idea: a bot watches the group for a keyword ("Play") then auto-extracts the roster, skipping the manual paste. Rejected on inspection — the LINE Messaging API has no message-history endpoint (confirmed in LINE's docs), so a bot can only look *forward* from when it joins. In real use the roster is posted days before "Play" is typed, so the bot would have to continuously store *all* group messages in a rolling buffer to look backward — that is full passive listening plus retention, the exact risk rejected above, not a lighter trigger-gated version. It also reopens "no infra" and "no posting bot" at once. Revisit only if paste friction proves to be a real dealbreaker; the lower-risk fix for the typing/copying pain is a tap-to-register roster link. **Superseded 2026-10-26:** the owner runs sessions from an iPad that is not logged into their personal LINE, so copying the roster meant logging in and out every week. The design that shipped is not trigger-word: it stores roster-shaped messages only, as they arrive, which is the only look-back LINE allows |
| No cost-splitting / PromptPay QR in-app | KhunThong (ขุนทอง), KBank/KBTG's LINE bot, already does this well — bill split (equal or not), PromptPay QR, and payment verification by e-slip scan, which the planned v1 didn't even have. The host invites KhunThong separately; no integration needed. **Partly reopened 2026-09-21, and narrowed 2026-09-22, not reversed.** The session now records its shuttle count and price, and every Thai competitor leads with a per-person bill. The owner decided the app will *calculate* each player's share and copy it out as text for LINE, under one of three charging models (fair pay, per game, buffet), with an optional host-fee line. The QR, payment tracking and slip checking stay with KhunThong. Built 2026-09-24 (roadmap C3); see "Bill (C3)" below and `docs/archive/specs/2026-09-22-roadmap-c-series-design.md`. The LINE payment card (2026-10-29, see the LINE section) shows an account and each person's amount, but still tracks no payments and checks no slips; those stay with KhunThong. |
| Score logging: final score only, no live scoreboard | Point-by-point, serve indicators and timers are scope creep nobody asked for. A final score per court is low-friction and still bootstraps the match history that future skill/Elo balancing would need |
| Per-group host role (resolved 2026-09-08 decision, built 2026-09-12) | Was: one shared admin token distinguished no one from anyone else — equal power for every holder, including deleting a group, with all-or-nothing revocation. Closed by backlog B12: `Group.ownerId` names one owner per group, `OwnershipGuard` refuses any other host with a 404 (never a 403 — that would confirm the code exists), and disabling one user bumps only their `tokenVersion`, signing out just that person's devices. An admin role bypasses ownership and manages every user and group from `/admin`. Built on a branch and merged into `main` on 2026-09-12 (`559ea5a`). |
| No data-retention/deletion policy (**accepted risk**; since 2026-11-17 a public `/privacy` page states what is kept and how to ask for deletion, and strangers can sign up, so the risk is no longer only about known hosts) | Names persist indefinitely under a group's link code. A host can now export the group as JSON or delete it outright, which covers the practical need without a policy |
| Export and delete require the group's owner (or an admin) to be signed in | They are administrative operations; the client also requires typing the group name to prevent an accidental delete. Revocation is now per-user (disabling one account bumps only that account's `tokenVersion`) rather than the old shared-token design's all-or-nothing. |
| No promoting a waitlisted (สำรอง) player mid-session | The สำรอง list is resolved in LINE *before* the session — a waitlisted player was told not to come, so there is nobody at the venue to promote. The feature would serve a situation that cannot occur. Waitlisted names are still imported and shown, so the host can see who was turned away |
| Court format (doubles/singles) is per court, not per session | Courts are booked and run independently already — the app models a court as its own idle/pending/active lifecycle, not as part of a shared session-wide round. A per-session switch would force every court to the same format even though a host's actual need (a short roster, two people wanting a quick game, a court freeing up with only two waiting) is local to one court |

## Explicitly out of scope

- Multi-sport support — badminton-only, Thai-first. This used to be called
  the moat. Since the Thai competitors above exist, it no longer is; it stays
  out of scope because focus is still worth more than breadth.
- A LINE bot that posts, or that reads or keeps ordinary chat. A roster-only bot exists since 2026-10-26 (see "LINE bot" below); it drops every message that is not a roster before storing anything. A host's DM with the bot (2026-10-28) follows the same rule.
- LIFF / LINE Login as an identity provider. (LIFF is used since 2026-10-28 as a
  share channel for the summary card, and since 2026-11-16 to prove which LINE
  account is signing up or linking; it never logs anyone in. See "LINE bot"
  below.) Note that plain user accounts left
  this list on 2026-09-08 and are now built (backlog B12): per-user login,
  each host owning the groups they create. What stays out of scope is
  *player* accounts — players never log in. The accounts that exist are for
  whoever administers a group.
- Live point-by-point scoreboard.
- PromptPay QR, collecting money and tracking payments — delegated to
  KhunThong. Calculating each player's share is in scope as of 2026-09-22
  (roadmap C3); the QR and collecting the money stay out.
- Individual player accounts. Still out — see the decision table above. Host
  accounts and per-group ownership are no longer on this list; see B12.

## Stack and layout

```
engines/     Pure, dependency-free TypeScript. No framework, no npm deps.
             parser.ts       LINE roster message -> structured data
             fuzzy-match.ts  parsed names -> known Player records
             pairing.ts      roster + history -> court assignments
             Tested with node:test, run via `npm run test:engines`.

server/      NestJS + Prisma + SQLite. Imports engines/ by relative path.
             The engines run server-side, so the server can serialize
             decisions — see "Why the engines run on the server" below.
             Importing engines/ needs tsconfig.build.json's rootDir widened
             to the repo root, which pushes the build output down to
             dist/server/src/ rather than the usual dist/src/. That is why
             nest-cli.json sets an explicit entryFile and why start:prod
             names that longer path.

web/         Angular, standalone components, signals. Talks to the API only;
             holds no business logic and no localStorage state.
```

`npm test` at the repo root runs all three suites.

Data model lives in `server/prisma/schema.prisma` — that file is the source of
truth, so it is not duplicated here. Two shapes worth knowing: arrays
(`Player.aliases`, `Pairing.teamA`/`teamB`) are JSON-encoded string columns
because SQLite has no array type, and court status is always *derived* from
`Pairing` rows rather than stored — `idle` = no open row for that court,
`pending` = a row with `confirmedAt` null, `active` = `confirmedAt` set and
`endedAt` null.

SQLite rather than Postgres: casual-friend-group scale, single-host deployment,
zero ops. Nothing locks that in — swapping to Postgres later is a config
change. Deployment is Docker Compose behind a Cloudflare Tunnel; see
`dockerDeploy.md`.

"Zero ops" stops at backups, because the database is the only thing on the box
that git cannot rebuild. `npm run db:backup` takes a consistent snapshot
through SQLite's online backup API while the API keeps serving — a file copy
would not do, since WAL mode leaves committed writes in a sidecar and copying
three files while they are being written is a torn read. Restores are scripted
too, mostly so that the `-wal` removal cannot be forgotten: leave the journal
behind and SQLite replays it over the restored file. The group JSON export is
deliberately not a restore path — it omits fairness offsets and activation
times, so it can be read but not reloaded.

## How the engines think

### Parser

Heuristic and **lenient, not strict** — real LINE messages vary in spacing,
punctuation and trailing whitespace on empty slots. Two rules matter:

- **Never silently drop or guess.** Anything ambiguous (a 2-digit year,
  Buddhist vs. Gregorian) goes to a `warnings` array; anything unclassifiable
  (หมายเหตุ notes) goes to `unrecognizedLines`. Nothing is discarded.
- **Empty numbered slots are preserved** (`3.` → `{position: 3, name: null}`)
  so slot counts stay accurate before names are filled in.

### Fuzzy matching

Normalized Levenshtein similarity, and **it never auto-links on a fuzzy
match** — only an exact match auto-links. A fuzzy hit is surfaced as a
suggestion ("ใช่ [X] ไหม?") for the host to confirm or reject.

The reasoning is specific to this domain: Thai nicknames here run 2-4
characters (ปอม, ตี๋, เบส). Bigram/Dice similarity is weak at that length —
one edit destroys most bigrams. Because a fuzzy hit only ever *asks* — never
writes anything until the host taps to confirm — the threshold (0.5) is tuned
to catch a real shortening (a previous session's เกียร์ pasted as เกีย the
next time, similarity 0.667) rather than to avoid ever prompting. A missed
prompt silently creates a duplicate player with no rating history; an
unwanted prompt costs one tap to dismiss. This extends the parser's "never
silently guess" rule rather than inventing new tolerance.

**One player can only hold one slot in a list.** A second name resolving to an
already-claimed player is reported as `duplicate` and defaults to being its own
new player, for the host to override. Exact hits claim first across the whole
list, before any fuzzy hit is considered — an exact hit is evidence about who
the player is, a fuzzy hit is only a suggestion, so resolving in list order
would let a suggestion one line higher take the player and demote the real name.

The reason is the same wrong-merge risk arriving by the other door. Hosts
number two people with the same nickname as "ตั้ม (1)" and "ตั้ม (2)";
`normalizeName` strips the note, so both hit the one stored ตั้ม *exactly*,
where the fuzzy threshold never gets a say. Left alone that silently merges two
people into one rating and one partner history, and it also fails hard —
`SessionRoster` and `Waitlist` are unique per player, so the repeated id aborts
the write and the host loses the entire import. The two mistakes are not
symmetric: a spurious extra player is visible and editable afterwards, while a
merge cannot be pulled apart, which is why "same person" is the deliberate tap
and not the default.

### Pairing

Courts rotate **independently, not as synchronized rounds** — whoever finishes
first gets the next match right away. There is no shared "round" object.

How many courts there are is a session-level number, and it is editable during
the evening rather than fixed at import. Bookings routinely change part-way
through — one court from 19:00, three from 20:00 is normal — and the imported
message can only give the session one count. The parser warns when the message
books different counts in different slots, so nobody is left guessing why the
extra courts never appeared, and the host adds them when the later slot starts.
Growing is unconditional; shrinking is refused while an unfinished match sits on
a court above the new count, because those players are physically on that court
and a mis-typed number must not delete a match in progress. There is no
scheduled-availability feature: it would need the session to watch the wall
clock, and a two-tap change covers the actual booking pattern.

Each court can also carry a **name** the host types to match the hall's own
numbering ("7", "หลัง", "A") — a booking for courts 5–7 otherwise means players
hunting for "court 1". The name is display-only: routes, pairings and match
history keep the positional court number, so renaming mid-match never moves a
game, and an empty name falls back to the number. Names live on the session
(`Session.courtLabels`, max 30 characters, no control characters, unique among
the session's courts) and are shown on the dashboard, venue display,
copy-to-LINE text and the summary. Shrinking the court count keeps the removed
courts' names, so a finished match on a removed court still shows the name it
was played under, and after the session ends the host can still rename those
retired courts from the dashboard. Names are rendered as text, never HTML.

Proposing for one court still plans across every idle court and commits only
the one asked for. Solving a court in isolation takes the four least-played and
leaves whoever remains to be shovelled onto the next court together — that
court then gets no choice of players at all, only of how to split them, which
recreates the same opponents whenever two courts finish together. Planning
across the idle courts keeps the per-court flow while giving the engine the
freedom it needs.

**A roster of exactly four per court locks players into fixed fours.** With 12
players on 3 courts each player partners with 3 of the other 11 all night; one
spare player takes that to 7-10. It is not a scoring fault and no weighting
fixes it: in the steady state exactly one court is free at a time, so the only
available players are the four who just walked off, and four players have three
possible splits. The engine rotates all three — the pods themselves never mix.
Reshuffling cannot help for the same reason; dragging a player to another court
is what breaks a pod, as is playing with a spare. See B13 in
`docs/archive/plans/2026-09-05-review-and-v2-backlog.md`, carried forward in
the roadmap.

Arrangements are scored, lowest wins:

```
score = 10 × (times these partners have played together)
      +  1 × (times these opponents have faced each other)
```

**The terms count repeats; they are not yes/no.** This looks like a detail and
is not. Every pair in a 12-player group has partnered at least once by the
second session, so a binary "have they met?" scores every possible arrangement
identically from then on and silently stops steering anything. Measured over
ten sessions that left some pairs together three times as often as others —
which is exactly what players report as "I always play with the same person".
Counting keeps the spread to about one game.

**Counts are measured against the group's floor, not from zero.** Scores are
the excess over the least any pair among tonight's players has partnered (and
likewise faced each other), so the numbers stay small as a group's history
grows. Be clear about what that does: every arrangement contains the same
number of partner and opponent pairs, so subtracting one constant shifts every
candidate equally and never changes which one wins. It keeps the *diagnostic*
score and the balanced-mode trade (one repeat partnership ≈ five rating points)
readable; it does not steer anything.

**Repeat-partner avoidance is the primary goal; opponent balancing is a
secondary soft signal.** In variety mode the two are compared
lexicographically: fewer partner repeats always wins, and the opponent count
only separates arrangements already tied on partners. A 10:1 weighting was
used for this originally and could not actually guarantee it — ten
opponent-repeats outweigh one partner-repeat, and history grows without bound,
so the trade the ratio was meant to forbid became reachable. The weighted
score is still what balanced mode optimises, and it remains useful for
diagnostics. A hard opponent constraint on top of the partner constraint would
risk making sessions with a lot of history unsolvable, since it over-constrains
an already-small namespace.

Two scopes, deliberately different:

- **Partner and opponent history is per-session by default.** Frequent
  attenders otherwise accumulate partner history from attendance alone
  (evidence-gaps G5, 2026-10-01). A group can opt into history across every
  session with `Group.crossSessionHistory` (see "Group switch for history
  scope" below) when spreading variety over the group's life matters more.
- **Games played is this session only.** Sit-out rotation should be fair within
  tonight, not carried over from weeks ago.

**Bad input fails loudly.** The engine checks its arguments before doing any
work and throws rather than coping: a duplicated or empty player id, a
fractional or negative court count, a negative or non-finite count in any
history map. Coping was the old behaviour and it was worse than useless — a
corrupt count made every candidate score `NaN`, no candidate was ever chosen,
and the empty result surfaced as "not enough players". That sends the host
looking around the hall for people who are not missing while the actual fault
sits in the database, unnoticed. The API reports it as `INVALID_SESSION_STATE`
instead. An empty roster is not an error, only an empty round.

**Three pairing modes.** *Variety* is the behaviour described above. *Balanced*
adds a rating-gap term so the two sides come out close in strength. Balance
leads there — one repeat partnership is worth about five rating points — which
is the reason for choosing the mode at all; variety still separates
arrangements that are level on skill. *Custom* hands the whole decision to the
host: proposing a court creates an empty pairing (every seat unfilled) instead
of running the engine, and the host fills seats one at a time by tapping a
player then a seat. Auto-pair fills whatever seats are still empty on that one
court from the normal rotation pool — games played, then longest wait —
without moving anyone already seated or touching any other court. Its
tiebreak among rotation-equal candidates reuses variety's own lexicographic
partner/opponent objective, never ratings: the host is placing people by
hand, and a hidden balance term would quietly pull against the seats they
just chose. The mode is per session and defaults to variety.

**In a custom session, each court has its own sticky mode** (สลับคู่ / สูสี /
ระดับ / เลือกเอง), not just one session-wide choice — `Session.courtModes`,
read via `effectiveCourtMode`. A court left เลือกเอง behaves exactly as
before. A court set to a non-custom mode is planned and filled using that
mode's own queue rule and objective, co-planned only with other idle courts
sharing the same effective mode. The shared waiting list stays games-then-
wait in a custom session regardless, with a hint shown when any court is set
to ระดับ, since that court alone may call out of the order shown.

Reshuffling excludes the split it was asked to avoid outright, rather than
taxing it. A tax has to be larger than any real score difference, and no fixed
number stays larger as a group accumulates history. The exclusion applies to
one split of court 1, not to a whole candidate arrangement, so a legal
alternative always survives — the engine can no longer be forced to hand back
the very split it was asked to avoid.

Sit-out selection is deterministic and outside the weighted score: whoever has
played the most so far today sits, and **among players level on games the
shortest wait sits** — so the longest waiter goes on first. Only a full tie is
broken randomly, which is what the start of a session is, when nobody has
played and everyone's wait began together. Predictable to the host ("they've
played the most, so they sit"), and it matches the waiting list on screen: that
list is sorted the same way, by games then wait, because a queue the engine
ignores is worse than no queue. Each court needs exactly its own configured
size — 4 for doubles, 2 for singles — so a roster that doesn't divide evenly
across the offered courts leaves a remainder sitting out even when the court
count itself isn't the limit.

**One swap for variety (2026-11-06).** That strict queue has a blind spot. Everyone sitting out walked off the same court together, so the next free court has to take them as a block: a trio at 11 players on 2 courts, a pair at 10, the same four at 12. Once they are on one court, the split search can only turn their partnerships into rematches. In a real สลับคู่ night (11 players, 2 courts) two players faced each other 6 times and shared a court in 8 of their roughly 10 games. 15 of the 26 games had three players arriving together from the same previous game. So a games-queued selection now tries trading **one** natural player (a must-pair duo counts as one unit) for one sitter, and keeps the trade only if it scores strictly better on the mode's own comparison. Three limits keep it fair:

- **Same games.** The player coming on has played exactly as many games as the one they replace, so games-played fairness is unchanged.
- **Anchor.** The most deserving player (fewest games, then longest wait) always plays.
- **Rest guard.** Nobody fresh off a back-to-back game is pulled forward (`engines/rest.ts`, measured in games started rather than minutes).

The cost is time. The longest wait grows by about a minute, and someone is occasionally passed over once, but they are then first in line. The waiting list is therefore an order, not a promise, past its first name. Simulated over 40 nights (`engines/evidence/sticky-trio-sim.mts`), pairs facing each other 4+ times at 11 players dropped from about 7 to about 3, with games spread still 1.

Where it does not apply:

- **ระดับ** keeps strict wait order, because hosts asked for "longest wait plays first" (2026-09-27).
- **A reshuffle** re-splits the same players rather than changing who plays.
- **The carry court** keeps its deliberate random fill.
- **Plans of more than 8 players** (three or more courts free at once): the swap is skipped. Courts free up one or two at a time mid-session, and searching every swap of a large plan would stall a propose.

In เลือกเอง the same one-swap limit applies to the empty seats only; host-seated players never move.

**The ±1 level band (C1, the `level` pairing mode) is the one exception to
that predictability.** It is a fourth mode (`variety` / `balanced` / `level`
/ `custom`), not a toggle layered on top of the others — mutually exclusive
with `balanced` and `custom`, owner decision 2026-09-23. A same-level group
gets little from balance-by-rating on top, and a `custom`-mode host is
already placing people by hand with the level badge in view, so band-aware
auto-pair suggestions were dropped from `completeCourt` along with that
choice; `level` mode otherwise spreads partners and opponents exactly like
`variety`. With it selected, who plays is biased toward clustering with
players close to their own level, court by court from an anchor (the front
of the queue; a court's players must stay within one level of *each other*,
not just of the anchor — P- and P+ never share a court around a P anchor),
so the split search downstream actually has same-level groups to work with — `bandOrderedByCourt` in `engines/pairing.ts`. This can
pull a player ahead of, or behind, where plain games-then-wait order would
place them; the only guarantee kept is that the single most-deserving
remaining player is always an anchor, so a rare level waits at most until it
reaches the front of the queue. The waiting list on screen still shows plain
rotation order — the mode's own hint under the segmented control says the
queue may not run in that exact order. `bandBreaks` (a court whose players
span more than one level) is scored right after `groupRepeat`, before
partner/opponent, in both `compareArrangements` and `compareComponents` —
dominant, but never a hard exclusion: a court is never left empty for lack
of a same-level match, and it never makes a round unsolvable.

**Level mode queues by wait time, not games played** (2026-09-27 real-host
feedback) — real hosts run this mode exclusively and only care who has
waited longest, not how many games anyone has had. A far-below player
(fewer than 4 active players, self included, share their ±1 band, and every
tagged player outside it is above them — `isFarBelow`, `engines/levels.ts`)
gets a **carry game** the first time their turn comes after being tagged,
and again every later session where that still holds — a host who doesn't
want that for a regular can retag or handle it by hand.

**A lone eligible newcomer** is forced to partner the highest-level player
still waiting (who may jump the queue for it) against the two longest-waiting
players within ±1 of that partner's level. Reshuffling a pending carry court
keeps the same newcomer and partner and tries new opponents first, a new
partner only if no other opponents exist.

**Two or more eligible newcomers waiting at once** (2026-09-28 real-host
feedback) go on one court together instead — no pro. Up to 4 of the
longest-waiting eligible players join (jumping the queue, same as the solo
case), any remaining seats are filled by players picked uniformly at random
rather than by rotation fairness, and the team split still uses the same
real partner/opponent-variety scoring every other court gets. A 5th or later
eligible newcomer waits for their own next court.

Either shape is locked before the normal search runs, so it can never be
split apart by a swap; everyone else is seated by the unmodified search, and
only the requested court (never a second court in the same propose or
fill-all) ever becomes a carry court. See `engines/pairing.ts`'s
`buildCarryCourt` and the historical design at
`docs/archive/specs/2026-09-27-level-rework-design.md`.

**A level-mode court can be aimed at a half of tonight's roster** (2026-10-07,
real-session feedback: a group split beginner and pro courts by hand). Each
ระดับ court has อัตโนมัติ / มือล่าง / มือบน (`Session.courtTargets`, parsed only
in `server/src/sessions/court-targets.ts`; only read when the court's
*effective* mode is level, so it also works per-court inside เลือกเอง).
อัตโนมัติ is the ±1 band exactly as before. The host reaches for this when the
night is mixed and wants pros playing pros rather than being paired with
beginners; a same-level group leaves everything on auto.

The split is **relative to who turned up, not to the ladder**
(`splitTonight`, `engines/levels.ts`): a group that is all P- to P+ would
otherwise sit entirely in one half of the ladder. The cut is the rung that
leaves the two sides closest in headcount, taken over everyone checked in
tonight (not just who is free this minute, so it only moves when the roster
does); a tie goes to the lower cut, making มือบน the larger side. Untagged
players belong to neither half and fit either court. Fewer than two distinct
tagged levels is no split, and every target then does nothing.

How it steers, and why it is built this way: the engine picks *who plays*
first, then `searchArrangement` re-deals those players across courts, so
biasing selection alone would not form a Low court. `targetMiss` (tagged
players on a court who belong to the other half) is therefore a score
component, compared right after `groupRepeat` and before `bandBreaks` — the
host's explicit choice outranks the soft band — in `compareArrangements` and
`compareComponents`. Selection (`bandOrderedByCourt`) is also biased so the
right people are chosen to play. It is **soft**, like the band: a High court
with too few pros takes the nearest players rather than sit empty. Because
courts are no longer interchangeable once one has a target, the exact
search (up to 8 players) stops fixing the first player to the first court and
enumerates every filling; with no active target the old path runs untouched,
so auto output is byte-identical.

Interactions to remember. A targeted court never gets a **carry game** (it
would seat a far-below player against a court set to exclude them); an auto
court still can. A targeted court's *substitute* (rest/leave swap) prefers
the same half before wait order. **Starvation is the accepted trade-off:** a
targeted court skips the "longest waiter always anchors" guarantee, so if
every court is set the same way the other half stops playing; the host can
always flip a court back to auto, and the dashboard explains the setting
inline. Queued matches, custom courts and manual tap-swaps bypass the engine
and ignore targets, as do สลับคู่/สูสี courts.

**Pair rules are hard constraints above every mode** (host feedback C,
2026-09-30). A host links two group players as คู่กัน (`must-pair`: doubles
teammates or both sit), ห้ามอยู่ด้วยกัน (`never-teammates`: opponents are
fine) or ห้ามเล่นด้วยกัน (`never-same-court`). Rules live on the group
(`PlayerRule`, ids sorted, one rule per pair, at most one คู่กัน per
player) and are edited on the player-roster page; the dashboard can also add
one mid-session (a modal — it creates the same persistent group rule, never a
tonight-only one) and can switch any of them off for tonight only (`Session.disabledRuleIds`) without
touching the group. Rules are host-only — never on the public poll,
display, profile or summary — and are not history: they never feed
`partnerCounts`/`opponentCounts` or ratings.

A rule applies only while both players are active on tonight's roster; if
one rests or is absent the other plays normally, singles included. A คู่กัน
duo is one two-seat unit for sit-out and court choice, ranked by its less
deserving member (by wait alone in level mode). While the partner is on
another court the linked player waits rather than being split off. The
mode still picks the fairest lineup, but only among legal ones
(`engines/pair-rules.ts`), and the engine never relaxes a rule: a court it
cannot fill legally is left unproposed with `pair-rules-blocked` and the
rules touching the players involved — never reported as "not enough
players". Above 8 players a bounded search (100,000 states) that runs out
reports `PAIR_RULE_SEARCH_LIMIT`, which is not proof no lineup exists.
Fill-all fills every court it legally can and names the blocked or
inconclusive ones.

Confirm, auto-confirm, swaps, trades, manual seats and custom auto-pair
all refuse a full court that breaks an enabled rule (`PAIR_RULE_VIOLATION`);
half-filled custom drafts stay editable. A rule added after a proposal
leaves that pending court on screen, flagged, with its auto-confirm
countdown hidden and confirm disabled until the host swaps or reshuffles —
the sweep skips it and keeps confirming other courts. Active matches finish
as they stood.

A tagged player with an enabled คู่กัน link records a carry outcome on
every confirm (`Pairing.carryOutcomes`): the game completes their carry
only if they are far-below at that moment and their teammate is tagged
strictly higher; otherwise it is recorded as not-a-carry so a later roster
change cannot reinterpret it. Unlinked newcomers keep the first-game rule
above. Undoing a confirm clears the outcome. Historical design:
`docs/archive/specs/2026-09-30-pair-rules-design.md`.

**Court format is per court, not per session, and only changeable while a
court is idle.** A host can run doubles on courts 1-2 and singles on court 3
in the same session — set from the toggle in that court's panel, refused with
`COURT_ACTIVE` while a match is pending or active there. Capacity is a sum
over whatever sizes the courts on offer are, consumed in order with no
skipping — `propose` offers the requested court first so it is never starved
by another idle court ahead of it. `fillIdleCourts` instead chooses which
idle courts to offer at all: sorting them smallest-first and taking a prefix
optimizes for *court count*, not *players seated*, and the two diverge once
sizes differ — an idle singles court and an idle doubles court with exactly 4
players free would offer the singles court first, seat 2, and leave the
doubles court empty with the other 2 still benched, when filling the doubles
court instead seats all 4 for the same one court used. Since a court is only
ever 2 or 4, the exact best combination is cheap to find directly, so
`fillIdleCourts` does that rather than sorting and hoping. Enabling singles on
a court that would otherwise be doubles trades throughput for variety — it
seats 2 players instead of 4, and everyone else's rotation absorbs that.

A singles match counts as 1 game played for sit-out rotation, exactly like
doubles, and its two players are recorded as having faced each other — but,
having no partner, it adds nothing to partner history. That also means a
singles reshuffle can only change *who* plays, never *how* the two split:
a 2-player group has exactly one possible arrangement, so `avoidSplit` on a
singles court is routed through the same soft group-repeat signal that steers
courts away from an immediate rematch, rather than the doubles path's hard
exclusion, which would otherwise leave no legal split at all.

A doubles court's `Pairing` row remembers every split it has shown across its
reshuffles, not just the one currently on screen — `shownSplits`, replayed
into `avoidSplit` as an array on each reshuffle. A 4-player court only has
three possible splits at all, so excluding just the current one (the earlier
behavior) let a host bounce between two of the three forever, one real
session's host reported it as `12|34 → 14|23 → 12|34`. Once every split has
been shown, the engine drops the oldest exclusion first rather than giving up
on excluding entirely — that cycles back to the least-recently-shown split
instead of letting the *immediately previous* one repeat.

A wait starts at the latest of the session start, the end of that player's last
match, and the moment they joined or returned (`engines/waiting.ts`, shared by
the engine, the API and both screens). Taking the latest is what stops someone
who arrived an hour late from being owed an hour they were not here for.

**The search is exact when it can afford to be, and local otherwise.** A
court's score reads only within-court pairs, so a court's contribution is
independent of the others — which means that once you know who shares a court,
the best way to split those players into teams can be chosen court by court
and is genuinely optimal, not greedy. All that is left to search is *who
shares a court*, and — for a doubles court — which of the three ways to split
its four into two pairs.

With eight or fewer players on court that space is enumerated outright and the
engine returns a provably optimal round: 315 arrangements for two doubles
courts, fewer for any mix including a singles court. Larger rosters use random
restarts feeding a steepest-descent local search: repeatedly exchange one
player across two courts, keep the best improving exchange, stop when none
improves. A swap only touches two courts and preserves each court's size
regardless of whether the two match, so it works unchanged across a mixed
doubles/singles round; each candidate is scored by re-splitting those two
courts and reusing the rest.

This replaced a fixed 200-candidate random sample, which was measurably weak:
against exhaustive enumeration it never once found the best twelve-player
round in 100 seeded attempts and averaged 41% above optimum. The current
search reaches the optimum in 98 of those 100 runs.
`engines/pairing-quality.test.ts` re-checks that against exhaustive
enumeration on every run, so the engine cannot quietly regress while its
behavioural tests keep passing.

### Ratings

Win/loss Elo (`engines/elo.ts`), replayed over the group's whole history in the
order matches were confirmed — Elo is path dependent, so that ordering is part
of the answer rather than a detail. Ratings are always recomputed, never
stored, so there is no second source of truth to drift.

**Scores are deliberately ignored.** They are optional, so a score-based rating
would be sparse and biased toward whichever hosts bother typing numbers in.
`winner` is a single tap and is recorded on essentially every finished match,
which makes it the honest signal. K is deliberately low (16): a casual group
plays a handful of matches a week, doubles outcomes are noisy, and a rating
that swung hard on one unlucky game would make balanced mode feel arbitrary.

**Singles and doubles are two independent rating tracks**, replayed from the
same rows split by team size (`computeRatingTracks`). A player's singles
rating is never moved by a doubles result or vice versa — they are different
skills, and mixing them would make a rating meaningless for either. A player
new to a format starts at 1200 on that track rather than being seeded from
their rating in the other, since seeding would be exactly the cross-pollution
the split exists to prevent. Balanced mode still picks the track matching
each court's own format, so one round can mix formats correctly.

**A player's skill level (ระดับมือ, C1) seeds their starting rating instead**,
900 + 100 per level from BG (900) to B (1600) — `engines/levels.ts`
`seedFor`. This is not the cross-track pollution the paragraph above rules
out: a level is a human judgement about the person, not a rating carried
over from the other format, so the same seed applies to both tracks. It
fixes the practical consequence noted above — a group's first singles
matches no longer have to be 1200-vs-1200 if the players are tagged. The
seed only ever moves where a player's *own* replay starts from
(`computeRatings`' anchor/seed parameter): a player with no matches yet in
a format still has no entry in the returned map, so a stats page's
null-vs-shown-rating distinction (`singlesRating`) is unaffected. Pairing,
which needs a number for every player on court tonight including one who
has never played, merges the seed in as a default only at the point the
ratings are handed to the engine (`SessionsService.loadRatings`) — never
inside `computeRatingTracks` itself.

A level is host-only: it is never present in a `@Public` response (the
display, the summary, the player card). It only ever appears in
owner-guarded reads (`GroupsService.listPlayersManage`,
`SessionsService.getLevels`, and the dashboard's toggle player panel,
`SessionsService.getPlayerPanel` / `GET /sessions/:code/players`, C1a).

**A level is settable mid-session, not only before the first match (C1a,
owner review of C1, 2026-09-23)** — a host usually cannot judge a new
player's level until they have watched them play, so the roster-review
picker is optional and the dashboard's player panel lets the host set or
edit a level any time. **Setting a level — the first time or an edit —
resets the player's rating to the level's seed at that exact moment; only
matches confirmed afterwards move it.** This is `engines/elo.ts`'s
`RatingAnchor`: `{ rating, setAt }`, replacing the plain numeric seed
above wherever a level can already have been set partway through a
group's history (`player-levels.ts`'s `loadRatingAnchors`, keyed off the
new `Player.levelSetAt` column). `setAt: null` (a legacy row, or a level
set before the player's first match) behaves exactly like the old numeric
seed. The alternative — adding the seed on top of whatever the player
earned while unlevelled — was rejected: those earlier results were played
against a false 1200 baseline (the true unlevelled rating for anyone
without a seed), so they carry no signal about where the level should
land, and letting them accumulate under a level chosen precisely because
the host watched those same wins would double-count them. An edit
(P → C, say) is the same operation as a first assignment for exactly that
reason: whatever the player earned since the last time a level was set is
just as tainted, having been earned under a rating the host has now
decided was wrong. The player's win/loss record (`played`/`won`/`lost`)
is unaffected either way — only the Elo rating resets, never the shown
game count. The player panel shows the rating as a difference from the
seed (`ratingDelta`, e.g. "P +50") rather than the raw number, since a
bare 1350 means nothing to a host without the seed already in their head;
it is exactly 0 the instant a level is set with no games on top of it
yet, and `null` with no level at all (there is no seed to diff against).

### Why the engines run on the server

The engines are isomorphic and were originally called straight from the Angular
app. They were moved server-side for one concrete correctness reason: if two
devices both trigger "start next match" for two different courts at nearly the
same moment, each computes its proposal against its own locally-fetched
snapshot of who is already on a court. If both snapshots are slightly stale,
**the same player can be assigned to two courts at once.** A server computing
the decision can serialize those writes; a client fundamentally cannot.

(That serialization is `server/src/sessions/session-lock.ts`. It is
in-process, which suits the single-container deployment; more than one API
process would need a database-level lock.)

## How a session runs

Routes:

- `/groups/new` — name-only group creation (admin-guarded)
- `/g/:groupCode` — group home: name, settings disclosure, resume and session actions (admin-guarded)
- `/g/:groupCode/start` — roster entry for a saved group, paste or manual (admin-guarded)
- `/g/:groupCode/settings/:section` — share / advanced / manage (admin-guarded)
  The group is saved by name first, so settings and levels can be prepared
  before any roster, and a missing group is "not found", never silently created.
  The host bookmarks `/g/:groupCode` and opens it weekly to resume or start.
- `/s/:sessionCode` — the session dashboard, the host's phone.
- `/s/:sessionCode/display` — read-only, big text, for a venue screen.

The dashboard is one screen of stacked sections, not a wizard, because courts
rotate in a loop rather than moving through a flow once: a roster panel, one
panel per court, and a waiting queue.

Each court runs its own lifecycle — **idle** → *Start next match* proposes a
pairing → **pending**, where reshuffling is free and unlimited and a single
player can be tapped to swap in a substitute → *Confirm* → **active**, then
*Finish* records the winner (or "No result") and frees the court.

**A pending match nobody confirms starts itself after 60 seconds.** Every
edit — reshuffle, swap, a seat filled or cleared, a player rested or brought
back — resets that window, so a host still setting up the court never gets
cut off, and it only fires once every seat is filled and nobody on it is
resting. The confirm it produces is backdated to 30 seconds after the match
last changed, an estimate of when players actually walked on, rather than to
the moment the window closes — so the live timer doesn't start a full minute
behind. Undoing an auto-confirm turns it off for that match; editing the
lineup again turns it back on.

**A court's format — doubles or singles — is a toggle in its own panel,
changeable only while that court is idle.** Restricting it to idle is what
guarantees a live pairing's team size can never disagree with the court's
current setting; the toggle stays visible but disabled once a match is
pending or active, so the host can still see what the court is set to.

**Swapping has two speeds.** Tapping a name means "take this player off, you
choose the replacement", which follows normal rotation and is one tap. Choosing
the replacement yourself is the deliberate version: pick a player up — by the
handle beside their name, or from the waiting list — then drop or tap them onto
whoever they replace. If the player picked up was on another *pending* court,
the two trade places, and both rows are written in one transaction so a
rejected swap cannot leave one player on two courts. A trade is refused once
the far court is confirmed: pulling someone out of a running match would mean
the score being entered no longer belongs to the players it names.

Drag and tap are deliberately both supported rather than drag alone. HTML5
drag-and-drop does not fire on touch at all, and this app is used one-handed at
the court, so drag runs through Angular CDK (which uses pointer events) and the
tap path doubles as the keyboard-accessible route.

**Confirm is the commit point.** History — partner counts, opponent counts,
games played — updates only when a match is confirmed, never when one is
proposed. That single rule is what makes free reshuffling, resting a player and
undo compose correctly without any extra engine work.

Custom mode leans on the same rule for its own extra bit of state: an unfilled
seat is represented as `null` inside `Pairing.teamA`/`teamB`'s existing
JSON-encoded arrays — no new column, no migration. Confirm refuses with
`PAIRING_INCOMPLETE` while any seat is still `null`, which is what turns
"every confirmed pairing has a `null` seat" from a hope into a guarantee
every downstream reader (history, ratings, stats, export) can rely on without
its own check. A half-filled draft can outlive a mode switch back to variety
or balanced — switching mode is a one-column write that never rewrites a
pending pairing, the same principle as resting a player mid-proposal above —
so the seat-editing and auto-pair endpoints are deliberately not gated on the
session still being in custom mode.

Two controls fall out of it. **Rest** excludes a player from future court fills
and back again — one toggle covering a no-show, an early leaver, someone
sitting a few rounds out, and a mis-tap; a player rested mid-match simply plays
that match out. A *pending* proposal they are standing in is a different case:
it is left on screen rather than rewritten underneath a host who may be reading
it aloud, but confirming it is refused, the court panel names them, and either
swapping that name or reshuffling clears it. Both draw only from active
players. Bringing someone back credits them with the games they were
absent for, so they rejoin the rotation rather than jumping it — without that
credit a player enabled part-way through sits on zero games and wins every
draw until they catch up. The credit is for rotation only; the stats table
always shows what someone actually played. **Undo** reverses the most recent step on one court, whatever
it was, so a mis-tapped winner is recoverable even after the next match has been
proposed. It refuses when the players involved have already started elsewhere,
since restoring would double-book them.

The waiting queue shows how long each player has been off court, derived rather
than stored: the wait runs from the latest of their last match ending, the
moment they joined, and the session start. Counting from the session start
alone would tell a player who arrived an hour late that they had been waiting
an hour, contradicting the rotation, which deliberately does not owe them that
time.

**Recorded match duration** is derived from the same two `Pairing`
timestamps: `confirmedAt` (host confirms, players go on court) to `endedAt`
(score submitted, court freed). The live dashboard shows a ticking stopwatch
on the active court; the post-session summary shows each match's duration and
a player's total time on court. Undo reuses this honestly rather than adding
a pause concept — un-finishing a match clears `endedAt` and the timer keeps
counting through the gap, and un-confirming clears `confirmedAt` and restarts
it at zero on the next confirm. There is no cumulative history: elapsed is
always "latest confirm to latest finish."

Partner variety — the app's strongest edge over competitors, per the
2026-09-21 roadmap review — is otherwise invisible to players, so both public
pages surface it as a plain number rather than leaving it as an internal
pairing-quality metric. The session summary shows each player's distinct
doubles partner count for that session (repeats counted once, hidden for a
singles-only player), and the public player card shows how many of the
group's active players they've partnered in the last 30 days. Neither needs a
schema change: both are computed from match data the two routes already load.

The display view shows only *active* courts, so a proposed-but-unconfirmed
pairing never reaches the venue screen. It refreshes every 30 seconds and has
a manual refresh control; neither needs extra server infrastructure such as
websockets.

On the same screen any parsed name, on the roster or the waitlist, can be renamed
(search an existing player or type a new name) or taken off, with one tap to bring
a removal back. A rename to an existing player keeps the parsed text and becomes a
host-confirmed fuzzy pairing, so the server learns the text as an alias the way it
does when the host accepts a suggestion; fuzzy matches are still never linked
without a tap. Nothing is sent until the host confirms.

The roster review screen, before a session is created, also has one search
field for adding someone the paste missed. It finds an existing player (so
their history carries over) or creates a new one. Confirm requires at least
four accepted players (one full doubles court, the default format) — below
that the same field is how a host with no LINE message at all builds a
roster from nothing: "เพิ่มรายชื่อเอง" on the roster screen (`/g/:groupCode/start`) starts an
empty confirm step for the already-saved group; creation happens only at
`/groups/new` (`POST /groups`); `GroupsService.parse`'s create-or-own remains
for older clients only.

A walk-in — someone not on the pasted list — can also be added to a session
that is already running, from a "+ เพิ่มคน" button on the dashboard. The same
search-or-create choice applies: an existing group player (their history
carries over) or a brand-new one. They are credited `gamesOffset` up to
one game behind the highest *real* games-played count among active players
(`REJOIN_GAMES_BEHIND`), the same rotation-fairness credit a returning
(rested) player gets on the way back in (B14), so they join the rotation
instead of winning every draw until they catch up. Real means confirmed
pairings only, offsets excluded: crediting against effective counts let one
credit become the next returner's target, and offsets grew past anything
actually played (session dd55e771, 2026-10-11: 7 games vs 12). One behind, not
level: level queued a late player behind the whole room for a full rotation.
Someone already on tonight's roster, including a resting one, is refused as
a duplicate; the search field points the host at the existing roster chip
instead of creating a second row for the same person.

**Ending a session asks for confirmation.** "จบก๊วน" opens a dialog that also
asks how many shuttles were used and their price. The host
only knows the count once the night is over, so this is asked at the end
rather than tracked per match. Both fields are optional and can be corrected
later from the summary page. The price is stored in satang as an integer, and
null means "not recorded", which is different from 0. The public summary shows
both.

### Closing a forgotten session

- **On-demand recovery:** roster entry checks all sessions for the group, not only the newest. An open session offers resume or an explicit preview and confirmation to close it. Drafts stay intact; no background expiry job runs.
- **Creation guard:** a fresh creation request refuses while any session in that group has `endedAt` null. A retry with the same successful `SessionCreation` key still returns its original session. Group-scoped locking serializes competing creation requests.
- **Unplayed matches:** pending pairings and queued lineups are discarded. Confirmed active matches finish with no winner or scores, count once as played, and retain their recorded shuttle logs and participation history. Completed games and settled receipts stay intact. Recovery can therefore change game-based billing, and the confirmation explains this.
- **Honest duration:** `endedAt` records the actual closure time. `closedWithoutResultAt` marks a recovered match; its separate `estimatedDurationSeconds` uses the rounded mean of positive recorded durations from completed games in the same session, capped to the time since that active game started. Without a sample, duration is unknown. The host never enters a duration.
- **Summary:** estimates and unknown durations are labeled. Known estimates contribute to total play time, with an estimated label; missing durations make totals partial. Measured game averages exclude every recovered match, even if its winner is corrected later. Exports preserve the recovery markers.
- **Consent and retries:** the owner reviews a snapshot hash; game or queue changes require another review. Closing runs in one transaction under the group then session lock, so stale consent or a failed write never partly closes a session. A repeated successful close returns its original end time. Ordinary manual ending still refuses unfinished games.

---

### Lineup queue (host feedback G)

A host with many courts wants to say "these four play next" before any court is
free. `QueuedMatch` holds those lineups, in order; each is a pair of seat
arrays shaped like `Pairing.teamA`/`teamB` (a `null` seat is left for the
engine), so a partial lineup such as "these two together" is as valid as a full
one.

- **A queue entry is not a Pairing.** It never counts toward history, games
  played or ratings; those still change only on confirm.
- **It claims a court when one goes idle.** `propose` on an idle court, and
  fill, seat the first entry whose size fits (`applyQueueToCourts`). A
  re-propose of a court that already holds a pending match is a reshuffle and
  never consumes the queue. Any open seats are completed by `autoPair`, so
  rotation and pair rules apply to the gaps.
- **Queued players are spoken for.** They are excluded from the pool for every
  other court's propose, fill and auto-pair, so the engine cannot spend them
  before their lineup gets a court.
- **A lineup that has gone stale is repaired, not blocked.** A seated player who
  has since rested, been checked out or started elsewhere is vacated and the
  engine fills the seat. A lineup that now breaks a pair rule stays queued and
  the court falls through to the engine.
- **Lands pending with auto-confirm off** (`pendingSince` null): the host chose
  this match deliberately, so the 60s timer does not start it. Any later edit to
  that court resets the timer like any other pending match. Undoing it discards
  the entry; it is not restored to the queue.
- **Players still on a court can be lined up for the match after.** Such a
  lineup is held whole until every player in it is off the courts, then seated;
  it is never seated with the busy player missing. Its free players stay
  reserved meanwhile (the cost of "do not put them anywhere else").
- **Validated at queue time:** players active (resting is refused), not in
  another entry, no duplicates, legal under the pair rules.

The lineups live behind a "คิวล่วงหน้า (N)" button that opens a dialog (a bottom
sheet on a phone); clicking outside or Esc closes it. A lineup is built as a
**local draft and only Save sends it**: saving on the first pick would let a
freeing court take a half-built lineup and would reserve the player before the
host decided. The draft survives closing the dialog until Save, Cancel or Clear;
editing a saved lineup works on a copy the same way. Delete, reorder and
"ล้างทั้งหมด" (`DELETE :code/queue`) take effect at once, since they cannot start
anything (clear-all arms on the first tap and deletes on the second). Players are picked inside the dialog (waiting ones first, those still
playing marked), so lining someone up never needs a scroll to the waiting list.

The waiting list is pinned to the bottom of the screen as a compact tray (about
three rows) until the host scrolls to its natural spot, where it opens up. At
>= 90rem it becomes a sticky left rail instead (one player per row, always full
size) carrying the lineup button and a one-line "ถัดไป: …" preview of the first
queued lineup; the preview is wide-screen only.

### Venues (shared list)

The venue field on roster entry is a search box over one **shared list of
venues across every host** (`Venue`, `GET /venues/search`, logged-in hosts
only). It carries no price, hours or court-fee data. A per-court-hour rate was
dropped here in October 2026 as too hard to define (hosts add courts
mid-session); it came back on 2026-12-22 as one rate per **group** with the
hours editable on the bill (see Bill (C3), "Court fee from a rate").

**Only an exact match links; a similar name is only ever a suggestion.** Same
reasoning as fuzzy player matching: a missed suggestion just makes a duplicate
venue (recoverable by hand in the DB), a wrong auto-merge would be silent and
permanent. "Exact" means equal after `normalizeVenueName` (`engines/venues.ts`):
NFC, lowercased, all whitespace removed, because Thai is often typed without
spaces. The search returns `{ exact, suggestions }`; the web lists the exact
venue first and never selects anything on the host's behalf.

**The client sends venue text, never a venue id.** `SessionsService.createSession`
resolves the text to a `Venue` inside its own transaction (`VenuesService.findOrCreate`,
an upsert on the unique `normalizedName`, so two hosts adding the same new venue at
once end on one row) and stores `Session.venueId`. `Session.venue` keeps the text
exactly as sent, so dashboards, bill text and the display page are unchanged and
public pages still show only a name. A blank or omitted venue links nothing.

**History is not backfilled by the migration.** Existing sessions keep their text
and a null `venueId`. For one host's mapped groups there is a one-off script,
`server/scripts/backfill-venues.mjs` (`--owner <email> --map "<group>=<venue>"
[--dry-run]`, after `npm run build`): every session in a group owned by that host
and named in a `--map` is set to that venue, **overwriting** its venue text; every
other group, and every other host's, is left alone and joins the list when its next
session is created. It is safe to run twice. Dry-run first and `npm run db:backup`
before a real run.

### Bill (C3)

A host-only "คิดเงิน" button on the session summary turns those two fields,
plus the night's confirmed matches, into a per-person amount, copied out as
Thai text for the LINE group — the app *calculates* each share; collecting
the money and checking payment still stay with KhunThong (see the decision
table above). `Session.billConfig` stores only the inputs (model, toggles,
rates, host fee, rounding, and the added/removed/overridden player ids) —
the same recompute-never-store rule ratings and wait times follow — and
`engines/bill.ts`'s `computeBill` derives everything else, in integer
satang, on every read.

Three models, chosen per session: หารตามจริง (fair pay) splits the actual
court fee and shuttle cost, each independently either equally or by games
played; คิดต่อเกม (per game) charges a flat rate per game with an optional
entry fee and cap; บุฟเฟ่ต์ (buffet) is a flat price per person, with
shuttles optionally folded in. **A removed player's share behaves
differently depending on the model:** in fair pay, a cost-based split,
removing someone spreads what they would have owed equally over the
remaining billed players, so the actual cost stays covered; the price-based
models (per game, buffet) never derived their per-person rate from a total
in the first place, so removing or adding someone changes who pays, not how
much each remaining person owes.

**Court fee from a rate (2026-12-22).** A group may save a price per court per
hour (`Group.courtRateSatang`, every plan). It is copied to the session when the
session is created, so changing it never moves an older bill. On a bill not yet
saved, the fee is rate × court-hours, and the hours are read from the session's
own LINE list (`engines/court-fee.ts`), so the host types nothing extra: a week
with 2 courts is right because that week's list says so. Without this, the bill
copied last week's court total and the host had to recompute it.

- **Only the header above player 1 is read.** Real lists carry notes, chat and
  next month's schedule under the names.
- **Doubtful times give a blank fee, never a guess or last week's total**: no
  time line, a slot over 12 hours (12-hour writing such as 11.00-1.00), two time
  ranges on one line, time or court writing that cannot be read (other dashes,
  "3 ทุ่ม", a court line with no time), several time lines where one states no
  courts, or a counted line that spans two others. The usual "no court fee"
  warning shows.
- A single time line with no court count uses the court count the session was
  **created** with (`Session.initialCourtCount`), so closing courts late does not
  shrink the bill.
- A line with no court count that overlaps lines that have one is a summary and
  is not counted twice.
- The bill config keeps the rate and court-minutes it used; the server does the
  multiplication. The hours can be edited (a court added mid-session). A total
  typed by hand drops the calculation; clearing that box brings it back.
- A session without a rate, including every older one, behaves as before. So does
  `computeBill`, which still reads only `courtFeeSatang`.
- If the session runs a different number of courts from its list, the bill asks
  the host to check the hours rather than guessing.

**ตามลูกแบด has a switch (advanced sessions only).** "แชร์ตามต้นทุน" (the
default) splits the recorded shuttle cost over the games and players that used
it. "คิดเต็มต่อคน" charges every player a host-set amount for each *distinct*
shuttle in their finished games: `startingFee + touched x charge + hostFee`,
rounded up to the step. The charge is deliberately a **separate number from the
real shuttle price**: in doubles every player in a game pays the whole charge,
so one shared number would make the host-only margin meaningless. The real
price (and the physical count) stay the cost side of the margin; a blank charge
follows the real price. `full` is rate-based like per-game and buffet, so an
early checkout freezes only the leaver and never changes anyone else's amount.
The basis cannot be changed while a ตามลูกแบด receipt is active (receipts are
frozen on the basis they were quoted under); undo the checkout first. The settings
live in `Session.billConfig` (no migration; older bills read as shared; a client
that omits the new fields keeps the stored values). The bill page edits the count and price directly, through the same
session fields the summary page edits.

**ไม่มา — registered but did not come (fair only, 2026-10-04).** A roster
player who never played can be marked ไม่มา on the bill (`BillConfig.absentIds`,
a toggle: press again to undo). They pay an *equal* share of the court fee —
the court was booked per head, so a no-show cost the group their seat — and no
shuttles, no host fee, no walk-in fee or discount. The share is taken off the
top as `courtFee / people`, and the rest is split over the attendees by the
configured court split, so a by-games court split cannot hand a no-show 0.
Absent people also sit out the shuttle split entirely, even when it is equal.
Distinct from ไม่คิดเงิน (removed: pays 0, their share is redistributed). Only
`fair` has a separable court cost, so the other models ignore `absentIds`;
anyone who played, is removed, or has a settled receipt is also ignored rather
than rejected, so a stored list can never break a bill read. Before this, a
roster no-show was not billed at all unless the host added them.

**A walk-in's surcharge (C2, C3's D7 amendment) is a group discount, not
host profit.** A roster row marked as a walk-in pays a flat fee on top of
its own bill line; `distributeCapped` hands that fee straight back as an
equal discount to every billed, non-overridden player — the walk-ins
themselves included — capped so nobody's amount goes negative, so the total
collected is exactly what it would have been with no walk-in fee at all —
the fee only changes who pays how much of it. That holds for any rounding
step because rounding happens *first*: each person's plain share is ceiled
to the step, the fee is rounded up to a whole step (a 15฿ fee at 10฿
rounding charges 20฿), and the pool is split in whole steps. Rounding after
the discount instead would let the per-person ceiling swallow the discount
while the walk-in still paid the full fee, quietly raising the total. Whether a
row is a walk-in is billing data (`SessionRoster.walkIn`, set from the bill
page), deliberately not surfaced as a badge on the `@Public` dashboard feed
that also serves the venue display.

The copied LINE text is always Thai, regardless of the host's own UI locale
(owner decision) — money going into a group chat is not the place to
localize on the host's behalf. The margin (amount collected vs. actual
cost) is shown to the host only and never appears in that text. The bill
routes (`GET /sessions/:code/bill`, `POST /sessions/:code/bill-config`, and
the roster walk-in mark) are owner-only, like contact data and export, and —
unlike almost every other session mutation — stay reachable after the
session has ended, since a host normally sits down to bill only once the
night is actually over.

**The payment card (2026-10-29) is the second way out of the bill.** Besides the
copied text, an ended session on a LINE-linked group can confirm the same
per-person amounts plus an account in a panel and send them to the LINE group as
a card (see "Payment card" in the LINE section). The two outputs gate
differently, on purpose: the copy-text button still blocks on **any** bill
warning, while the payment panel blocks only on the warnings that leave an amount
undefined and lets the three informational ones through (`EXCESS_CREDIT`,
`UNCOVERED_COST`, `UNRETURNED_SURCHARGE`). On an excess-credit night the panel
can therefore send while copy-text stays disabled; that disagreement is known and
accepted. The collector's own share is not netted automatically: when the person
who receives the money is also a player, mark them ไม่คิดเงิน or override their
amount on the bill.

### Score auto-fill on finish

Hosts type scores on nearly every game, so the live court card fills in the
half that follows from the other. A box left holding the group's game length
minus 2 or less can only be the losing side, so the other box gets the game
length (`Group.gamePoints`: 11, 15 or 21, default 21) and that team's ชนะ is
highlighted, the other one disabled. The host still taps ชนะ to finish.

**Nothing is filled from the deuce zone upward.** The host may type the
winner's score first, and a number like 22 is ambiguous (winner of 22-20 or
loser of 24-22), so both deuce scores are typed. The app also never overwrites
a number the host typed (`web/src/app/shared/score-autofill.ts`).

**The game length is read live, not snapshotted per session**, unlike the
advanced switches: a night played to 11 is handled by changing the group
setting, and that must reach the session already open. It only drives typing
help. The server's result check is unchanged, and the result-correction dialog
stays manual.

### Correcting a finished result

The host can fix a finished game's winner or score from the session summary,
**live or after the session ended** (`POST /sessions/:code/pairings/:id/result/correct`,
owner-only, serialized by the session lock and guarded by `Pairing.revision`
like the shuttle correction). Undo only reaches the latest step on a court and
refuses once the players started elsewhere, so a wrong tap noticed an hour later
had no recovery. Same coherence rules as finishing (`assertCoherentResult`; a
null winner is "no result"). It never touches timestamps, players or the shuttle
log, and sets `Pairing.resultCorrectedAt`, which is public: the recap marks the
game "แก้ไขแล้ว" so a shared link never silently changes. Nothing else needs
rewriting because Elo is replayed on read, and pairing/partner history records
who played, not who won. Undoing the finish clears the mark. The summary's
shuttle log and match list are the entry points; the dashboard links to the
summary while the session is live. Revisions come from the owner-only
`GET /sessions/:code/results`, which works on ordinary sessions too.

### Numbered shuttles (host feedback D)

An opt-in, per-group advanced tool (`Group.shuttleToolsEnabled`, default off,
owner-editable on the group page). The switch is **snapshotted onto each
session at creation** (`Session.shuttleToolsEnabled`): flipping it later only
affects future sessions, and a session that started with it on keeps its
tracking even if the group turns it off. An ordinary session keeps the old
end-of-night flow exactly — one physical count and price, an equal-per-match
`byGames` split — and refuses every shuttle write with
`SHUTTLE_TRACKING_DISABLED`. The same switch will gate E's early checkout.

**What it models.** A `SessionShuttle` is one physical shuttle: a monotonic
display number, unique within the session and **never reassigned**, even when
the identity is voided as a mistake (`voidedAt` is a logical delete), plus a
`usable` flag (retired shuttles stay in history and can be restored). A game
links to the shuttles it used through `PairingShuttleUse` (unique per
pairing/shuttle: going back to the same shuttle within one game is one use).
`Pairing.shuttleLogKnown` separates a legacy or ordinary game, whose use is
**unknown** and never backfilled, from an advanced game recorded as using
**none** (known, zero). `Pairing.lastShuttleId` is the shuttle in hand while
the match is active, and the court's next-game suggestion afterwards.

**Lifecycle.** Confirming an advanced game requires a choice — reuse the
court's last idle shuttle, open a new one, or take another idle shuttle — and
it is written in **one transaction** with the confirmation, so a stale confirm
leaves no orphan identity. The 60-second auto-confirm cannot ask: it reuses
the court's last shuttle if it is still usable and idle, otherwise opens a new
one, under the same session lock (two courts can never be handed the same
shuttle or number). A shuttle can be current on only one active court.
Finish keeps the log. Undo of a confirmation clears the game's log but leaves
the physically opened shuttle in the inventory (so the next new one is
numbered past it); undo of a finish restores the log and re-holds the last
shuttle only if it is still usable and idle. Live switching, retiring,
restoring, voiding and corrections are owner-only, serialized and guarded by
`Pairing.revision`, so a late winner tap and a switch cannot both land. A
finished game's shuttle set can be corrected even after the session ends, and
may name a shuttle that has since been retired (it really was played); only
*live* selection requires usable and idle.

**Totals are derived on every read, never stored.** The distinct-used count
is the number of distinct shuttles across the known logs of confirmed,
finished games — a shuttle reused ten times counts once; unknown games are
counted separately and make the subtotal partial; "nothing finished yet" is
reported as such, never as a complete zero. `Session.shuttleCount` stays the
host's independent physical nightly count: it is never a sum of game logs and
a game edit never rewrites it.

**Billing.** For a shuttle-billing model (fair, or buffet without shuttles
included) on an advanced session, the billed count is the physical count if
set, otherwise the distinct count from a *complete* log of at least one
finished game (a known-empty game is an honest zero; an empty or partly
unknown night is "missing" and blocks copying). `byGames` then shares the one
effective total across **distinct shuttles, then the games that used each,
then each game's players** — a shuttle used in two games is paid for once.
Any unknown game (or known games that reference nothing against a positive
cost) falls back to the old equal-per-match split for the whole session,
never a mix, and the bill says which path ran. The bill read comes from a
single snapshot, so a correction landing mid-read cannot pair old uses with a
new count. `readyToCopy` is false while a required input for the model is
missing (provisional zero-based rows still exist internally); the UI then
hides per-person amounts and the copy button refuses, and `copy()` re-checks.
Explicit zeroes are complete.

**Group switch for history scope.** `Group.crossSessionHistory` (default off,
snapshotted per session the same way) decides whether partner/opponent
history spans every session the group has played or only the current one —
see "Pairing" above.

### Early checkout (host feedback E)

Advanced sessions only (`Session.shuttleToolsEnabled`, D's snapshot): an
ordinary session answers `CHECKOUT_DISABLED` from the API, not just a hidden
button. A player leaving early gets a final amount the host can quote at once,
and it never changes afterwards.

**Three early models, four final models.** An early checkout is priced
`perGame`, `perShuttle` or `buffet` (never `fair`, which splits a whole night).
The whole-session bill on an advanced session offers `fair`, `perGame`,
`perShuttle`, `buffet`; an ordinary session keeps the original three and a new
ordinary session never inherits `perShuttle` (its prefill walks back past those
configs). `perShuttle` = `startingFeeSatang` + the player's share of the
**recorded** distinct shuttles at `Session.shuttlePriceSatang`. A shuttle reused
in two games is paid once, split game then player (the same identity/game/player
split as D). The physical `shuttleCount` is never used to price it, and an
unknown log in a player's finished game blocks that player (the bill warns
`UNKNOWN_SHUTTLE_USE`); a price of 0 and zero games are valid.

**Preview is free, confirm is final.** `POST .../checkouts/:playerId/preview`
changes nothing and returns an itemized quote plus a `snapshotHash` over every
priced input. `.../confirm` runs under the shared session lock, re-reads and
re-prices inside one DB transaction, and refuses `CHECKOUT_STALE` if anything
moved; the receipt and the roster update are atomic. A repeated idempotency key
returns its receipt, never a second charge; racing keys leave exactly one active
receipt (`PLAYER_CHECKED_OUT`). A player on a pending or active court must be
cleared first (`PLAYER_ON_COURT`), and a player removed from the bill must be
restored first. Settled is a ledger fact, not `SessionRoster.active=false`
(which also means resting): the rest toggle consults the ledger, so only
**Undo checkout** (confirm-gated, live session only, kept as an audit row)
brings someone back, with the normal rotation credit. Real-world refunds are
manual.

**Final bill.** Settled receipts are a separate read-only list (never
`removedIds`, which would redistribute their share and lose the payment) and
count once in collected and margin. `fair` credits all settled payments against
court + shuttle cost and splits only the non-negative residual among those still
due; `perShuttle` credits settled payments against the recorded shuttle cost,
**excluding the starting fee a perShuttle receipt embeds** (a flat host charge,
not shuttle money); `perGame`/`buffet` leave others' rates alone. Excess credit,
uncovered cost and walk-in surcharge nobody can take back are shown as warnings
(`EXCESS_CREDIT`, `UNCOVERED_COST`, `UNRETURNED_SURCHARGE`) that keep the bill
from being copied until the host resolves them; surcharges stay a group
transfer, never profit. No checkout data appears on the display, summary or
profile routes.

**Rates are editable from the quote.** The quote step has a "ตั้งราคา" fold that
embeds `app-bill-settings` (`variant="checkout"`), the same component the bill
page renders, so the two cannot drift: for the model on screen it shows exactly
the bill page's settings (per game: rate, entry fee, cap; per shuttle: starting
fee, the แชร์ตามต้นทุน / คิดเต็มต่อคน basis switch, the per-player charge and the
shuttle price; buffet: price and the shuttles toggle) plus a fold with host fee,
walk-in fee and rounding. Never `fair`'s court fee or splits, which an early
leaver is not charged under. Each edit saves at once to the same
`Session.billConfig` / `shuttlePriceSatang` the end-of-night bill reads and
re-quotes; it applies to everyone not yet checked out (a saved receipt stays
frozen) and the basis switch is disabled once a ตามลูกแบด receipt is active. The
fold opens by itself on a 0-baht quote or a missing shuttle price. The bill
page's back link returns to the live session while it is still running.

### Group-owned level ladders (host feedback F)

Every group starts on the built-in ladder (BG, N, S, P-, P, P+, C, B, seeded
900…1600) and stays there until its host explicitly switches. A group may
instead define 1–16 ordered levels (`Group.levelLadder`, JSON of
`{id, name, startingElo}`; null = built-in). Names are trimmed, at most 16
characters (code points), unique ignoring case, no control characters; seeds are
whole numbers that strictly increase with the order. The ladder, its seeds and
every player's level are host-only: no public route, session summary, venue
display or profile carries them.

**Earned Elo is frozen on the player, not looked up by name.** `Player.levelSeed`
is the anchor applied when a level was last set (1200 when cleared) and
`levelSetAt` is when. Rating replay (both singles and doubles tracks) reads
those, never today's name-to-seed table, so editing a ladder cannot move a
rating that was already earned. A real assignment stamps the level's *current*
seed; re-picking a player's current level is a no-op even after that seed was
edited; clearing reseeds 1200. The migration backfilled every existing player
with what the built-in ladder had given them.

**Editing** is `GET/PUT /groups/:code/levels` (owner-only) with
`customize | edit | reset`. The first switch either way (`customize`, `reset`)
clears player *labels* only — never seeds, timestamps or results — because a new
grading system is never guessed to mean the old one, even when names look alike.
Within a custom ladder, `edit` identifies levels by stable id: a rename (or a
swap of two names in one save) migrates assigned labels from a snapshot, a
reorder or seed edit moves nobody's anchor, a new level assigns nobody, and
removing a level someone holds is refused (`LEVEL_IN_USE`). Saves are
revision-checked (`LEVEL_LADDER_STALE`) and refused while *any* session in the
group is open, unstarted included (`LEVEL_LADDER_ACTIVE_SESSION`); the check,
the revision bump, the ladder write and the label updates are one transaction
under a group-scoped lock that session creation and every level-bearing write
also take.

**Every level write carries the revision it was chosen from** (group player
edit, one-field edit and dashboard panel, roster review at session creation,
walk-in) and is validated against the owning group's ladder before anything is
written: a stale tab is refused even when the new ladder reuses its label
(`LEVEL_LADDER_STALE`), an unknown name is `LEVEL_UNKNOWN`, and a refused write
leaves no session, player or tag behind. A contact-only player edit leaves the
tag alone. The pairing engine takes the group's ladder explicitly for the ±1
band and carry rules; a stored label the ladder lacks stops pairing with
`LEVEL_DATA_INTEGRITY` rather than reading as untagged, and corrupt stored
ladder JSON is `LEVEL_LADDER_CORRUPT`, never the built-in default. Built-in
levels keep their definitions in the picker; custom names show alone.

### Group dashboard

Each group can publish one public page, `/d/:token`: past sessions (each
linking to its existing summary) and all-time participation standings. The
host creates the link once from the group page and pins it in LINE, so the
summary no longer has to be pasted after every session.

**The credential is a random `Group.shareToken`, not the group code.** A group
code is chosen by the host ("pailin-thu") and is guessable; a public page keyed
by it would expose any group's history to anyone who guessed the code. The token
is created on demand, is idempotent (sharing twice returns the same link, so a
double-tap cannot break the pinned one) and revocable (stopping the share 404s
the link at once; sharing again mints a different token). Deleting the group
deletes the token with it.

**Standings are participation-only: sessions attended, then games played.**
No rating, level or win/loss appears and names do not link to the player card.
A public ranked skill list would put the weakest players in front of the whole
chat; levels are host-only for the same reason (see Ratings). "Attended" means
in at least one *confirmed* match that session, so a rostered no-show does not
count, and a proposed match counts for nothing, the same rule as the archive.
Standings are all-time, consistent with partner history; a recent-window toggle
is deliberately not built until members ask for it.

**The summaries it links to are the existing public pages, unchanged.** They
carry per-player win/loss and the group code, and the summary payload includes
player ids (the host-only copy-link button builds player-card URLs from them).
So "participation-only" describes the dashboard page itself, not everything one
tap away. Accepted on purpose: the audience is the LINE group that already
received every summary pasted, so the dashboard adds convenience, not reach.
What it does not give is revocation of anything already seen: a session
summary link has no revoke, with or without this page. If that ever matters,
the fix is a reduced public summary, not a change to the dashboard.

A session the host never ended would read "playing now" forever, so an unended
session older than a day is shown as finished (display only; nothing is
written).

The session list shows the newest 30. An ended session nobody played is left
out; a live one is always shown and links to the public venue display.

### Plans

Paid features are gated by the **group owner's** plan, set by hand by an admin
(`PUT /admin/users/:id/plan`) or started as a 30-day trial when an account first links LINE (see
"Trial" below); there is no payment provider. Tiers and what each
unlocks: `docs/2026-10-06-pricing-tiers.md`. Pure rules live in
`server/src/plans/plan.ts`; `PlansService` resolves a group's or session's plan
from its owner at read time.

**Fields on `User`:** `plan` (`free` | `host` | `club`) and `planRenewsAt`
(nullable). An admin enters the renewal date as `YYYY-MM-DD`, stored as the end
of that day in Bangkok (`23:59:59.999+07:00`), so a plan paid through the 19th
works all of the 19th. An impossible date such as 2026-02-31 is a 400.

**`effectivePlan` is derived, never stored per feature.** A plan lapses to free
once `now > planRenewsAt`; `planRenewsAt = null` never lapses. An owner with
role `admin` is club whatever the column says, an ownerless group is club
(production never has one, and existing fixtures rely on it), and an unknown
plan string reads as free. `User.disabled` is never touched by plan code.

**The column defaults to `club`, so the deploy is dormant for existing users.** Every
existing user keeps today's behaviour until an admin deliberately sets a lower plan. Accounts
that sign up themselves are created on `free` explicitly and are the first ones to meet the
locks; the column default itself never changes.

**Refusals are 403 with a code:** `PLAN_REQUIRED` (with `requiredPlan`) when a
paid thing is switched on from too low a plan, and `GROUP_LIMIT` (with `limit`)
when creating a group past the plan's cap (free 1, host 3, club 10; admins have
none). Gating blocks turning a paid thing on, never turning it off and never a
running session's state, and public routes are never gated. There are exactly two
lapse exceptions, below: a group past the cap is paused, and pair rules stop in a
session created on free. One public route is gated by ruling: `GET /groups/:code/players/:playerId/stats` is `@Public()` and
plan-gated by ruling, because it exposes ratings (it answers 403 `PLAN_REQUIRED`
and the profile page shows a calm "stats aren't available" message, not a
host-facing upgrade prompt). `GET /groups/:code/plan` reports the owner's effective plan, so an admin opening
a free host's group is gated as that host.

**What a free plan cannot switch on (403 `PLAN_REQUIRED`):**

| Area | Gated (turning it on / writing it) |
| --- | --- |
| Group routes | level ladder `PUT /groups/:code/levels` for `customize` and `edit` (`reset` back to the standard ladder and the per-player level edit stay free); share `POST`; shuttle tools and cross-session history turn-on; rules `POST`/`PUT`; player stats (the one public route that is gated) |
| Session controls | session mode `balanced` / `level`; per-court mode other than `custom`; court target other than `auto`; lineup queue add/replace |
| Session snapshots | `shuttleToolsEnabled` and cross-session history are snapshotted **off** for a free owner at session creation |
| Bill extras | `POST bill-config` that sets a non-zero `hostFeeSatang` / `walkInFeeSatang` different from the stored value, or adds an id to `absentIds` (ไม่มา) not already stored; zeros, the stored value re-sent, and fewer ไม่มา marks pass |

**Shaping instead of refusing (free):** ratings come back `null`, including the
session dashboard's per-player `ratingDelta` (`getPlayerPanel`, resolved from the
owner at read time); the archive list (`listSessions`) and the owner export
(`GET /groups/:code/export`, never refused) are limited to the last 30 days
(`FREE_ARCHIVE_DAYS`). The export windows *sessions* by `createdAt`, and each
session carries its own matches, checkouts and shuttles, so those are windowed
with it; players, aliases, rules and the level ladder are always exported in full,
and a paid owner's export is unchanged. Elo
always replays the full history; the 30-day filter never reaches
`finishedMatches()` or any `computeRatingTracks` input. A bill prefilled from an
earlier session (`configSource` `previous` or `default`) has the host fee,
walk-in fee and ไม่มา stripped (`withoutPaidExtras`, applied in
`loadBillSnapshot`, so the echoed config, the bill and checkout quotes agree).
The plan is judged **at session creation** (`effectivePlan(owner, session.createdAt)`),
so a host plan that lapses mid-night does not change a running session's
prefilled bill;
a `saved` config is running state and is never altered on read. The default
config's walk-in fee (2000) therefore reads as 0 on a free session.

**Group limit:** free 1, host 3, club 10, checked on group creation; admins none.

**Deliberately never gated:** switching to `variety` or `custom`, a court to
`custom`, a target back to `auto`; turning shuttle tools or cross-session
history off; deleting a rule, stopping sharing, clearing or deleting lineups; resetting a custom level ladder to the standard one (a lapsed host is never stuck on a custom ladder);
level tags and the player-level edit; rename, aliases and contact edits; fair /
per-game / buffet models, rounding, remove or add person, and the plain shuttle
count and price; `GET /sessions/:code`, display, summary and an issued
`/d/:token`; and anything in a session already running (a lapsed host keeps
proposing and confirming in สูสี). **Judged at session start (2026-11-17).** What a
night reads about its own state (the player pay page and slips, the summary and payment
cards, `/bill`, and the dashboard's rating deltas while the night is running) uses
`PlansService.planForSessionRead`: the better of the plan the night began under and the plan now,
but only for `SESSION_PLAN_GRACE_DAYS` (3) after it ended (from when it began, if it never ended), so a
plan or trial that runs out at midnight does not shut the pay page on a night that began while it was
paid, and one old paid night cannot keep its LINE cards free for ever. Turning a paid option *on* (queue,
mode switch, bill extras) still needs the plan now.

**Lapse: two things that stop** (decided 2026-10-26, reversing "never trap" for
these two cases only). Data is still never deleted.

- *A group past the cap is paused.* An owner's groups are ranked by night in
  progress (a group with an unended session comes first, so a night being played
  is not paused just because another group started a session more recently),
  then newest session, then newest group, then code (`rankForCap`); the first
  `GROUP_LIMIT[effectivePlan]` stay usable and the rest are **paused**. The rank
  is re-read on every call (nothing is stored), so deleting a group or renewing
  the plan unpauses the next one at once. A paused group still opens, exports,
  renames, deletes and cleans up, and a session already running in it carries on
  (propose, confirm, finish); it just cannot start a new session:
  `POST /sessions` answers 403 `GROUP_PAUSED` (with `limit`), also for an admin
  (gated as the owner); a non-owner host gets the usual 404 first, never the 403,
  so the response cannot reveal another host's plan. An admin owner and an ownerless group are never paused.
  `GET /groups` rows carry `paused`.
- *Rules stop steering in a session created on free.* `loadEnabledRules` returns
  nothing when `effectivePlan(owner, session.createdAt)` is free. This is the same
  creation-time *instant* the bill prefill uses, but it is evaluated against the
  owner's *current* plan row, not a stored snapshot (shuttle tools and cross-session
  history are snapshotted on the session). A plain lapse therefore never changes a
  running session, but an admin editing the owner's plan or renewal date to an earlier
  one mid-night does turn that session's rules off, and a renewal turns them on for
  sessions created during the lapse. Accepted 2026-10-26 to avoid a migration. The rules stay
  stored and listed (an upgrade brings them back for later sessions); a session
  created while the plan was paid keeps its rules for the whole night, even if the
  plan lapses mid-night. `GET /sessions/:code/rules` reports `rulesActive`.
- *The shared `/d/` dashboard link stays live;* only new shares are blocked.

**Plan facts the web reads.** `GET /groups/:code/plan` returns `{ plan, renewsAt,
lapsedAt, paused, archiveHidden, trial }`: `lapsedAt` is the renewal date of a paid plan
that has run out (null otherwise), `archiveHidden` the number of sessions the free
30-day window hides. `GET /plans/me` returns the signed-in user's own `{ plan,
renewsAt, lapsedAt, groupCount, groupLimit, upgradeUrl, trial, trialAvailable, linkUrl }`
(`groupLimit` is null for an admin; `trial` says the Host plan is the free trial, so notices say
"trial" instead of "renew"); it names no group, so `OwnershipGuard` allowlists that one path.
`upgradeUrl` is `UPGRADE_CONTACT_URL` when it is a well-formed `https://` URL and
null otherwise; the web then shows the contact as text only. Admin user rows carry
`groupLimit` too.

**What a free host sees (web).** Every lock is one line plus a "ดูแพ็ก⁠เกจ" button
that opens one shared **upgrade sheet** (what Host adds, and the contact link or
text). Planning surfaces show paid options locked (greyed with a "needs the Host
plan" note): the session mode toggle, the bill extras (one lock per group of
extras, not per field or per person), the level-ladder entry buttons, and the
roster page's add-rule. The group settings list greys a row (badge
"แพ็ก⁠เกจโฮสต์") only when its page would have nothing a free host can do: share with no link
yet, advanced with both switches off, levels on the standard ladder; a locked row is a
button that opens the upgrade sheet, and a row that holds paid data stays a link so
it can be cleaned up. A switch that is stored ON but snapshots off on free is drawn
muted with a line saying so (and the group-home badge reads "ปิดในแพ็ก⁠เกจฟรี"). The
busy live court screen hides paid-only controls instead of locking them (per-court
mode and target, add-rule, the lineup-queue buttons), each staying visible while
something paid is already in use (a court on a paid mode or a non-auto target, a
non-empty queue). A one-way switch away from สูสี/ตามระดับ confirms inline and names
the mode being given up. A failed or unloaded plan hides and disables nothing.

**Notices.** Group home and the roster-entry page show one calm line above the
content: *paused* (a group past the cap, which also replaces the roster form),
*lapsed* ("Plan ended <date>; new rounds use the free plan", shown for 30 days after the
lapse so a host who chose not to renew is not nagged forever), or *ending soon* (within
5 days of the renewal date, naming the plan), in that order of precedence. They are **not**
on the live dashboard: courtside is the wrong place for a line the host cannot act
on. The landing page shows "ก๊วน n/limit" and a locked create button at the cap
instead of failing after a name is typed, and a พักไว้ badge on a paused group.

**Word joiner.** Every "แพ็ก⁠เกจ" in the web copy carries U+2060 between "แพ็ก"
and "เกจ" so a Thai line never breaks inside the word.

**Trial (2026-11-16).** The first time an account gets a LINE link it is given the Host plan for 30 days
(`plan = 'host'`, `planRenewsAt` = the last millisecond of the Bangkok day 30 days later, the same
end-of-day form the admin plan form stores). It runs out through the ordinary lapse above: nothing new is
built for the end of a trial. The rule lives in `server/src/plans/trial.ts` and `TrialService.applyOnLink`,
and is applied inside the transaction that sets `User.lineUserId`. A trial is given only when all three hold:
no `TrialRecord` holds this LINE id, none holds this user, and the user's effective plan is free (so an admin,
or an account on a never-lapsing `club`, is never touched; a lapsed paid plan counts as free). `TrialRecord`
is never deleted, so a deleted or unlinked account cannot earn a second trial, and `userId` becomes null if
the user is deleted. `User.signupSource` (`admin` | `web` | `line`) only feeds the admin list. `User.plan`'s
column default stays `club`: only self sign-up sets `free` explicitly. `GET /plans/me` reports
`trialAvailable` (free, no LINE link, no trial yet, and a LIFF link to send them to) and `linkUrl`; the
landing page and the upgrade sheet offer the trial from them.

### LINE bot (phase 1, plus host DM)

Design: `docs/archive/specs/2026-10-26-line-bot-roster-design.md` (host DM path:
`docs/archive/specs/2026-10-28-line-host-dm-roster-design.md`); build plan:
`docs/archive/plans/2026-10-26-line-bot-roster.md` (finished and deployed 2026-10-26). Phase 2, a
weekly auto-post of the template, was never built: `/list` below replaced it, because a reply costs
no push quota.

**`/list` and `/ลิสต์`** (2026-12-22, `docs/superpowers/specs/2026-12-22-list-command-and-court-rate-design.md`)
reply with the week's sign-up list: title and date, venue, times and courts, the players marked ขาประจำ
(`Player.regular`), and empty places. Defaults live on the group (`defaultVenue`, `playDays`,
`listSlots`, `listSize`), edited under ลิสต์และค่าคอร์ท. `engines/list-post.ts` writes it;
`server/src/line/line-list.service.ts` decides what to answer.

- The suggested date is the next play day in Bangkok time, today only before the first start. The host
  confirms it, picks another on LINE's date picker, or types `/list 24/12`.
- The bot saves what it wrote as `LineStarterList`, one per group and date, so it knows that date has a
  list. **It is deliberately not a `LineRosterMessage`**: the start page's "latest roster" must never be
  replaced by an empty list.
- A second request for the date shows the current list: a member's captured post beats the saved one.
  สร้างใหม่ rewrites only the saved one, so a member's post still shows until someone posts the new list.
- Linked groups on Host and above, silent otherwise. In the group, prompts are one text line with quick-reply chips, not cards, so other members are not disturbed (the host chat keeps cards); an existing date answers with who started it plus ดูลิสต์ / สร้างใหม่ instead of reposting the list. One question and one answer per date per 10 seconds (short on purpose: a longer one made a repeated `/list` look dead).
  A linked host can also type it in the bot chat, for groups with direct messages on; every tap there
  rechecks ownership, the switch and the plan. In a group the group always comes from the LINE group,
  never from button data.

A host links a group to its LINE group from `/g/:code/settings/line`: the page makes a one-time
code (6 characters, 10 minutes, stored only as a SHA-256 hash), the host invites the shared bot
into the LINE group and types `/link <code>` there. The bot replies with what it keeps. A wrong or
expired code gets one generic Thai reply (it never says which); a sender who has failed 10 times in
15 minutes gets no reply. One LINE group per JubBad group and the other way round.

- **Webhook** `POST /line/webhook` is `@Public` but authenticated by LINE's HMAC signature over
  the raw body (`rawBody: true` in `main.ts`). Unconfigured (`LINE_CHANNEL_SECRET`,
  `LINE_CHANNEL_ACCESS_TOKEN`) it answers 503. One failing event never turns the batch into a
  non-2xx.
- **Capture** keeps a message only when `isRosterMessage` says so (`engines/line-roster.ts`: at
  least 3 numbered lines **and** a header with a date, venue or time slot, so a numbered rules post
  never becomes "the newest roster"), and only for a linked group whose owner is on a paid plan
  right now. Stored: text, sender LINE id and name (null for members on LINE for PC, who have no
  user id), LINE's event time (never arrival time). Kept: the newest 20 per group, nothing older
  than 30 days, swept every 6 hours. An edit follows the stored text, an edit that stops being a
  roster removes it, and unsend removes it.
- **Start** (`GET /groups/:code/line/latest-roster`) pre-fills the paste box only on a fresh start:
  no restored draft, nothing typed, still pasting, group not paused. It never parses by itself. A
  roster older than the last finished session (or older than 7 days when there is none) shows a
  warning. A newer list that arrives later is offered, never swapped in; taking it can be undone.
- **Plan:** Host and up. Creating a code and redeeming it need a paid plan; capture and the
  latest-roster read stop the moment the plan lapses, with the link kept. A lapsed group shows the
  settings row as "paused" with Unlink as its only action, and resumes by itself on renewal
  (derived from the plan, never stored). Unlink and status always work.
- **Unlink and delete** ask the bot to leave the LINE group (best effort). **Unlink** (and the bot being
  removed from the chat) forgets only what the chat gave us (stored roster messages, link codes) and clears
  the link, so re-linking means inviting the bot again; the settings page says so. Player-to-LINE-account
  links, the group's account list and the slip records **stay** (changed 2026-11-16, see "Lifecycle"
  under the slip payments section). **Deleting the JubBad group** still erases everything.
- **Host DM path (2026-10-28):** the way in for a group that already has another bot (LINE allows
  one Official Account per group chat; see "One bot per group" below). The LINE settings page
  (`/g/:code/settings/line`) shows two cards, "กลุ่ม LINE" (the bot in the group) and "แชตส่วนตัวกับ
  บอท" (this one), each with an on/off tag; they work independently and together. The host links
  their own LINE account to their JubBad **user** once: the DM card makes a one-time code (6
  characters, 10 minutes, single use, SHA-256 hash only, one live code per user so a new one voids
  the old; kept in its own table, separate from the group code), the host adds the bot as a friend
  and DMs `/link <code>`. A wrong, expired or group-flow code, or a LINE account or user that is
  already linked, all get the same generic failure reply, throttled by LINE user id like the group
  flow. **Each group opts in separately** (`Group.lineDmEnabled`, a switch on that group's card;
  owner decision 2026-10-28 after the first real-phone test, when an account-wide link offered a
  group the host never chose): the code remembers the group whose page asked for it, so linking
  also switches that group on, and every later group is switched on by hand. Only a linked account
  can be switched on. The routes are group-scoped (`/groups/:code/line/host`), so ownership is the
  existing `OwnershipGuard` and the guard needed no change. Then the host DMs or forwards a roster
  to the bot: only roster-shaped text (`isRosterMessage`) is ever stored; anything else gets a
  reply saying it does not look like a roster and is dropped, and a stranger who has not linked
  gets a "link first" reply and nothing is kept. **With one group switched on** the roster is
  stored for it at once, with a reply naming the group, however many groups the host owns. **With
  two or more switched on** the host is asked which one with Quick Reply buttons, every time
  (owner decision: no "remember my last group", ask only when more than one group could take it).
  With none switched on the bot says where to switch one on. The roster waits as one
  `LinePendingRoster` per host (a newer DM replaces it) for 10 minutes; the postback carries only
  the pending id and group code, never the roster text. A tap is refused with one generic "send it
  again" reply, storing nothing, when it comes from a different LINE user, after expiry, after a
  newer DM replaced it, or when the group was deleted, transferred, switched off or lapsed
  meanwhile. A chosen roster becomes an ordinary `LineRosterMessage` (sender name null, `direct`)
  and start pre-fills from it exactly as for a group capture, with the sender line saying it came
  by direct message; the per-group limits (newest 20, 30 days) are unchanged. Plan: Host and up.
  Creating a code and switching a group on need the group owner's paid plan, and redeem re-checks;
  capture is judged on the chosen group's owner plan at read time: a lapse stops capture and keeps
  the link and the switches. Switching a group off is always allowed and deletes the rosters that
  group captured by DM; unlinking the account (the button on the DM card, always allowed) switches
  every group off, deletes those rosters and clears the pending roster. Every reply is a free
  reply message, never a push (the one exception is the end-of-night summary card, below), and the webhook never logs message text or codes. Bot replies are
  Thai only.
- **Fallback:** every failure (no bot configured, LINE down, nothing captured, lapsed plan) leaves
  the plain empty paste box, exactly as before.
- **Summary card** (`docs/archive/specs/2026-10-27-line-bot-summary-card-design.md`): ending a
  session on a linked, paid group can post a Flex card to the LINE group with the night's totals
  (group, date, venue, players, games) and one "ดูสรุป" button to the public summary page, so
  members who never saw the old Announce can find it. A checkbox in the จบรอบ dialog decides per
  night; its starting state is the group's LINE setting (default on). The end is settled first and
  never fails because of LINE: the push runs after the session lock is released (the response waits
  at most the 3 second LINE timeout for it), and any failure is only reported (`lineSummary` in the
  response, shown on the summary page). One card per session: a send claims
  `Session.lineSummaryClaimedAt` (a claim older than 30s counts as abandoned), `lineSummarySentAt`
  is set only after LINE accepted the push, and a failed push gives the claim back. Every push
  carries an `X-Line-Retry-Key` derived from the session code, so a timeout whose answer was lost can
  be retried without a duplicate (LINE answers 409, read as sent). The owner's summary page offers
  "ส่งการ์ดสรุปเข้ากลุ่ม LINE" for an ended session until a card has gone out. The card writes the stored
  yyyy-mm-dd date as a Thai date, and clips the group name, venue and date to 60 characters
  (host-typed text must not push the card past LINE's size limit). The group settings switch for the
  default shows only when `PUBLIC_APP_URL` is set (`summaryAvailable` in the LINE status). A card
  posted into a group is a push, so it counts once per member against the shared monthly quota
  (about 86 messages a month for a 20-member group playing weekly; the weekly post will share the
  same quota). Needs `PUBLIC_APP_URL`; unset means no card.
- **Summary card to the host's DM (host share card, 2026-10-28)**
  (`docs/archive/specs/2026-10-28-line-host-share-card-design.md`; setup in
  `docs/line-liff-setup.md`). The card used to be group-link only. A session now has one *target*,
  worked out at request time: **`group`** when the group is linked to a LINE group (`lineGroupId`)
  and `lineGroupRosterOnly` is off; otherwise **`host`** when `lineDmEnabled` is on and the owner
  has linked their own LINE account (`lineUserId`), so the bot DMs the owner the card; otherwise
  **none** (no checkbox, no push). One card, one place. **Roster-only** defaults off; when on,
  neither summary nor payment cards are pushed into the group. Without a ready host DM route,
  no card is sent and there is no fallback or error message (owner decision 2026-11-04;
  `docs/superpowers/specs/2026-11-04-line-group-card-switch-design.md`). Roster capture and `/link`
  replies remain unchanged; the setting survives unlink and re-link.
  **Any future bot post into the group must respect `lineGroupRosterOnly`.** A *reply* is not a post: `/bill` and
  `/บิล` typed in the LINE group are answered even in a roster-only group (free, and only on request). See
  `docs/superpowers/specs/2026-11-16-line-bill-command-design.md`.
  Both targets need a paid (Host and up) owner plan, read at send time, and a finished game.
  The host target also needs `LINE_LIFF_ID` (and `PUBLIC_APP_URL`); without it the host target is
  off and group-linked groups with roster-only off behave exactly as before.
  - **One push to the host's DM per night.** This reverses "no push to the host DM" from the
    host DM design, for this one card only (owner decision 2026-10-28). A one-to-one push counts
    once against the monthly quota, not once per group member. Exactly-once reuses the same claim,
    `lineSummarySentAt`, retry key and 30-second stale-claim rules; a session has only one target,
    so one marker is enough. If the group's target changes after a send, the old marker still reads
    "sent" and no second card goes out. A host who blocked or unfriended the bot reads as `failed`.
  - **The DM card** is the ordinary card plus a second button, "ส่งเข้ากลุ่ม", linking to
    `https://liff.line.me/<LINE_LIFF_ID>/<sessionCode>`; "ดูสรุป" stays first. Without the share
    link the card is byte-identical to the group version.
  - **Why LIFF and not a forward.** LINE does not allow a bot's Flex card to be forwarded; the owner
    tried it 2026-10-28. So the button opens a LIFF app whose page (`/line-share/:sessionCode`, also
    reached as `/line-share?liff.state=%2F<code>` on LIFF's first redirect) fetches the card and
    calls `liff.shareTargetPicker`, so the card goes out from the host's own account into any group,
    including one that already has another bot. LIFF is only a share channel here: not an identity
    provider, and no JubBad login is needed on the host's phone (outside the LINE app LINE asks for
    its own login so the picker can run). The LIFF SDK loads only on that page.
  - **Public share-card endpoint.** `GET /api/sessions/:code/line-share-card` is public (the page
    runs without a JubBad login) and returns the card without the share button plus the LIFF id.
    It 404s unless the session is ended, has a finished game and is on the `host` target, and it
    exposes only what the public summary page already shows (group name, date, venue, players,
    games); a spec asserts no owner-only field is added.
  - **Owner's summary page** shows "ส่งการ์ดสรุปเข้ากลุ่ม LINE" (a link straight to the LIFF URL,
    repeatable, shown even after the DM went out) for the `host` target.
  - **Settings switches.** The linked, paid LINE group card offers **ใช้บอทอ่านรายชื่ออย่างเดียว**
    (`lineGroupRosterOnly`), independent of summary configuration. When on, the group's summary-default
    switch is hidden and the host-DM panel refreshes without a page reload. The same default switch
    (`lineSummaryDefault`) shows on the host-DM card when it is the active route, with host wording
    ("ส่งการ์ดสรุปให้ฉันทาง LINE เมื่อจบรอบ"). It is hidden for a paused (plan lapsed) group and
    for a bot-linked group with roster-only off, where the group card applies instead.
    **Host `summaryAvailable`** needs `PUBLIC_APP_URL`, `LINE_LIFF_ID` and either no linked LINE
    group or roster-only on; the account must also be linked and DM capture enabled to show the switch.
  - **Verified 2026-10-29 (owner, real LINE):** the share target picker is a channel-level setting
    on the LINE Login channel's LIFF tab (agree to the terms, then Enable); until it is on, the page
    says it cannot share. With it on, the phone in-app flow works.
  - **Still unverified:** that a Developing LINE Login channel refuses non-admin hosts (publish the
    channel; see the runbook), and the iPad / external-browser login.
- **Payment card, ใบเก็บเงิน (2026-10-29)**
  (`docs/superpowers/specs/2026-10-29-line-payment-card-design.md`; checks in
  `docs/line-liff-setup.md`). Deployed 2026-10-29 at `d69476d` (one migration, `20261029000000_line_payment_card`), with the host DM button following the same day at `3e58485` (no migration); the real-LINE checks in the runbook are still open.
  A second LINE card with one row per person still due (name, amount in whole baht at the bill's
  rounding step), the total, "จ่ายแล้ว N คน" when anyone settled early, the account to pay into
  ("โอนให้ <ชื่อบัญชี>", bank, number, printed large) and a "คัดลอกเลขบัญชี" button. Thai only, like the
  copied bill text. It reaches the group by the same two target paths as the summary card
  (`group`: the bot posts; `host`: the host's own account through the LIFF share picker), under the
  same rule (LINE linked, Host plan or higher, not paused). The bill itself is unchanged and stays
  owner-only.
  - **Why a separate card.** The summary card is a recap that never changes once it is out and keeps
    its exactly-once send; a payment request changes whenever the bill is corrected (ไม่มา, early
    checkout, a fixed shuttle count), so it must be resendable. The summary card also mirrors the
    **public** summary page, and amounts plus a bank account must not be public. The summary card,
    its retry key and `lineSummarySentAt` are untouched, so both targets of the summary behave
    exactly as before.
  - **Account.** `Group.payAccount` is the group's default (bank, number, account name), edited in
    group settings under "บัญชีรับเงิน" (`/g/:code/settings/payment`, `GET`/`PUT
    /groups/:code/pay-account`). The panel works without a LINE link or a paid plan, so a lapsed
    host can still clear it. The bank field is a searchable list of 12 (กรุงไทย, กรุงเทพ, กสิกร,
    ธนชาต, ไทยพาณิชย์, ซีไอเอ็มบี, ยูโอบี, กรุงศรี, ออมสิน, แลนด์แอนด์เฮ้าส์, ทิสโก้, PromptPay; typing
    "kbank" or "กส" both find กสิกร) and also accepts any typed bank, so a wallet or a credit union is
    never blocked. What is stored is the display name as plain text, never a code, so editing the
    list in the web app cannot change a saved account. Limits: bank 40 characters, account name 80,
    number 6-20 characters of digits, spaces and dashes with at least 6 digits. Either all three
    fields are given or none (a partial entry is 400 `PAY_ACCOUNT_INVALID`; all blank clears it).
    The copied text is the number with spaces and dashes removed. The collector's own share is not
    netted automatically: use ไม่คิดเงิน or an override on the bill.
  - **One shared payment sheet.** The panel shows exactly what the card will say (rows, total,
    the account fields prefilled from the group default) and is the only confirm step. It is one
    component, opened in the same bottom sheet from the bill screen (`/s/:code/bill`) and the
    session summary page. The three account fields can be overwritten for tonight; the override is
    stored on the session only at confirm (`Session.paymentCard`), and an unconfirmed edit is kept
    in the web app's memory for as long as it stays open (no browser storage) and is lost on a
    reload. The panel is absent, with no hint, when the session has no LINE target. Where it
    appears:
    - **Calculation method.** The sheet shows the effective method (including the previous-session
      default), a method selector and model-specific read-only fees. Only the method is editable here;
      rates, shuttle inputs and player adjustments stay on the bill page. Ordinary sessions offer three
      methods; shuttle-tracked sessions also offer ตามลูกแบด. `POST /sessions/:code/bill-method`
      accepts only `model`, preserves the latest other settings under the session lock, and clears the
      payment confirmation/share token on an actual change, even when amounts happen to match. No-op
      requests preserve confirmation. A save continues if the sheet closes; the bill page stays blocked
      until its configuration is current. An uncertain answer triggers fresh reads before delivery resumes.
    - **Bill settings navigation.** "แก้รายละเอียดในหน้าคิดเงิน" opens the bill settings. Missing
      required inputs or all-zero dues replace confirm/send with "ไปตั้งค่าในหน้าคิดเงิน". From the
      bill page this closes the sheet and focuses existing settings; from summary it navigates to
      `/s/:code/bill#bill-settings`. Numeric calculation inputs never appear in the payment sheet.
    - **End of session.** Next to the summary tick the จบรอบ dialog has a second tick,
      "เปิดใบเก็บเงินให้ตรวจหลังจบรอบ", shown whenever the group has a LINE target and checked by default when the
      group has a saved account. Its label promises a check step, not a send. After the end succeeds
      the app lands on the summary page as before and opens the panel as a sheet; nothing goes out
      until the host presses a send button in it. The end itself never waits on this: the tick's
      account read is fired after the target is known and never holds up ending, and a bill that
      is not ready only changes what the sheet says. The sheet has a close button at the top (in a
      sticky header); its primary action stays in a sticky bottom bar. Closing sends nothing and loses nothing.
    - **Summary-page banner.** For the owner of an ended session with a target, "เปิดใบเก็บเงิน"
      opens the same sheet. It shows when the card has never been confirmed, or was confirmed and the
      bill has changed since, or was confirmed but the bot has not posted it yet (`group` target) or
      DMed it to the host yet (`host` target, `lastDmAt` is null). It also shows while the bill is not ready, so the sheet can name
      what is missing. It does not show when there is nothing to collect (no one is due, or every
      listed amount is 0). Saving a correction on the summary page reads the panel again, so the
      banner follows the amounts.
    - **Bill screen.** "เปิดใบเก็บเงิน" beside the page heading opens the shared sheet without
      scrolling through settings and roster. Every opening reads current amounts; closing keeps the
      in-memory account draft. A not-yet-ended session shows a read-only preview marked as sample amounts.
  - **Sending needs** an ended session, a ready bill, at least one person due, a non-zero total and
    an account. "Ready" is narrower than the bill's own copy-text gate: a warning that leaves every
    amount well defined (`EXCESS_CREDIT`, `UNCOVERED_COST`, `UNRETURNED_SURCHARGE`) is shown as a
    notice but does not block, while a missing court fee, shuttle count or price (anything else,
    including a warning code the engine adds later) blocks, and while it blocks the panel shows only
    what is missing, never a provisional amount. A card with nobody to collect from shows
    "ไม่มีใครต้องจ่าย" (no rows) or "ยอดทุกคนเป็น 0 บาท" (zero dues), with a bill-settings action
    in the sheet and no confirm/send.
  - **Confirm is bound to what the host saw.** The panel read carries a `contentHash` (sha256 over
    everything the card would print: group name, date, venue, each row's player id, name, amount and
    ไม่มา flag, settled count, total, account). Confirm sends it back as `expectedHash`; if the bill
    moved since that read (another tab, a correction) the server refuses with 409 `PAYMENT_CHANGED`
    and stores nothing, and the panel says the amounts changed and reads them again. Without this a
    host could confirm amounts they never saw. The same hash, stored at confirm as `confirmedHash`,
    is the **stale** rule: editing the bill, renaming the group or changing the date or venue after
    a confirm makes the card stale, the panel says "ยอดเปลี่ยน, ยืนยันใหม่", and send and the share
    link are refused until the host confirms again. An edit to the account fields in the panel
    asks to confirm again too. Other refusals are 409 `PAYMENT_UNAVAILABLE` (no target),
    `PAYMENT_NOT_READY`, `PAYMENT_NOTHING_DUE` and `PAYMENT_NO_ACCOUNT`.
  - **Send, `group` target.** The panel's send button has the bot post the confirmed card into the
    linked LINE group (`POST /sessions/:code/payment-card/send`, always 200 with an `outcome`:
    `sent`, `quota`, `failed`, `unavailable`, `not-confirmed`, `stale`, `busy`). Unlike the summary
    card there is **no exactly-once**: a deliberate second send must go out. Each tap carries a
    client `sendId` and the LINE retry key derives from the session code and that id (a different
    input from both summary keys), so a network retry of one tap is dropped by LINE while a new tap
    posts again. The panel keeps the same `sendId` for an attempt with no definite answer (a failed
    or lost response) so its retry cannot double-post, and re-reads after every outcome. After a
    send the panel shows "ส่งแล้ว <เวลา>" and the button reads "ส่งอีกครั้ง", which asks to confirm
    first. A 5-second busy guard on the stored send time swallows a double tap from a second tab
    (the push runs under the session lock). Only an accepted push writes the send time; if LINE took
    the card but saving the time failed, the answer is still `sent`. Everything is re-read at send
    time, so a lapsed plan, an unlinked group or a bill edited since the confirm sends nothing.
  - **Send, `host` target.** Once confirmed and current, the panel shows "เปิดใน LINE เพื่อส่ง", a
    link to `https://liff.line.me/<LINE_LIFF_ID>/pay/<code>/<token>`; the LIFF app endpoint is the
    existing `<PUBLIC_APP_URL>/line-share`, and LIFF appends the path, so the page is
    `/line-share/pay/:code/:token` (also reached through the `?liff.state=` first redirect, and a
    bare `/pay` still falls through to the summary flow). It runs the same share picker as the
    summary card, so it works in a group that already has another bot. The server cannot see a
    share-picker send, so the link has no "sent" state and no resend prompt. The banner remains until
    the bot DMs the card to the host. The primary action is "ส่งใบเก็บเงินให้ฉันทาง LINE": a per-tap request
    (`POST /sessions/:code/payment-card/dm`, same body and outcomes as the group send) that has the bot
    DM the card to the owner's linked LINE chat, with a primary "ส่งเข้ากลุ่ม" button that opens the
    same share link (for a host running the session from an iPad or computer, where the link would open
    in that device's browser instead of LINE). It is never automatic and spends one bot push per press;
    its own time (`lastDmAt`), 5-second busy guard and retry key are separate from the group send, and
    a successful DM hides the banner while the card stays current. The direct link lives under "ส่งวิธีอื่น".
    The link needs `LINE_LIFF_ID` and `PUBLIC_APP_URL` (no new
    variable); without them no link is shown. The page never renders the token.
  - **Copy button and the plain-text number.** `PAYMENT_NUMBER_TEXT = { group: false, host: false }`
    in `server/src/line/payment-card.ts`: **neither path sends a second text message; the card is one
    message.** The number is printed in the card body and the `clipboard` button copies the
    digits-only number. History: the owner's real-LINE spike on 2026-10-29 sent a test Flex card with
    a `clipboard` button through the share picker. It renders, and on LINE mobile the button copies
    the number; on **LINE Desktop it does nothing**. The text message (which can be selected on every
    client) was shipped first as a safe fallback and dropped the same day at the owner's request, since
    the button works; a desktop reader can only select the printed number. Set a flag to `true` and
    redeploy to bring the text message back for that path (on the bot path it costs one more message
    against the push quota). The bot-sent card's button is unverified on a device (runbook).
  - **Security model.** The bill stays owner-only. The only new public read is `GET
    /api/sessions/:code/payment-share-card?token=` for the LIFF page: a bearer link like the group
    dashboard's `/d/:token`, not a session code. The token is 128 random bits (base64url) held in
    `Session.paymentCard`, **rotated on every confirm** (an older link dies, and of two racing
    confirms the last wins), compared in constant time, and every failure is the same 404 (no
    session, not ended, never confirmed, wrong or stale token, a changed card, target not `host`,
    nothing due, an amount undefined, feature not configured), so nothing says which. It returns the
    card, the LIFF id and a small preview, nothing else (no group code, owner or token). It skips the
    auth-boundary walk by exact path, like `line-share-card`. `Group.payAccount` and
    `Session.paymentCard` are JSON strings parsed in one tolerant helper each (anything malformed,
    partial or over-limit reads as absent, so a bad value can never break a bill read or ending a
    session), and neither appears in the group read, the export, the public summary, the display
    feed or the group dashboard (a spec asserts it). Owner routes, no `@Public`: `GET
    /sessions/:code/payment-card`, `POST .../confirm`, `POST .../send`. Schema: migration
    `20261029000000_line_payment_card`, two nullable columns, no backfill.
  - **Verified vs not.** Verified on a real phone 2026-10-29 by the spike: a Flex `clipboard` button
    in a picker-sent card renders and copies on LINE mobile, does nothing on LINE Desktop. **Still
    unverified:** that the same button renders and copies in a card the *bot* pushes into a group,
    and whether a group push counts once or once per member against the monthly quota (the summary
    card already pushes to groups; this adds a push, and with the text message two messages, per
    send). Both are checks in the runbook. The sticky sheet header is untested in CI (jsdom has no
    layout). The ซีไอเอ็มบี spelling is the writer's reading of the owner's "ซีไอเอ็บบี", still to be
    confirmed.
- **One bot per group (confirmed 2026-10-27):** LINE keeps only one bot in a group chat; a second
  one invited leaves at once and the first stays. A group that already has a bot (most real ก๊วน
  have ขุนทอง for payments) cannot have this bot in the chat, so the group listener (roster capture
  and the card posted into the chat) does not apply to it. Owner decisions on 2026-10-27: no extra
  hint in the UI, and replacing ขุนทอง would mean cloning its features first, so the bot stays an
  opt-in extra for groups without another bot. **Superseded 2026-10-28 by the host DM path above:**
  such a group keeps its bot and gets roster capture through the host's DM with this one, and the
  summary card reaches the chat through the host share card (the host presses the share button and
  LINE sends it from their own account), replacing the earlier "no share-button workaround"
  decision.
- **Host DM path status:** built and checked on a real phone 2026-10-28. The first phone test led to the
  per-group switch and the two-card page above.
- **Unverified until a real LINE group is used:** the exact type string of LINE's edit event
  (`messageEdited` per the docs summary) and that Cloudflare lets LINE's webhook through.

### Slip payment matching (phase 1)

Design: `docs/superpowers/specs/2026-10-30-slip-payment-matching-design.md`; build plan:
`docs/archive/plans/2026-10-30-slip-payment-matching-phase-1.md`. Read the spec for the exact rules and
the risks; this section is the why.

**The problem.** After the payment card goes out, the host matched bank-transfer slips to names by eye,
one screenshot at a time. Phase 1 lets the player upload their own slip from a pay page; a later phase will
have the bot watch the LINE group for slips. The split is deliberate: the pay page needs no bot
permissions and identifies the sender for certain (the LIFF login), so it proves the matching rules before
anything depends on the group's chat.

**Free QR + OCR, no paid verification service.** The slip's QR gives the bank and the transfer reference;
OCR (Tesseract, language data shipped in the image) reads the amount and receiver name. A paid slip
verification API was rejected on cost on 2026-10-30. The price of free is that anything unclear goes to the
host instead of being guessed. **Private evidence storage (owner decision, 2026-10-31).** New accepted slip
images are retained for host review until collection is closed or 30 days after upload. Raw OCR text is
never stored or logged; structured reference, amount, receiver text, sender and time remain. Images live
outside SQLite backups, on the server HDD at `/mnt/hdd2/jubbad/slips`, through an explicit private bind
mount. Only the owning host, an administrator, or the bill's collector (see Collector access below) can fetch them; the read-only status page cannot. Older slips
have no recoverable image.

**A picture with no readable QR (2026-12-13).** Two real SCB slips were refused as "not a slip": `jsQR`
misses a good QR at some pixel sizes and JPEG qualities (80 of 420 re-encodes of those two). The reader now
tries again on copies 1000px and then 700px wide, which read all of them. For anything that still cannot be
read, the pay page offers **ส่งรูปนี้ให้โฮสต์ตรวจ** after the "not a slip" answer (`upload?review=1`). Such a
slip is held with reason `noqr` and is **never** auto-paid, whatever OCR reads: without a QR there is no bank
reference, so the file's SHA-256 stands in (`noqr-…`). That recognises only the exact same file again; an old
slip saved as a new file is caught by the host alone, hence the warning to check the bank app. One LINE
account may have 3 unhandled ones per session. Design:
`docs/archive/specs/2026-12-13-slip-no-qr-host-review-design.md`.

**Paid is not "settled".** A player is *paid* when a `SessionPayment` row exists (from a slip or the host's
tick). *Settled* stays the early-checkout receipt (see Early checkout above); the two are different facts
and the names are kept apart on purpose.

**The payment card leaves paid players off (2026-11-02).** Every card members see (the bot's group post, the
host DM, and each open of the share link) drops players with a `SessionPayment` row, adds them to the card's
"จ่ายแล้ว N คน" line (so that count is settled + paid), and totals only what is still owed. So a host who taps
"ส่งเข้ากลุ่ม" on the same DM again after some slips came in posts a fresh card listing only who still owes (a
LINE message already in the group can't be edited, so the earlier card stays as it was). Once everyone has paid,
the card says "จ่ายครบแล้ว" in place of the rows and the total. Paid status is read at send time and is
**not** in the content hash: a payment is not a bill edit, so it must never make the confirmed card stale and
switch off the share link. The owner panel's rows are unchanged (still every billed person).

**Auto-paid, at a glance.** The pay page needs the group owner on the Host plan or above (accounts default to
`club`, see plan gating above); a lapsed plan closes the pay page, so nothing new is marked, and recorded marks
stay. All must hold, otherwise the slip waits for the host:
- the payment card is confirmed and not stale;
- the sender's LINE account is linked to a player who is on the bill and unpaid;
- the slip amount matches what that player owes exactly, and no other owed amount appears in the text;
- the date printed on the slip falls from the day before the bill's night ended to the day after today
  (Bangkok calendar days). Added at the final review: without it a genuine old slip of the same amount (last
  week's, made before references were recorded) paid tonight. A date OCR cannot read holds the slip (reason
  `date`): the host decides;
- the receiver name matches by whole words (a word of five or more characters may differ by one character,
  for OCR misreads), checked against the group's saved account name, else the confirmed card's account name;
  the check is skipped only when neither the group nor the confirmed card has an account name. Only the lower
  name block is the receiver (the sender prints first), and nothing at or below a memo label (บันทึกช่วยจำ,
  บันทึก, ช่วยจำ, memo, note) counts: the memo is free text a sender could fill with the host's name;
- the transfer reference has not been used in this group before.

A mismatch never marks anyone paid; the slip waits for the host, who sees the reason (the sender does not:
the pay page only says the slip went to the host).

**Host amount review and collection close.** Design: `docs/archive/specs/2026-10-31-slip-review-evidence-design.md`. Waiting slips show their private image (tap to enlarge),
the unique positive OCR amount even if nobody owes it, and an editable reviewed amount. Unknown or
ambiguous OCR requires host entry from the original image. The selected unpaid players' current total
must not exceed the reviewed amount, enforced under the session lock. Overpayment is allowed and stays
on the slip review record; it does not inflate individual bill shares or create credit elsewhere. Each paid row snapshots its
own bill share; the pending row records reviewed amount and time. Already-paid selected players cause
refusal rather than silently consuming the slip. This fixes the earlier ability to credit several
players beyond the slip amount.

**Direct host access (2026-10-31).** Design: `docs/archive/specs/2026-10-31-host-payment-access-design.md`. The summary and bill pages expose **สถานะการชำระเงิน** only once a
confirmed card has a recorded LINE send. It opens directly to counts, players and pending reviews,
without the invoice preview. **รีเฟรชสถานะ** refreshes marks, pending slips, duplicates and links,
shows the last successful refresh time, and preserves review drafts. Host DM delivery alone does not
unlock this entry. Successful LINE share-picker sends acknowledge their current card token with a
verified LINE identity at `POST /sessions/:code/payment-share-card/sent`; page opening/cancellation does
not record delivery. A failed receipt save can be retried without posting the card twice. This is a
client-reported picker receipt, not a bank-payment confirmation. Bot sends use their existing receipt.

**ปิดการเก็บเงิน** becomes available only after every payable bill row is paid and all waiting slips and
duplicates are handled. Confirmation names the irreversible deletion and image count. Closing records
the collection time, deletes all its image files/metadata, and keeps payment marks and duplicate
references. Uploads, claims, payment mutations, bill config, shuttle bill inputs, walk-in billing flags
and card reconfirmation are then refused; the existing read-only link remains valid. Cleanup failure
keeps metadata and offers a deletion retry even though the collection is closed. Retention also sweeps
expired images hourly; deleting a group makes its orphan files inaccessible immediately and the sweep
removes them. LINE unlink/image submission share a group write lock to keep cleanup consistent.

**The awards card (2026-11-06).** Closing the collection is the one moment the whole group has finished paying, so
it is also the one automatic post: the bot sends an *awards card* (`line/payment-awards-card.ts`), a podium for the
three fastest payers and, when the night qualifies, a joke spotlight (เต่าทองคำ) for the slowest. It exists because
the plain "จ่ายครบแล้ว" line said nothing and because another bot's ranked list made paying fast a small game. The
decisions behind it:
- **Ranked by when the payer acted, never by when the host approved.** A slip is timed by its **upload**
  (`SlipReference.createdAt`, written at submit, never updated, kept through undo/reject/restore), looked up by the
  payment's `reference`: the host chooses the order they review held slips in, and that must not decide the podium.
  A host or collector **tick** has no slip, so it keeps its own time (`SessionPayment.createdAt`), as does a payment
  whose reference was swept by a group unlink before 2026-11-16 (unlink no longer sweeps references). Time shown is that minus the session's end. Accepted consequence: a
  cash payer ticked late can win the turtle; a player whose first slip was rejected is timed by the corrected slip. The
  turtle needs **at least 4 ranked** (so it is never also a podium winner) **and at least 30 minutes behind the
  champion** (so a bulk tick or a quick night never crowns a "slowest" by alphabet or by seconds). Ties in time fall to
  name then player id so two renders agree.
- **Who is not ranked:** the bill's เจ้าของบัญชี (they receive the money), early-checkout players (not billed rows)
  and people who owe ฿0. They only count toward "จ่ายครบแล้ว X คน". With nobody rankable no card is sent.
- **Affectionate, never a debt callout.** The card exists only once everyone has paid, the turtle line is a joke
  drawn per session from `TURTLE_LINES` (11 lines, e.g. "ลูกโด่งยังตกพื้นเร็วกว่า"; each teases how slow, never who or
  what they owe, and one thanks them), so next week's differs while the group card and the host's DM of the same
  night agree, and the roasted person is **not named in the alt text** (it shows on lock screens).
- **Sent once, on close, and the host can opt out.** The close dialog warns that a card will be posted and carries a
  ticked "ส่งการ์ดรางวัล..." box; unticked sends nothing (`card: 'skipped'`). It goes where the summary and payment
  cards go: into the group on a `group` target, or as a DM to the host with ส่งเข้ากลุ่ม on a `host` target (a
  roster-only group), and nowhere with no LINE link. `awardsSentAt` in the payment-card state keeps it once-only; a
  failed push never undoes the close, and closing again retries until it has gone out (one retry key per session
  stops LINE posting twice). It skips the 60-second resend guard because it is its own message.
- **After close, every member-facing render is the awards card:** the close send, a manual ส่งเข้ากลุ่ม or DM, and the
  share link, so a host who unticked the box can still post it later. Before close nothing changes. It stays out of
  the content hash, like paid status: closing and paying are not bill edits.
- **Rank titles are drawn per session too.** Each podium place has its own pool of 9 short titles (`TITLES`), picked by
  the same session hash as the turtle line, so a regular winner does not see the same title every week.
- **Picture and avatars:** the podium art is a static image (`web/public/line/awards-podium.png`) drawn to fixed step
  heights (`STEP_TOP_PERCENT`); winners' LINE profile pictures, names and times are live Flex text laid over it with
  percentage offsets, so they hold at every bubble width. Change the art's step lines and those numbers together.

**The all-sent notice (2026-11-13).** Before this, nothing told the host that the last person had paid: they had to open
LINE, check the list and press ปิดการเก็บเงิน, which is the only thing that sends the awards card. Now the bot sends
one LINE message (`line/payment-all-sent.ts`, `PaymentCardService.notifyAllSent`) when **nobody who owes is left
without a payment or a slip**, with a button to the payment-status page where the host or collector reviews and closes.
- **"Sent" counts, not just "paid".** A person is covered by a `SessionPayment` or by an unresolved `PendingSlip` from a
  LINE account linked to them. A slip held for review (wrong amount, unmapped sender, overpaid) still counts, because the
  sender has done their part and the host reviews it anyway; waiting only for fully-approved payments would mean no
  notice on exactly the nights the host has work to do. A waiting slip from an **unlinked** sender may be for anyone, so it
  covers one uncovered person each. The message says "จ่ายครบแล้ว" when nothing is waiting and "ส่งสลิปครบแล้ว รอตรวจ N ใบ"
  otherwise. The bill's เจ้าของบัญชี never counts as owing. Accepted consequence: the notice can say everyone sent while
  a held slip later turns out wrong; the host finds out in the review it points them to.
- **Triggered only by a player's own action** (a slip that lands as paid, waiting or choose, or the sender picking who an
  overpaid slip covers), after the locks are released, fire-and-forget so the upload never waits on LINE. A host or
  collector **tick** does not trigger it: they are already looking at the list.
- **Once per confirm.** `allSentNotifiedAt` in the payment-card state is set after a push goes out; a new confirm builds a
  fresh state without it, so a card re-priced after the notice can notify again. The retry key includes the confirm time
  for the same reason: LINE would otherwise drop the second push as a retry of the first.
- **Recipients: the group owner's linked LINE, plus the bill's เจ้าของบัญชี when that is someone else** (de-duplicated, so
  a host who is also the collector gets one). A push reaches only someone who has added the bot as a friend. The host
  always has (linking is a 1:1 chat with the bot); a เจ้าของบัญชี linked through the pay page may not have.
  `LineClient.friendStatus` asks LINE (the profile lookup answers 404 for a non-friend) and a recipient LINE says is not a
  friend is skipped without spending a push. Only that 404 is "not a friend": a timeout or 429 is unknown and the push is
  tried anyway, so a hiccup never costs the host their notice. Nothing is recorded if no push went out.
- **The add-friend banner.** The collector manage read carries `notify: { friend, addUrl }`, and the payment-status page
  shows "เพิ่มเพื่อน JubBad เพื่อรับแจ้งเตือน..." to a viewer LINE says has not added the bot, so a เจ้าของบัญชี finds out
  why they got nothing without the host having to ask. No banner without `LINE_BOT_ADD_URL`, and an unknown answer shows none.

**What reaches the host.** Waiting slips (with the reason) and duplicates, in the bill screen's review list.
The host resolves a waiting slip by ticking one or more players (or dismisses it), and dismisses a duplicate. A duplicate never
pays anyone and the sender is not told off in the group. **Undoing a slip payment sends the slip back (2026-11-05).** The host's
ยกเลิกสถานะจ่าย on a slip-paid person used to delete only the paid mark: the reference stayed used, so the slip
could neither be re-sent nor reviewed again, and a misclick (a real host, ไอซ์) left a host tick as the only way back.
Now the slip returns to the waiting list with reason `undone` (a host-resolved slip reopens its own row with its
reviewed amount; an auto-paid slip gets a new row from its sender), so the host re-credits it to the right person or
dismisses it. A re-send by the same sender is then already-sent, not a duplicate. **Rejecting is undoable too (2026-11-05, renamed 2026-11-06).** The
host's button was ข้าม, one tap with no confirmation, and a real host skipped ไอซ์'s genuine slip by mistake. Its name read
as "decide later" when it means "this slip is wrong", so it is now **ปฏิเสธ** (API, method and i18n ids keep their
`skip`/`dismiss` names). Rejected slips sit in a collapsed ปฏิเสธแล้ว list with นำกลับมาตรวจ until collection closes (host and
collector). **The rejected player is told, privately (2026-11-06).** Their own pay page shows สลิปถูกปฏิเสธ · ส่งสลิปใหม่
(`PayPageView.slipRejected`) while collection is open, they are unpaid, nothing of theirs is waiting, and one of their
slips is rejected; bringing the slip back or sending a new one clears it. The shared status list deliberately stays plain
ยังไม่จ่าย: it is public, so a rejection there would tell the whole group who sent a fake or wrong slip, which is the same
reason a duplicate slip never calls anyone out. There is no reason picker. "Skipped" is derived, not
stored: a resolved waiting row whose reference no paid mark of the session carries. **Un-ticking a hand-made mark brings
the player's skipped slips back (2026-11-06).** A real host skipped อั๋น's slip (flagged `receiver`) and then ticked him
paid by hand, so un-ticking afterwards left him plain unpaid with the slip buried in ข้ามแล้ว. Un-ticking a host or
collector mark now also returns every slip the player's linked LINE account sent that is still skipped, with its original
reason, so he shows รอยืนยัน again and the host can review or skip it once more. No link, or a slip that already paid
someone, restores nothing. **Pre-ticking (2026-11-05):** a
waiting slip pre-ticks its linked sender's player when the status page shows them รอยืนยัน (unpaid, owing exactly the
slip's amount), even when several people owe that amount; otherwise only a single matching candidate is pre-ticked. Such a matched card collapses to one line (จ่ายให้ X ฿n ·
ยอดตรงกัน, with เปลี่ยนคน to open the full list), and every card shows its hold reason as an amber warning above the
image. **Paying for others (2026-11-05).** A slip for *more* than the linked sender's own share (one transfer for
self plus friends) that passes every other auto-pay check (card not stale, date, receiver) is held as `overpaid` and
the pay page asks the sender who it covers, their own row pre-ticked. Their pick pays at once through the host's own
resolve, so the host's cap holds exactly: someone picked, nobody already paid, picked total ≤ the slip amount. The
sender can leave it to the host instead (ให้โฮสต์ตรวจแทน), and the host can resolve an `overpaid` slip like any
other. A slip for less than the sender's share stays `amount`. **The เจ้าของบัญชี counts as paid (2026-11-06).** The bill's collector (the
player picked as เจ้าของบัญชี in payment settings) receives the money, so their own share is never owed: they count as
paid everywhere (host list chip เจ้าของบัญชี, status page, member card, slip candidates, closing collection) with no
`SessionPayment` row. It is derived from `CollectorService.forBill`, so it follows a change of collector, and their row
cannot be ticked or unticked. Their share stays in the bill split. **Re-sending your own waiting slip is not a duplicate
(2026-11-04).** When the same LINE account sends a slip whose reference is still in the host's waiting list, the
pay page says **สลิปนี้ส่งแล้ว รอโฮสต์ตรวจ** and nothing new is recorded: a real host had to dismiss exactly that
noise. Anyone else sending that reference, or the sender after the host resolved it, is still a duplicate, and
only the original sender is ever told it is waiting. A receiver mismatch also offers to make the slip's
receiver the group's saved name (after a confirmation showing the old and new name); it is offered only when
the group has a saved account, since that is the name it rewrites.

**Read-only payment status (2026-10-31).** Newly generated payment cards also carry **ดูสถานะการจ่าย**,
opening `/line-share/payment-status/:sessionCode/:token` inside LINE. A collector can see the bill date,
paid/unpaid/pending counts, names, amounts and recorded payment marks without claiming a player or signing in as
host. Unpaid names appear first (a collector sees the management screen instead, below); **รีเฟรชสถานะ** reads current state. Red means **ยังไม่จ่าย**, amber
means **รอยืนยัน**, green means **จ่ายแล้ว**, with text labels alongside color. A pending person requires
an unpaid linked sender and a slip amount equal to that person's bill; ambiguous slips appear only in
the aggregate pending-slip count. Pending is never counted as paid. Existing paid marks remain after bill edits, with an amount-change note when applicable.
`GET /sessions/:code/slip-pay/status` requires the same verified LINE identity, current confirmation token
and Host plan as the pay page; reconfirming revokes old links. It returns only the read projection with
`Cache-Control: no-store`, never review details or LINE profiles. **Payment mutations** use authenticated host
routes or the verified owner/collector LINE management routes below.
Existing chat cards do not change retroactively: send a new card to get the button. Design:
`docs/archive/specs/2026-10-31-payment-status-design.md`.

**Status list order (2026-11-01, 07dc269).** The two lists answer different questions, so they sort differently.
The host's **สถานะการชำระเงิน** puts paid rows first, earliest payer at the top: the host is reconciling what
has arrived, and the list reads like the order money came in. The LIFF list keeps unpaid first, then
pending, then paid earliest-first, because the person opening it is chasing who is still missing. On the
host list, tapping a slip-paid row opens its slip; undo is a deliberate button, not the row tap, and a row is
view-only once collection is closed.

### Collector access (2026-11-01)

Design: `docs/archive/specs/2026-11-01-collector-line-access-design.md`; plan:
`docs/archive/plans/2026-11-01-collector-line-access.md`.

**The problem.** The person holding the receiving bank account is often a regular member, not the host,
and has no JubBad login, only LINE. They could open **ดูสถานะการจ่าย** but only to read it; to check a slip
or tick a cash payer they had to ask the host. They are the one who can see the bank app, so they now do
the work themselves, from the same LINE page.

**Who is the collector.** The host names a player per receiving account: the owner picks **เจ้าของบัญชี**
in group settings, under บัญชีรับเงิน (`Group.payCollectorPlayerId`, `PUT /groups/:code/pay-collector`), and
can set a different one for tonight on the payment card when tonight's account differs. Only players with a
linked LINE account are offered, shown with LINE name and picture so the host can see it is really them,
and every pick, change or clear asks for confirmation (one stray tap must not hand over payment powers).
The collector is a separate column, not part of the `payAccount` JSON, because two existing writers
re-serialise that JSON from its three account fields and would silently drop it.

**Collector field (2026-11-02).** Both group settings and the night payment card use a compact **เจ้าของบัญชี**
avatar dropdown. The closed field shows the selected avatar and player name; opening it reveals linked players'
avatars, player names and LINE names, plus **ไม่มี**. The existing permission confirmation includes the selected
avatar; cancel preserves the current collector. The list scrolls and opens upward near the bottom of a phone
screen. Keyboard navigation, outside-click dismissal and focus restoration do not change payment-access rules.

**Live versus snapshot (the rule).** Which collector a bill has is decided per request:
- If the confirmed card's account is the group's saved account, the group's **current** collector applies,
  read live. Fixing a wrong pick in settings takes effect at once, and it matters because reconfirming the
  card rotates its token and breaks the links already in the chat. "Same account" compares bank and the
  account number's digits only, not the name, so "update saved name" on a slip never cuts the collector off.
- Otherwise the card's **night collector** (stored in `Session.paymentCard`, sent with confirm) applies. A
  night account's owner stays with that bill since nobody else's bank app can check it. If the group's saved
  account changes after confirm, the card no longer matches and falls back to its night collector (usually
  none), so the new account's owner never gets a bill paid into someone else's account.
- Access is pinned to the LINE account the player was linked to when the host picked them
  (`Group.payCollectorLineUserId` beside the player id; `collectorLineUserId` beside the night collector in
  the card), and each request checks that the player's live `PlayerLineAccount` is still that same account.
  Unlinking that player ends access at once without touching the card; unlinking the LINE group does not (it no longer removes player links).
  A different LINE account linked to that player later (a self-claim on the pay page after the unlink, or a
  host repoint) does not inherit it: holding tonight's card must never be enough to gain payment powers. The
  host picks again; re-linking the same LINE account restores access. Settings shows a pick that no longer
  holds as nobody with the note **คนที่เลือกไว้ไม่ได้ผูก LINE แล้ว** (`GET /groups/:code/pay-account` answers
  `collectorPlayerId: null, collectorStale: true`), and the payment card's collector line disappears.

**Host LINE access (2026-11-02).** The group's current owner's linked `User.lineUserId` also manages payments
from the LINE status link, across every group they own. This grant needs no collector assignment, player link,
directory membership, bot-linked group or enabled DM roster capture. The current card token, confirmed bill,
Host plan and verified LINE identity are still required. Ownership and host LINE identity are read live on every
request; unlinking or changing the host account removes this grant, and transferring the group removes the former
owner's grant. An independently valid collector assignment can still apply. If the host is also the collector,
host attribution wins: ticks use `source: 'host'` and show **โฮสต์ติ๊ก**. This reuses the existing LINE management
screen; linking players, reassigning senders and changing the saved receiver name stay in authenticated JubBad.

**Routes and what is withheld.** `GET /sessions/:code/slip-pay/role` answers `{collector}` (true for either
the linked owner or assigned collector) and
`/sessions/:code/slip-pay/manage` (panel, slip images, tick, untick, waiting resolve and dismiss, duplicate
dismiss, close) sit behind the pay-page gate (current token, Host plan, LINE-verified viewer) plus the
owner or collector match. Every other case is the same uniform 404 as any pay-page failure, so the routes do not
reveal that a collector exists; a non-collector's role check is not counted against the throttle, since
every ordinary player makes one. Each write calls the host's existing method under the session lock, so every
rule the host is held to (closed collection, amount review, already paid, close readiness) holds
unchanged. Owner decisions: the collector cannot link or unlink LINE accounts, so resolve forces the sender
to null and the sender picker and linked-LINE list are not shown; there is no update-name, because it
rewrites the group's saved account. The collector can close collection under the host's own rule. The
read-only status projection did not change shape (its key set is pinned by a test).

**In the UI.** The LIFF status page renders the host's `SlipReview` in collector mode through an API seam
(`SlipReviewApi`, implemented for the collector by `CollectorSlipService`); slip images are fetched with
the LINE header and shown as blob URLs, since an image tag cannot send it. Ticks by the collector are
recorded with source `collector` and the chip **ผู้รับเงินติ๊ก**. The host sees the line **ผู้รับเงินจัดการใน LINE:
{name}** on the payment panel and **สถานะการชำระเงิน**, and keeps every power it had.

**Abuse limits.** The pay link is reachable by anyone holding the card, so uploads have a size cap (8 MB,
in nginx and the API), a per-viewer rate limit, a server-wide limit on uploads in flight, and reading is
serialised; an image whose pixel size cannot be read from its header, or over 25 megapixels, is never decoded.
Bad LINE tokens are throttled by address; bad pay links per viewer per session. The card only carries the
send-slip button when both the LIFF app and the LINE Login channel are configured, so a tap never lands on a
page that cannot verify anyone.

**Lifecycle (changed 2026-11-16).** Unlinking the LINE group (or the bot being removed) leaves the group's
account links, LINE account memberships, waiting slips, duplicates, used references and slip images alone.
Owner decision: none of it came from the chat or needs the bot in the group (the pay page works without one),
and an unlink of a throwaway LINE group once erased a real group's 15 links with no way back. It used to purge
all of that, which the slip-matching spec had only recorded as an open call "default: purged". Only the chat's own
leftovers go (roster messages, link codes) with the link itself. Deleting the JubBad group cascades everything.
A consequence: a collector's access (see the collector section) no longer ends when the LINE group is
unlinked, only when their own link is removed or repointed.

**Where it lives.** `server/src/sessions/slips/` (matching, QR, OCR, pay-page and host controllers),
`web/src/app/shared/slip-review/` (the host's review list), `web/src/app/pages/slip-pay/` (the player page).

### Host sign-up and the guest menu (2026-11-16)

Design: `docs/superpowers/specs/2026-11-16-host-self-signup-design.md`; plan:
`docs/superpowers/plans/2026-11-16-host-self-signup.md`.

**Two ways in, one account.** The website's `/signup` makes a free account from an email and a password, no
LINE needed. The bot's guest menu (and the website's "สมัครผ่าน LINE" link) opens the LIFF page
`/line-share/signup`, which makes the account already linked, so the trial starts at once. An existing account
links LINE on `/line-share/link` with its email and password (the page runs in LINE's own browser, where the
host is not signed in, so it asks and signs no one in). Linking by that page has no plan requirement; the
`/link <code>` flow keeps its Host-plan rule. LINE-side routes take the LIFF access token in
`X-Line-Access-Token`, verified with LINE by `LiffIdentity` (a refused token is 401, LINE not answering is
503 and is never counted against the caller). One LINE account's sign-up or link runs at a time (in-process
lock), so a double tap makes one account.

**Guest rich menu.** A *guest* is a LINE user no JubBad account holds. `GuestMenuService` links one rich menu
(two buttons: sign up, link an account) to a guest per user and takes it away when they sign up, link or
redeem a `/link` code; it is never set as the bot's default, so linked hosts see no menu. It is best effort
(a LINE failure never blocks a reply or a sign-up) and does nothing without `LINE_GUEST_RICHMENU_ID`, which
`npm run line:guest-menu` (`server/scripts/create-guest-richmenu.mjs`, image `server/assets/line/guest-menu.png`)
prints once per channel. In the one-to-one chat only: a guest who follows, or types `สมัคร` / `/signup`, gets
a button to the sign-up page (or today's follow text when LIFF is not configured); a linked host gets the old
follow text, or "you already have an account" for the command. Unlinking a host's LINE account makes them a
guest again on their next message. Everything is a free reply, never a push, and nothing touches a group chat.

**Forgotten passwords (2026-11-17).** The server sends no email. A host who linked LINE types `ลืมรหัสผ่าน`
(or `/reset`) to the bot in the one-to-one chat and gets a one-time reset link (1 hour, single use) as a free
reply; it is refused for a disabled account and for an admin (LINE alone must not be enough to take over the console), throttled per LINE account (10 per 15 minutes), never answered in a
group chat, and the link is never logged. A guest gets the sign-up button instead. Asking for a link retires every earlier one, and a successful reset ends all other live links
for that user. The linked LINE's display name
is shown in group settings, because whoever holds that LINE can reset the password. A host with no LINE link
still goes through the admin: `/admin` > ตั้งรหัสผ่านใหม่ shows a Thai and an English email draft with the link
(copy, or open in the mail app), which only works if the email they signed up with is real. Sign-up screens
and the forgot-password page say to link LINE to recover the account yourself.

**Hardening notes.** Every POST on the auth routes (register, login, logout, forgot, reset, `/auth/line/*`) takes JSON only
(`RequireJsonGuard`, 415 otherwise), so another site cannot post a form that signs a visitor into its own account.
The LINE link route shares `/auth/login`'s per-email counter (one `LoginThrottle` exported from `AuthModule`).
`/auth/line/signup` counts every attempt per address and per LINE id. `/auth/line/link` takes login's password
rule (any length). Admin user routes never return `passwordHash` or `tokenVersion`. At start the API logs which
sign-up settings are missing and what each costs (`signupReadiness`). The sign-up and link pages and `/privacy`
carry a consent line and a contact (`UPGRADE_CONTACT_URL` via `GET /auth/signup-info`).

**Rosters by DM from the start.** A group created by a linked host on the Host plan or above starts with its
roster-by-DM switch on, and linking from the link page switches it on for every group the account already
owns when its plan allows. Inviting the bot into the LINE *group* chat stays manual (`/link <code>` in the
group): LINE offers no way to do it for the host.

### LINE accounts directory

Design: `docs/archive/specs/2026-11-01-line-accounts-design.md`. A durable list of the LINE accounts
JubBad has seen in a group (name and avatar), so the host can see and manage which account belongs to which
player. Every write goes through `LineAccountsService.touch` (`server/src/line/line-accounts.service.ts`).

**Accounts are global, listing is per group.** `LineAccount` is one row per LINE user id, because a LINE id
names one person (the bot and the pay page sit under one LINE provider, checked on production data), and
the same person may later be a player in several of an owner's groups. But a host only ever sees accounts
through `LineAccountGroup` rows for their own group: an account known in group A is never shown, counted or
hinted at from group B, even when one owner runs both. Decided with the owner.

**A join table, not an array of group ids.** SQLite has no array type, a JSON column cannot be indexed or
carry per-group facts (first source, first/last seen), and a join row cascades with its group.

**Never auto-link by name.** A LINE display name and a roster name are both free text; matching them is the
same trap the fuzzy matcher avoids (see Fuzzy matching above). A `PlayerLineAccount` link is created only by
the player's own "this is me" on the pay page or by a host tap.

**A wrong "this is me" can be undone by the player, until money proves it (2026-11-04).** A real player read
"คุณคือใคร?" as "who are you paying for", linked her LINE to a friend, and could not fix it. The pick screen now
says to choose your own name, and the pay page (send screen and the "sent to host" result, which shows the
name the slip went in as) offers **ไม่ใช่ชื่อนี้? เปลี่ยนชื่อ**, which removes the account's own link and shows the
name list again. Closed once the link is the host's (`linkedBy = 'host'`), the linked player is paid tonight by
any path, or any slip this account sent has ever paid that player, in any session: a link stays across weeks,
so "paid tonight" alone would reopen it every week. Owner decision. A slip already waiting stays with the host
unchanged; the host's review shows the current link. `PlayerLineAccount.lineUserId` is a foreign
key to `LineAccount`, which holds the name; the link has no name of its own.

**Never blank a stored profile.** A sighting without a profile (a host link, a failed LINE lookup) records
the account and its last-seen time but leaves a stored name and picture alone. Two first sightings racing
each other hit a unique key; the loser retries once.

**Link-command sightings (2026-11-02).** Successful `/link <code>` in a LINE group adds only the sender to
the redeemed JubBad group's directory, using the member profile and source `link` (**เชื่อมกลุ่ม** / **Group link**).
A successful host DM link uses the direct-chat profile and source `host`, and adds a membership only in the group
that generated the code, provided the linking user still owns it. Other owned groups are not populated. A missing,
null or transferred code-generating group does not prevent linking the host account; it simply gets no directory
entry. Failed, expired or used codes and adding the bot alone create no account sighting. A missing group sender
also skips directory recording. Existing accounts retain their first source and stored profile when the new lookup
has no profile. Profile or directory failures never reverse successful linking or its success reply.

**Directory membership grants no powers.** Group-link senders are not automatically linked to players and
receive no payment management access. The host can link an account to a player and assign that player as collector
in JubBad. The linked owner's payment access comes from ownership, independently of directory membership. New
link sightings do not backfill accounts from earlier successful commands.

**Disconnecting the LINE group keeps the memberships (changed 2026-11-16).** `LineLinkService.unlink` /
`markLeft` leave the group's `LineAccountGroup` rows, links and slips in place (they used to delete them); a
group-link sender's delayed profile lookup still cannot add a membership after the disconnect, because
insertion shares the group lock and rechecks the live LINE group. The global `LineAccount` rows stay until
`LineAccountsService.sweep` finds that no group lists them and no link uses them.

**Retention.** `sweep` runs from the existing 6-hourly `LinePurgeScheduler` tick. It deletes an *unlinked*
`LineAccountGroup` not seen for 365 days (`UNLINKED_RETENTION_DAYS`), then every `LineAccount` with no
membership and no link; this is also what cleans up after a deleted group, whose cascade removes only the join
rows. "Linked" means a `PlayerLineAccount` with the same group and the account's `lineUserId`. A linked
membership is never swept however old, and an account with any link is never deleted (the link foreign key
cascades, so deleting it would silently drop the link).

## Current state

Everything described above is built: the three engines, the API, the Angular
client in Thai with English as a second locale, the display view, per-court
undo, resting players, wait timers, one-tap fill, all four pairing modes
(variety, balanced, level, custom), per-court singles/doubles format, session
archive, the public session summary, player pages, the host-only player roster
page (contact details, plus rank by rating or win rate), manual add on the
roster review screen (and rename or remove of any parsed name), adding a walk-in to a running session, shuttle count
and price, the per-person bill (C3) with a LINE payment card, export and delete, per-user host login
with an admin console, and a PWA manifest (no service worker, so no offline
use).

All host-feedback items so far are done and archived in
`docs/archive/2026-09-27-real-host-feedback.md`; engine questions awaiting
real-session evidence are in `docs/2026-09-25-engine-evidence-gaps.md`.
The closed competitor-feature review is archived at
`docs/archive/2026-09-21-feature-review-and-roadmap.md`.

`docs/archive/plans/2026-09-05-review-and-v2-backlog.md` records the review
that drove most of it. Its last open item, per-user login (B12), is built and
merged — see
`docs/archive/plans/2026-09-12-b12-per-user-login.md` for the design. Its original
justification for staying unbuilt (that a host role would reverse a "no auth"
decision, and that export and delete were gated only by knowing the group code)
stopped holding once admin authentication was built — the old `AdminGuard`
closed every route by default and both operations sat behind it. What one
shared token could not express was identity: per-group ownership, unequal
power between holders, and per-user revocation. `AuthGuard` and
`OwnershipGuard` now provide exactly that.

It was built on branch `worktree-per-user-auth` and held unmerged behind the
sequencing the owner set on 2026-09-08. Authentication touches every route,
so changing it while the core was unproven would have given any later fault
two plausible causes. The branch merged into `main` on 2026-09-12 (`559ea5a`).

A separate audit on 2026-09-07 found 35 issues across the engine, the API and
the docs, all since implemented; it is archived at
`docs/archive/plans/2026-09-07-project-audit-and-matchmaking-gaps.md`.
