import { Component, computed, effect, inject, input, linkedSignal, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PressDirective } from '../../../core/motion/press.directive';
import { ClockService } from '../../../core/clock.service';
import { elapsedSeconds, formatClock } from '../../../core/game-duration';
import { LiveSessionService, type ActionResult } from '../../../core/live-session.service';
import { describeRules } from '../../../core/pair-rule.model';
import { isLegalCourt } from '../../../../../../engines/pair-rules.ts';
import { resolvePlayerNames } from '../../../core/player-names';
import { SwapSelectionService, type SwapPick } from '../../../core/swap-selection.service';
import type { CourtFormat, CourtMode, CourtState, CourtTarget, Seat } from '../../../core/live-session.model';
import type { Player } from '../../../../../../engines/fuzzy-match.ts';
import { PlanLock } from '../../../shared/plan-lock/plan-lock';
import { courtModesLockHint, targetLockHint } from '../../../core/plan';
import { Icon } from '../../../shared/icon/icon';
import { labelForCourt } from '../../../core/court-label';
import { CourtLabelEditor } from '../court-label-editor/court-label-editor';
import { ShuttlePickerDialog } from '../../../shared/shuttle-picker-dialog/shuttle-picker-dialog';
import { lastShuttleFor, pickableShuttles, type ShuttleChoice, type ShuttleRef } from '../../../core/shuttle.model';
import { SelectOnFocus } from '../../../shared/select-on-focus/select-on-focus';
import { EMPTY_SCORES, applyScoreLeave, pickWinner, typeScore } from '../../../shared/score-autofill';

/** Past this many elapsed minutes, the timer flags the court as likely
 *  overrun — almost always a score that was never submitted. */
const OVERRUN_MINUTES = 30;

/** One seat on a pending court: occupied (a player) or empty (custom mode
 *  only). `team`/`index` are what the seats endpoint addresses. */
interface SeatView {
  team: 'A' | 'B';
  index: number;
  playerId: string | null;
  name: string | null;
}

@Component({
  selector: 'app-court-panel',
  imports: [FormsModule, PressDirective, Icon, CourtLabelEditor, ShuttlePickerDialog, PlanLock, SelectOnFocus],
  templateUrl: './court-panel.html',
  styleUrl: './court-panel.css',
})
export class CourtPanel {
  readonly courtNumber = input.required<number>();
  readonly players = input<Player[]>([]);
  /** playerId -> real games played this session (from the stats endpoint, not
   *  the rotation-fairness `queueGames` number) — absent means 0, never a
   *  dash, since a court is exactly where "how many games has this person
   *  had" needs to read at a glance. */
  readonly gamesPlayed = input<Record<string, number>>({});
  /**
   * Whether the group's plan includes the paid per-court controls. Defaults to
   * true: an unknown plan never locks a host out, and the server still refuses.
   */
  readonly paid = input(true);

  /** Keyed on the match, so scores typed for one never carry into the next. */
  private readonly scores = linkedSignal({
    source: () => {
      const c = this.court();
      return c.status === 'idle' ? null : c.pairingId;
    },
    computation: () => EMPTY_SCORES,
  });
  protected readonly scoreA = computed(() => this.scores().a);
  protected readonly scoreB = computed(() => this.scores().b);
  /** The team the typed scores say won; its button is highlighted and the other is off. */
  protected readonly pickedWinner = computed(() => pickWinner(this.scores()));
  readonly notEnoughPlayers = signal(false);
  /**
   * Set only when a doubles court came back short with 2 or 3 players free —
   * exactly the case a switch to singles would fix, and exactly the moment
   * the host wants to be told about it. Null otherwise, including when the
   * court has 0-1 free (switching would not help) or is already singles.
   */
  readonly trySinglesAvailable = signal<number | null>(null);
  readonly noSubstitute = signal(false);
  readonly busy = signal(false);
  /** A rejected request — mostly the pairing-lifecycle 409s. */
  readonly actionError = signal<string | null>(null);

  protected readonly selection = inject(SwapSelectionService);
  private readonly clock = inject(ClockService);

