import { Body, Controller, Delete, Get, NotFoundException, Param, Post, Put, Req } from '@nestjs/common';
import { GroupsService } from './groups.service.js';
import { GroupLevelsService } from './group-levels.service.js';
import { GroupShareService } from './group-share.service.js';
import { PlansService } from '../plans/plans.service.js';
import { SaveGroupLevelsDto } from './dto/save-group-levels.dto.js';
import { Public } from '../auth/public.decorator.js';
import type { AuthenticatedRequest } from '../auth/auth.guard.js';
import { CreateGroupDto } from './dto/create-group.dto.js';
import { UpdateGroupDto } from './dto/update-group.dto.js';
import { ParseRosterDto } from './dto/parse-roster.dto.js';
import { UpdatePlayerDto } from './dto/update-player.dto.js';
import { SetPlayerLevelDto } from './dto/set-player-level.dto.js';
import { SetPlayerRuleDto, SetPlayerRuleKindDto } from './dto/set-player-rule.dto.js';
import { SetPayAccountDto } from './dto/set-pay-account.dto.js';
import { SetPayCollectorDto } from './dto/set-pay-collector.dto.js';
import { SetShuttleToolsDto } from './dto/set-shuttle-tools.dto.js';
import { SetGamePointsDto } from './dto/set-game-points.dto.js';
import { SetCourtRateDto } from './dto/set-court-rate.dto.js';
import { SetListSettingsDto } from './dto/set-list-settings.dto.js';
import { SetPlayerRegularDto } from './dto/set-player-regular.dto.js';

@Controller('groups')
export class GroupsController {
  constructor(
    private readonly groupsService: GroupsService,
    private readonly groupLevels: GroupLevelsService,
    private readonly groupShare: GroupShareService,
    private readonly plans: PlansService
  ) {}

  /** Owner-only (no @Public): the ladder and its seeds are host-only. */
  @Get(':code/levels')
  getLevels(@Param('code') code: string) {
    return this.groupLevels.get(code);
  }

  /**
   * Paid gates below: a free group is refused with PLAN_REQUIRED before any lookup.
   * Going back to the standard ladder (`reset`) is turning a paid thing off, so a lapsed host
   * is never trapped in a custom ladder; customize and edit are the paid writes.
   */
  @Put(':code/levels')
  async saveLevels(@Param('code') code: string, @Body() dto: SaveGroupLevelsDto) {
    if (dto.action !== 'reset') await this.plans.requireGroupPlan(code, 'host');
    return this.groupLevels.save(code, dto);
  }

  /**
   * Owner-only (no @Public): whether this group's public dashboard is shared.
   * The dashboard itself is GET /dashboards/:token (DashboardsController).
   */
  @Get(':code/share')
  getShare(@Param('code') code: string) {
    return this.groupShare.get(code);
  }

  /** Idempotent: sharing twice returns the same token, never rotates it. */
  @Post(':code/share')
  async enableShare(@Param('code') code: string) {
    await this.plans.requireGroupPlan(code, 'host');
    return this.groupShare.enable(code);
  }

  /** Stop sharing: the old link 404s immediately. */
  @Delete(':code/share')
  disableShare(@Param('code') code: string) {
    return this.groupShare.disable(code);
  }

  /**
   * The admin's home page. Deliberately NOT public: it is the only endpoint in
   * the app that can enumerate groups — everything else requires you to already
   * know a code — so it is the one route that would turn a leaked URL into a
   * map of everything.
   *
   * Scoped to the caller's own groups (all of them, for an admin) — the
   * OwnershipGuard cannot filter a list, since a list isn't addressed by a
   * single :code, so the filter lives here instead.
   */
  @Get()
  list(@Req() req: AuthenticatedRequest) {
    return this.groupsService.listGroups(req.user);
  }

  /**
   * Name-only creation. Not addressed by a :code, so OwnershipGuard passes it
   * like GET /groups; the ownership decision is GroupsService.create's.
   */
  @Post()
  create(@Body() dto: CreateGroupDto, @Req() req: AuthenticatedRequest) {
    return this.groupsService.create(dto, req.user);
  }

  /** Public: the venue display shows the group's name. */
  @Public()
  @Get(':code')
  findOne(@Param('code') code: string) {
    return this.groupsService.findOne(code);
  }

