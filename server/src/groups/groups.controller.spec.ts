import { randomUUID } from 'node:crypto';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { computeRatings } from '../../../engines/elo.ts';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { GroupsModule } from './groups.module.js';

describe('GroupsController', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let server: ReturnType<INestApplication['getHttpServer']>;

  let testAdminId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PrismaModule, GroupsModule],
    }).compile();
    app = moduleRef.createNestApplication();
    prisma = app.get(PrismaService);

    // Group.ownerId has a real foreign key to User, so the caller this
    // middleware injects has to be a real row, not just an object shape.
    const testAdmin = await prisma.user.create({
      data: { email: `groups-controller-test-admin-${randomUUID()}@example.test`, passwordHash: 'test', role: 'admin' },
    });
    testAdminId = testAdmin.id;

    // This module has no AuthModule, so nothing ever sets req.user — the
    // controller now reads it for the create-or-own check in parse() and the
    // per-owner filter in list(). Standing in for AuthGuard here with a fixed
    // admin caller keeps this file about group/roster logic, not auth; admin
    // bypasses both checks, matching the unfiltered behaviour these tests
    // already assume.
    app.use((req: { user?: unknown }, _res: unknown, next: () => void) => {
      req.user = { id: testAdminId, role: 'admin' };
      next();
    });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.init();
    // supertest calls listen() itself for every request when the server is not
    // already listening. Under a few hundred requests that churn intermittently
    // produced "socket hang up" and bogus 501s that looked like app failures.
    // Listening once here keeps a single server for the file.
    server = app.getHttpServer();
    await new Promise<void>((resolve) => server.listen(0, resolve));
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: testAdminId } });
    await app.close();
  });

  it('returns 404 for a group that does not exist', async () => {
    await request(server).get(`/groups/${randomUUID()}`).expect(404);
  });

  it('creates, reads, renames a group, and lists its players', async () => {
    const code = randomUUID();
    await prisma.group.create({ data: { code, name: 'Original Name' } });
    const player = await prisma.player.create({
      data: { groupId: code, name: 'Alice', aliases: '[]' },
    });

    try {
      const getRes = await request(server).get(`/groups/${code}`).expect(200);
      expect(getRes.body).toEqual({ code, name: 'Original Name', lastSessionCode: null });

      const putRes = await request(server)
        .put(`/groups/${code}`)
        .send({ name: 'Renamed' })
        .expect(200);
      expect(putRes.body).toEqual({ code, name: 'Renamed' });

      const playersRes = await request(server)
        .get(`/groups/${code}/players`)
        .expect(200);
      expect(playersRes.body).toEqual([{ id: player.id, name: 'Alice', aliases: [] }]);
    } finally {
      await prisma.player.deleteMany({ where: { groupId: code } });
      await prisma.group.deleteMany({ where: { code } });
    }
  });

  it('rejects an empty name on rename', async () => {
    const code = randomUUID();
    await prisma.group.create({ data: { code, name: 'X' } });
    try {
      await request(server).put(`/groups/${code}`).send({ name: '' }).expect(400);
    } finally {
      await prisma.group.deleteMany({ where: { code } });
    }
  });

  it('rejects a whitespace-only name on rename', async () => {
    const code = randomUUID();
    await prisma.group.create({ data: { code, name: 'X' } });
    try {
      await request(server).put(`/groups/${code}`).send({ name: '   ' }).expect(400);
      expect((await prisma.group.findUniqueOrThrow({ where: { code } })).name).toBe('X');
    } finally {
      await prisma.group.deleteMany({ where: { code } });
    }
  });

  it('stores a renamed group name trimmed', async () => {
    const code = randomUUID();
    await prisma.group.create({ data: { code, name: 'X' } });
    try {
      const res = await request(server).put(`/groups/${code}`).send({ name: '  Renamed  ' }).expect(200);
      expect(res.body).toEqual({ code, name: 'Renamed' });
    } finally {
      await prisma.group.deleteMany({ where: { code } });
    }
  });

  it('still renames a legacy 8-hex group', async () => {
    const code = randomUUID().slice(0, 8);
    await prisma.group.create({ data: { code, name: 'Old' } });
    try {
      await request(server).put(`/groups/${code}`).send({ name: 'New' }).expect(200);
    } finally {
      await prisma.group.deleteMany({ where: { code } });
    }
  });

  it('parses a roster message, upserting the group but never renaming it on re-parse', async () => {
    const code = randomUUID();
    // Verified directly against parseLineRosterMessage before writing this test:
    // header.venue and header.timeSlots[0].courtCount are null for this exact
    // input (the parser doesn't recognize "Court A"/"2 courts" in this phrasing)
    // - this test asserts the real output, not an assumed one.
    const rawText = '8/9/26 Court A\n19.00-20.00 2 courts\n1. Alice\n2. Bob';

    const firstRes = await request(server)
      .post(`/groups/${code}/parse`)
      .send({ groupName: 'First Name', rawText })
      .expect(201);

    expect(firstRes.body.header).toEqual({
      isoDate: '2026-09-08',
      venue: null,
      courtCount: null,
    });
    expect(firstRes.body.rosterReviews).toEqual([
      { inputName: 'Alice', match: { type: 'new' } },
      { inputName: 'Bob', match: { type: 'new' } },
    ]);
    expect(firstRes.body.waitlistReviews).toEqual([]);
    expect(firstRes.body.warnings).toEqual([
      'The date "8/9/26" has an ambiguous two-digit year — read as 2026-09-08, please confirm the session date.',
    ]);
    expect(firstRes.body.unrecognizedLines).toEqual([]);

    try {
      const group = await prisma.group.findUniqueOrThrow({ where: { code } });
      expect(group.name).toBe('First Name');

      await request(server)
        .post(`/groups/${code}/parse`)
        .send({ groupName: 'Second Name', rawText })
        .expect(201);

      const groupAfter = await prisma.group.findUniqueOrThrow({ where: { code } });
      expect(groupAfter.name).toBe('First Name');
    } finally {
      await prisma.group.deleteMany({ where: { code } });
    }
  });

  it('accepts an empty roster message on parse, claiming the group with nothing to review', async () => {
    // The manual "add players yourself" flow (GroupEntry.startManual) reuses
    // this endpoint with rawText: '' purely to claim/create the group — see
    // the comment on ParseRosterDto.rawText.
    const code = randomUUID();
    const res = await request(server)
      .post(`/groups/${code}/parse`)
      .send({ groupName: 'Manual Group', rawText: '' })
      .expect(201);

    expect(res.body.rosterReviews).toEqual([]);
    expect(res.body.waitlistReviews).toEqual([]);
    expect(res.body.header).toEqual({ isoDate: null, venue: null, courtCount: null });

    try {
      const group = await prisma.group.findUniqueOrThrow({ where: { code } });
      expect(group.name).toBe('Manual Group');
      expect(group.ownerId).toBe(testAdminId);
    } finally {
      await prisma.group.deleteMany({ where: { code } });
    }
  });
  it('lists a group\'s sessions newest first with a match count', async () => {
    const code = randomUUID();
    await prisma.group.create({ data: { code, name: 'G' } });
    const older = randomUUID();
    const newer = randomUUID();
    await prisma.session.create({
      data: {
        code: older,
        groupId: code,
        date: '2026-09-01',
        venue: 'Old Gym',
        courtCount: 2,
        rawImportText: '',
        createdAt: new Date('2026-09-01T10:00:00.000Z'),
        endedAt: new Date('2026-09-01T12:00:00.000Z'),
      },
    });
    await prisma.session.create({
      data: {
        code: newer,
        groupId: code,
        date: '2026-09-08',
        courtCount: 1,
        rawImportText: '',
        createdAt: new Date('2026-09-08T10:00:00.000Z'),
      },
    });
    await prisma.pairing.create({
      data: {
        // This proposal must not count in archive history.
        sessionId: newer,
        courtNumber: 1,
        matchNumber: 1,
        teamA: JSON.stringify(['p1', 'p2']),
        teamB: JSON.stringify(['p3', 'p4']),
      },
    });
    await prisma.pairing.create({
      data: {
        sessionId: older,
        courtNumber: 1,
        matchNumber: 1,
        teamA: JSON.stringify(['p1', 'p2']),
        teamB: JSON.stringify(['p3', 'p4']),
        confirmedAt: new Date(),
        endedAt: new Date(),
        winner: 'A',
      },
    });

    try {
      const res = await request(server).get(`/groups/${code}/sessions`).expect(200);
      expect(res.body).toHaveLength(2);
      expect(res.body[0].code).toBe(newer);
      expect(res.body[0].endedAt).toBeNull();
      expect(res.body[1].code).toBe(older);
      expect(res.body[1].venue).toBe('Old Gym');
      expect(res.body[1].matchCount).toBe(1);
      expect(res.body[0].matchCount).toBe(0);
    } finally {
      await prisma.pairing.deleteMany({ where: { sessionId: { in: [older, newer] } } });
      await prisma.session.deleteMany({ where: { groupId: code } });
      await prisma.group.deleteMany({ where: { code } });
    }
  });

  it('404s listing sessions for an unknown group', async () => {
    await request(server).get(`/groups/${randomUUID()}/sessions`).expect(404);
  });

  it('exports a group with per-court formats and a singles match intact', async () => {
    const code = randomUUID();
    const sessionCode = randomUUID();
    await prisma.group.create({ data: { code, name: 'G' } });
    const [a, b] = await Promise.all(
      ['A', 'B'].map((name) => prisma.player.create({ data: { groupId: code, name, aliases: '[]' } }))
    );
    await prisma.session.create({
      data: {
        code: sessionCode,
        groupId: code,
        courtCount: 2,
        rawImportText: '',
        courtFormats: JSON.stringify(['doubles', 'singles']),
      },
    });
    await prisma.pairing.create({
      data: {
        sessionId: sessionCode,
        courtNumber: 2,
        matchNumber: 1,
        teamA: JSON.stringify([a.id]),
        teamB: JSON.stringify([b.id]),
        confirmedAt: new Date(),
        endedAt: new Date(),
        winner: 'A',
      },
    });

    try {
      const res = await request(server).get(`/groups/${code}/export`).expect(200);
      const session = res.body.sessions.find((s: { code: string }) => s.code === sessionCode);
      expect(session.courtFormats).toEqual(['doubles', 'singles']);
      expect(session.matches[0].teamA).toEqual([a.id]);
      expect(session.matches[0].teamB).toEqual([b.id]);
    } finally {
      await prisma.pairing.deleteMany({ where: { sessionId: sessionCode } });
      await prisma.session.deleteMany({ where: { code: sessionCode } });
      await prisma.player.deleteMany({ where: { groupId: code } });
      await prisma.group.deleteMany({ where: { code } });
    }
  });

  it('exports a half-filled custom-mode draft with its empty seats intact, rather than throwing', async () => {
    const code = randomUUID();
    const sessionCode = randomUUID();
    await prisma.group.create({ data: { code, name: 'G' } });
    const a = await prisma.player.create({ data: { groupId: code, name: 'A', aliases: '[]' } });
    await prisma.session.create({
      data: { code: sessionCode, groupId: code, courtCount: 1, rawImportText: '', mode: 'custom' },
    });
    await prisma.pairing.create({
      data: {
        sessionId: sessionCode,
        courtNumber: 1,
        matchNumber: 1,
        teamA: JSON.stringify([a.id, null]),
        teamB: JSON.stringify([null, null]),
      },
    });

    try {
      const res = await request(server).get(`/groups/${code}/export`).expect(200);
      const session = res.body.sessions.find((s: { code: string }) => s.code === sessionCode);
      expect(session.matches[0].teamA).toEqual([a.id, null]);
      expect(session.matches[0].teamB).toEqual([null, null]);
    } finally {
      await prisma.pairing.deleteMany({ where: { sessionId: sessionCode } });
      await prisma.session.deleteMany({ where: { code: sessionCode } });
      await prisma.player.deleteMany({ where: { groupId: code } });
      await prisma.group.deleteMany({ where: { code } });
    }
  });

  it('reports a player\'s record, best partner and most-faced opponent', async () => {
    const code = randomUUID();
    const sessionCode = randomUUID();
    await prisma.group.create({ data: { code, name: 'G' } });
    const [me, ally, foe, other] = await Promise.all(
      ['Me', 'Ally', 'Foe', 'Other'].map((name) =>
        prisma.player.create({ data: { groupId: code, name, aliases: '[]' } })
      )
    );
    await prisma.session.create({
      data: { code: sessionCode, groupId: code, courtCount: 1, rawImportText: '' },
    });
    // Me + Ally beat Foe + Other twice; Me + Other lose to Foe + Ally once.
    const played = [
      { a: [me.id, ally.id], b: [foe.id, other.id], w: 'A' },
      { a: [me.id, ally.id], b: [foe.id, other.id], w: 'A' },
      { a: [me.id, other.id], b: [foe.id, ally.id], w: 'B' },
    ];
    for (const [i, m] of played.entries()) {
      await prisma.pairing.create({
        data: {
          sessionId: sessionCode,
          courtNumber: 1,
          matchNumber: i + 1,
          teamA: JSON.stringify(m.a),
          teamB: JSON.stringify(m.b),
          confirmedAt: new Date(Date.now() + i * 1000),
          endedAt: new Date(),
          winner: m.w,
        },
      });
    }
    // This match was played but abandoned before a result. It belongs in
    // played/partner/opponent totals, but must not create an Elo or win/loss.
    await prisma.pairing.create({
      data: {
        sessionId: sessionCode,
        courtNumber: 1,
        matchNumber: 4,
        teamA: JSON.stringify([me.id, ally.id]),
        teamB: JSON.stringify([foe.id, other.id]),
        confirmedAt: new Date(Date.now() + 4_000),
        endedAt: new Date(),
      },
    });

    try {
      const res = await request(server)
        .get(`/groups/${code}/players/${me.id}/stats`)
        .expect(200);
      expect(res.body.name).toBe('Me');
      expect(res.body.played).toBe(4);
      expect(res.body.won).toBe(2);
      expect(res.body.winRate).toBeCloseTo(2 / 3, 5);
      expect(res.body.bestPartner.playerId).toBe(ally.id);
      expect(res.body.mostFacedOpponent.playerId).toBe(foe.id);
      expect(res.body.mostFacedOpponent.played).toBe(4);
      const decisiveRating = computeRatings(
        played.map((match) => ({
          teamA: match.a as [string, string],
          teamB: match.b as [string, string],
          winner: match.w as 'A' | 'B',
        }))
      );
      expect(res.body.rating).toBe(Math.round(decisiveRating.get(me.id)!));
    } finally {
      await prisma.pairing.deleteMany({ where: { sessionId: sessionCode } });
      await prisma.session.deleteMany({ where: { code: sessionCode } });
      await prisma.player.deleteMany({ where: { groupId: code } });
      await prisma.group.deleteMany({ where: { code } });
    }
  });

  it('splits played/won/winRate by singles vs doubles, null when a format was never played', async () => {
    const code = randomUUID();
    const sessionCode = randomUUID();
    await prisma.group.create({ data: { code, name: 'G' } });
    const [me, ally, foe, other] = await Promise.all(
      ['Me', 'Ally', 'Foe', 'Other'].map((name) =>
        prisma.player.create({ data: { groupId: code, name, aliases: '[]' } })
      )
    );
    await prisma.session.create({
      data: { code: sessionCode, groupId: code, courtCount: 1, rawImportText: '' },
    });
    // Me+Ally beat Foe+Other twice (doubles), then Me loses to Foe one-on-one (singles).
    const rows = [
      { teamA: [me.id, ally.id], teamB: [foe.id, other.id], winner: 'A' as const, n: 1 },
      { teamA: [me.id, ally.id], teamB: [foe.id, other.id], winner: 'A' as const, n: 2 },
      { teamA: [me.id], teamB: [foe.id], winner: 'B' as const, n: 3 },
    ];
    for (const r of rows) {
      await prisma.pairing.create({
        data: {
          sessionId: sessionCode,
          courtNumber: 1,
          matchNumber: r.n,
          teamA: JSON.stringify(r.teamA),
          teamB: JSON.stringify(r.teamB),
          confirmedAt: new Date(Date.now() + r.n * 1000),
          endedAt: new Date(),
          winner: r.winner,
        },
      });
    }

    try {
      const meRes = await request(server)
        .get(`/groups/${code}/players/${me.id}/stats`)
        .expect(200);
      expect(meRes.body.doubles).toEqual({ played: 2, won: 2, winRate: 1 });
      expect(meRes.body.singles).toEqual({ played: 1, won: 0, winRate: 0 });
      // Combined totals stay exactly what they are today.
      expect(meRes.body.played).toBe(3);
      expect(meRes.body.won).toBe(2);

      const allyRes = await request(server)
        .get(`/groups/${code}/players/${ally.id}/stats`)
        .expect(200);
      expect(allyRes.body.doubles).toEqual({ played: 2, won: 2, winRate: 1 });
      expect(allyRes.body.singles).toBeNull();
    } finally {
      await prisma.pairing.deleteMany({ where: { sessionId: sessionCode } });
      await prisma.session.deleteMany({ where: { code: sessionCode } });
      await prisma.player.deleteMany({ where: { groupId: code } });
      await prisma.group.deleteMany({ where: { code } });
    }
  });

  it('reports partners and active group size over the last 30 days only', async () => {
    const code = randomUUID();
    const sessionCode = randomUUID();
    await prisma.group.create({ data: { code, name: 'G' } });
    const [me, ally, old, foe, other, solo] = await Promise.all(
      ['Me', 'Ally', 'Old', 'Foe', 'Other', 'Solo'].map((name) =>
        prisma.player.create({ data: { groupId: code, name, aliases: '[]' } })
      )
    );
    await prisma.session.create({
      data: { code: sessionCode, groupId: code, courtCount: 1, rawImportText: '' },
    });
    const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);

    // In window (29 days ago): Me partners Ally, doubles, vs Foe+Other.
    await prisma.pairing.create({
      data: {
        sessionId: sessionCode,
        courtNumber: 1,
        matchNumber: 1,
        teamA: JSON.stringify([me.id, ally.id]),
        teamB: JSON.stringify([foe.id, other.id]),
        confirmedAt: daysAgo(29),
        endedAt: daysAgo(29),
        winner: 'A',
      },
    });
    // Out of window (31 days ago): Me partners Old — must not count.
    await prisma.pairing.create({
      data: {
        sessionId: sessionCode,
        courtNumber: 1,
        matchNumber: 2,
        teamA: JSON.stringify([me.id, old.id]),
        teamB: JSON.stringify([foe.id, other.id]),
        confirmedAt: daysAgo(31),
        endedAt: daysAgo(31),
        winner: 'A',
      },
    });
    // In window (5 days ago): Me plays Solo in singles — Solo is active
    // recently but never a partner.
    await prisma.pairing.create({
      data: {
        sessionId: sessionCode,
        courtNumber: 1,
        matchNumber: 3,
        teamA: JSON.stringify([solo.id]),
        teamB: JSON.stringify([me.id]),
        confirmedAt: daysAgo(5),
        endedAt: daysAgo(5),
        winner: 'B',
      },
    });

    try {
      const res = await request(server)
        .get(`/groups/${code}/players/${me.id}/stats`)
        .expect(200);
      // Only Ally, from the in-window match — Old (out of window) excluded.
      expect(res.body.partnersLast30Days.distinct).toBe(1);
      // Ally, Foe, Other (match 1) and Solo (match 3) were active in the
      // window; Old (only in the out-of-window match) and Me are excluded.
      expect(res.body.partnersLast30Days.groupSize).toBe(4);
    } finally {
      await prisma.pairing.deleteMany({ where: { sessionId: sessionCode } });
      await prisma.session.deleteMany({ where: { code: sessionCode } });
      await prisma.player.deleteMany({ where: { groupId: code } });
      await prisma.group.deleteMany({ where: { code } });
    }
  });

  it('omits singlesRating for a player who has never played singles', async () => {
    const code = randomUUID();
    const sessionCode = randomUUID();
    await prisma.group.create({ data: { code, name: 'G' } });
    const [me, ally, foe, other] = await Promise.all(
      ['Me', 'Ally', 'Foe', 'Other'].map((name) =>
        prisma.player.create({ data: { groupId: code, name, aliases: '[]' } })
      )
    );
    await prisma.session.create({
      data: { code: sessionCode, groupId: code, courtCount: 1, rawImportText: '' },
    });
    await prisma.pairing.create({
      data: {
        sessionId: sessionCode,
        courtNumber: 1,
        matchNumber: 1,
        teamA: JSON.stringify([me.id, ally.id]),
        teamB: JSON.stringify([foe.id, other.id]),
        confirmedAt: new Date(),
        endedAt: new Date(),
        winner: 'A',
      },
    });

    try {
      const res = await request(server).get(`/groups/${code}/players/${me.id}/stats`).expect(200);
      expect(res.body.singlesRating).toBeNull();
    } finally {
      await prisma.pairing.deleteMany({ where: { sessionId: sessionCode } });
      await prisma.session.deleteMany({ where: { code: sessionCode } });
      await prisma.player.deleteMany({ where: { groupId: code } });
      await prisma.group.deleteMany({ where: { code } });
    }
  });

  it('keeps singlesRating null when the only singles match was abandoned without a result', async () => {
    // Regression: hasSinglesMatch used to be computed by scanning every
    // singles appearance in `matches`, including a no-result one, while the
    // Elo track it read from (`ratings.singles`) only ever replays decisive
    // matches. A player whose only singles match had no winner got a
    // fabricated 1200 "rating" instead of the null this field promises.
    const code = randomUUID();
    const sessionCode = randomUUID();
    await prisma.group.create({ data: { code, name: 'G' } });
    const [me, foe] = await Promise.all(
      ['Me', 'Foe'].map((name) => prisma.player.create({ data: { groupId: code, name, aliases: '[]' } }))
    );
    await prisma.session.create({
      data: { code: sessionCode, groupId: code, courtCount: 1, rawImportText: '' },
    });
    await prisma.pairing.create({
      data: {
        sessionId: sessionCode,
        courtNumber: 1,
        matchNumber: 1,
        teamA: JSON.stringify([me.id]),
        teamB: JSON.stringify([foe.id]),
        confirmedAt: new Date(),
        endedAt: new Date(),
        // No winner — played, but abandoned.
      },
    });

    try {
      const res = await request(server).get(`/groups/${code}/players/${me.id}/stats`).expect(200);
      expect(res.body.singlesRating).toBeNull();
    } finally {
      await prisma.pairing.deleteMany({ where: { sessionId: sessionCode } });
      await prisma.session.deleteMany({ where: { code: sessionCode } });
      await prisma.player.deleteMany({ where: { groupId: code } });
      await prisma.group.deleteMany({ where: { code } });
    }
  });

  it('gives a player independent singles and doubles ratings', async () => {
    const code = randomUUID();
    const sessionCode = randomUUID();
    await prisma.group.create({ data: { code, name: 'G' } });
    const [me, ally, foe, other] = await Promise.all(
      ['Me', 'Ally', 'Foe', 'Other'].map((name) =>
        prisma.player.create({ data: { groupId: code, name, aliases: '[]' } })
      )
    );
    await prisma.session.create({
      data: { code: sessionCode, groupId: code, courtCount: 1, rawImportText: '' },
    });
    // Me loses every singles match against Foe, but wins every doubles match
    // partnered with Ally against Foe+Other — the two ratings must diverge.
    await Promise.all([
      prisma.pairing.create({
        data: {
          sessionId: sessionCode,
          courtNumber: 1,
          matchNumber: 1,
          teamA: JSON.stringify([me.id]),
          teamB: JSON.stringify([foe.id]),
          confirmedAt: new Date(),
          endedAt: new Date(),
          winner: 'B',
        },
      }),
      prisma.pairing.create({
        data: {
          sessionId: sessionCode,
          courtNumber: 1,
          matchNumber: 2,
          teamA: JSON.stringify([me.id, ally.id]),
          teamB: JSON.stringify([foe.id, other.id]),
          confirmedAt: new Date(),
          endedAt: new Date(),
          winner: 'A',
        },
      }),
    ]);

    try {
      const res = await request(server).get(`/groups/${code}/players/${me.id}/stats`).expect(200);
      expect(res.body.singlesRating).not.toBeNull();
      expect(res.body.singlesRating).toBeLessThan(1200);
      expect(res.body.rating).toBeGreaterThan(1200);
    } finally {
      await prisma.pairing.deleteMany({ where: { sessionId: sessionCode } });
      await prisma.session.deleteMany({ where: { code: sessionCode } });
      await prisma.player.deleteMany({ where: { groupId: code } });
      await prisma.group.deleteMany({ where: { code } });
    }
  });

  /**
   * Best partner is a win rate, but only above a floor of 5 decisive games
   * together. Without the floor this fixture would crown Flawless on 2-from-2
   * at 100%. With it, Flawless is not eligible at all and Frequent wins on
   * 33% — a worse rate, but the only one measured over enough games to mean
   * anything. This pins the floor: delete it and this test crowns Flawless.
   */
  it('ignores a perfect record set over too few games together', async () => {
    const code = randomUUID();
    const sessionCode = randomUUID();
    await prisma.group.create({ data: { code, name: 'G' } });
    const [me, frequent, flawless, foeA, foeB] = await Promise.all(
      ['Me', 'Frequent', 'Flawless', 'FoeA', 'FoeB'].map((name) =>
        prisma.player.create({ data: { groupId: code, name, aliases: '[]' } })
      )
    );
    await prisma.session.create({
      data: { code: sessionCode, groupId: code, courtCount: 1, rawImportText: '' },
    });
    // With Frequent: 2 wins from 6 (33%). With Flawless: 2 wins from 2 (100%).
    const matches = [
      ...Array.from({ length: 2 }, () => ({ mate: frequent.id, win: true })),
      ...Array.from({ length: 4 }, () => ({ mate: frequent.id, win: false })),
      ...Array.from({ length: 2 }, () => ({ mate: flawless.id, win: true })),
    ];
    for (const [i, m] of matches.entries()) {
      await prisma.pairing.create({
        data: {
          sessionId: sessionCode,
          courtNumber: 1,
          matchNumber: i + 1,
          teamA: JSON.stringify([me.id, m.mate]),
          teamB: JSON.stringify([foeA.id, foeB.id]),
          confirmedAt: new Date(Date.now() + i * 1000),
          endedAt: new Date(),
          winner: m.win ? 'A' : 'B',
        },
      });
    }

    try {
      const res = await request(server)
        .get(`/groups/${code}/players/${me.id}/stats`)
        .expect(200);
      expect(res.body.bestPartner.playerId).toBe(frequent.id);
      expect(res.body.bestPartner.winRate).toBeCloseTo(2 / 6, 5);
      expect(res.body.bestPartner.provisional).toBe(false);
    } finally {
      await prisma.pairing.deleteMany({ where: { sessionId: sessionCode } });
      await prisma.session.deleteMany({ where: { code: sessionCode } });
      await prisma.player.deleteMany({ where: { groupId: code } });
      await prisma.group.deleteMany({ where: { code } });
    }
  });

  it('reports a player who has never played without inventing partners', async () => {
    const code = randomUUID();
    await prisma.group.create({ data: { code, name: 'G' } });
    const player = await prisma.player.create({
      data: { groupId: code, name: 'New', aliases: '[]' },
    });

    try {
      const res = await request(server)
        .get(`/groups/${code}/players/${player.id}/stats`)
        .expect(200);
      expect(res.body.played).toBe(0);
      expect(res.body.winRate).toBeNull();
      expect(res.body.bestPartner).toBeNull();
      expect(res.body.mostFacedOpponent).toBeNull();
    } finally {
      await prisma.player.deleteMany({ where: { groupId: code } });
      await prisma.group.deleteMany({ where: { code } });
    }
  });

  it('404s player stats for someone outside the group', async () => {
    const code = randomUUID();
    await prisma.group.create({ data: { code, name: 'G' } });
    try {
      await request(server)
        .get(`/groups/${code}/players/${randomUUID()}/stats`)
        .expect(404);
    } finally {
      await prisma.group.deleteMany({ where: { code } });
    }
  });

  it('exports a group as JSON with its players, sessions and matches', async () => {
    const code = randomUUID();
    const sessionCode = randomUUID();
    await prisma.group.create({ data: { code, name: 'Export Me' } });
    const player = await prisma.player.create({
      data: { groupId: code, name: 'Alice', aliases: JSON.stringify(['Alicia']) },
    });
    await prisma.session.create({
      data: { code: sessionCode, groupId: code, courtCount: 1, rawImportText: 'raw' },
    });
    await prisma.sessionRoster.create({ data: { sessionId: sessionCode, playerId: player.id } });
    await prisma.pairing.create({
      data: {
        sessionId: sessionCode,
        courtNumber: 1,
        matchNumber: 1,
        teamA: JSON.stringify([player.id, 'x']),
        teamB: JSON.stringify(['y', 'z']),
        confirmedAt: new Date(),
        endedAt: new Date(),
        winner: 'A',
      },
    });

    try {
      const res = await request(server).get(`/groups/${code}/export`).expect(200);
      expect(res.body.group.name).toBe('Export Me');
      expect(res.body.players).toHaveLength(1);
      // Aliases come back as a real array, not the JSON string the DB holds.
      expect(res.body.players[0].aliases).toEqual(['Alicia']);
      expect(res.body.sessions).toHaveLength(1);
      expect(res.body.sessions[0].rosterPlayerIds).toEqual([player.id]);
      expect(res.body.sessions[0].matches).toHaveLength(1);
      expect(res.body.sessions[0].matches[0].teamA).toEqual([player.id, 'x']);
      expect(typeof res.body.exportedAt).toBe('string');
    } finally {
      await prisma.pairing.deleteMany({ where: { sessionId: sessionCode } });
      await prisma.sessionRoster.deleteMany({ where: { sessionId: sessionCode } });
      await prisma.session.deleteMany({ where: { code: sessionCode } });
      await prisma.player.deleteMany({ where: { groupId: code } });
      await prisma.group.deleteMany({ where: { code } });
    }
  });

  it('deletes a group and everything under it', async () => {
    const code = randomUUID();
    const sessionCode = randomUUID();
    await prisma.group.create({ data: { code, name: 'Delete Me' } });
    const player = await prisma.player.create({
      data: { groupId: code, name: 'Alice', aliases: '[]' },
    });
    await prisma.session.create({
      data: { code: sessionCode, groupId: code, courtCount: 1, rawImportText: '' },
    });
    await prisma.sessionRoster.create({ data: { sessionId: sessionCode, playerId: player.id } });
    await prisma.waitlist.create({
      data: { sessionId: sessionCode, playerId: player.id, position: 0 },
    });
    await prisma.pairing.create({
      data: {
        sessionId: sessionCode,
        courtNumber: 1,
        matchNumber: 1,
        teamA: JSON.stringify([player.id, 'x']),
        teamB: JSON.stringify(['y', 'z']),
      },
    });

    await request(server).delete(`/groups/${code}`).expect(200);

    expect(await prisma.group.findUnique({ where: { code } })).toBeNull();
    expect(await prisma.player.findMany({ where: { groupId: code } })).toEqual([]);
    expect(await prisma.session.findMany({ where: { groupId: code } })).toEqual([]);
    expect(await prisma.pairing.findMany({ where: { sessionId: sessionCode } })).toEqual([]);
    expect(await prisma.sessionRoster.findMany({ where: { sessionId: sessionCode } })).toEqual([]);
    expect(await prisma.waitlist.findMany({ where: { sessionId: sessionCode } })).toEqual([]);
  });

  it('404s deleting a group that does not exist', async () => {
    await request(server).delete(`/groups/${randomUUID()}`).expect(404);
  });

  /**
   * Builds a group where `me` partners each named mate for a run of matches,
   * so a test only has to state the win/loss shape it cares about.
   */
  const partnerFixture = async (runs: { name: string; wins: number; losses: number }[]) => {
    const code = randomUUID();
    const sessionCode = randomUUID();
    await prisma.group.create({ data: { code, name: 'G' } });
    const me = await prisma.player.create({
      data: { groupId: code, name: 'Me', aliases: '[]' },
    });
    const foeA = await prisma.player.create({
      data: { groupId: code, name: 'FoeA', aliases: '[]' },
    });
    const foeB = await prisma.player.create({
      data: { groupId: code, name: 'FoeB', aliases: '[]' },
    });
    await prisma.session.create({
      data: { code: sessionCode, groupId: code, courtCount: 1, rawImportText: '' },
    });

    const mates = new Map<string, string>();
    let matchNumber = 0;
    for (const run of runs) {
      const mate = await prisma.player.create({
        data: { groupId: code, name: run.name, aliases: '[]' },
      });
      mates.set(run.name, mate.id);
      const outcomes = [
        ...Array.from({ length: run.wins }, () => true),
        ...Array.from({ length: run.losses }, () => false),
      ];
      for (const win of outcomes) {
        matchNumber += 1;
        await prisma.pairing.create({
          data: {
            sessionId: sessionCode,
            courtNumber: 1,
            matchNumber,
            teamA: JSON.stringify([me.id, mate.id]),
            teamB: JSON.stringify([foeA.id, foeB.id]),
            confirmedAt: new Date(Date.now() + matchNumber * 1000),
            endedAt: new Date(),
            winner: win ? 'A' : 'B',
          },
        });
      }
    }

    const cleanup = async () => {
      await prisma.pairing.deleteMany({ where: { sessionId: sessionCode } });
      await prisma.session.deleteMany({ where: { code: sessionCode } });
      await prisma.player.deleteMany({ where: { groupId: code } });
      await prisma.group.deleteMany({ where: { code } });
    };
    return { code, me, foes: [foeA.id, foeB.id] as const, mates, cleanup };
  };

  it('prefers the better rate once both partners clear the floor', async () => {
    // Steady: 5 of 8 (62%). Sharp: 5 of 6 (83%) on fewer games. Under the old
    // wins-then-games-played rule these tie on 5 wins and Steady takes it.
    const { code, me, mates, cleanup } = await partnerFixture([
      { name: 'Steady', wins: 5, losses: 3 },
      { name: 'Sharp', wins: 5, losses: 1 },
    ]);
    try {
      const res = await request(server)
        .get(`/groups/${code}/players/${me.id}/stats`)
        .expect(200);
      expect(res.body.bestPartner.playerId).toBe(mates.get('Sharp'));
      expect(res.body.bestPartner.winRate).toBeCloseTo(5 / 6, 5);
    } finally {
      await cleanup();
    }
  });

  it('breaks an equal rate towards the pair that has played more', async () => {
    const { code, me, mates, cleanup } = await partnerFixture([
      { name: 'Proven', wins: 6, losses: 3 },
      { name: 'Newer', wins: 4, losses: 2 },
    ]);
    try {
      const res = await request(server)
        .get(`/groups/${code}/players/${me.id}/stats`)
        .expect(200);
      expect(res.body.bestPartner.winRate).toBeCloseTo(2 / 3, 5);
      expect(res.body.bestPartner.playerId).toBe(mates.get('Proven'));
    } finally {
      await cleanup();
    }
  });

  it('falls back to most wins together, flagged provisional, below the floor', async () => {
    // Nobody has 5 games with anyone yet, which is every new group for its
    // first few nights. Showing nothing would leave the panel empty, so the
    // old count stands in and says so.
    const { code, me, mates, cleanup } = await partnerFixture([
      { name: 'Some', wins: 2, losses: 1 },
      { name: 'Fewer', wins: 1, losses: 0 },
    ]);
    try {
      const res = await request(server)
        .get(`/groups/${code}/players/${me.id}/stats`)
        .expect(200);
      expect(res.body.bestPartner.playerId).toBe(mates.get('Some'));
      expect(res.body.bestPartner.provisional).toBe(true);
    } finally {
      await cleanup();
    }
  });

  it('does not let an abandoned match count against a pairing rate', async () => {
    const { code, me, foes, mates, cleanup } = await partnerFixture([
      { name: 'Solid', wins: 5, losses: 1 },
    ]);
    try {
      const before = await request(server)
        .get(`/groups/${code}/players/${me.id}/stats`)
        .expect(200);
      expect(before.body.bestPartner.winRate).toBeCloseTo(5 / 6, 5);

      const session = await prisma.session.findFirstOrThrow({ where: { groupId: code } });
      await prisma.pairing.create({
        data: {
          sessionId: session.code,
          courtNumber: 1,
          matchNumber: 99,
          teamA: JSON.stringify([me.id, mates.get('Solid')!]),
          teamB: JSON.stringify(foes),
          confirmedAt: new Date(),
          endedAt: new Date(),
          winner: null,
        },
      });

      const after = await request(server)
        .get(`/groups/${code}/players/${me.id}/stats`)
        .expect(200);
      expect(after.body.bestPartner.winRate).toBeCloseTo(5 / 6, 5);
      expect(after.body.bestPartner.played).toBe(7);
    } finally {
      await cleanup();
    }
  });

  describe('GET players/manage', () => {
    it('returns contact info and rating stats for every player in the group', async () => {
      const code = randomUUID();
      await prisma.group.create({ data: { code, name: 'G' } });
      const player = await prisma.player.create({
        data: { groupId: code, name: 'Me', aliases: '[]', age: 30, email: 'me@example.test', phone: '0812345678' },
      });

      try {
        const res = await request(server).get(`/groups/${code}/players/manage`).expect(200);
        expect(res.body).toEqual([
          {
            id: player.id,
            name: 'Me',
            aliases: [],
            age: 30,
            email: 'me@example.test',
            phone: '0812345678',
            level: null,
            rating: 1200,
            singlesRating: null,
            winRate: null,
            regular: false,
            lineAccount: null,
          },
        ]);
      } finally {
        await prisma.player.deleteMany({ where: { groupId: code } });
        await prisma.group.deleteMany({ where: { code } });
      }
    });

    it('404s for a group that does not exist', async () => {
      await request(server).get(`/groups/${randomUUID()}/players/manage`).expect(404);
    });
  });

  describe('PUT players/:playerId', () => {
    it('updates name/age/email/phone', async () => {
      const code = randomUUID();
      await prisma.group.create({ data: { code, name: 'G' } });
      const player = await prisma.player.create({ data: { groupId: code, name: 'Old', aliases: '[]' } });

      try {
        const res = await request(server)
          .put(`/groups/${code}/players/${player.id}`)
          .send({ name: 'New', age: 25, email: 'new@example.test', phone: '0899999999' })
          .expect(200);
        expect(res.body).toMatchObject({
          id: player.id,
          name: 'New',
          age: 25,
          email: 'new@example.test',
          phone: '0899999999',
        });
        const stored = await prisma.player.findUnique({ where: { id: player.id } });
        expect(stored?.name).toBe('New');
      } finally {
        await prisma.player.deleteMany({ where: { groupId: code } });
        await prisma.group.deleteMany({ where: { code } });
      }
    });

    it('clears age/email/phone to null when the request omits them', async () => {
      const code = randomUUID();
      await prisma.group.create({ data: { code, name: 'G' } });
      const player = await prisma.player.create({
        data: { groupId: code, name: 'Old', aliases: '[]', age: 40, email: 'x@example.test', phone: '0811111111' },
      });

      try {
        await request(server).put(`/groups/${code}/players/${player.id}`).send({ name: 'Old' }).expect(200);
        const stored = await prisma.player.findUnique({ where: { id: player.id } });
        expect(stored?.age).toBeNull();
        expect(stored?.email).toBeNull();
        expect(stored?.phone).toBeNull();
      } finally {
        await prisma.player.deleteMany({ where: { groupId: code } });
        await prisma.group.deleteMany({ where: { code } });
      }
    });

    it('rejects an invalid email with 400', async () => {
      const code = randomUUID();
      await prisma.group.create({ data: { code, name: 'G' } });
      const player = await prisma.player.create({ data: { groupId: code, name: 'Old', aliases: '[]' } });

      try {
        await request(server)
          .put(`/groups/${code}/players/${player.id}`)
          .send({ name: 'Old', email: 'not-an-email' })
          .expect(400);
      } finally {
        await prisma.player.deleteMany({ where: { groupId: code } });
        await prisma.group.deleteMany({ where: { code } });
      }
    });

    it('rejects an out-of-range age with 400', async () => {
      const code = randomUUID();
      await prisma.group.create({ data: { code, name: 'G' } });
      const player = await prisma.player.create({ data: { groupId: code, name: 'Old', aliases: '[]' } });

      try {
        await request(server)
          .put(`/groups/${code}/players/${player.id}`)
          .send({ name: 'Old', age: 200 })
          .expect(400);
      } finally {
        await prisma.player.deleteMany({ where: { groupId: code } });
        await prisma.group.deleteMany({ where: { code } });
      }
    });

    it('404s for a player that belongs to a different group', async () => {
      const code = randomUUID();
      const otherCode = randomUUID();
      await prisma.group.create({ data: { code, name: 'G' } });
      await prisma.group.create({ data: { code: otherCode, name: 'Other' } });
      const foreign = await prisma.player.create({ data: { groupId: otherCode, name: 'Foreign', aliases: '[]' } });

      try {
        await request(server)
          .put(`/groups/${code}/players/${foreign.id}`)
          .send({ name: 'Hacked' })
          .expect(404);
      } finally {
        await prisma.player.deleteMany({ where: { groupId: { in: [code, otherCode] } } });
        await prisma.group.deleteMany({ where: { code: { in: [code, otherCode] } } });
      }
    });
  });

  describe('group rule', () => {
    async function makeGroup(names: string[]) {
      const code = randomUUID();
      await prisma.group.create({ data: { code, name: 'Rules' } });
      const players = [];
      for (const name of names) {
        players.push(await prisma.player.create({ data: { groupId: code, name, aliases: '[]' } }));
      }
      return { code, ids: players.map((p) => p.id) };
    }

    async function dropGroup(code: string) {
      const sessions = await prisma.session.findMany({ where: { groupId: code }, select: { code: true } });
      const sessionIds = sessions.map((s) => s.code);
      await prisma.pairing.deleteMany({ where: { sessionId: { in: sessionIds } } });
      await prisma.session.deleteMany({ where: { groupId: code } });
      await prisma.playerRule.deleteMany({ where: { groupId: code } });
      await prisma.player.deleteMany({ where: { groupId: code } });
      await prisma.group.deleteMany({ where: { code } });
    }

    it('group rule: creates a rule with its pair sorted, and lists it', async () => {
      const { code, ids } = await makeGroup(['A', 'B']);
      const [lo, hi] = [...ids].sort();
      try {
        const res = await request(server)
          .post(`/groups/${code}/rules`)
          .send({ playerAId: hi, playerBId: lo, kind: 'never-teammates' })
          .expect(201);
        expect(res.body).toMatchObject({ groupId: code, playerAId: lo, playerBId: hi, kind: 'never-teammates' });
        expect(typeof res.body.id).toBe('string');

        const list = await request(server).get(`/groups/${code}/rules`).expect(200);
        expect(list.body).toHaveLength(1);
        expect(list.body[0].id).toBe(res.body.id);
      } finally {
        await dropGroup(code);
      }
    });

    it('group rule: rejects a second rule for the same pair in either order', async () => {
      const { code, ids } = await makeGroup(['A', 'B']);
      try {
        await request(server).post(`/groups/${code}/rules`).send({ playerAId: ids[0], playerBId: ids[1], kind: 'never-teammates' }).expect(201);
        const res = await request(server)
          .post(`/groups/${code}/rules`)
          .send({ playerAId: ids[1], playerBId: ids[0], kind: 'never-same-court' })
          .expect(409);
        expect(res.body.code).toBe('PAIR_RULE_EXISTS');
        expect(await prisma.playerRule.count({ where: { groupId: code } })).toBe(1);
      } finally {
        await dropGroup(code);
      }
    });

    it('group rule: rejects a self-link, an unknown kind, and a player from another group', async () => {
      const { code, ids } = await makeGroup(['A', 'B']);
      const other = await makeGroup(['X']);
      try {
        const self = await request(server).post(`/groups/${code}/rules`).send({ playerAId: ids[0], playerBId: ids[0], kind: 'must-pair' }).expect(400);
        expect(self.body.code).toBe('PAIR_RULE_SELF');
        await request(server).post(`/groups/${code}/rules`).send({ playerAId: ids[0], playerBId: ids[1], kind: 'friends' }).expect(400);
        await request(server).post(`/groups/${code}/rules`).send({ playerAId: ids[0], playerBId: other.ids[0], kind: 'must-pair' }).expect(404);
        expect(await prisma.playerRule.count({ where: { groupId: { in: [code, other.code] } } })).toBe(0);
      } finally {
        await dropGroup(code);
        await dropGroup(other.code);
      }
    });

    it('group rule: allows one must-pair link per player but several negative rules', async () => {
      const { code, ids } = await makeGroup(['A', 'B', 'C', 'D']);
      const [a, b, c, d] = ids;
      try {
        await request(server).post(`/groups/${code}/rules`).send({ playerAId: a, playerBId: b, kind: 'must-pair' }).expect(201);
        const second = await request(server).post(`/groups/${code}/rules`).send({ playerAId: c, playerBId: a, kind: 'must-pair' }).expect(409);
        expect(second.body.code).toBe('PAIR_RULE_MUST_PAIR_TAKEN');
        await request(server).post(`/groups/${code}/rules`).send({ playerAId: a, playerBId: c, kind: 'never-teammates' }).expect(201);
        await request(server).post(`/groups/${code}/rules`).send({ playerAId: a, playerBId: d, kind: 'never-same-court' }).expect(201);
        expect(await prisma.playerRule.count({ where: { groupId: code } })).toBe(3);
      } finally {
        await dropGroup(code);
      }
    });

    it('group rule: two simultaneous must-pair links for one player leave exactly one', async () => {
      const { code, ids } = await makeGroup(['A', 'B', 'C']);
      const [a, b, c] = ids;
      try {
        const [r1, r2] = await Promise.all([
          request(server).post(`/groups/${code}/rules`).send({ playerAId: a, playerBId: b, kind: 'must-pair' }),
          request(server).post(`/groups/${code}/rules`).send({ playerAId: a, playerBId: c, kind: 'must-pair' }),
        ]);
        expect([r1.status, r2.status].sort()).toEqual([201, 409]);
        const rules = await prisma.playerRule.findMany({ where: { groupId: code } });
        expect(rules).toHaveLength(1);
        const winner = r1.status === 201 ? r1.body : r2.body;
        expect(rules[0].id).toBe(winner.id);
      } finally {
        await dropGroup(code);
      }
    });

    it('group rule: replacing the kind keeps the rule id, pair and any session reference', async () => {
      const { code, ids } = await makeGroup(['A', 'B']);
      const sessionCode = randomUUID();
      try {
        const created = await request(server).post(`/groups/${code}/rules`).send({ playerAId: ids[0], playerBId: ids[1], kind: 'never-teammates' }).expect(201);
        await prisma.session.create({
          data: { code: sessionCode, groupId: code, rawImportText: '', disabledRuleIds: JSON.stringify([created.body.id]) },
        });
        const res = await request(server).put(`/groups/${code}/rules/${created.body.id}`).send({ kind: 'must-pair' }).expect(200);
        expect(res.body).toMatchObject({ id: created.body.id, playerAId: created.body.playerAId, playerBId: created.body.playerBId, kind: 'must-pair' });
        const session = await prisma.session.findUniqueOrThrow({ where: { code: sessionCode } });
        expect(JSON.parse(session.disabledRuleIds ?? '[]')).toEqual([created.body.id]);
      } finally {
        await dropGroup(code);
      }
    });

    it('group rule: replacing a kind with must-pair respects the one-link limit', async () => {
      const { code, ids } = await makeGroup(['A', 'B', 'C']);
      const [a, b, c] = ids;
      try {
        await request(server).post(`/groups/${code}/rules`).send({ playerAId: a, playerBId: b, kind: 'must-pair' }).expect(201);
        const neg = await request(server).post(`/groups/${code}/rules`).send({ playerAId: a, playerBId: c, kind: 'never-teammates' }).expect(201);
        const res = await request(server).put(`/groups/${code}/rules/${neg.body.id}`).send({ kind: 'must-pair' }).expect(409);
        expect(res.body.code).toBe('PAIR_RULE_MUST_PAIR_TAKEN');
        const unchanged = await prisma.playerRule.findUniqueOrThrow({ where: { id: neg.body.id } });
        expect(unchanged.kind).toBe('never-teammates');
      } finally {
        await dropGroup(code);
      }
    });

    it('group rule: 404s editing or deleting a rule of another group, and deletes its own', async () => {
      const { code, ids } = await makeGroup(['A', 'B']);
      const other = await makeGroup(['X', 'Y']);
      try {
        const foreign = await request(server).post(`/groups/${other.code}/rules`).send({ playerAId: other.ids[0], playerBId: other.ids[1], kind: 'must-pair' }).expect(201);
        await request(server).put(`/groups/${code}/rules/${foreign.body.id}`).send({ kind: 'never-teammates' }).expect(404);
        await request(server).delete(`/groups/${code}/rules/${foreign.body.id}`).expect(404);
        expect(await prisma.playerRule.count({ where: { id: foreign.body.id } })).toBe(1);

        const own = await request(server).post(`/groups/${code}/rules`).send({ playerAId: ids[0], playerBId: ids[1], kind: 'must-pair' }).expect(201);
        const del = await request(server).delete(`/groups/${code}/rules/${own.body.id}`).expect(200);
        expect(del.body).toEqual({ deleted: true });
        expect(await prisma.playerRule.count({ where: { groupId: code } })).toBe(0);
        await request(server).get(`/groups/${randomUUID()}/rules`).expect(404);
      } finally {
        await dropGroup(code);
        await dropGroup(other.code);
      }
    });

    it('group rule: export includes rules, session disabled ids and pairing carry outcomes', async () => {
      const { code, ids } = await makeGroup(['A', 'B', 'C', 'D']);
      const sessionCode = randomUUID();
      try {
        const rule = await request(server).post(`/groups/${code}/rules`).send({ playerAId: ids[0], playerBId: ids[1], kind: 'must-pair' }).expect(201);
        await prisma.session.create({
          data: { code: sessionCode, groupId: code, courtCount: 1, rawImportText: '', disabledRuleIds: JSON.stringify([rule.body.id]) },
        });
        const outcomes = [{ playerId: ids[0], partnerId: ids[1] }];
        await prisma.pairing.create({
          data: {
            sessionId: sessionCode, courtNumber: 1, matchNumber: 1,
            teamA: JSON.stringify([ids[0], ids[1]]), teamB: JSON.stringify([ids[2], ids[3]]),
            confirmedAt: new Date(), carryOutcomes: JSON.stringify(outcomes),
          },
        });
        const res = await request(server).get(`/groups/${code}/export`).expect(200);
        expect(res.body.rules).toEqual([
          expect.objectContaining({ id: rule.body.id, playerAId: rule.body.playerAId, playerBId: rule.body.playerBId, kind: 'must-pair' }),
        ]);
        expect(res.body.sessions[0].disabledRuleIds).toEqual([rule.body.id]);
        expect(res.body.sessions[0].matches[0].carryOutcomes).toEqual(outcomes);
      } finally {
        await dropGroup(code);
      }
    });

    it('group rule: deleting a group removes its rules', async () => {
      const { code, ids } = await makeGroup(['A', 'B']);
      await request(server).post(`/groups/${code}/rules`).send({ playerAId: ids[0], playerBId: ids[1], kind: 'must-pair' }).expect(201);
      await request(server).delete(`/groups/${code}`).expect(200);
      expect(await prisma.playerRule.count({ where: { groupId: code } })).toBe(0);
      expect(await prisma.group.findUnique({ where: { code } })).toBeNull();
    });
  });


  describe('shuttle tools opt in', () => {
    async function newGroup() {
      const code = randomUUID();
      await prisma.group.create({ data: { code, name: 'Opt-in', ownerId: testAdminId } });
      return code;
    }
    const clean = async (code: string) => {
      await prisma.session.deleteMany({ where: { groupId: code } });
      await prisma.group.deleteMany({ where: { code } });
    };

    it('reads false for an existing group that never opted in', async () => {
      const code = await newGroup();
      try {
        const res = await request(server).get(`/groups/${code}/shuttle-tools`).expect(200);
        expect(res.body).toEqual({ enabled: false });
      } finally {
        await clean(code);
      }
    });

    it('lets the owner switch it on and off and reads the saved value', async () => {
      const code = await newGroup();
      try {
        const on = await request(server).post(`/groups/${code}/shuttle-tools`).send({ enabled: true }).expect(201);
        expect(on.body).toEqual({ enabled: true });
        expect((await request(server).get(`/groups/${code}/shuttle-tools`)).body).toEqual({ enabled: true });
        const off = await request(server).post(`/groups/${code}/shuttle-tools`).send({ enabled: false }).expect(201);
        expect(off.body).toEqual({ enabled: false });
      } finally {
        await clean(code);
      }
    });

    it('rejects a missing or non-boolean payload', async () => {
      const code = await newGroup();
      try {
        await request(server).post(`/groups/${code}/shuttle-tools`).send({}).expect(400);
        await request(server).post(`/groups/${code}/shuttle-tools`).send({ enabled: 'yes' }).expect(400);
        await request(server).post(`/groups/${code}/shuttle-tools`).send({ enabled: 1 }).expect(400);
        expect((await request(server).get(`/groups/${code}/shuttle-tools`)).body).toEqual({ enabled: false });
      } finally {
        await clean(code);
      }
    });

    it('toggling the group never rewrites an existing session', async () => {
      const code = await newGroup();
      const sessionCode = randomUUID();
      try {
        await prisma.session.create({
          data: { code: sessionCode, groupId: code, rawImportText: '', shuttleToolsEnabled: true },
        });
        await request(server).post(`/groups/${code}/shuttle-tools`).send({ enabled: false }).expect(201);
        const session = await prisma.session.findUniqueOrThrow({ where: { code: sessionCode } });
        expect(session.shuttleToolsEnabled).toBe(true);
      } finally {
        await clean(code);
      }
    });

    it('reads 21 points per game until the owner picks another length', async () => {
      const code = await newGroup();
      try {
        expect((await request(server).get(`/groups/${code}/game-points`).expect(200)).body).toEqual({ gamePoints: 21 });
        const saved = await request(server).post(`/groups/${code}/game-points`).send({ gamePoints: 15 }).expect(201);
        expect(saved.body).toEqual({ gamePoints: 15 });
        expect((await request(server).get(`/groups/${code}/game-points`)).body).toEqual({ gamePoints: 15 });
        expect((await request(server).get(`/groups/${code}/export`)).body.group.gamePoints).toBe(15);
      } finally {
        await clean(code);
      }
    });

    it('accepts only 11, 15 or 21', async () => {
      const code = await newGroup();
      try {
        for (const gamePoints of [undefined, null, 20, '21', 0]) {
          await request(server).post(`/groups/${code}/game-points`).send({ gamePoints }).expect(400);
        }
        expect((await request(server).get(`/groups/${code}/game-points`)).body).toEqual({ gamePoints: 21 });
      } finally {
        await clean(code);
      }
    });

    it('keeps a court price per hour, off until the owner sets one', async () => {
      const code = await newGroup();
      try {
        expect((await request(server).get(`/groups/${code}/court-rate`).expect(200)).body).toEqual({ courtRateSatang: null });
        const saved = await request(server).post(`/groups/${code}/court-rate`).send({ courtRateSatang: 24000 }).expect(201);
        expect(saved.body).toEqual({ courtRateSatang: 24000 });
        expect((await request(server).get(`/groups/${code}/court-rate`)).body).toEqual({ courtRateSatang: 24000 });
        await prisma.session.create({ data: { code: randomUUID(), groupId: code, rawImportText: '', courtRateSatang: 18000 } });
        const exported = (await request(server).get(`/groups/${code}/export`)).body;
        expect(exported.group.courtRateSatang).toBe(24000);
        expect(exported.sessions.map((x: { courtRateSatang: number | null }) => x.courtRateSatang)).toEqual([18000]);
        await request(server).post(`/groups/${code}/court-rate`).send({ courtRateSatang: null }).expect(201);
        expect((await request(server).get(`/groups/${code}/court-rate`)).body).toEqual({ courtRateSatang: null });
      } finally {
        await clean(code);
      }
    });

    it('accepts only a whole positive satang rate or null', async () => {
      const code = await newGroup();
      try {
        for (const courtRateSatang of [undefined, 0, -1, 1.5, '240', 10_000_001]) {
          await request(server).post(`/groups/${code}/court-rate`).send({ courtRateSatang }).expect(400);
        }
        expect((await request(server).get(`/groups/${code}/court-rate`)).body).toEqual({ courtRateSatang: null });
      } finally {
        await clean(code);
      }
    });

    const DEFAULTS = { defaultVenue: null, playDays: [], slots: [], size: 12 };
    const slot = { start: '19:00', end: '22:00', courts: 2 };
    const filled = { defaultVenue: 'KIP Complex', playDays: [4, 0], slots: [slot, { start: '22:00', end: '01:00', courts: 1 }], size: 16 };

    it('keeps the /list defaults, and exports them', async () => {
      const code = await newGroup();
      try {
        expect((await request(server).get(`/groups/${code}/list-settings`).expect(200)).body).toEqual(DEFAULTS);
        const stored = { ...filled, playDays: [0, 4] };
        expect((await request(server).post(`/groups/${code}/list-settings`).send(filled).expect(201)).body).toEqual(stored);
        expect((await request(server).get(`/groups/${code}/list-settings`)).body).toEqual(stored);
        const exported = (await request(server).get(`/groups/${code}/export`)).body.group;
        expect(exported).toMatchObject({ defaultVenue: 'KIP Complex', playDays: [0, 4], listSlots: stored.slots, listSize: 16 });
        const blank = await request(server).post(`/groups/${code}/list-settings`).send({ ...filled, defaultVenue: '  ' }).expect(201);
        expect(blank.body.defaultVenue).toBeNull();
      } finally {
        await clean(code);
      }
    });

    it('refuses /list defaults it could not write a list from', async () => {
      const code = await newGroup();
      try {
        for (const bad of [
          { playDays: [7] }, { playDays: [4, 4] }, { playDays: undefined },
          { slots: [slot, slot, slot, slot, slot] }, { slots: [{ ...slot, start: '24:00' }] },
          { slots: [{ ...slot, end: slot.start }] }, { slots: [{ ...slot, courts: 0 }] }, { slots: [{ ...slot, courts: 21 }] },
          { size: 3 }, { size: 61 }, { defaultVenue: 'x'.repeat(121) },
        ]) {
          await request(server).post(`/groups/${code}/list-settings`).send({ ...filled, ...bad }).expect(400);
        }
        expect((await request(server).get(`/groups/${code}/list-settings`)).body).toEqual(DEFAULTS);
      } finally {
        await clean(code);
      }
    });

    it('marks a player as a regular, off until ticked', async () => {
      const code = await newGroup();
      const other = await newGroup();
      try {
        const player = await prisma.player.create({ data: { groupId: code, name: 'Regular', aliases: '[]' } });
        const row = async () => (await request(server).get(`/groups/${code}/players/manage`)).body[0].regular;
        expect(await row()).toBe(false);
        const saved = await request(server).put(`/groups/${code}/players/${player.id}/regular`).send({ regular: true }).expect(200);
        expect(saved.body).toEqual({ id: player.id, regular: true });
        expect(await row()).toBe(true);
        expect((await request(server).get(`/groups/${code}/export`)).body.players[0].regular).toBe(true);
        await request(server).put(`/groups/${other}/players/${player.id}/regular`).send({ regular: false }).expect(404);
        await request(server).put(`/groups/${code}/players/${player.id}/regular`).send({ regular: 'yes' }).expect(400);
        expect(await row()).toBe(true);
      } finally {
        await prisma.player.deleteMany({ where: { groupId: code } });
        await clean(code);
        await clean(other);
      }
    });

    it('includes the group flag and every session snapshot in the export', async () => {
      const code = await newGroup();
      try {
        await prisma.group.update({ where: { code }, data: { shuttleToolsEnabled: true } });
        await prisma.session.create({ data: { code: randomUUID(), groupId: code, rawImportText: '', shuttleToolsEnabled: true } });
        await prisma.session.create({ data: { code: randomUUID(), groupId: code, rawImportText: '' } });
        const res = await request(server).get(`/groups/${code}/export`).expect(200);
        expect(res.body.group.shuttleToolsEnabled).toBe(true);
        expect(res.body.sessions.map((s: { shuttleToolsEnabled: boolean }) => s.shuttleToolsEnabled).sort()).toEqual([
          false,
          true,
        ]);
      } finally {
        await clean(code);
      }
    });
  });

  describe('cross-session history opt in', () => {
    it('defaults off, switches on and off for the owner, and exports both flags', async () => {
      const code = randomUUID();
      await prisma.group.create({ data: { code, name: 'History', ownerId: testAdminId } });
      try {
        expect((await request(server).get(`/groups/${code}/cross-session-history`).expect(200)).body).toEqual({ enabled: false });
        expect((await request(server).post(`/groups/${code}/cross-session-history`).send({ enabled: true }).expect(201)).body).toEqual({ enabled: true });
        await request(server).post(`/groups/${code}/cross-session-history`).send({ enabled: 'x' }).expect(400);
        await prisma.session.create({ data: { code: randomUUID(), groupId: code, rawImportText: '', crossSessionHistory: true } });
        const res = await request(server).get(`/groups/${code}/export`).expect(200);
        expect(res.body.group.crossSessionHistory).toBe(true);
        expect(res.body.sessions[0].crossSessionHistory).toBe(true);
      } finally {
        await prisma.session.deleteMany({ where: { groupId: code } });
        await prisma.group.deleteMany({ where: { code } });
      }
    });
  });

  describe('numbered shuttle export and deletion', () => {
    async function seedShuttles() {
      const code = randomUUID();
      const sessionCode = randomUUID();
      await prisma.group.create({ data: { code, name: 'Shuttles', ownerId: testAdminId } });
      await prisma.session.create({ data: { code: sessionCode, groupId: code, rawImportText: '', shuttleToolsEnabled: true } });
      const one = await prisma.sessionShuttle.create({ data: { sessionId: sessionCode, number: 1 } });
      const two = await prisma.sessionShuttle.create({ data: { sessionId: sessionCode, number: 2, usable: false } });
      const three = await prisma.sessionShuttle.create({ data: { sessionId: sessionCode, number: 3, voidedAt: new Date() } });
      const known = await prisma.pairing.create({
        data: { sessionId: sessionCode, courtNumber: 1, matchNumber: 1, teamA: '["a","b"]', teamB: '["c","d"]', shuttleLogKnown: true, lastShuttleId: one.id },
      });
      const unknown = await prisma.pairing.create({
        data: { sessionId: sessionCode, courtNumber: 1, matchNumber: 2, teamA: '["a","b"]', teamB: '["c","d"]' },
      });
      await prisma.pairingShuttleUse.createMany({
        data: [
          { pairingId: known.id, shuttleId: one.id },
          { pairingId: known.id, shuttleId: two.id },
        ],
      });
      return { code, sessionCode, ids: { one: one.id, two: two.id, three: three.id }, known: known.id, unknown: unknown.id };
    }

    it('exports inventory status, voided numbers, and each game\'s known marker and uses', async () => {
      const { code, sessionCode, ids, known, unknown } = await seedShuttles();
      try {
        const res = await request(server).get(`/groups/${code}/export`).expect(200);
        const session = res.body.sessions[0];
        expect(session.shuttles).toEqual([
          { id: ids.one, number: 1, usable: true, voided: false },
          { id: ids.two, number: 2, usable: false, voided: false },
          { id: ids.three, number: 3, usable: true, voided: true },
        ]);
        const byMatch = new Map(session.matches.map((m: { matchNumber: number }) => [m.matchNumber, m]));
        expect(byMatch.get(1)).toMatchObject({ shuttleLogKnown: true, shuttleIds: [ids.one, ids.two] });
        expect(byMatch.get(2)).toMatchObject({ shuttleLogKnown: false, shuttleIds: [] });
        void known; void unknown;
      } finally {
        await prisma.pairingShuttleUse.deleteMany({ where: { pairing: { sessionId: sessionCode } } });
        await prisma.pairing.deleteMany({ where: { sessionId: sessionCode } });
        await prisma.sessionShuttle.deleteMany({ where: { sessionId: sessionCode } });
        await prisma.session.deleteMany({ where: { groupId: code } });
        await prisma.group.deleteMany({ where: { code } });
      }
    });

    it('owner deletion removes game links before pairings and identities before sessions', async () => {
      const { code, sessionCode } = await seedShuttles();
      await request(server).delete(`/groups/${code}`).expect(200);
      expect(await prisma.pairingShuttleUse.count({ where: { pairing: { sessionId: sessionCode } } })).toBe(0);
      expect(await prisma.sessionShuttle.count({ where: { sessionId: sessionCode } })).toBe(0);
      expect(await prisma.pairing.count({ where: { sessionId: sessionCode } })).toBe(0);
      expect(await prisma.group.count({ where: { code } })).toBe(0);
    });
  });

  describe('checkout ledger export and deletion', () => {
    const rec = (sessionId: string, playerId: string, key: string, extra: Record<string, unknown> = {}) => ({
      sessionId, playerId, model: 'perShuttle', amountSatang: 5500, idempotencyKey: key,
      breakdown: JSON.stringify({ baseSatang: 3000, shuttleSatang: 2500, hostFeeSatang: 0, walkInFeeSatang: 0, discountSatang: 0 }),
      snapshot: JSON.stringify({ version: 1, hash: 'h', games: 2, shuttleIds: ['n000001'], shuttlePriceSatang: 2500, walkIn: false }),
      ...extra,
    });
    async function seedLedger() {
      const code = randomUUID();
      const sessionCode = randomUUID();
      await prisma.group.create({ data: { code, name: 'Ledger', ownerId: testAdminId } });
      await prisma.session.create({ data: { code: sessionCode, groupId: code, rawImportText: '', shuttleToolsEnabled: true } });
      const p = await prisma.player.create({ data: { groupId: code, name: 'Leaver', aliases: '[]' } });
      await prisma.sessionCheckout.create({ data: rec(sessionCode, p.id, 'k-undone', { undoneAt: new Date('2026-10-01T10:00:00Z') }) });
      await prisma.sessionCheckout.create({ data: rec(sessionCode, p.id, 'k-active') });
      return { code, sessionCode, playerId: p.id };
    }

    it('checkout ledger: the owner export lists active and undone receipts with model, amount and snapshot', async () => {
      const { code, sessionCode } = await seedLedger();
      try {
        const res = await request(server).get(`/groups/${code}/export`).expect(200);
        const checkouts = res.body.sessions[0].checkouts as { idempotencyKey: string; undoneAt: string | null; amountSatang: number; model: string; snapshot: { hash: string }; breakdown: { baseSatang: number } }[];
        expect(checkouts.map((c) => c.idempotencyKey).sort()).toEqual(['k-active', 'k-undone']);
        expect(checkouts.find((c) => c.idempotencyKey === 'k-undone')!.undoneAt).toBe('2026-10-01T10:00:00.000Z');
        expect(checkouts.find((c) => c.idempotencyKey === 'k-active')).toMatchObject({ model: 'perShuttle', amountSatang: 5500, snapshot: { hash: 'h' }, breakdown: { baseSatang: 3000 } });
      } finally {
        await prisma.sessionCheckout.deleteMany({ where: { sessionId: sessionCode } });
        await prisma.session.deleteMany({ where: { groupId: code } });
        await prisma.player.deleteMany({ where: { groupId: code } });
        await prisma.group.deleteMany({ where: { code } });
      }
    });

    it('checkout ledger: owner group deletion removes receipts before sessions and players', async () => {
      const { code, sessionCode } = await seedLedger();
      await request(server).delete(`/groups/${code}`).expect(200);
      expect(await prisma.sessionCheckout.count({ where: { sessionId: sessionCode } })).toBe(0);
      expect(await prisma.group.count({ where: { code } })).toBe(0);
    });
  });

  describe('group ladder and level seed', () => {
    it('group ladder: the owner export carries the effective ladder and each player\'s saved level, anchor and time; public reads carry none', async () => {
      const code = randomUUID();
      const setAt = new Date('2026-09-20T00:00:00.000Z');
      await prisma.group.create({ data: { code, name: 'Ladder' } });
      const tagged = await prisma.player.create({ data: { groupId: code, name: 'Tagged', aliases: '[]', level: 'P', levelSeed: 1300, levelSetAt: setAt } });
      await prisma.player.create({ data: { groupId: code, name: 'Plain', aliases: '[]' } });
      try {
        const res = await request(server).get(`/groups/${code}/export`).expect(200);
        expect(res.body.levelLadder.mode).toBe('standard');
        expect(res.body.levelLadder.revision).toBe(0);
        expect(res.body.levelLadder.levels).toHaveLength(8);
        expect(res.body.levelLadder.levels[0]).toEqual({ id: 'standard:BG', name: 'BG', startingElo: 900 });
        const row = res.body.players.find((p: { id: string }) => p.id === tagged.id);
        expect(row).toMatchObject({ level: 'P', levelSeed: 1300, levelSetAt: setAt.toISOString() });
        expect(res.body.players.find((p: { name: string }) => p.name === 'Plain')).toMatchObject({ level: null, levelSeed: null, levelSetAt: null });

        await prisma.group.update({ where: { code }, data: { levelLadder: JSON.stringify([{ id: 'x1', name: 'มือใหม่', startingElo: 1100 }]), levelLadderRevision: 3 } });
        const custom = (await request(server).get(`/groups/${code}/export`).expect(200)).body.levelLadder;
        expect(custom).toEqual({ mode: 'custom', revision: 3, levels: [{ id: 'x1', name: 'มือใหม่', startingElo: 1100 }] });

        for (const path of [`/groups/${code}`, `/groups/${code}/players`, `/groups/${code}/players/${tagged.id}/stats`]) {
          const body = JSON.stringify((await request(server).get(path).expect(200)).body);
          expect(body, path).not.toMatch(/levelLadder|levelSeed|levelSetAt|startingElo|"level"/);
        }
      } finally {
        await prisma.player.deleteMany({ where: { groupId: code } });
        await prisma.group.deleteMany({ where: { code } });
      }
    });

    it('group ladder: a corrupt stored ladder fails the export loudly rather than reading as standard', async () => {
      const code = randomUUID();
      await prisma.group.create({ data: { code, name: 'Corrupt', levelLadder: '{broken' } });
      try {
        await request(server).get(`/groups/${code}/export`).expect(500);
      } finally {
        await prisma.group.deleteMany({ where: { code } });
      }
    });
  });
});