  constructor(protected liveSession: LiveSessionService) {
    // About 6s past the deadline — comfortably after the server's 5s sweep
    // interval — ask the server once for the now-active court, rather than
    // waiting for the dashboard's ordinary 30s poll.
    effect(() => {
      const c = this.court();
      if (c.status !== 'pending' || c.autoStartAt === null) return;
      const seconds = this.autoStartSecondsRemaining();
      if (seconds !== null && seconds <= -6 && this.refreshedForAutoStartAt !== c.autoStartAt) {
        this.refreshedForAutoStartAt = c.autoStartAt;
        this.liveSession.refresh();
      }
    });
  }

  /**
   * The pending pairing's id, or null when there is nothing to swap. The
   * highlight states read this rather than re-narrowing the court union in
   * the template at every use.
   */
  protected readonly pendingPairingId = computed<string | null>(() => {
    const c = this.court();
    return c.status === 'pending' ? c.pairingId : null;
  });

  protected pickFor(playerId: string): SwapPick {
    return {
      playerId,
      name: resolvePlayerNames([playerId], this.players())[0],
      pairingId: this.pendingPairingId(),
    };
  }

  /** True for a slot that would receive whoever is currently held. */
  protected isTarget(playerId: string): boolean {
    const held = this.selection.selection();
    return held !== null && held.playerId !== playerId && this.pendingPairingId() !== null;
  }

  protected readonly court = computed<CourtState>(
    () =>
      this.liveSession.courts()[this.courtNumber() - 1] ?? {
        status: 'idle',
        format: 'doubles',
        mode: 'custom',
      }
  );

  protected readonly isCustom = computed(() => this.liveSession.mode() === 'custom');

  protected readonly courtLabel = computed(() =>
    labelForCourt(this.liveSession.courtLabels(), this.courtNumber())
  );

  /** "คอร์ท 3" / "คอร์ท ริมหน้าต่าง" — the label alone ("3") reads as nothing in a dialog title. */
  protected readonly courtTitle = computed(
    () => $localize`:@@court.titleWithLabel:คอร์ท ${this.courtLabel()}:label:`
  );

  private seatViewsFor(team: 'A' | 'B'): SeatView[] {
    const c = this.court();
    if (c.status !== 'pending') return [];
    const seats: Seat[] = team === 'A' ? c.teamA : c.teamB;
    return seats.map((playerId, index) => ({
      team,
      index,
      playerId,
      name: playerId === null ? null : resolvePlayerNames([playerId], this.players())[0],
    }));
  }

  protected readonly seatsA = computed<SeatView[]>(() => this.seatViewsFor('A'));
  protected readonly seatsB = computed<SeatView[]>(() => this.seatViewsFor('B'));

  protected readonly emptySeatCount = computed(
    () => [...this.seatsA(), ...this.seatsB()].filter((s) => s.playerId === null).length
  );

  private seatFor(playerId: string): SeatView | undefined {
    return [...this.seatsA(), ...this.seatsB()].find((s) => s.playerId === playerId);
  }

  /** aria-label for an empty seat's button: what tapping it does right now. */
  protected emptySeatLabel(): string {
    const held = this.selection.selection();
    return held === null
      ? $localize`:@@court.emptySeat:ที่ว่าง`
      : $localize`:@@court.dropIntoSeat:วาง ${held.name}:name: ลงที่ว่าง`;
  }

  /**
   * The toggle only ever writes while idle — a live pairing's team size must
   * never disagree with its court's configured format, and idle is the only
   * state where nothing in progress depends on it. The server enforces this
   * regardless (a stale tab could still hold an idle read), so this is a
   * courtesy, not the real guard.
   */
  protected readonly formatToggleDisabled = computed(() => this.court().status !== 'idle' || this.ended());

  /** Two 2-glyph segments (คู่/เดี่ยว) carry no meaning alone without this group label. */
  protected readonly formatGroupLabel = $localize`:@@court.formatLabel:รูปแบบการเล่น`;

  /** The 4-segment mode toggle only ever shows in a custom session — see
   *  effectiveCourtMode server-side. Unlike the format toggle, settable in
   *  any court state. */
  protected readonly modeGroupLabel = $localize`:@@court.modeLabel:โหมดคอร์ทนี้`;

  protected readonly courtModes: readonly CourtMode[] = ['variety', 'balanced', 'level', 'custom'];