  @Put(':code')
  update(@Param('code') code: string, @Body() dto: UpdateGroupDto) {
    return this.groupsService.update(code, dto);
  }

  /**
   * The group owner's effective plan, never the caller's: an admin opening a
   * free host's group sees (and is gated by) the owner's plan.
   */
  @Get(':code/plan')
  async getPlan(@Param('code') code: string) {
    const info = await this.plans.describeGroup(code);
    if (!info) throw new NotFoundException();
    return info;
  }

  /** Game length for score auto-fill. Owner-only, free on every plan. */
  @Get(':code/game-points')
  getGamePoints(@Param('code') code: string) {
    return this.groupsService.getGamePoints(code);
  }

  @Post(':code/game-points')
  setGamePoints(@Param('code') code: string, @Body() dto: SetGamePointsDto) {
    return this.groupsService.setGamePoints(code, dto.gamePoints);
  }

  /** Court price per court-hour, used to start a new bill's court fee. Owner-only, free on every plan. */
  @Get(':code/court-rate')
  getCourtRate(@Param('code') code: string) {
    return this.groupsService.getCourtRate(code);
  }

  @Post(':code/court-rate')
  setCourtRate(@Param('code') code: string, @Body() dto: SetCourtRateDto) {
    return this.groupsService.setCourtRate(code, dto.courtRateSatang);
  }

  /** What `/list` in LINE writes. Owner-only, free on every plan (the command itself needs Host). */
  @Get(':code/list-settings')
  getListSettings(@Param('code') code: string) {
    return this.groupsService.getListSettings(code);
  }

  @Post(':code/list-settings')
  setListSettings(@Param('code') code: string, @Body() dto: SetListSettingsDto) {
    return this.groupsService.setListSettings(code, dto);
  }

  /**
   * Advanced host tools switch (numbered shuttles, early checkout). Owner-only
   * like every non-@Public group route — the OwnershipGuard 404s a mismatch.
   * Read here rather than off the public group GET so it is never exposed.
   */
  @Get(':code/shuttle-tools')
  getShuttleTools(@Param('code') code: string) {
    return this.groupsService.getShuttleTools(code);
  }

  @Post(':code/shuttle-tools')
  async setShuttleTools(@Param('code') code: string, @Body() dto: SetShuttleToolsDto) {
    // Only turning it on is paid; a lapsed host can always switch it off.
    if (dto.enabled === true) await this.plans.requireGroupPlan(code, 'host');
    return this.groupsService.setShuttleTools(code, dto.enabled);
  }

  /**
   * Owner-only (no @Public) and deliberately not plan-gated: a lapsed host with no LINE link can
   * still read and clear it. Never on the public group GET: it is a bank account number.
   */
  @Get(':code/pay-account')
  getPayAccount(@Param('code') code: string) {
    return this.groupsService.getPayAccount(code);
  }

  /** Blank fields clear it; a partial account is a 400 PAY_ACCOUNT_INVALID. */
  @Put(':code/pay-account')
  setPayAccount(@Param('code') code: string, @Body() dto: SetPayAccountDto) {
    return this.groupsService.setPayAccount(code, dto);
  }

  /**
   * Owner-only and not plan-gated, like the account it belongs to. A null playerId clears;
   * 409 COLLECTOR_INVALID for a player who is not linked here, PAY_ACCOUNT_REQUIRED with no saved account.
   */
  @Put(':code/pay-collector')
  setPayCollector(@Param('code') code: string, @Body() dto: SetPayCollectorDto) {
    return this.groupsService.setPayCollector(code, dto.playerId ?? null);
  }

  /** Whether pairing history spans earlier sessions; snapshotted per session. */
  @Get(':code/cross-session-history')
  getCrossSessionHistory(@Param('code') code: string) {
    return this.groupsService.getCrossSessionHistory(code);
  }

  @Post(':code/cross-session-history')
  async setCrossSessionHistory(@Param('code') code: string, @Body() dto: SetShuttleToolsDto) {
    if (dto.enabled === true) await this.plans.requireGroupPlan(code, 'host');
    return this.groupsService.setCrossSessionHistory(code, dto.enabled);
  }

  /** Public: the display resolves player ids to names client-side. */
  @Public()
  @Get(':code/players')
  listPlayers(@Param('code') code: string) {
    return this.groupsService.listPlayers(code);
  }

