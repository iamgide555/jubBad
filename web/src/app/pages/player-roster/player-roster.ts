import { DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnDestroy, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import type { CanComponentDeactivate } from '../../core/can-deactivate.guard';
import { absoluteUrl, copyToClipboard } from '../../core/share-link';
import { isPaid, planErrorMessage, type Plan } from '../../core/plan';
import { PlanService } from '../../core/plan.service';
import { RosterService, type ManagedPlayer } from '../../core/roster.service';
import {
  RULE_KINDS,
  ruleErrorMessage,
  type CreatePairRuleRequest,
  type PairRule,
  type RuleKind,
} from '../../core/pair-rule.model';
import { AddRuleDialog } from '../../shared/add-rule-dialog/add-rule-dialog';
import { LevelPicker } from '../../shared/level-picker/level-picker';
import { LineAccountPicker } from '../../shared/line-account-picker/line-account-picker';
import { LineAvatar } from '../../shared/line-avatar/line-avatar';
import { LineAccountsService, type LineAccountRow } from '../../core/line-accounts.service';
import { PlanLock } from '../../shared/plan-lock/plan-lock';
import type { Level } from '../../../../../engines/levels.ts';
import { levelRank, levelsErrorMessage, type GroupLevelsResponse } from '../../core/group-levels.model';
import { settingsReturn } from '../../core/settings-sections';
import { SelectOnFocus } from '../../shared/select-on-focus/select-on-focus';
import { Clearable } from '../../shared/clearable/clearable';

type SortKey = 'rating' | 'singlesRating' | 'winRate' | 'level';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[0-9+\- ]{6,20}$/;

@Component({
  selector: 'app-player-roster',
  imports: [FormsModule, RouterLink, DecimalPipe, LevelPicker, AddRuleDialog, PlanLock, LineAvatar, LineAccountPicker, SelectOnFocus, Clearable],
  templateUrl: './player-roster.html',
  styleUrl: './player-roster.css',
})
export class PlayerRoster implements CanComponentDeactivate, OnDestroy {
  private readonly rosterService = inject(RosterService);
  private readonly planService = inject(PlanService);

  readonly groupCode: string;
  /** Back to group home with the settings list reopened on this row. */
  protected readonly back: ReturnType<typeof settingsReturn>;
  /** Names the group in the back link; empty while loading or unreadable, which shows "← กลับ". */
  readonly groupName = signal('');
  readonly players = signal<ManagedPlayer[]>([]);
  readonly loaded = signal(false);
  readonly loadError = signal(false);
  /** Loaded, readable, and nobody yet: the page then offers only the first session. */
  readonly isEmpty = computed(() => this.loaded() && !this.loadError() && this.players().length === 0);

  // Rank always reflects whichever metric is currently sorted, not a fixed
  // column — see the design spec's "Frontend" section.
  readonly sortKey = signal<SortKey>('rating');

  /**
   * The group owner's plan. A failed or still-pending read is `null`, which `isPaid` treats as
   * paid: a hiccup must never lock a host out (the server still refuses what the plan does not
   * allow). On free the server withholds ratings and win rate, and the rules and the public
   * profile link are paid, so the page hides the first and the link and disables the rules.
   */
  private readonly plan = signal<Plan | null>(null);
  protected readonly paid = computed(() => isPaid(this.plan()));

  /** The metric actually sorted by: ratings are withheld on free, so a rating sort falls back to level. */
  protected readonly activeSort = computed<SortKey>(() => (this.paid() ? this.sortKey() : 'level'));

  readonly sortedPlayers = computed(() => {
    const key = this.activeSort();
    // 'level' is a name in the group's own ladder, not a number —
    // compared by its position in that ladder (levelRank) rather than the
    // generic numeric subtraction the other three metrics share.
    if (key === 'level') {
      return [...this.players()].sort((a, b) => {
        if (a.level === null && b.level === null) return 0;
        if (a.level === null) return 1; // nulls (no level yet) sort last
        if (b.level === null) return -1;
        const ladder = this.ladder()?.levels ?? [];
        return levelRank(ladder, b.level) - levelRank(ladder, a.level); // descending, by the group's own order
      });
    }
    return [...this.players()].sort((a, b) => {
      const av = a[key];
      const bv = b[key];
      if (av === null && bv === null) return 0;
      if (av === null) return 1; // nulls sort last regardless of metric
      if (bv === null) return -1;
      return bv - av; // descending
    });
  });

  constructor(route: ActivatedRoute) {
    this.groupCode = route.snapshot.paramMap.get('groupCode')!;
    this.back = settingsReturn(this.groupCode, 'players');
    void this.load(true);
    void this.loadLadder();
    void this.loadGroupName();
    void this.loadPlan();
    // Covers the navigation paths canDeactivate() cannot: closing the tab,
    // reloading, or typing a new URL — none of which run the Angular
    // Router's guards, since the app itself is about to unload.
    window.addEventListener('beforeunload', this.beforeUnloadHandler);
  }

  ngOnDestroy(): void {
    window.removeEventListener('beforeunload', this.beforeUnloadHandler);
  }

  private readonly beforeUnloadHandler = (event: BeforeUnloadEvent): void => {
    if (this.editingId() === null) return;
    event.preventDefault();
    event.returnValue = '';
  };

  /**
   * Runs on every attempt to navigate away via the Angular Router —
   * browser back/forward, a typed URL that still resolves to a route in
   * this app, or any in-template link — regardless of whether the link
   * itself was disabled. The in-template back-link swap (see the template)
   * is a visual cue only; this is what actually stops the navigation.
   */
  canDeactivate(): boolean {
    if (this.editingId() === null) return true;
    return window.confirm(
      $localize`:@@playerRoster.confirmDiscard:คุณกำลังแก้ไขข้อมูลผู้เล่นอยู่ ออกจากหน้านี้โดยไม่บันทึกใช่หรือไม่?`
    );
  }

  private async loadGroupName(): Promise<void> {
    try {
      const group = await firstValueFrom(this.rosterService.getGroup(this.groupCode));
      this.groupName.set(group.name?.trim() ?? '');
    } catch {
      // The back link keeps saying "← กลับ"; it still goes to the same place.
    }
  }

  private async loadPlan(): Promise<void> {
    try {
      this.plan.set((await firstValueFrom(this.planService.forGroup(this.groupCode))).plan);
    } catch {
      // Unknown plan: leave everything enabled; the server still refuses what the plan does not allow.
    }
  }

  private async load(withRules = false): Promise<void> {
    try {
      const [players, rules] = await Promise.all([
        firstValueFrom(this.rosterService.getPlayersManage(this.groupCode)),
        withRules ? firstValueFrom(this.rosterService.getRules(this.groupCode)) : null,
      ]);
      this.players.set(players);
      if (rules) this.rules.set(rules);
      this.loadError.set(false);
    } catch {
      this.loadError.set(true);
    } finally {
      this.loaded.set(true);
    }
  }

  readonly ruleKinds = RULE_KINDS;
  readonly rules = signal<PairRule[]>([]);
  readonly rulesError = signal<string | null>(null);
  /** The rules list sits above the player table, collapsed; adding one opens it. */
  readonly rulesOpen = signal(false);

  private readonly addRuleDialog = viewChild<AddRuleDialog>('addRuleDialog');
  readonly addRuleSaving = signal(false);
  readonly addRuleError = signal<string | null>(null);

  openAddRuleDialog(): void {
    this.addRuleError.set(null);
    this.addRuleDialog()?.open();
  }

  playerName(id: string): string {
    return this.players().find((p) => p.id === id)?.name ?? '?';
  }

  /** Creates the rule from the shared add-rule modal; a refusal stays in the modal. */
  async submitAddRule(rule: CreatePairRuleRequest): Promise<void> {
    this.addRuleSaving.set(true);
    this.addRuleError.set(null);
    try {
      const created = await firstValueFrom(this.rosterService.createRule(this.groupCode, rule));
      this.rules.update((list) => [...list, created]);
      this.rulesOpen.set(true);
      this.addRuleDialog()?.close();
    } catch (err) {
      this.addRuleError.set(planErrorMessage(err) ?? ruleErrorMessage(err));
    } finally {
      this.addRuleSaving.set(false);
    }
  }

  async setRuleKind(rule: PairRule, kind: RuleKind): Promise<void> {
    if (rule.kind === kind) return;
    this.rulesError.set(null);
    this.rules.update((list) => list.map((r) => (r.id === rule.id ? { ...r, kind } : r)));
    try {
      const saved = await firstValueFrom(this.rosterService.setRuleKind(this.groupCode, rule.id, kind));
      this.rules.update((list) => list.map((r) => (r.id === rule.id ? saved : r)));
    } catch (err) {
      this.rules.update((list) => list.map((r) => (r.id === rule.id ? rule : r)));
      this.rulesError.set(planErrorMessage(err) ?? ruleErrorMessage(err));
    }
  }

  async deleteRule(rule: PairRule): Promise<void> {
    this.rulesError.set(null);
    try {
      await firstValueFrom(this.rosterService.deleteRule(this.groupCode, rule.id));
      this.rules.update((list) => list.filter((r) => r.id !== rule.id));
    } catch (err) {
      this.rulesError.set(ruleErrorMessage(err));
    }
  }

  setSortKey(key: SortKey): void {
    this.sortKey.set(key);
  }

  readonly levelSaveError = signal<string | null>(null);

  /** The group's ordered ladder; null while unread or unreadable, which disables level choices. */
  readonly ladder = signal<GroupLevelsResponse | null>(null);

  private async loadLadder(): Promise<void> {
    try {
      this.ladder.set(await firstValueFrom(this.rosterService.getGroupLevels(this.groupCode)));
    } catch {
      this.ladder.set(null);
    }
  }

  // ---- bulk level tagging ----
  // After a ladder switch every label is cleared, and the compact picker costs a dialog per player.
  // Bulk mode flips that around: pick a level once, then tap the players who belong in it.
  readonly bulkOn = signal(false);
  /** undefined = no level picked yet; null = "clear the level". */
  readonly bulkLevel = signal<Level | null | undefined>(undefined);

  async toggleBulk(): Promise<void> {
    if (this.bulkOn()) {
      this.bulkOn.set(false);
      this.bulkLevel.set(undefined);
      // Ratings moved with the new anchors; refresh them once, not after every tap.
      await this.load();
      return;
    }
    this.bulkOn.set(true);
  }

  pickBulkLevel(level: Level | null): void {
    this.bulkLevel.set(level);
  }

  async bulkApply(player: ManagedPlayer): Promise<void> {
    const level = this.bulkLevel();
    if (level === undefined || player.level === level) return;
    await this.setLevel(player, level, false);
  }

  async setLevel(player: ManagedPlayer, level: Level | null, reload = true): Promise<void> {
    const revision = this.ladder()?.revision;
    if (revision === undefined) return;
    const previous = player.level;
    this.players.update((list) =>
      list.map((p) => (p.id === player.id ? { ...p, level } : p))
    );
    this.levelSaveError.set(null);
    try {
      await firstValueFrom(this.rosterService.updatePlayerLevel(this.groupCode, player.id, level, revision));
      if (!reload) return;
      // A level edit resets the player's Elo seed (RatingAnchor, see
      // overview.md "Ratings"), so rating/singlesRating/winRate are stale
      // on every row, not just this one — reload the whole list rather
      // than patching just the level field.
      await this.load();
    } catch (err) {
      this.players.update((list) =>
        list.map((p) => (p.id === player.id ? { ...p, level: previous } : p))
      );
      const code = err instanceof HttpErrorResponse && typeof err.error?.code === 'string' ? err.error.code : null;
      this.levelSaveError.set(levelsErrorMessage(code) ?? $localize`:@@playerRoster.levelSaveFailed:บันทึกระดับไม่สำเร็จ`);
      // A stale answer means the ladder moved: read it again so the next choice is made from it.
      await this.loadLadder();
    }
  }

  readonly regularSaveFailed = signal(false);

  protected regularLabel(name: string): string {
    return $localize`:@@playerRoster.regularFor:ขาประจำ ${name}:name:`;
  }

  async setRegular(player: ManagedPlayer, box: HTMLInputElement): Promise<void> {
    const regular = box.checked;
    const set = (value: boolean) =>
      this.players.update((list) => list.map((p) => (p.id === player.id ? { ...p, regular: value } : p)));
    set(regular);
    this.regularSaveFailed.set(false);
    try {
      await firstValueFrom(this.rosterService.setRegular(this.groupCode, player.id, regular));
    } catch {
      set(!regular);
      // The binding may not have redrawn since the tap, so it would see no change.
      box.checked = !regular;
      this.regularSaveFailed.set(true);
    }
  }

  // ---- inline edit ----

  readonly editingId = signal<string | null>(null);
  readonly editName = signal('');
  readonly editAge = signal('');
  readonly editEmail = signal('');
  readonly editPhone = signal('');
  readonly editError = signal<string | null>(null);
  readonly editBusy = signal(false);

  readonly sharedPlayerId = signal<string | null>(null);
  readonly shareFailed = signal(false);
  readonly clipboardFallback = signal<string | null>(null);

  async sharePlayer(playerId: string): Promise<void> {
    this.shareFailed.set(false);
    this.clipboardFallback.set(null);
    const url = absoluteUrl(`/g/${this.groupCode}/p/${playerId}`);
    if (!(await copyToClipboard(url))) {
      this.shareFailed.set(true);
      this.clipboardFallback.set(url);
      return;
    }
    this.sharedPlayerId.set(playerId);
    setTimeout(() => {
      if (this.sharedPlayerId() === playerId) this.sharedPlayerId.set(null);
    }, 2000);
  }

  shareLabel(name: string): string {
    return $localize`:@@summary.sharePlayerLabel:คัดลอกลิงก์ของ ${name}:name:`;
  }

  // ---- LINE account link / unlink ----

  /** The row's link button names its player, so a screen reader can tell the rows apart. */
  lineLinkLabel(name: string): string {
    return $localize`:@@playerRoster.lineLinkLabel:ผูก LINE ให้ ${name}:name:`;
  }

  lineUnlinkLabel(name: string): string {
    return $localize`:@@playerRoster.lineUnlinkLabel:ยกเลิกการผูก LINE ของ ${name}:name:`;
  }

  private readonly lineAccounts = inject(LineAccountsService);
  /** The group's LINE accounts, read the first time a picker opens and again after any link or unlink. */
  private readonly accounts = signal<LineAccountRow[] | null>(null);
  /** What the picker offers: accounts with no player yet. */
  protected readonly unlinkedAccounts = computed(() => (this.accounts() ?? []).filter((a) => a.player === null));
  private readonly accountPicker = viewChild<LineAccountPicker>('accountPicker');
  private linkTargetId: string | null = null;

  readonly lineError = signal<string | null>(null);
  /** The player whose link or unlink is in flight; their buttons wait, the rest of the page does not. */
  readonly lineBusyId = signal<string | null>(null);

  async openLinkPicker(player: ManagedPlayer): Promise<void> {
    this.lineError.set(null);
    this.linkTargetId = player.id;
    if (this.accounts() === null) {
      this.lineBusyId.set(player.id);
      try {
        this.accounts.set(await firstValueFrom(this.lineAccounts.list(this.groupCode)));
      } catch {
        this.lineError.set($localize`:@@playerRoster.lineLoadFailed:โหลดบัญชี LINE ไม่สำเร็จ`);
        return;
      } finally {
        this.lineBusyId.set(null);
      }
    }
    this.accountPicker()?.open();
  }

  async linkPicked(accountId: string): Promise<void> {
    const playerId = this.linkTargetId;
    const account = this.accounts()?.find((a) => a.id === accountId);
    if (!playerId || !account) return;
    this.lineError.set(null);
    this.lineBusyId.set(playerId);
    try {
      await firstValueFrom(this.lineAccounts.link(this.groupCode, accountId, playerId));
      const lineAccount = { id: account.id, displayName: account.displayName, pictureUrl: account.pictureUrl, linkedBy: 'host' as const };
      this.players.update((list) => list.map((p) => (p.id === playerId ? { ...p, lineAccount } : p)));
    } catch (err) {
      const code = err instanceof HttpErrorResponse && typeof err.error?.code === 'string' ? err.error.code : null;
      this.lineError.set(
        code === 'ACCOUNT_ALREADY_LINKED'
          ? $localize`:@@playerRoster.lineAlreadyLinked:บัญชีนี้ผูกกับผู้เล่นคนอื่นแล้ว`
          : $localize`:@@playerRoster.saveFailed:บันทึกไม่สำเร็จ`
      );
      // Someone else holds the account, so this page's rows were stale: read them again so they show who has it now.
      if (code === 'ACCOUNT_ALREADY_LINKED') await this.load();
    } finally {
      // Either way the cached list may be out of date (another player may hold the account now).
      this.accounts.set(null);
      this.lineBusyId.set(null);
    }
  }

  async unlinkLine(player: ManagedPlayer): Promise<void> {
    const account = player.lineAccount;
    if (!account) return;
    this.lineError.set(null);
    this.lineBusyId.set(player.id);
    try {
      await firstValueFrom(this.lineAccounts.unlink(this.groupCode, account.id));
      this.players.update((list) => list.map((p) => (p.id === player.id ? { ...p, lineAccount: null } : p)));
      this.accounts.set(null);
    } catch {
      this.lineError.set($localize`:@@playerRoster.saveFailed:บันทึกไม่สำเร็จ`);
    } finally {
      this.lineBusyId.set(null);
    }
  }

  startEdit(player: ManagedPlayer): void {
    this.editingId.set(player.id);
    this.editName.set(player.name);
    this.editAge.set(player.age === null ? '' : String(player.age));
    this.editEmail.set(player.email ?? '');
    this.editPhone.set(player.phone ?? '');
    this.editError.set(null);
  }

  cancelEdit(): void {
    this.editingId.set(null);
  }

  /** Client-side mirror of UpdatePlayerDto's rules — the server is the source of truth. */
  private validate(): string | null {
    if (!this.editName().trim()) return $localize`:@@playerRoster.errNoName:กรุณาใส่ชื่อ`;
    const age = this.editAge().trim();
    if (age) {
      const n = Number(age);
      if (!Number.isInteger(n) || n < 0 || n > 120) {
        return $localize`:@@playerRoster.errBadAge:อายุต้องเป็นตัวเลข 0-120`;
      }
    }
    const email = this.editEmail().trim();
    if (email && !EMAIL_RE.test(email)) {
      return $localize`:@@playerRoster.errBadEmail:รูปแบบอีเมลไม่ถูกต้อง`;
    }
    const phone = this.editPhone().trim();
    if (phone && !PHONE_RE.test(phone)) {
      return $localize`:@@playerRoster.errBadPhone:รูปแบบเบอร์โทรไม่ถูกต้อง`;
    }
    return null;
  }

  async saveEdit(player: ManagedPlayer): Promise<void> {
    const error = this.validate();
    if (error) {
      this.editError.set(error);
      return;
    }

    this.editBusy.set(true);
    this.editError.set(null);
    try {
      const age = this.editAge().trim();
      const email = this.editEmail().trim();
      const phone = this.editPhone().trim();
      const updated = await firstValueFrom(
        this.rosterService.updatePlayer(this.groupCode, player.id, {
          name: this.editName().trim(),
          age: age ? Number(age) : undefined,
          email: email || undefined,
          phone: phone || undefined,
        })
      );
      this.players.update((list) =>
        list.map((p) => (p.id === player.id ? { ...p, ...updated } : p))
      );
      this.editingId.set(null);
    } catch {
      this.editError.set($localize`:@@playerRoster.saveFailed:บันทึกไม่สำเร็จ`);
    } finally {
      this.editBusy.set(false);
    }
  }
}