  protected readonly modeLabelVariety = $localize`:@@court.modeVariety:สลับคู่`;
  protected readonly modeLabelBalanced = $localize`:@@court.modeBalanced:สูสี`;
  protected readonly modeLabelLevel = $localize`:@@court.modeLevel:ระดับ`;
  protected readonly modeLabelCustom = $localize`:@@court.modeCustom:เลือกเอง`;

  /** Only shown on a level-mode court. Low/High are relative to tonight's
   *  roster, not to the ladder — see splitTonight in engines/levels.ts. */
  protected readonly targetGroupLabel = $localize`:@@court.targetLabel:กลุ่มผู้เล่นของคอร์ทนี้`;

  /** Tooltip only — always-on text repeated under every targeted court. */
  protected readonly targetHint = $localize`:@@court.targetHint:เทียบกับคนที่มาคืนนี้ ถ้าคนในกลุ่มไม่พอ จะเติมจากกลุ่มใกล้เคียง`;

  protected readonly courtTargets: readonly CourtTarget[] = ['auto', 'low', 'high'];

  protected readonly targetLabelAuto = $localize`:@@court.targetAuto:อัตโนมัติ`;
  protected readonly targetLabelLow = $localize`:@@court.targetLow:มือล่าง`;
  protected readonly targetLabelHigh = $localize`:@@court.targetHigh:มือบน`;

  /**
   * On the free plan only `custom` is a per-court mode the server accepts. The
   * court's current mode stays enabled so a lapsed host's court is never stuck.
   */
  protected modeLocked(mode: CourtMode): boolean {
    return !this.paid() && mode !== 'custom' && this.court().mode !== mode;
  }

  /** Only `auto` is free; the court's current target stays enabled for the same reason. */
  protected targetLocked(target: CourtTarget): boolean {
    return !this.paid() && target !== 'auto' && (this.court().target ?? 'auto') !== target;
  }

  /**
   * On the free plan the live screen hides a per-court control (and its lock note) that has
   * nothing a free host can do: a court on เลือกเอง has no mode to pick, a court on อัตโนมัติ no
   * target to set. A court already on a paid mode or target keeps its control so the host can
   * switch it off — a running state is never trapped. Paid and unknown plans show both.
   */
  protected readonly showModeToggle = computed(() => this.paid() || this.court().mode !== 'custom');
  protected readonly showTargetToggle = computed(() => this.paid() || (this.court().target ?? 'auto') !== 'auto');

  protected async setCourtTarget(target: CourtTarget): Promise<void> {
    if (this.busy() || this.ended() || (this.court().target ?? 'auto') === target) return;
    this.busy.set(true);
    this.actionError.set(null);
    try {
      const result = await this.liveSession.setCourtTarget(this.courtNumber(), target);
      this.actionError.set(this.failureMessage(result));
    } finally {
      this.busy.set(false);
    }
  }

  protected readonly courtModesLockHint = courtModesLockHint();
  protected readonly targetLockHint = targetLockHint();

  /**
   * On the free plan a court on a paid mode (a lapsed host's court) that is switched to เลือกเอง
   * cannot be switched back, so that press asks first, inline. Paid and unknown plans switch
   * immediately.
   */
  protected readonly confirmingCustom = signal(false);

  protected requestCourtMode(mode: CourtMode): void {
    if (!this.paid() && mode === 'custom' && this.court().mode !== 'custom') {
      if (this.busy() || this.ended()) return;
      this.confirmingCustom.set(true);
      return;
    }
    this.confirmingCustom.set(false);
    void this.setCourtMode(mode);
  }

  protected confirmCourtCustom(): void {
    this.confirmingCustom.set(false);
    void this.setCourtMode('custom');
  }

  protected cancelCourtCustom(): void {
    this.confirmingCustom.set(false);
  }

  protected async setCourtMode(mode: CourtMode): Promise<void> {
    if (this.busy() || this.ended() || this.court().mode === mode) return;
    this.busy.set(true);
    this.actionError.set(null);
    try {
      const result = await this.liveSession.setCourtMode(this.courtNumber(), mode);
      this.actionError.set(this.failureMessage(result));
    } finally {
      this.busy.set(false);
    }
  }