  @Get(':code/sessions')
  listSessions(@Param('code') code: string) {
    return this.groupsService.listSessions(code);
  }

  /**
   * Gated (unlike the @Public() listPlayers above): full contact info, so
   * this must never be reachable without the host's session cookie.
   */
  @Get(':code/players/manage')
  listPlayersManage(@Param('code') code: string) {
    return this.groupsService.listPlayersManage(code);
  }

  @Put(':code/players/:playerId')
  updatePlayer(
    @Param('code') code: string,
    @Param('playerId') playerId: string,
    @Body() dto: UpdatePlayerDto
  ) {
    return this.groupsService.updatePlayer(code, playerId, dto);
  }

  /**
   * A one-field save for the roster page's inline level chip. Gated, like
   * `updatePlayer` — a level is host-only, never reachable without the
   * host's session cookie.
   */
  @Put(':code/players/:playerId/regular')
  setPlayerRegular(@Param('code') code: string, @Param('playerId') playerId: string, @Body() dto: SetPlayerRegularDto) {
    return this.groupsService.setPlayerRegular(code, playerId, dto.regular);
  }

  @Put(':code/players/:playerId/level')
  updatePlayerLevel(
    @Param('code') code: string,
    @Param('playerId') playerId: string,
    @Body() dto: SetPlayerLevelDto
  ) {
    return this.groupsService.updatePlayerLevel(code, playerId, dto.level ?? null, dto.expectedLadderRevision);
  }

  /** Pair rules (host-feedback C). Gated: rules are host-only, never public. */
  @Get(':code/rules')
  listRules(@Param('code') code: string) {
    return this.groupsService.listRules(code);
  }

  @Post(':code/rules')
  async createRule(@Param('code') code: string, @Body() dto: SetPlayerRuleDto) {
    await this.plans.requireGroupPlan(code, 'host');
    return this.groupsService.createRule(code, dto);
  }

  @Put(':code/rules/:ruleId')
  async setRuleKind(@Param('code') code: string, @Param('ruleId') ruleId: string, @Body() dto: SetPlayerRuleKindDto) {
    await this.plans.requireGroupPlan(code, 'host');
    return this.groupsService.setRuleKind(code, ruleId, dto.kind);
  }

  @Delete(':code/rules/:ruleId')
  deleteRule(@Param('code') code: string, @Param('ruleId') ruleId: string) {
    return this.groupsService.deleteRule(code, ruleId);
  }

  /**
   * Public, read-only player stat card, and the one public route that is
   * plan-gated: it exposes ratings, which a free plan does not show. It is gated
   * by ruling (see docs/overview.md, Plans), so a free group's profile link
   * answers 403 PLAN_REQUIRED and the profile page shows a calm "stats aren't
   * available" message rather than the host-oriented upgrade prompt.
   */
  @Public()
  @Get(':code/players/:playerId/stats')
  async playerStats(@Param('code') code: string, @Param('playerId') playerId: string) {
    await this.plans.requireGroupPlan(code, 'host');
    return this.groupsService.playerStats(code, playerId);
  }

  /**
   * Owner-only. Every player, session and match in one response — a GET, which
   * makes it easy to overlook when thinking of auth as protecting writes. Not
   * plan-gated: a free owner gets the last 30 days of sessions (and their
   * matches), a paid owner everything; see GroupsService.exportGroup.
   */
  @Get(':code/export')
  async export(@Param('code') code: string) {
    return this.groupsService.exportGroup(code);
  }

  @Delete(':code')
  remove(@Param('code') code: string) {
    return this.groupsService.deleteGroup(code);
  }

  /**
   * Gated, and this is also what stops anonymous group creation: the service
   * upserts whatever code is in the URL, so before auth any caller could mint
   * groups at will — and now that there is a group list, straight into it.
   *
   * This is also the create-or-own point: OwnershipGuard lets a request
   * through whenever the code names no existing group, because that is
   * exactly how a new group gets claimed — see GroupsService.parse, which
   * does the actual claiming atomically against a concurrent claim of the
   * same fresh code.
   */
  @Post(':code/parse')
  parse(@Param('code') code: string, @Body() dto: ParseRosterDto, @Req() req: AuthenticatedRequest) {
    return this.groupsService.parse(code, dto, req.user);
  }
}
