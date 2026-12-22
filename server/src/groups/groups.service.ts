import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { ListSlot } from '../../../engines/list-post.ts';
import type { SetListSettingsDto } from './dto/set-list-settings.dto.js';
import { Prisma } from '@prisma/client';
import { computeRatingTracks, STARTING_RATING } from '../../../engines/elo.ts';
import { matchRoster } from '../../../engines/fuzzy-match.ts';
import { GroupLevelsService } from './group-levels.service.js';
import { parseLineRosterMessage } from '../../../engines/parser.ts';
import type { RuleKind } from '../../../engines/pair-rules.ts';
import { FREE_ARCHIVE_DAYS, planAtLeast } from '../plans/plan.js';
import { PlansService } from '../plans/plans.service.js';
import { LineLinkService } from '../line/line-link.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { parseGroupLadder } from './group-levels.js';
import { levelWrite, loadPlayerLevels, loadRatingAnchors } from '../player-levels.js';
import { parseCourtFormats } from '../sessions/court-formats.js';
import { parseSeatTeams, parseTeams } from '../sessions/pairing-teams.js';
import { SessionLock } from '../sessions/session-lock.js';
import { parsePayAccount, serializePayAccount, validatePayAccount } from '../sessions/pay-account.js';
import type { CreateGroupDto } from './dto/create-group.dto.js';
import type { UpdateGroupDto } from './dto/update-group.dto.js';
import type { ParseRosterDto } from './dto/parse-roster.dto.js';
import type { UpdatePlayerDto } from './dto/update-player.dto.js';
import type { SetPlayerRuleDto } from './dto/set-player-rule.dto.js';
import type { SetPayAccountDto } from './dto/set-pay-account.dto.js';
import { assertCollectorEligible, collectorPinHolds } from './pay-collector.js';

type PairCount = { played: number; won: number; decisive: number };
type Caller = { id: string; role: string };

/**
 * Decisive games a pairing needs before its win rate is trusted. Five is about
 * two evenings together: enough that one lucky night does not crown a partner,
 * few enough that a regular pair qualifies within a month.
 */
const MIN_GAMES_TOGETHER = 5;

@Injectable()
export class GroupsService {
  /**
   * Serializes pair-rule writes per group, so the one-must-pair-per-player
   * check and the write it guards cannot interleave with a second request
   * giving the same player a different required partner.
   */
  private readonly ruleLock = new SessionLock();

  constructor(
    private readonly prisma: PrismaService,
    private readonly groupLevels: GroupLevelsService,
    private readonly plans: PlansService,
    private readonly line: LineLinkService
  ) {}

  /**
   * Every group, for the admin home page. The first query in this codebase that
   * is not scoped to a known code — until now a group was reachable only by
   * already having its URL, which is why losing a bookmark lost the group.
   *
   * Sorted by most recent session rather than by creation, so the group being
   * played tonight is at the top rather than whichever was made first. Groups
   * with no sessions yet sort last but are never dropped: a group exists from
   * the moment it is created by name at POST /groups (parsing a roster into a
   * new code still creates one for older clients), before any session exists.
   *
   * Scoped to `caller`'s own groups; an admin sees every group, since the
   * admin console needs exactly that view.
   */
  async listGroups(caller: Caller) {
    const groups = await this.prisma.group.findMany({
      where: caller.role === 'admin' ? undefined : { ownerId: caller.id },
      include: {
        _count: { select: { sessions: true, players: true } },
        sessions: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { code: true, createdAt: true },
        },
        owner: { select: { email: true } },
      },
    });

    // One cap lookup per distinct owner, however many groups the list holds.
    const pausedByOwner = new Map<string, Set<string>>();
    for (const ownerId of new Set(groups.map((g) => g.ownerId).filter((id): id is string => id !== null))) {
      pausedByOwner.set(ownerId, await this.plans.pausedGroupCodes(ownerId));
    }