  protected readonly ended = computed(() => {
    if (this.liveSession.sessionResource.error()) return false;
    return this.liveSession.sessionResource.value()?.endedAt != null;
  });

  /** Seconds this court's current match has been running, or null when it
   *  is not active (no timer to show on an idle or pending court).
   *
   *  `serverSkewMs` is deviceNow - serverNow at the moment the last response
   *  landed, so it is *subtracted* from the ticking device clock to get back
   *  to the server's timeline that `startedAt` was written in. */
  protected readonly liveElapsedSeconds = computed<number | null>(() => {
    const c = this.court();
    if (c.status !== 'active') return null;
    return elapsedSeconds(c.startedAt, this.clock.now() - this.liveSession.serverSkewMs());
  });

  protected readonly statusText = computed(() => {
    if (this.ended()) return '';
    switch (this.court().status) {
      case 'pending':
        return $localize`:@@court.statusPending:รอยืนยัน`;
      case 'active':
        return $localize`:@@court.statusActive:กำลังเล่น`;
      default:
        return $localize`:@@court.statusIdle:ว่าง`;
    }
  });

  protected readonly timerLabel = computed<string | null>(() => {
    const seconds = this.liveElapsedSeconds();
    return seconds === null ? null : formatClock(seconds);
  });

  /** True once the current match has run past OVERRUN_MINUTES — almost
   *  always a score nobody submitted, blocking the court from freeing up. */
  protected readonly overrun = computed(() => {
    const seconds = this.liveElapsedSeconds();
    return seconds !== null && seconds >= OVERRUN_MINUTES * 60;
  });

  /** Accessible name for the timer — whole minutes, not ticking seconds;
   *  announcing a value that changes every second would be hostile. */
  protected timerAriaLabel(): string {
    const seconds = this.liveElapsedSeconds() ?? 0;
    return $localize`:@@court.elapsedMinutes:เล่นมาแล้ว ${Math.floor(seconds / 60)}:minutes: นาที`;
  }

  protected teamNames(ids: string[]): string[] {
    return resolvePlayerNames(ids, this.players());
  }

  protected gamesFor(playerId: string): number {
    return this.gamesPlayed()[playerId] ?? 0;
  }

  /**
   * A player rested after this proposal was made is still standing in it — the
   * server refuses the confirm, and without this the host only finds out by
   * tapping. Named on screen so the fix (swap that name, or reshuffle) is
   * obvious. Active matches are untouched: those players are on court.
   */
  protected readonly restingInProposal = computed<string[]>(() => {
    const c = this.court();
    if (c.status !== 'pending') return [];
    const resting = new Set(this.liveSession.sessionResource.value()?.restingPlayerIds ?? []);
    const inProposal = [...c.teamA, ...c.teamB].filter(
      (id): id is string => id !== null && resting.has(id)
    );
    return resolvePlayerNames(inProposal, this.players());
  });

  /** Seconds until this pending court auto-confirms, or null when it isn't
   *  going to (see CourtState.autoStartAt). Not clamped to 0 — negative
   *  means overdue, which `refreshOnceOverdue`'s effect below uses to know
   *  when to ask the server for the now-active court. */
  protected readonly autoStartSecondsRemaining = computed<number | null>(() => {
    const c = this.court();
    if (c.status !== 'pending' || c.autoStartAt === null) return null;
    const deadline = new Date(c.autoStartAt).getTime();
    const now = this.clock.now() - this.liveSession.serverSkewMs();
    return Math.round((deadline - now) / 1000);
  });

  /**
   * Enabled rules this pending lineup breaks — typically a rule added or
   * switched back on after the proposal. The server will neither confirm
   * nor auto-confirm it, so the countdown is hidden and confirm disabled
   * until the host swaps or reshuffles. Only rules whose two players are
   * both available tonight apply, mirroring the server. Active matches are
   * never flagged: they are already being played.
   */
  protected readonly ruleConflictIds = computed<string[]>(() => {
    const c = this.court();
    if (c.status !== 'pending') return [];
    if ([...c.teamA, ...c.teamB].some((id) => id === null)) return [];
    const session = this.liveSession.sessionResource.value();
    const resting = new Set(session?.restingPlayerIds ?? []);
    const available = new Set((session?.rosterPlayerIds ?? []).filter((id) => !resting.has(id)));
    const teamA = c.teamA as string[];
    const teamB = c.teamB as string[];
    return this.liveSession
      .enabledRules()
      .filter((r) => available.has(r.playerAId) && available.has(r.playerBId))
      .filter((r) => !isLegalCourt(teamA, teamB, [r]))
      .map((r) => r.id);
  });

