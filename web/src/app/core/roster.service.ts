import type { ClosePreview } from './session-closure.model';
import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environment } from '../../environments/environment';
import type { Player, RosterNameMatch } from '../../../../engines/fuzzy-match.ts';
import type { Level } from '../../../../engines/levels.ts';
import type { Group } from './group.model';
import type { GroupSession } from './group-session.model';
import type { NameReview } from './roster-review';
import type { GroupLevelsResponse, SaveGroupLevelsRequest } from './group-levels.model';
import type { CreatePairRuleRequest, PairRule, RuleKind } from './pair-rule.model';
import type { OwnGroupRow } from './group-name';

export interface CreateSessionRequest {
  groupCode: string;
  date: string | null;
  venue: string | null;
  courtCount: number | null;
  rawImportText: string;
  idempotencyKey: string;
  rosterReviews: NameReview[];
  waitlistReviews: NameReview[];
  /** Required when any review carries a level: the ladder revision the host saw. */
  expectedLadderRevision?: number;
}

export interface ParseRosterResponse {
  header: { isoDate: string | null; venue: string | null; courtCount: number | null };
  rosterReviews: RosterNameMatch[];
  waitlistReviews: RosterNameMatch[];
  warnings: string[];
  unrecognizedLines: string[];
}

export interface ListSlot {
  start: string;
  end: string;
  courts: number;
}

/** Weekdays are 0 (Sunday) to 6. */
export interface ListSettings {
  defaultVenue: string | null;
  playDays: number[];
  slots: ListSlot[];
  size: number;
}

export interface ManagedPlayer {
  id: string;
  name: string;
  aliases: string[];
  /** ขาประจำ: pre-filled into the `/list` sign-up list. */
  regular: boolean;
  age: number | null;
  email: string | null;
  phone: string | null;
  level: Level | null;
  /** null on the free plan, with singlesRating and winRate: the server withholds ratings there. */
  rating: number | null;
  singlesRating: number | null;
  winRate: number | null;
  /** The LINE account linked to this player in this group, if any. */
  lineAccount: ManagedLineAccount | null;
}

export interface ManagedLineAccount {
  id: string;
  displayName: string | null;
  pictureUrl: string | null;
  linkedBy: 'self' | 'host';
}

export interface UpdatePlayerRequest {
  name: string;
  age?: number;
  email?: string;
  phone?: string;
}

@Injectable({ providedIn: 'root' })
export class RosterService {
  private readonly http = inject(HttpClient);
  private readonly base = environment.apiBaseUrl;

  getGroup(code: string) {
    return this.http.get<Group>(`${this.base}/groups/${code}`);
  }

  /** Name-only creation. `code` is one UUID per creation attempt, reused for retries. */
  createGroup(code: string, name: string) {
    return this.http.post<{ code: string; name: string | null }>(`${this.base}/groups`, { code, name });
  }

  previewForgottenSession(code: string) {
    return this.http.get<ClosePreview>(`${this.base}/sessions/${code}/close-preview`);
  }

  closeForgottenSession(code: string, snapshotHash: string) {
    return this.http.post<{ code: string; endedAt: string }>(
      `${this.base}/sessions/${code}/close-forgotten`, { snapshotHash });
  }

  /** Owner-only: whether the group's public dashboard link exists. */
  getShare(code: string) {
    return this.http.get<{ token: string | null }>(`${this.base}/groups/${code}/share`);
  }

  /** The caller's groups (every group, flagged `mine`, for an admin). Used for the same-name warning. */
  listGroups() {
    return this.http.get<OwnGroupRow[]>(`${this.base}/groups`);
  }

  renameGroup(code: string, name: string) {
    return this.http.put<{ code: string; name: string | null }>(
      `${this.base}/groups/${code}`,
      { name }
    );
  }

  getPlayers(groupCode: string) {
    return this.http.get<Player[]>(`${this.base}/groups/${groupCode}/players`);
  }

  getPlayersManage(groupCode: string) {
    return this.http.get<ManagedPlayer[]>(`${this.base}/groups/${groupCode}/players/manage`);
  }

  updatePlayer(groupCode: string, playerId: string, patch: UpdatePlayerRequest) {
    return this.http.put<{
      id: string;
      name: string;
      aliases: string[];
      age: number | null;
      email: string | null;
      phone: string | null;
    }>(`${this.base}/groups/${groupCode}/players/${playerId}`, patch);
  }

  /** The revision is required even to clear: a stale tab must not undo a ladder switch it never saw. */
  setRegular(groupCode: string, playerId: string, regular: boolean) {
    return this.http.put<{ id: string; regular: boolean }>(`${this.base}/groups/${groupCode}/players/${playerId}/regular`, { regular });
  }