    return groups
      .map((group) => {
        const last = group.sessions[0] ?? null;
        return {
          code: group.code,
          name: group.name,
          sessionCount: group._count.sessions,
          playerCount: group._count.players,
          lastSessionCode: last?.code ?? null,
          lastSessionAt: last?.createdAt.toISOString() ?? null,
          paused: group.ownerId ? (pausedByOwner.get(group.ownerId)?.has(group.code) ?? false) : false,
          // Admin only: a host's own response carries no owner fields at all,
          // so another host's email can never ride along on this endpoint.
          ...(caller.role === 'admin'
            ? { mine: group.ownerId === caller.id, ownerEmail: group.owner?.email ?? null }
            : {}),
        };
      })
      .sort((a, b) => (b.lastSessionAt ?? '').localeCompare(a.lastSessionAt ?? ''));
  }

  async findOne(code: string) {
    const group = await this.prisma.group.findUnique({ where: { code } });
    if (!group) throw new NotFoundException();

    const lastSession = await this.prisma.session.findFirst({
      where: { groupId: code },
      orderBy: { createdAt: 'desc' },
      select: { code: true },
    });

    return { code: group.code, name: group.name, lastSessionCode: lastSession?.code ?? null };
  }

  /**
   * The dedicated, name-only way to make a group (the parse endpoint's
   * create-or-own stays for older clients). Create-or-read: a retry with the
   * same code returns the caller's existing group untouched — no rename, no
   * settings reset — so a double tap or a lost response never makes two.
   *
   * Strictly the caller's own: unlike `parse`, an admin gets no exception
   * here. Creation must never become a way to take over someone else's code,
   * and the 404 matches the rest of the ownership boundary.
   *
   * The upsert is serialized by SQLite; the P2002 branch covers Prisma's
   * read-then-create upsert losing a race on the same fresh code, in which
   * case the row that won is read back and judged the same way.
   */
  async create(dto: CreateGroupDto, caller: Caller) {
    // Only a code with no group yet counts toward the plan's limit, so a retry
    // on an existing own code is never refused and a taken code keeps its 404.
    if (!(await this.prisma.group.findUnique({ where: { code: dto.code }, select: { code: true } }))) {
      await this.plans.assertCanCreateGroup(caller);
    }
    // A linked host on a plan that allows roster-by-DM gets the switch on from the start, so a host who
    // signed up through LINE can forward a roster without a settings visit. Only read when the group is
    // created: a retry on an existing code never changes it (`update` stays empty).
    const owner = await this.prisma.user.findUnique({ where: { id: caller.id }, select: { lineUserId: true } });
    const lineDmEnabled =
      owner?.lineUserId != null && planAtLeast(await this.plans.planForUser(caller.id), 'host');
    let group: { code: string; name: string | null; ownerId: string | null } | null;
    try {
      group = await this.prisma.group.upsert({
        where: { code: dto.code },
        create: { code: dto.code, name: dto.name, ownerId: caller.id, lineDmEnabled },
        update: {},
      });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
      group = await this.prisma.group.findUnique({ where: { code: dto.code } });
    }
    if (!group || group.ownerId !== caller.id) throw new NotFoundException();
    return { code: group.code, name: group.name };
  }

  async update(code: string, dto: UpdateGroupDto) {
    const group = await this.prisma.group.findUnique({ where: { code } });
    if (!group) throw new NotFoundException();

    const updated = await this.prisma.group.update({
      where: { code },
      data: { name: dto.name },
    });
    return { code: updated.code, name: updated.name };
  }

  async getGamePoints(code: string) {
    const group = await this.prisma.group.findUnique({ where: { code }, select: { gamePoints: true } });
    if (!group) throw new NotFoundException();
    return { gamePoints: group.gamePoints };
  }

  /** Read live by every session, the one in progress included. */
  async setGamePoints(code: string, gamePoints: number) {
    const group = await this.prisma.group.findUnique({ where: { code }, select: { code: true } });
    if (!group) throw new NotFoundException();
    await this.prisma.group.update({ where: { code }, data: { gamePoints } });
    return { gamePoints };
  }

  async getCourtRate(code: string) {
    const group = await this.prisma.group.findUnique({ where: { code }, select: { courtRateSatang: true } });
    if (!group) throw new NotFoundException();
    return { courtRateSatang: group.courtRateSatang };
  }

  /** Sessions already created keep the rate they were given. */
  async setCourtRate(code: string, courtRateSatang: number | null) {
    const group = await this.prisma.group.findUnique({ where: { code }, select: { code: true } });
    if (!group) throw new NotFoundException();
    await this.prisma.group.update({ where: { code }, data: { courtRateSatang } });
    return { courtRateSatang };
  }

  async getListSettings(code: string) {
    const group = await this.prisma.group.findUnique({
      where: { code },
      select: { defaultVenue: true, playDays: true, listSlots: true, listSize: true },
    });
    if (!group) throw new NotFoundException();
    return {
      defaultVenue: group.defaultVenue,
      playDays: JSON.parse(group.playDays) as number[],
      slots: JSON.parse(group.listSlots) as ListSlot[],
      size: group.listSize,
    };
  }

  async setListSettings(code: string, dto: SetListSettingsDto) {
    const group = await this.prisma.group.findUnique({ where: { code }, select: { code: true } });
    if (!group) throw new NotFoundException();
    await this.prisma.group.update({
      where: { code },
      data: {
        defaultVenue: dto.defaultVenue || null,
        playDays: JSON.stringify([...dto.playDays].sort((a, b) => a - b)),
        listSlots: JSON.stringify(dto.slots.map(({ start, end, courts }) => ({ start, end, courts }))),
        listSize: dto.size,
      },
    });
    return this.getListSettings(code);
  }

  async setPlayerRegular(code: string, playerId: string, regular: boolean) {
    const { count } = await this.prisma.player.updateMany({ where: { id: playerId, groupId: code }, data: { regular } });
    if (count === 0) throw new NotFoundException();
    return { id: playerId, regular };
  }

  async getShuttleTools(code: string) {
    const group = await this.prisma.group.findUnique({ where: { code }, select: { shuttleToolsEnabled: true } });
    if (!group) throw new NotFoundException();
    return { enabled: group.shuttleToolsEnabled };
  }

  /** Only future sessions read this: each session snapshots it at creation. */
  async setShuttleTools(code: string, enabled: boolean) {
    const group = await this.prisma.group.findUnique({ where: { code }, select: { code: true } });
    if (!group) throw new NotFoundException();
    await this.prisma.group.update({ where: { code }, data: { shuttleToolsEnabled: enabled } });
    return { enabled };
  }

  /**
   * Owner-only: the account number must never ride a public group read. `collectorPlayerId` is the collector only
   * while their pick holds (still linked here to the LINE account pinned at the pick); a pick that no longer holds
   * reads as no collector with `collectorStale`, so the host sees it lapsed and picks again.
   */
  async getPayAccount(code: string) {
    const group = await this.prisma.group.findUnique({
      where: { code },
      select: { payAccount: true, payCollectorPlayerId: true, payCollectorLineUserId: true },
    });
    if (!group) throw new NotFoundException();
    let holds = false;
    if (group.payCollectorPlayerId !== null) {
      const link = await this.prisma.playerLineAccount.findFirst({
        where: { groupId: code, playerId: group.payCollectorPlayerId },
        select: { lineUserId: true },
      });
      holds = collectorPinHolds(link?.lineUserId, group.payCollectorLineUserId);
    }
    return {
      account: parsePayAccount(group.payAccount),
      collectorPlayerId: holds ? group.payCollectorPlayerId : null,
      collectorStale: group.payCollectorPlayerId !== null && !holds,
    };
  }

  /** Blank fields clear it. Only future payment cards snapshot this; a card already opened keeps its own. */
  async setPayAccount(code: string, dto: SetPayAccountDto) {
    const result = validatePayAccount(dto);
    if (!result.ok) throw new BadRequestException({ code: 'PAY_ACCOUNT_INVALID' });
    const group = await this.prisma.group.findUnique({ where: { code }, select: { code: true } });
    if (!group) throw new NotFoundException();
    // The collector owns the account being cleared, so it goes with it; a name-only edit keeps it.
    await this.prisma.group.update({
      where: { code },
      data: {
        payAccount: serializePayAccount(result.value),
        ...(result.value === null ? { payCollectorPlayerId: null, payCollectorLineUserId: null } : {}),
      },
    });
    return { account: result.value };
  }

  /**
   * null clears. A collector needs a saved account (it is that account's owner) and a player linked on LINE here.
   * The LINE account linked right now is pinned with the player (see CollectorService), and both are cleared together.
   */
  async setPayCollector(code: string, playerId: string | null) {
    const group = await this.prisma.group.findUnique({ where: { code }, select: { payAccount: true } });
    if (!group) throw new NotFoundException();
    let lineUserId: string | null = null;
    if (playerId !== null) {
      if (parsePayAccount(group.payAccount) === null) throw new ConflictException({ code: 'PAY_ACCOUNT_REQUIRED' });
      lineUserId = await assertCollectorEligible(this.prisma, code, playerId);
    }
    await this.prisma.group.update({
      where: { code },
      data: { payCollectorPlayerId: playerId, payCollectorLineUserId: lineUserId },
    });
    return { collectorPlayerId: playerId };
  }

  async getCrossSessionHistory(code: string) {
    const group = await this.prisma.group.findUnique({ where: { code }, select: { crossSessionHistory: true } });
    if (!group) throw new NotFoundException();
    return { enabled: group.crossSessionHistory };
  }

  async setCrossSessionHistory(code: string, enabled: boolean) {
    const group = await this.prisma.group.findUnique({ where: { code }, select: { code: true } });
    if (!group) throw new NotFoundException();
    await this.prisma.group.update({ where: { code }, data: { crossSessionHistory: enabled } });
    return { enabled };
  }

  async listPlayers(code: string) {
    const group = await this.prisma.group.findUnique({ where: { code } });
    if (!group) throw new NotFoundException();

    const players = await this.prisma.player.findMany({ where: { groupId: code } });
    return players.map((p) => ({ id: p.id, name: p.name, aliases: JSON.parse(p.aliases) as string[] }));
  }

  async listPlayersManage(code: string) {
    const group = await this.prisma.group.findUnique({ where: { code } });
    if (!group) throw new NotFoundException();

    const players = await this.prisma.player.findMany({ where: { groupId: code } });
    // Ratings and win rate are a paid view. The free plan gets nulls, but the
    // replay below always runs over the full history, so an upgrade shows
    // ratings that include every past session.
    const showRatings = planAtLeast(await this.plans.planForGroup(code), 'host');
    const matches = await this.finishedMatches(code);
    const decisiveMatches = matches.filter(
      (m): m is typeof m & { winner: 'A' | 'B' } => m.winner !== null
    );
    const levels = await loadPlayerLevels(this.prisma, code, this.groupLevels.ladderOf(group).levels);
    const anchors = await loadRatingAnchors(this.prisma, code);
    const ratings = computeRatingTracks(decisiveMatches, anchors);

    // Overall played/won/decisive per player, across both formats, in one
    // pass over every match — the group-wide equivalent of the per-player
    // tally playerStats builds for a single target player.
    const tally = new Map<string, PairCount>();
    const bump = (id: string, win: boolean, decisive: boolean) => {
      const row = tally.get(id) ?? { played: 0, won: 0, decisive: 0 };
      row.played += 1;
      if (decisive) row.decisive += 1;
      if (win) row.won += 1;
      tally.set(id, row);
    };
    for (const match of matches) {
      const decisive = match.winner !== null;
      for (const id of match.teamA) bump(id, match.winner === 'A', decisive);
      for (const id of match.teamB) bump(id, match.winner === 'B', decisive);
    }

    // One query for every link in the group; the browser gets the account's id, never its LINE user id.
    const links = await this.prisma.playerLineAccount.findMany({ where: { groupId: code }, include: { lineAccount: true } });
    const linkByPlayer = new Map(links.map((l) => [l.playerId, l]));

    return players.map((p) => {
      const row = tally.get(p.id);
      const link = linkByPlayer.get(p.id);
      return {
        id: p.id,
        name: p.name,
        aliases: JSON.parse(p.aliases) as string[],
        regular: p.regular,
        lineAccount: link
          ? {
              id: link.lineAccount.id,
              displayName: link.lineAccount.displayName,
              pictureUrl: link.lineAccount.pictureUrl,
              linkedBy: link.linkedBy === 'self' ? ('self' as const) : ('host' as const),
            }
          : null,
        age: p.age,
        email: p.email,
        phone: p.phone,
        level: levels.get(p.id) ?? null,
        rating: !showRatings
          ? null
          : Math.round(ratings.doubles.get(p.id) ?? anchors.get(p.id)?.rating ?? STARTING_RATING),
        singlesRating: showRatings && ratings.singles.has(p.id) ? Math.round(ratings.singles.get(p.id)!) : null,
        winRate: !showRatings || !row || row.decisive === 0 ? null : row.won / row.decisive,
      };
    });
  }

  updatePlayer(code: string, playerId: string, dto: UpdatePlayerDto) {
    // Under the group's lock: a level write must not interleave with a ladder save.
    return this.groupLevels.withGroupLock(code, () => this.updatePlayerExclusively(code, playerId, dto));
  }

  private async updatePlayerExclusively(code: string, playerId: string, dto: UpdatePlayerDto) {
    const player = await this.prisma.player.findFirst({ where: { id: playerId, groupId: code } });
    if (!player) throw new NotFoundException();

    // An absent `level` leaves the tag alone (a contact-only edit must not clear it);
    // a present key, even null, is a level write and needs the ladder it was chosen from.
    let levelData: ReturnType<typeof levelWrite> = {};
    if (dto.level !== undefined) {
      const group = await this.prisma.group.findUniqueOrThrow({ where: { code } });
      const ladder = this.groupLevels.ladderOf(group);
      this.groupLevels.assertRevision(ladder, dto.expectedLadderRevision);
      if (dto.level !== null) this.groupLevels.assertNames(ladder, [dto.level]);
      levelData = levelWrite(player.level, dto.level, ladder.levels);
    }

    const updated = await this.prisma.player.update({
      where: { id: playerId },
      data: {
        name: dto.name,
        age: dto.age ?? null,
        email: dto.email ?? null,
        phone: dto.phone ?? null,
        ...levelData,
      },
    });
    return {
      id: updated.id,
      name: updated.name,
      aliases: JSON.parse(updated.aliases) as string[],
      age: updated.age,
      email: updated.email,
      phone: updated.phone,
      level: updated.level,
    };
  }

  /**
   * A one-field save for the inline chip on the roster page, deliberately
   * separate from `updatePlayer`: that route overwrites every optional field
   * on every save (see its `?? null` fallbacks), so routing the chip through
   * it would blank out a player's age/email/phone the first time a host taps
   * a level without also re-typing the rest of the row.
   */
  updatePlayerLevel(code: string, playerId: string, level: string | null, expectedRevision: number) {
    return this.groupLevels.withGroupLock(code, () => this.updatePlayerLevelExclusively(code, playerId, level, expectedRevision));
  }

  private async updatePlayerLevelExclusively(code: string, playerId: string, level: string | null, expectedRevision: number) {
    const player = await this.prisma.player.findFirst({ where: { id: playerId, groupId: code } });
    if (!player) throw new NotFoundException();
    const group = await this.prisma.group.findUniqueOrThrow({ where: { code } });
    const ladder = this.groupLevels.ladderOf(group);
    // Even a clear carries the revision: it must not undo a switch an old tab never saw.
    this.groupLevels.assertRevision(ladder, expectedRevision);
    if (level !== null) this.groupLevels.assertNames(ladder, [level]);

    const updated = await this.prisma.player.update({
      where: { id: playerId },
      data: levelWrite(player.level, level, ladder.levels),
    });
    return { id: updated.id, level: updated.level };
  }

  /**
   * The free plan's archive is the last FREE_ARCHIVE_DAYS days. This list is the
   * only place that window applies: older sessions stay readable by their public
   * summary link and still count toward ratings (see finishedMatches).
   */
  async listSessions(code: string, now: Date = new Date()) {
    const group = await this.prisma.group.findUnique({ where: { code } });
    if (!group) throw new NotFoundException();

    const archiveStart = planAtLeast(await this.plans.planForGroup(code, now), 'host')
      ? undefined
      : new Date(now.getTime() - FREE_ARCHIVE_DAYS * 24 * 60 * 60 * 1000);
    const sessions = await this.prisma.session.findMany({
      where: { groupId: code, ...(archiveStart ? { createdAt: { gte: archiveStart } } : {}) },
      orderBy: { createdAt: 'desc' },
      include: {
        _count: {
          select: {
            // A proposed match has not happened and must not inflate archive
            // history. Confirmed active matches count as matches; completed
            // ones remain counted after the session ends.
            pairings: { where: { confirmedAt: { not: null } } },
          },
        },
      },
    });

    return sessions.map((s) => ({
      code: s.code,
      date: s.date,
      venue: s.venue,
      courtCount: s.courtCount,
      createdAt: s.createdAt,
      endedAt: s.endedAt,
      matchCount: s._count.pairings,
    }));
  }

  /** Every finished, confirmed match in the group, oldest first. */
  private async finishedMatches(groupCode: string) {
    const rows = await this.prisma.pairing.findMany({
      where: {
        session: { groupId: groupCode },
        confirmedAt: { not: null },
        endedAt: { not: null },
      },
      orderBy: { confirmedAt: 'asc' },
      select: { teamA: true, teamB: true, winner: true, confirmedAt: true },
    });
    return rows.map((p) => ({
      ...parseTeams(p),
      winner: p.winner as 'A' | 'B' | null,
      // Non-null: the `confirmedAt: { not: null }` filter above guarantees
      // it, Prisma's generated type just can't narrow on a `where` clause.
      // Required by computeRatingTracks whenever a caller passes rating
      // anchors (engines/elo.ts) — a level set mid-history needs to know
      // which matches happened before or after it.
      at: p.confirmedAt!.getTime(),
    }));
  }

  async playerStats(groupCode: string, playerId: string) {
    const player = await this.prisma.player.findFirst({
      where: { id: playerId, groupId: groupCode },
    });
    if (!player) throw new NotFoundException();

    const matches = await this.finishedMatches(groupCode);

    let played = 0;
    let won = 0;
    let decisivePlayed = 0;
    // Tallies keyed by the other player: who I win with, and who I face.
    const withCounts = new Map<string, PairCount>();
    const againstCounts = new Map<string, PairCount>();
    // Same played/won/decisive shape as withCounts/againstCounts, but keyed
    // by format (team size 1 = singles, 2 = doubles) instead of by opponent.
    const formatCounts = new Map<'singles' | 'doubles', PairCount>();
    const bump = (m: Map<string, PairCount>, id: string, win: boolean, decisive: boolean) => {
      const row = m.get(id) ?? { played: 0, won: 0, decisive: 0 };
      row.played += 1;
      if (decisive) row.decisive += 1;
      if (win) row.won += 1;
      m.set(id, row);
    };

    // C14: who else in the group has actually played recently, and which of
    // them partnered this player — the denominator/numerator for "played
    // with N of the group's M active players in the last 30 days".
    const recentSince = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const activeRecently = new Set<string>();
    const recentPartners = new Set<string>();

    for (const match of matches) {
      if (match.at >= recentSince) {
        for (const id of [...match.teamA, ...match.teamB]) activeRecently.add(id);
      }

      const onA = match.teamA.includes(playerId);
      const onB = match.teamB.includes(playerId);
      if (!onA && !onB) continue;

      if (match.at >= recentSince) {
        const mineNow = onA ? match.teamA : match.teamB;
        if (mineNow.length === 2) {
          const partnerId = mineNow.find((id) => id !== playerId);
          if (partnerId) recentPartners.add(partnerId);
        }
      }

      const win = (onA && match.winner === 'A') || (onB && match.winner === 'B');
      played += 1;
      if (match.winner !== null) decisivePlayed += 1;
      if (win) won += 1;
      bump(formatCounts, match.teamA.length === 1 ? 'singles' : 'doubles', win, match.winner !== null);

      const mine = onA ? match.teamA : match.teamB;
      const theirs = onA ? match.teamB : match.teamA;
      const decisive = match.winner !== null;
      for (const id of mine) if (id !== playerId) bump(withCounts, id, win, decisive);
      for (const id of theirs) bump(againstCounts, id, win, decisive);
    }
    activeRecently.delete(playerId);

    const names = new Map(
      (await this.prisma.player.findMany({ where: { groupId: groupCode } })).map((p) => [
        p.id,
        p.name,
      ])
    );
    // Ranked on win rate together, not on raw wins. A rate needs a floor or a
    // partner you have won one game with shows as the best at 100%, so a pair
    // must have MIN_GAMES_TOGETHER decisive games before it is eligible, and
    // ties go to the pair that has played more — the proven partnership, not
    // the newer one. Rate is computed over decisive games only: an abandoned
    // match was played but says nothing about whether the pairing wins.
    //
    // If nobody clears the floor, fall back to most wins together and say so
    // via `provisional`, because a new group would otherwise see an empty
    // panel for weeks. The client labels the fallback differently.
    const bestPartner = (() => {
      const eligible = [...withCounts.entries()].filter(
        ([, row]) => row.decisive >= MIN_GAMES_TOGETHER
      );
      const provisional = eligible.length === 0;
      const ranked = (provisional ? [...withCounts.entries()] : eligible).sort((a, b) => {
        if (!provisional) {
          const rate = b[1].won / b[1].decisive - a[1].won / a[1].decisive;
          if (rate !== 0) return rate;
        } else if (b[1].won !== a[1].won) {
          return b[1].won - a[1].won;
        }
        return b[1].played - a[1].played;
      });
      if (ranked.length === 0) return null;
      const [id, row] = ranked[0];
      return {
        playerId: id,
        name: names.get(id) ?? 'Unknown',
        played: row.played,
        won: row.won,
        winRate: row.decisive === 0 ? null : row.won / row.decisive,
        provisional,
      };
    })();

    const pick = (counts: Map<string, PairCount>, by: 'won' | 'played') => {
      const ranked = [...counts.entries()].sort(
        (a, b) => b[1][by] - a[1][by] || b[1].played - a[1].played
      );
      if (ranked.length === 0) return null;
      const [id, row] = ranked[0];
      return { playerId: id, name: names.get(id) ?? 'Unknown', played: row.played, won: row.won };
    };

    // An abandoned/no-result match was played, but does not imply an Elo
    // outcome or a win/loss. Keep those metrics decisive-result-only.
    //
    // Levels seed the rating but are never returned from this route — it is
    // @Public (a player's own stat card) and a level is host-only.
    const anchors = await loadRatingAnchors(this.prisma, groupCode);
    const ratings = computeRatingTracks(
      matches.filter(
        (match): match is typeof match & { winner: 'A' | 'B' } => match.winner !== null
      ),
      anchors
    );

    // `rating` keeps meaning the doubles rating — the default format, and
    // what nearly every row will be — so no existing consumer's meaning
    // changes. singlesRating is null (not 1200) when the player has never
    // played singles, so a group that never plays it sees exactly today's
    // profile with no new, meaningless number attached.
    //
    // Checked against `ratings.singles` itself, not by re-scanning `matches`
    // for any singles appearance: that scan would count an abandoned/
    // no-result singles match, which `ratings.singles` — decisive-only, like
    // `ratings.doubles` above — never replays, so a player whose only
    // singles match had no result would get a fabricated 1200 "rating"
    // instead of the null this comment promises.
    const hasSinglesMatch = ratings.singles.has(playerId);

    // Null when this format was never played, not zero — same convention as
    // singlesRating, so a doubles-only player's profile looks exactly as it
    // did before this split existed.
    const formatStat = (format: 'singles' | 'doubles') => {
      const row = formatCounts.get(format);
      if (!row || row.played === 0) return null;
      return {
        played: row.played,
        won: row.won,
        winRate: row.decisive === 0 ? null : row.won / row.decisive,
      };
    };

    return {
      playerId,
      name: player.name,
      played,
      won,
      winRate: decisivePlayed === 0 ? null : won / decisivePlayed,
      rating: Math.round(
        ratings.doubles.get(playerId) ?? anchors.get(playerId)?.rating ?? STARTING_RATING
      ),
      singlesRating: hasSinglesMatch ? Math.round(ratings.singles.get(playerId) ?? STARTING_RATING) : null,
      singles: formatStat('singles'),
      doubles: formatStat('doubles'),
      bestPartner,
      mostFacedOpponent: pick(againstCounts, 'played'),
      partnersLast30Days: { distinct: recentPartners.size, groupSize: activeRecently.size },
    };
  }

  async listRules(code: string) {
    await this.requireGroup(code);
    const rules = await this.prisma.playerRule.findMany({
      where: { groupId: code },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rules.map(ruleView);
  }

  async createRule(code: string, dto: SetPlayerRuleDto) {
    return this.ruleLock.run(code, async () => {
      await this.requireGroup(code);
      if (dto.playerAId === dto.playerBId) {
        throw new BadRequestException({ code: 'PAIR_RULE_SELF' });
      }
      const [playerAId, playerBId] = [dto.playerAId, dto.playerBId].sort();
      const players = await this.prisma.player.count({
        where: { groupId: code, id: { in: [playerAId, playerBId] } },
      });
      if (players !== 2) throw new NotFoundException();

      const existing = await this.prisma.playerRule.findUnique({
        where: { groupId_playerAId_playerBId: { groupId: code, playerAId, playerBId } },
      });
      if (existing) throw new ConflictException({ code: 'PAIR_RULE_EXISTS', ruleId: existing.id });
      if (dto.kind === 'must-pair') await this.assertMustPairFree(code, [playerAId, playerBId], null);

      const rule = await this.prisma.playerRule.create({
        data: { groupId: code, playerAId, playerBId, kind: dto.kind },
      });
      return ruleView(rule);
    });
  }

  /** An explicit replace: the id and the pair stay, so session disables keep pointing at it. */
  async setRuleKind(code: string, ruleId: string, kind: RuleKind) {
    return this.ruleLock.run(code, async () => {
      const rule = await this.prisma.playerRule.findFirst({ where: { id: ruleId, groupId: code } });
      if (!rule) throw new NotFoundException();
      if (kind === 'must-pair') await this.assertMustPairFree(code, [rule.playerAId, rule.playerBId], rule.id);
      const updated = await this.prisma.playerRule.update({ where: { id: rule.id }, data: { kind } });
      return ruleView(updated);
    });
  }

  async deleteRule(code: string, ruleId: string) {
    return this.ruleLock.run(code, async () => {
      const rule = await this.prisma.playerRule.findFirst({ where: { id: ruleId, groupId: code } });
      if (!rule) throw new NotFoundException();
      await this.prisma.playerRule.delete({ where: { id: rule.id } });
      return { deleted: true };
    });
  }

  private async requireGroup(code: string) {
    const group = await this.prisma.group.findUnique({ where: { code }, select: { code: true } });
    if (!group) throw new NotFoundException();
  }

  /** A player can have at most one required partner. */
  private async assertMustPairFree(code: string, playerIds: string[], exceptRuleId: string | null) {
    const clash = await this.prisma.playerRule.findFirst({
      where: {
        groupId: code,
        kind: 'must-pair',
        ...(exceptRuleId ? { id: { not: exceptRuleId } } : {}),
        OR: [{ playerAId: { in: playerIds } }, { playerBId: { in: playerIds } }],
      },
    });
    if (clash) throw new ConflictException({ code: 'PAIR_RULE_MUST_PAIR_TAKEN', ruleId: clash.id });
  }

  /**
   * The owner's data export. On the free plan it is limited, like the archive
   * list, to sessions from the last FREE_ARCHIVE_DAYS days (by createdAt); each
   * session carries its own matches, checkouts and shuttles, so those are
   * windowed with it. Players, aliases, rules and the level ladder are not
   * windowed. A paid owner gets everything.
   */
  async exportGroup(code: string, now: Date = new Date()) {
    const group = await this.prisma.group.findUnique({ where: { code } });
    if (!group) throw new NotFoundException();

    const archiveStart = planAtLeast(await this.plans.planForGroup(code, now), 'host')
      ? undefined
      : new Date(now.getTime() - FREE_ARCHIVE_DAYS * 24 * 60 * 60 * 1000);

    const ladder = parseGroupLadder(group.levelLadder);
    const [players, rules, sessions] = await Promise.all([
      this.prisma.player.findMany({ where: { groupId: code } }),
      this.prisma.playerRule.findMany({ where: { groupId: code }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] }),
      this.prisma.session.findMany({
        where: { groupId: code, ...(archiveStart ? { createdAt: { gte: archiveStart } } : {}) },
        orderBy: { createdAt: 'asc' },
        include: {
          roster: true,
          waitlist: { orderBy: { position: 'asc' } },
          pairings: {
            orderBy: [{ courtNumber: 'asc' }, { matchNumber: 'asc' }],
            include: { shuttleUses: true },
          },
          shuttles: { orderBy: { number: 'asc' } },
          checkouts: { orderBy: { settledAt: 'asc' } },
        },
      }),
    ]);

    return {
      exportedAt: new Date().toISOString(),
      group: {
        code: group.code,
        name: group.name,
        createdAt: group.createdAt,
        shuttleToolsEnabled: group.shuttleToolsEnabled,
        crossSessionHistory: group.crossSessionHistory,
        gamePoints: group.gamePoints,
        courtRateSatang: group.courtRateSatang,
        defaultVenue: group.defaultVenue,
        playDays: JSON.parse(group.playDays) as number[],
        listSlots: JSON.parse(group.listSlots) as ListSlot[],
        listSize: group.listSize,
      },
      // Owner-only like the rest of the export: the effective ladder and each
      // player's saved level, rating anchor and when it took effect. Never in a public view.
      levelLadder: {
        mode: ladder.mode,
        revision: group.levelLadderRevision,
        levels: ladder.levels.map((l) => ({ id: l.id, name: l.name, startingElo: l.startingElo })),
      },
      players: players.map((p) => ({
        id: p.id,
        name: p.name,
        aliases: JSON.parse(p.aliases) as string[],
        regular: p.regular,
        level: p.level,
        levelSeed: p.levelSeed,
        levelSetAt: p.levelSetAt,
      })),
      rules: rules.map(ruleView),
      sessions: sessions.map((s) => ({
        code: s.code,
        date: s.date,
        venue: s.venue,
        courtCount: s.courtCount,
        mode: s.mode,
        courtRateSatang: s.courtRateSatang,
        shuttleToolsEnabled: s.shuttleToolsEnabled,
        crossSessionHistory: s.crossSessionHistory,
        courtFormats: parseCourtFormats(s.courtFormats),
        createdAt: s.createdAt,
        endedAt: s.endedAt,
        closedAsForgottenAt: s.closedAsForgottenAt,
        rawImportText: s.rawImportText,
        disabledRuleIds: parseJsonForExport(s.disabledRuleIds ?? '[]'),
        rosterPlayerIds: s.roster.map((r) => r.playerId),
        restingPlayerIds: s.roster.filter((r) => !r.active).map((r) => r.playerId),
        waitlistPlayerIds: s.waitlist.map((w) => w.playerId),
        // The settlement ledger: active and undone receipts, kept as an audit trail.
        checkouts: s.checkouts.map((c) => ({
          id: c.id,
          playerId: c.playerId,
          model: c.model,
          amountSatang: c.amountSatang,
          // Tolerant on export: one corrupt receipt must not block the owner's whole data export.
          breakdown: parseJsonForExport(c.breakdown),
          snapshot: parseJsonForExport(c.snapshot),
          settledAt: c.settledAt,
          undoneAt: c.undoneAt,
          idempotencyKey: c.idempotencyKey,
        })),
        // Voided identities stay listed: their numbers are never reassigned.
        shuttles: s.shuttles.map((sh) => ({
          id: sh.id,
          number: sh.number,
          usable: sh.usable,
          voided: sh.voidedAt !== null,
        })),
        matches: s.pairings.map((p) => ({
          courtNumber: p.courtNumber,
          matchNumber: p.matchNumber,
          // Tolerant: unlike `finishedMatches`, this walks every pairing —
          // including a still-being-filled custom-mode draft — so an empty
          // seat must export honestly as null, not throw.
          ...parseSeatTeams(p),
          scoreA: p.scoreA,
          scoreB: p.scoreB,
          winner: p.winner,
          confirmedAt: p.confirmedAt,
          endedAt: p.endedAt,
          closedWithoutResultAt: p.closedWithoutResultAt,
          estimatedDurationSeconds: p.estimatedDurationSeconds,
          carryOutcomes: parseJsonForExport(p.carryOutcomes),
          // Known false = a legacy or ordinary game whose shuttle use was never
          // recorded; known true with no ids = recorded as zero shuttles.
          shuttleLogKnown: p.shuttleLogKnown,
          shuttleIds: p.shuttleUses
            .map((u) => u.shuttleId)
            .sort((a, b) => numberOf(s.shuttles, a) - numberOf(s.shuttles, b)),
        })),
      })),
    };
  }

  /**
   * Hard delete, in dependency order: most of these tables have no cascade
   * configured. The slip tables do (PlayerLineAccount, SessionPayment,
   * SlipReference, PendingSlip and SlipDuplicate cascade from Group, Session
   * and Player), so they go with their parent rows.
   * Irreversible, which is why the client asks for the group's name to be
   * typed before calling it.
   */
  async deleteGroup(code: string) {
    const ops = await this.buildDeleteGroupOps(code);
    if (!ops) throw new NotFoundException();
    const linked = await this.prisma.group.findUnique({ where: { code }, select: { lineGroupId: true } });
    await this.prisma.$transaction(ops);
    // After the delete, so a failed delete never costs a host their bot.
    if (linked?.lineGroupId) await this.line.leaveQuietly(linked.lineGroupId);
    return { code, deleted: true };
  }

  /** Asks the bot to leave a LINE group whose JubBad group has just been deleted by another path. */
  async leaveLineGroup(lineGroupId: string): Promise<void> {
    await this.line.leaveQuietly(lineGroupId);
  }

  /**
   * The delete operations for one group, unexecuted — null if the group does
   * not exist. Exists so the admin module can delete several groups and a
   * user in a single transaction (see AdminService#deleteUser): composing
   * several independent `$transaction` calls would not be atomic across all
   * of them, but concatenating their operation arrays into one call is.
   */
  async buildDeleteGroupOps(code: string) {
    const group = await this.prisma.group.findUnique({ where: { code } });
    if (!group) return null;

    const sessions = await this.prisma.session.findMany({
      where: { groupId: code },
      select: { code: true },
    });
    const sessionIds = sessions.map((s) => s.code);

    return [
      // Receipts first: they reference both the session and the player.
      this.prisma.queuedMatch.deleteMany({ where: { sessionId: { in: sessionIds } } }),
      this.prisma.sessionCheckout.deleteMany({ where: { sessionId: { in: sessionIds } } }),
      // Foreign-key order: game/shuttle links, then the games (which may point
      // at a last shuttle), then the identities, and only then the sessions.
      this.prisma.pairingShuttleUse.deleteMany({ where: { pairing: { sessionId: { in: sessionIds } } } }),
      this.prisma.pairing.deleteMany({ where: { sessionId: { in: sessionIds } } }),
      this.prisma.sessionShuttle.deleteMany({ where: { sessionId: { in: sessionIds } } }),
      this.prisma.sessionRoster.deleteMany({ where: { sessionId: { in: sessionIds } } }),
      this.prisma.waitlist.deleteMany({ where: { sessionId: { in: sessionIds } } }),
      this.prisma.session.deleteMany({ where: { groupId: code } }),
      // Rules reference players, so they go first.
      this.prisma.playerRule.deleteMany({ where: { groupId: code } }),
      this.prisma.player.deleteMany({ where: { groupId: code } }),
      // Explicit like the rest, though the schema also cascades them: the LINE bot's
      // stored roster messages and unredeemed link codes must not outlive the group.
      this.prisma.lineRosterMessage.deleteMany({ where: { groupId: code } }),
      this.prisma.lineStarterList.deleteMany({ where: { groupId: code } }),
      this.prisma.lineLinkCode.deleteMany({ where: { groupId: code } }),
      this.prisma.group.delete({ where: { code } }),
    ];
  }

  /**
   * The one place a group is created — see the controller comment on this
   * route for why that makes it the create-or-own point.
   *
   * The upsert is what keeps this safe under two hosts racing to claim the
   * same fresh code at once: SQLite serializes the two writes (see
   * PrismaService's WAL/busy_timeout comment), so exactly one `create`
   * branch wins and sets `ownerId`; the loser's `update: {}` is a no-op, and
   * the ownership check below then correctly refuses the loser rather than
   * letting them import a roster into someone else's new group.
   */
  async parse(code: string, dto: ParseRosterDto, caller: Caller) {
    // Same rule as create: the limit applies only when this call would make a
    // new group, and runs before the upsert so the claim logic below is untouched.
    if (!(await this.prisma.group.findUnique({ where: { code }, select: { code: true } }))) {
      await this.plans.assertCanCreateGroup(caller);
    }
    const group = await this.prisma.group.upsert({
      where: { code },
      create: { code, name: dto.groupName, ownerId: caller.id },
      update: {},
    });
    if (group.ownerId !== caller.id && caller.role !== 'admin') {
      // Same 404 the rest of the ownership boundary uses — OwnershipGuard
      // already let this through because the code had no group *before* this
      // upsert ran; this is the one case that can only be caught after.
      throw new NotFoundException();
    }

    const result = parseLineRosterMessage(dto.rawText);
    const players = await this.prisma.player.findMany({ where: { groupId: code } });
    const fuzzyPlayers = players.map((p) => ({
      id: p.id,
      name: p.name,
      aliases: JSON.parse(p.aliases) as string[],
    }));

    const rosterNames = result.roster.map((s) => s.name).filter((n): n is string => n !== null);
    const waitlistNames = result.waitlist.map((s) => s.name).filter((n): n is string => n !== null);

    return {
      header: {
        isoDate: result.header.isoDate,
        venue: result.header.venue,
        courtCount: result.header.timeSlots[0]?.courtCount ?? null,
      },
      rosterReviews: matchRoster(rosterNames, fuzzyPlayers),
      waitlistReviews: matchRoster(waitlistNames, fuzzyPlayers),
      warnings: result.warnings,
      unrecognizedLines: result.unrecognizedLines,
    };
  }
}

function ruleView(rule: {
  id: string;
  groupId: string;
  playerAId: string;
  playerBId: string;
  kind: string;
  createdAt: Date;
}) {
  return {
    id: rule.id,
    groupId: rule.groupId,
    playerAId: rule.playerAId,
    playerBId: rule.playerBId,
    kind: rule.kind as RuleKind,
    createdAt: rule.createdAt,
  };
}

/** Export is a backup: keep a corrupt value visible as its raw text rather than failing the whole export. */
function parseJsonForExport(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

/** A shuttle's display number by id — export lists a game's uses in number order. */
function numberOf(shuttles: readonly { id: string; number: number }[], id: string): number {
  return shuttles.find((sh) => sh.id === id)?.number ?? 0;
}