  protected readonly ruleConflictMessage = computed(() =>
    this.withRules(
      $localize`:@@court.ruleConflict:ไลน์อัปนี้ขัดกับกฎการจับคู่`,
      this.ruleConflictIds()
    )
  );

  /** Appends "ตั้ม · มด (คู่กัน)" for each known rule, if any. */
  private withRules(message: string, ruleIds: readonly string[] | undefined): string {
    const rules = describeRules(ruleIds ?? [], this.liveSession.sessionRules()?.rules ?? [], this.players());
    return rules ? `${message}: ${rules}` : message;
  }

  /** The on-court message for a failed action, rule-aware. */
  private failureMessage(result: ActionResult): string | null {
    if (result.reason === 'pair-rules-blocked') {
      return this.withRules(
        $localize`:@@court.rulesBlocked:จัดคอร์ทนี้ไม่ได้เพราะกฎการจับคู่`,
        result.ruleIds
      );
    }
    if (result.reason === 'pair-rule-search-limit') {
      return $localize`:@@err.code.pairRuleSearchLimit:กฎการจับคู่ซับซ้อนเกินไป หาคู่ไม่ทัน ลองใหม่หรือปิดกฎบางข้อคืนนี้`;
    }
    return result.error ? this.withRules(result.error, result.ruleIds) : null;
  }

  /** How much of the 60s auto-start window is left, 0..1, for the draining bar. */
  protected readonly autoStartFraction = computed<number>(() => {
    const seconds = this.autoStartSecondsRemaining();
    return seconds === null ? 0 : Math.min(1, Math.max(0, seconds / 60));
  });

  protected readonly autoStartLabel = computed<string | null>(() => {
    if (this.ruleConflictIds().length > 0) return null;
    const seconds = this.autoStartSecondsRemaining();
    if (seconds === null) return null;
    if (seconds <= 0) return $localize`:@@court.autoStarting:กำลังเริ่ม…`;
    return $localize`:@@court.autoStartIn:เริ่มอัตโนมัติใน ${seconds}:seconds: วิ`;
  });

  /** Guards the one-shot refresh in the constructor's effect against firing
   *  again on every tick once past the deadline — reset implicitly by
   *  comparing against the current `autoStartAt`, which changes whenever a
   *  fresh proposal or edit gives this court a new deadline. */
  private refreshedForAutoStartAt: string | null = null;

  /**
   * In TS rather than an `i18n-aria-label` attribute: the label interpolates a
   * player name, so it has to be a binding, and Angular only extracts static
   * attributes.
   *
   * The label has to say what *this* tap will do, because one control now has
   * three meanings depending on what is held. A screen reader announcing
   * "เปลี่ยน X ออก" on every name would be wrong two times out of three.
   */
  protected swapLabel(playerId: string, name: string): string {
    const held = this.selection.selection();
    if (held === null) {
      return $localize`:@@court.selectPlayer:เลือก ${name}:name: เพื่อสลับตัว`;
    }
    if (held.playerId === playerId) {
      return this.court().mode === 'custom'
        ? $localize`:@@court.vacateSeat:เอา ${name}:name: ออกจากที่นั่ง`
        : $localize`:@@court.swapOut:เปลี่ยน ${name}:name: ออก`;
    }
    return $localize`:@@court.swapWith:สลับ ${held.name}:held: กับ ${name}:name:`;
  }

  /**
   * The winner buttons say only "ชนะ" — their column is what identifies the
   * team — so the name has to reach a screen reader some other way. `& `-
   * joined for doubles; for a singles team this is just the one name, not
   * "X & undefined".
   */
  protected wonLabel(names: string[]): string {
    const team = names.join(' & ');
    return $localize`:@@court.wonBy:${team}:team: ชนะ`;
  }