  updatePlayerLevel(groupCode: string, playerId: string, level: Level | null, expectedLadderRevision: number) {
    return this.http.put<{ id: string; level: Level | null }>(
      `${this.base}/groups/${groupCode}/players/${playerId}/level`,
      { level, expectedLadderRevision }
    );
  }

  /** Owner-only: the group's ordered ladder, seeds, revision and who is assigned where. */
  getGroupLevels(groupCode: string) {
    return this.http.get<GroupLevelsResponse>(`${this.base}/groups/${groupCode}/levels`);
  }

  saveGroupLevels(groupCode: string, request: SaveGroupLevelsRequest) {
    return this.http.put<GroupLevelsResponse>(`${this.base}/groups/${groupCode}/levels`, request);
  }

  listSessions(groupCode: string) {
    return this.http.get<GroupSession[]>(`${this.base}/groups/${groupCode}/sessions`);
  }

  exportGroup(groupCode: string) {
    return this.http.get<unknown>(`${this.base}/groups/${groupCode}/export`);
  }

  deleteGroup(groupCode: string) {
    return this.http.delete<{ code: string; deleted: boolean }>(
      `${this.base}/groups/${groupCode}`
    );
  }

  createSession(dto: CreateSessionRequest) {
    return this.http.post<{ code: string }>(`${this.base}/sessions`, dto);
  }

  parseRoster(code: string, groupName: string, rawText: string) {
    return this.http.post<ParseRosterResponse>(`${this.base}/groups/${code}/parse`, {
      groupName,
      rawText,
    });
  }

  getRules(groupCode: string) {
    return this.http.get<PairRule[]>(`${this.base}/groups/${groupCode}/rules`);
  }

  createRule(groupCode: string, dto: CreatePairRuleRequest) {
    return this.http.post<PairRule>(`${this.base}/groups/${groupCode}/rules`, dto);
  }

  setRuleKind(groupCode: string, ruleId: string, kind: RuleKind) {
    return this.http.put<PairRule>(`${this.base}/groups/${groupCode}/rules/${ruleId}`, { kind });
  }

  deleteRule(groupCode: string, ruleId: string) {
    return this.http.delete<{ deleted: boolean }>(`${this.base}/groups/${groupCode}/rules/${ruleId}`);
  }

  /** Owner-only. Satang per court per hour, null when off. Only sessions created afterwards use it. */
  getCourtRate(groupCode: string) {
    return this.http.get<{ courtRateSatang: number | null }>(`${this.base}/groups/${groupCode}/court-rate`);
  }

  setCourtRate(groupCode: string, courtRateSatang: number | null) {
    return this.http.post<{ courtRateSatang: number | null }>(`${this.base}/groups/${groupCode}/court-rate`, { courtRateSatang });
  }

  /** Owner-only. What `/list` in LINE writes. */
  getListSettings(groupCode: string) {
    return this.http.get<ListSettings>(`${this.base}/groups/${groupCode}/list-settings`);
  }

  setListSettings(groupCode: string, settings: ListSettings) {
    return this.http.post<ListSettings>(`${this.base}/groups/${groupCode}/list-settings`, settings);
  }

  /** Owner-only. Read live by open sessions too. */
  getGamePoints(groupCode: string) {
    return this.http.get<{ gamePoints: number }>(`${this.base}/groups/${groupCode}/game-points`);
  }

  setGamePoints(groupCode: string, gamePoints: number) {
    return this.http.post<{ gamePoints: number }>(`${this.base}/groups/${groupCode}/game-points`, { gamePoints });
  }

  /** Owner-only group switches (D/E advanced tools, cross-session history). Each only
   *  affects sessions created after it is changed — every session snapshots it. */
  getShuttleTools(groupCode: string) {
    return this.http.get<{ enabled: boolean }>(`${this.base}/groups/${groupCode}/shuttle-tools`);
  }

  setShuttleTools(groupCode: string, enabled: boolean) {
    return this.http.post<{ enabled: boolean }>(`${this.base}/groups/${groupCode}/shuttle-tools`, { enabled });
  }

  getCrossSessionHistory(groupCode: string) {
    return this.http.get<{ enabled: boolean }>(`${this.base}/groups/${groupCode}/cross-session-history`);
  }

  setCrossSessionHistory(groupCode: string, enabled: boolean) {
    return this.http.post<{ enabled: boolean }>(`${this.base}/groups/${groupCode}/cross-session-history`, { enabled });
  }
}