  /** In TS for the same reason as swapLabel: a dynamic count inside the sentence. */
  protected trySinglesHint(available: number): string {
    return $localize`:@@court.trySingles:เหลือ ${available}:count: คน สลับเป็นเดี่ยวได้`;
  }

  protected async startOrReshuffle(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.actionError.set(null);
    try {
      const result = await this.liveSession.proposeMatch(this.courtNumber());
      const short = !result.ok && result.reason === 'not-enough-players';
      this.notEnoughPlayers.set(short);
      const available = result.available;
      this.trySinglesAvailable.set(
        short && result.format === 'doubles' && available !== undefined && available >= 2 && available <= 3
          ? available
          : null
      );
      this.actionError.set(this.failureMessage(result));
    } finally {
      this.busy.set(false);
    }
  }

  /**
   * Idle-only (see `formatToggleDisabled`); the server is the real guard and
   * refuses with COURT_ACTIVE if a stale read let a disabled tap through.
   */
  protected async setFormat(format: CourtFormat): Promise<void> {
    if (this.busy() || this.formatToggleDisabled() || this.court().format === format) return;
    this.busy.set(true);
    this.actionError.set(null);
    try {
      const result = await this.liveSession.setCourtFormat(this.courtNumber(), format);
      this.actionError.set(this.failureMessage(result));
    } finally {
      this.busy.set(false);
    }
  }

  /**
   * One gesture for the whole screen: tap a name to hold it, tap a second
   * name to swap the two, or tap the held name again to take them off court
   * and let the server pick the replacement.
   *
   * Drag and drop used to sit on top of this and was removed — CDK lifted the
   * name out of the flow while a drop only registered on the slot wrapper, so
   * the gesture both looked broken and frequently missed. Clicking is the only
   * input now, which also makes it work identically on touch and keyboard.
   */
  protected async swap(pairingId: string, playerId: string): Promise<void> {
    const held = this.selection.selection();
    if (held === null) {
      this.selection.toggle(this.pickFor(playerId));
      return;
    }
    if (held.playerId === playerId) {
      this.selection.clear();
      // On a court whose own effective mode is custom, the second tap
      // vacates the seat — the host opted out of rotation choosing a
      // replacement, so there is nothing for the ordinary swap endpoint to
      // pick. Every other mode (including inside a custom session, where a
      // court can be set to a non-custom mode) keeps "take them off, server
      // chooses."
      const seat = this.court().mode === 'custom' ? this.seatFor(playerId) : undefined;
      if (seat) {
        await this.runSetSeat(pairingId, seat.team, seat.index);
        return;
      }
      await this.runSwap(pairingId, playerId);
      return;
    }
    await this.applyManualSwap(pairingId, playerId, held);
  }

  /** Tapping an empty seat: places whoever is held, or does nothing if
   *  nobody is. The button stays enabled either way (see `emptySeatLabel`)
   *  so it is still reachable by keyboard and announced correctly. */
  protected async tapSeat(pairingId: string, seat: SeatView): Promise<void> {
    if (seat.playerId !== null) {
      await this.swap(pairingId, seat.playerId);
      return;
    }
    const held = this.selection.selection();
    if (held === null) return;
    this.selection.clear();
    await this.runSetSeat(pairingId, seat.team, seat.index, held.playerId);
  }

  private async runSetSeat(
    pairingId: string,
    team: 'A' | 'B',
    index: number,
    playerId?: string
  ): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.actionError.set(null);
    try {
      const result = await this.liveSession.setSeat(pairingId, team, index, playerId);
      this.actionError.set(this.failureMessage(result));
    } finally {
      this.busy.set(false);
    }
  }

  /** Fills every remaining empty seat on this court from the normal
   *  rotation pool, leaving already-seated players exactly where they are. */
  protected async autoPair(pairingId: string): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.actionError.set(null);
    try {
      const result = await this.liveSession.autoPair(pairingId);
      const short = !result.ok && result.reason === 'not-enough-players';
      this.notEnoughPlayers.set(short);
      this.actionError.set(this.failureMessage(result));
    } finally {
      this.busy.set(false);
    }
  }

  /**
   * Puts a player down onto the slot `playerId` occupies. The request always
   * names the court being tapped; when the held player came from another
   * court the server trades the two, so the far court does not need a second
   * call that could half-apply.
   */
  private async applyManualSwap(
    pairingId: string,
    playerId: string,
    held: SwapPick
  ): Promise<void> {
    this.selection.clear();
    await this.runSwap(pairingId, playerId, held.playerId);
  }

  private async runSwap(
    pairingId: string,
    playerId: string,
    withPlayerId?: string
  ): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.actionError.set(null);
    try {
      const result = await this.liveSession.swapPlayer(pairingId, playerId, withPlayerId);
      this.noSubstitute.set(!result.ok && result.reason === 'no-substitute');
      this.actionError.set(this.failureMessage(result));
    } finally {
      this.busy.set(false);
    }
  }

  /**
   * Reverses this court's last step — a mis-tapped winner, or a confirm the
   * host did not mean. Offered on every state because the mistake is only
   * noticed after the court has already moved on.
   */
  protected async undo(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.actionError.set(null);
    try {
      const result = await this.liveSession.undoCourt(this.courtNumber());
      if (!result.ok && result.reason === 'players-busy') {
        this.actionError.set(
          $localize`:@@court.undoBusy:ผู้เล่นลงคอร์ทอื่นแล้ว ย้อนกลับไม่ได้`
        );
        return;
      }
      if (!result.ok && result.reason === 'nothing-to-undo') {
        this.actionError.set($localize`:@@court.nothingToUndo:ไม่มีอะไรให้ย้อนกลับ`);
        return;
      }
      this.actionError.set(this.failureMessage(result));
    } finally {
      this.busy.set(false);
    }
  }

  protected async confirm(): Promise<void> {
    const c = this.court();
    if (c.status !== 'pending' || this.busy()) return;
    // An advanced session needs a shuttle choice first; the choice and the
    // confirmation then go out as one request (see onShuttleChosen).
    if (this.liveSession.shuttleTools()) {
      await this.openShuttlePicker('confirm');
      return;
    }
    this.busy.set(true);
    this.actionError.set(null);
    try {
      const result = await this.liveSession.confirmMatch(c.pairingId);
      this.actionError.set(this.failureMessage(result));
    } finally {
      this.busy.set(false);
    }
  }

  // ---- numbered shuttles (advanced sessions only) ----

  private readonly shuttleDialog = viewChild<ShuttlePickerDialog>('shuttleDialog');
  protected readonly shuttleMode = signal<'confirm' | 'switch'>('confirm');
  protected readonly shuttleShown = signal<ShuttleRef | null>(null);
  protected readonly shuttleOptions = signal<readonly ShuttleRef[]>([]);
  protected readonly shuttleRetireByDefault = signal(false);
  protected readonly shuttleSaving = signal(false);
  protected readonly shuttleError = signal<string | null>(null);

  /** The shuttle in hand on an active advanced court; undefined on an ordinary one. */
  protected readonly liveShuttle = computed(() => {
    const c = this.court();
    return c.status === 'active' && c.usedShuttles !== undefined
      ? { current: c.currentShuttle ?? null, used: c.usedShuttles }
      : null;
  });

  /**
   * Reads the owner-only inventory and opens the picker. The inventory is read
   * on demand (never on the poll) because only this moment needs it, and a
   * failed read says so instead of showing an empty prompt.
   */
  protected async openShuttlePicker(mode: 'confirm' | 'switch', retireByDefault = false): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.actionError.set(null);
    this.shuttleError.set(null);
    try {
      const inventory = await this.liveSession.getShuttleInventory();
      const c = this.court();
      if (mode === 'confirm') {
        const last = lastShuttleFor(inventory, this.courtNumber());
        this.shuttleShown.set(last);
        this.shuttleOptions.set(pickableShuttles(inventory).filter((s) => s.id !== last?.id));
      } else {
        const current = c.status === 'active' ? (c.currentShuttle ?? null) : null;
        this.shuttleShown.set(current);
        this.shuttleOptions.set(pickableShuttles(inventory, undefined, current?.id));
      }
      this.shuttleMode.set(mode);
      this.shuttleRetireByDefault.set(retireByDefault);
      // Nothing to choose between (no last shuttle on this court, none idle): "open a new one" is the
      // only answer, so ask nothing. The first game of every court used to cost a dead dialog here.
      if (mode === 'confirm' && this.shuttleShown() === null && this.shuttleOptions().length === 0) {
        this.busy.set(false);
        await this.onShuttleChosen({ choice: { kind: 'new' }, retirePrevious: false });
        return;
      }
      this.shuttleDialog()?.open();
    } catch {
      this.actionError.set($localize`:@@err.shuttleInventory:โหลดรายการลูกแบดไม่สำเร็จ`);
    } finally {
      this.busy.set(false);
    }
  }

  /**
   * One write for each choice. Confirm sends the choice WITH the confirmation,
   * so the host can never leave a half-confirmed match; a switch carries the
   * court's revision so a late winner tap or another tab wins cleanly. When
   * the screen is out of date (the auto-confirm got there first, a stale
   * revision) the prompt closes and the reloaded state is what the host sees.
   */
  protected async onShuttleChosen(event: { choice: ShuttleChoice; retirePrevious: boolean }): Promise<void> {
    const c = this.court();
    this.shuttleSaving.set(true);
    this.shuttleError.set(null);
    this.actionError.set(null);
    try {
      let result: ActionResult;
      if (this.shuttleMode() === 'confirm') {
        if (c.status !== 'pending') return;
        result = await this.liveSession.confirmMatch(c.pairingId, event.choice);
      } else {
        if (c.status !== 'active' || c.revision === undefined) return;
        result = await this.liveSession.switchShuttle(c.pairingId, event.choice, c.revision, event.retirePrevious);
      }
      if (result.ok) {
        this.shuttleDialog()?.close();
      } else if (result.code?.startsWith('PAIRING_') || result.code === 'SESSION_ENDED') {
        this.shuttleDialog()?.close();
        this.actionError.set(this.failureMessage(result));
      } else {
        this.shuttleError.set(this.failureMessage(result));
      }
    } finally {
      this.shuttleSaving.set(false);
    }
  }

  /** Opens a fresh numbered shuttle in this game without a prompt. */
  protected async openNewShuttle(): Promise<void> {
    const c = this.court();
    if (c.status !== 'active' || this.busy()) return;
    if (c.revision === undefined) {
      this.actionError.set(this.failureMessage({ ok: false, code: 'PAIRING_STALE', error: $localize`:@@err.code.stale:ข้อมูลถูกแก้ไขจากอุปกรณ์อื่นแล้ว กรุณาลองใหม่อีกครั้ง` }));
      this.liveSession.refresh();
      return;
    }
    this.busy.set(true);
    this.actionError.set(null);
    try {
      const result = await this.liveSession.switchShuttle(c.pairingId, { kind: 'new' }, c.revision);
      this.actionError.set(this.failureMessage(result));
    } finally {
      this.busy.set(false);
    }
  }

  protected typeScore(side: 'A' | 'B', value: number | null): void {
    this.scores.update((s) => typeScore(s, side, value));
  }

  protected leaveScore(side: 'A' | 'B'): void {
    this.scores.update((s) => applyScoreLeave(s, side, this.liveSession.gamePoints()));
  }

  /** `winner: null` frees the court for a match abandoned without a result. */
  protected async finish(winner: 'A' | 'B' | null): Promise<void> {
    const c = this.court();
    if (c.status !== 'active' || this.busy()) return;
    this.busy.set(true);
    this.actionError.set(null);
    try {
      // A phone can tap a button without ever blurring the box, so fill here too.
      if (winner !== null && this.scoreA() !== null && this.scoreB() === null) this.leaveScore('A');
      if (winner !== null && this.scoreB() !== null && this.scoreA() === null) this.leaveScore('B');
      const scores = winner === null ? [null, null] : [this.scoreA(), this.scoreB()];
      const result = await this.liveSession.finishMatch(c.pairingId, scores[0], scores[1], winner);
      this.actionError.set(this.failureMessage(result));
      if (!result.ok) return;
      this.scores.set(EMPTY_SCORES);
    } finally {
      this.busy.set(false);
    }
  }
}
