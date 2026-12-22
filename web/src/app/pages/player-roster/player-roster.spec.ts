import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { PlayerRoster } from './player-roster';
import type { ManagedLineAccount } from '../../core/roster.service';
import { standardLadderFixture } from '../../core/group-levels.testing';
import { environment } from '../../../environments/environment';
import { stubPlanService } from '../../core/plan.testing';

const B = environment.apiBaseUrl;

const PLAYERS = [
  {
    id: 'p1',
    name: 'ตั้ม',
    aliases: [],
    age: 30,
    email: 'tam@example.test',
    phone: '0812345678',
    level: null,
    rating: 1250,
    singlesRating: null,
    winRate: 0.5,
    lineAccount: null,
    regular: false,
  },
  {
    id: 'p2',
    name: 'มด',
    aliases: [],
    age: null,
    email: null,
    phone: null,
    level: 'P' as const,
    rating: 1180,
    singlesRating: 1300,
    winRate: null,
    lineAccount: null,
    regular: false,
  },
];

const LINE = { id: 'a1', displayName: 'Tam LINE', pictureUrl: 'https://profile.example/tam.jpg', linkedBy: 'host' as const };
const account = (id: string, displayName: string, player: { id: string; name: string; linkedBy: 'self' | 'host' } | null = null) => ({
  id,
  displayName,
  pictureUrl: null,
  source: 'roster' as const,
  firstSeenAt: '2026-10-01T10:00:00.000Z',
  lastSeenAt: '2026-10-20T10:00:00.000Z',
  player,
});

const GROUP = { code: 'group1', name: 'ก๊วนอังคาร', lastSessionCode: null };

// jsdom implements no showModal()/close() on <dialog>; the shared add-rule
// modal needs them. Guarded so a future jsdom that implements them takes over.
beforeAll(() => {
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
  }
});

describe('PlayerRoster', () => {
  let component: PlayerRoster;
  let fixture: ComponentFixture<PlayerRoster>;
  let httpMock: HttpTestingController;
  let plan: ReturnType<typeof stubPlanService>;

  beforeEach(async () => {
    plan = stubPlanService();
    await TestBed.configureTestingModule({
      imports: [PlayerRoster],
      providers: [
        plan.provider,
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap({ groupCode: 'group1' }) } },
        },
      ],
    }).compileComponents();

    httpMock = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(PlayerRoster);
    component = fixture.componentInstance;

    httpMock.expectOne(`${B}/groups/group1/players/manage`).flush(PLAYERS);
    httpMock.expectOne(`${B}/groups/group1/rules`).flush([]);
    httpMock.expectOne(`${B}/groups/group1/levels`).flush(standardLadderFixture());
    // The back link names the group.
    httpMock.expectOne(`${B}/groups/group1`).flush(GROUP);
    await fixture.whenStable();
    fixture.detectChanges();
  });

  afterEach(() => {
    // The page reads the group's ladder for its level pickers; most tests are not about it.
    for (const req of httpMock.match((r) => r.url.endsWith('/groups/group1/levels'))) req.flush(standardLadderFixture());
    httpMock.verify();
  });

  it('loads and lists players', () => {
    expect(component.players()).toEqual(PLAYERS);
  });

  it('the บัญชี LINE link goes to /g/:code/players/line, and waits while a row is being edited', () => {
    const el = fixture.nativeElement as HTMLElement;
    const link = el.querySelector<HTMLAnchorElement>('[data-line-accounts-link]')!;
    expect(link.getAttribute('href')).toBe('/g/group1/players/line');
    expect(link.textContent).toContain('บัญชี LINE');
    component.startEdit(PLAYERS[0]);
    fixture.detectChanges();
    expect(el.querySelector('[data-line-accounts-link]')).toBeNull();
  });

  it('explains an empty group: players join when a session starts', () => {
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-empty]')).toBeNull();
    component.players.set([]);
    fixture.detectChanges();
    expect(el.querySelector('[data-empty]')?.textContent).toContain('ผู้เล่นจะเข้ามาเมื่อเริ่มรอบ');
    expect(el.querySelector('[data-empty-start]')?.getAttribute('href')).toBe('/g/group1/start');
    expect(el.querySelector<HTMLElement>('.table-scroll')?.hidden).toBe(true);
  });

  it('an empty group offers its first session, full tap height, and none of the controls that need players', () => {
    const el = fixture.nativeElement as HTMLElement;
    // With players, the rules, the levels link and bulk tagging are all there.
    expect(el.querySelector('details.pair-rules')).not.toBeNull();
    expect(el.querySelector('[data-levels-link]')).not.toBeNull();
    expect(el.querySelector('[data-bulk]')).not.toBeNull();

    component.players.set([]);
    fixture.detectChanges();
    const start = el.querySelector<HTMLAnchorElement>('[data-empty-start]')!;
    expect(start.textContent!.trim()).toBe('เริ่มรอบแรก →');
    expect(start.getAttribute('href')).toBe('/g/group1/start');
    expect(getComputedStyle(start).display).toBe('inline-flex');
    expect(getComputedStyle(start).minHeight).toBe('var(--tap)');
    expect(el.querySelector('details.pair-rules')).toBeNull();
    expect(el.querySelector('[data-levels-link]')).toBeNull();
    expect(el.querySelector('[data-bulk]')).toBeNull();
    expect(el.querySelector('[data-bulk-toggle]')).toBeNull();
  });

  it('copies the player profile link from the row button', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    try {
      const btn = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-share-player]')!;
      btn.click();
      await fixture.whenStable();
      expect(writeText).toHaveBeenCalledOnce();
      expect(writeText.mock.calls[0][0]).toMatch(new RegExp(`/g/group1/p/${PLAYERS[0].id}$`));
      expect(component.sharedPlayerId()).toBe(PLAYERS[0].id);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows the link for manual copy when the clipboard is unavailable', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('no')) } });
    try {
      await component.sharePlayer('p1');
      expect(component.shareFailed()).toBe(true);
      expect(component.clipboardFallback()).toMatch(/\/g\/group1\/p\/p1$/);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('saves a level change immediately, without entering edit mode, then reloads ratings', async () => {
    const savePromise = component.setLevel(PLAYERS[0], 'P+');
    const put = httpMock.expectOne(`${B}/groups/group1/players/p1/level`);
    // The choice travels with the ladder revision the host picked it from.
    expect(put.request.body).toEqual({ level: 'P+', expectedLadderRevision: 0 });
    put.flush({ id: 'p1', level: 'P+' });
    // The level reset the player's rating seed, so every row's rating may
    // have shifted — the whole list is refetched rather than patching just
    // the level field. Let the PUT's .then() run before the reload GET
    // is issued.
    await Promise.resolve();
    httpMock
      .expectOne(`${B}/groups/group1/players/manage`)
      .flush([{ ...PLAYERS[0], level: 'P+', rating: 1350 }, PLAYERS[1]]);
    await savePromise;

    const p1 = component.players().find((p) => p.id === 'p1');
    expect(p1?.level).toBe('P+');
    expect(p1?.rating).toBe(1350);
  });

  it('rolls back an optimistic level change if the save fails', async () => {
    const savePromise = component.setLevel(PLAYERS[0], 'P+');
    httpMock
      .expectOne(`${B}/groups/group1/players/p1/level`)
      .error(new ProgressEvent('error'));
    // A failed save also rereads the ladder, so the next choice is made from the current one.
    await Promise.resolve();
    await Promise.resolve();
    httpMock.expectOne(`${B}/groups/group1/levels`).flush(standardLadderFixture());
    await savePromise;

    expect(component.players().find((p) => p.id === 'p1')?.level).toBeNull();
    expect(component.levelSaveError()).not.toBeNull();
  });

  it('sorts by level descending, nulls (no level yet) last', () => {
    component.setSortKey('level');
    // p2 is 'P', p1 has no level and must sort last.
    expect(component.sortedPlayers().map((p) => p.id)).toEqual(['p2', 'p1']);
  });

  it('sorts by doubles rating descending by default', () => {
    expect(component.sortedPlayers().map((p) => p.id)).toEqual(['p1', 'p2']);
  });

  it('sorts nulls last when switching to singlesRating', () => {
    component.setSortKey('singlesRating');
    // p2 has a singlesRating (1300), p1's is null and must sort last.
    expect(component.sortedPlayers().map((p) => p.id)).toEqual(['p2', 'p1']);
  });

  it('starts an edit prefilled with the player row, submitting an update', async () => {
    component.startEdit(PLAYERS[0]);
    expect(component.editName()).toBe('ตั้ม');
    expect(component.editAge()).toBe('30');

    component.editName.set('ตั้ม2');
    const savePromise = component.saveEdit(PLAYERS[0]);

    const req = httpMock.expectOne(`${B}/groups/group1/players/p1`);
    expect(req.request.body).toEqual({
      name: 'ตั้ม2',
      age: 30,
      email: 'tam@example.test',
      phone: '0812345678',
    });
    req.flush({ id: 'p1', name: 'ตั้ม2', aliases: [], age: 30, email: 'tam@example.test', phone: '0812345678' });
    await savePromise;

    expect(component.editingId()).toBeNull();
    expect(component.players().find((p) => p.id === 'p1')?.name).toBe('ตั้ม2');
  });

  it('rejects an out-of-range age client-side without calling the server', async () => {
    component.startEdit(PLAYERS[0]);
    component.editAge.set('999');
    await component.saveEdit(PLAYERS[0]);

    expect(component.editError()).toBeTruthy();
    httpMock.expectNone(`${B}/groups/group1/players/p1`);
  });

  it('cancelEdit clears the editing state', () => {
    component.startEdit(PLAYERS[0]);
    component.cancelEdit();
    expect(component.editingId()).toBeNull();
  });

  it('disables other rows’ edit buttons while one row is being edited', () => {
    component.startEdit(PLAYERS[0]);
    fixture.detectChanges();

    const editButtons = [...fixture.nativeElement.querySelectorAll('button')].filter(
      (b: HTMLButtonElement) => b.textContent?.trim() === 'แก้ไข'
    ) as HTMLButtonElement[];
    // p1 is mid-edit (its row renders the edit form instead), so the only
    // remaining "แก้ไข" button belongs to p2 — and must be disabled.
    expect(editButtons.length).toBe(1);
    expect(editButtons[0].disabled).toBe(true);
  });

  it('re-enables edit buttons once editing ends', () => {
    component.startEdit(PLAYERS[0]);
    fixture.detectChanges();
    component.cancelEdit();
    fixture.detectChanges();

    const editButtons = [...fixture.nativeElement.querySelectorAll('button')].filter(
      (b: HTMLButtonElement) => b.textContent?.trim() === 'แก้ไข'
    ) as HTMLButtonElement[];
    expect(editButtons.every((b) => !b.disabled)).toBe(true);
  });

  it('replaces the back link with a non-navigable indicator while editing', () => {
    expect(fixture.nativeElement.querySelector('a[href="/g/group1?settings=players"]')).toBeTruthy();

    component.startEdit(PLAYERS[0]);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('a[href="/g/group1?settings=players"]')).toBeNull();

    component.cancelEdit();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('a[href="/g/group1?settings=players"]')).toBeTruthy();
  });

  it('canDeactivate allows navigation with no open edit, without prompting', () => {
    const confirmSpy = vi.spyOn(window, 'confirm');
    expect(component.canDeactivate()).toBe(true);
    expect(confirmSpy).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });

  it('canDeactivate prompts and honors the answer when an edit is open', () => {
    component.startEdit(PLAYERS[0]);

    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    expect(component.canDeactivate()).toBe(false);

    confirmSpy.mockReturnValue(true);
    expect(component.canDeactivate()).toBe(true);
    confirmSpy.mockRestore();
  });

  it('prevents beforeunload only while an edit is open', () => {
    const idleEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(idleEvent);
    expect(idleEvent.defaultPrevented).toBe(false);

    component.startEdit(PLAYERS[0]);
    const editingEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(editingEvent);
    expect(editingEvent.defaultPrevented).toBe(true);

    component.cancelEdit();
    const afterCancelEvent = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(afterCancelEvent);
    expect(afterCancelEvent.defaultPrevented).toBe(false);
  });

  it('removes the beforeunload listener on destroy', () => {
    component.startEdit(PLAYERS[0]);
    fixture.destroy();

    const eventAfterDestroy = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(eventAfterDestroy);
    expect(eventAfterDestroy.defaultPrevented).toBe(false);
  });

  describe('pair rules', () => {
    const rule = (id: string, kind: 'must-pair' | 'never-teammates' | 'never-same-court') => ({
      id,
      groupId: 'group1',
      playerAId: 'p1',
      playerBId: 'p2',
      kind,
      createdAt: '2026-09-30T00:00:00.000Z',
    });
    const el = () => fixture.nativeElement as HTMLElement;
    const rows = () => [...el().querySelectorAll<HTMLElement>('.rule-row')];

    it('renders each rule with its Thai kind label and both player names', async () => {
      component.rules.set([rule('r1', 'must-pair'), rule('r2', 'never-teammates'), rule('r3', 'never-same-court')]);
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      const selected = rows().map((r) => r.querySelector('select')!.selectedOptions[0].textContent!.trim());
      expect(selected).toEqual(['คู่กัน', 'ห้ามอยู่ด้วยกัน', 'ห้ามเล่นด้วยกัน']);
      expect(rows()[0].textContent).toContain('ตั้ม');
      expect(rows()[0].textContent).toContain('มด');
    });

    it('uses native, keyboard-reachable controls for every rule action', () => {
      component.rules.set([rule('r1', 'must-pair')]);
      fixture.detectChanges();
      const row = rows()[0];
      expect(row.querySelector('select')).not.toBeNull();
      expect(row.querySelector('button')?.getAttribute('type')).toBe('button');
      expect(el().querySelector('[data-add-rule]')?.getAttribute('type')).toBe('button');
    });

    it('keeps the rules above the player table, collapsed, with their count', () => {
      component.rules.set([rule('r1', 'must-pair'), rule('r2', 'never-teammates')]);
      fixture.detectChanges();
      const details = el().querySelector('details.pair-rules') as HTMLDetailsElement;
      expect(details).toBeTruthy();
      expect(details.open).toBe(false);
      expect(details.querySelector('summary')!.textContent).toContain('(2)');
      const table = el().querySelector('.table-scroll')!;
      expect(details.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('no longer has an inline rule form at the bottom of the page', () => {
      expect(el().querySelector('.rule-form')).toBeNull();
    });

    describe('adding a rule from the shared modal', () => {
      const dialog = () => el().querySelector('dialog.add-rule-dialog') as HTMLDialogElement;
      const tapPlayer = (id: string) => {
        (dialog().querySelector(`[data-player-chip="${id}"]`) as HTMLButtonElement).click();
        fixture.detectChanges();
      };
      async function openAndPick(): Promise<void> {
        (el().querySelector('[data-add-rule]') as HTMLButtonElement).click();
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
        tapPlayer('p1');
        tapPlayer('p2');
      }
      const submit = () => (dialog().querySelector('[data-submit-rule]') as HTMLButtonElement).click();

      it('opens the shared modal listing the whole group', async () => {
        await openAndPick();
        expect(dialog().hasAttribute('open')).toBe(true);
        expect(dialog().querySelectorAll('[data-player-chip]').length).toBe(component.players().length);
      });

      it('creates a persistent rule, opens the list on it, and closes the modal', async () => {
        await openAndPick();
        (dialog().querySelector('input[type="radio"][value="never-teammates"]') as HTMLInputElement).click();
        fixture.detectChanges();
        submit();
        const req = httpMock.expectOne(`${B}/groups/group1/rules`);
        expect(req.request.method).toBe('POST');
        expect(req.request.body).toEqual({ playerAId: 'p1', playerBId: 'p2', kind: 'never-teammates' });
        req.flush(rule('r9', 'never-teammates'));
        await fixture.whenStable();
        fixture.detectChanges();
        expect(component.rules().map((r) => r.id)).toEqual(['r9']);
        expect(component.rulesOpen()).toBe(true);
        expect(dialog().hasAttribute('open')).toBe(false);
      });

      it('shows a duplicate-pair refusal inside the modal and keeps the picks', async () => {
        await openAndPick();
        submit();
        httpMock
          .expectOne(`${B}/groups/group1/rules`)
          .flush({ code: 'PAIR_RULE_EXISTS' }, { status: 409, statusText: 'Conflict' });
        await fixture.whenStable();
        fixture.detectChanges();
        expect(dialog().hasAttribute('open')).toBe(true);
        expect(dialog().textContent).toContain('ผู้เล่นคู่นี้มีกฎอยู่แล้ว');
        expect(dialog().querySelectorAll('[data-player-chip][aria-pressed="true"]').length).toBe(2);
        expect(component.rules()).toEqual([]);
      });

      it('explains a second required partner as a conflict', async () => {
        await openAndPick();
        submit();
        httpMock
          .expectOne(`${B}/groups/group1/rules`)
          .flush({ code: 'PAIR_RULE_MUST_PAIR_TAKEN' }, { status: 409, statusText: 'Conflict' });
        await fixture.whenStable();
        fixture.detectChanges();
        expect(dialog().textContent).toContain('ผู้เล่นคนนี้มีคู่กันอยู่แล้ว');
      });
    });

    it('switches a rule kind, and rolls back with a message when refused', async () => {
      component.rules.set([rule('r1', 'never-teammates')]);
      const ok = component.setRuleKind(component.rules()[0], 'never-same-court');
      const put = httpMock.expectOne(`${B}/groups/group1/rules/r1`);
      expect(put.request.body).toEqual({ kind: 'never-same-court' });
      put.flush(rule('r1', 'never-same-court'));
      await ok;
      expect(component.rules()[0].kind).toBe('never-same-court');

      const refused = component.setRuleKind(component.rules()[0], 'must-pair');
      httpMock
        .expectOne(`${B}/groups/group1/rules/r1`)
        .flush({ code: 'PAIR_RULE_MUST_PAIR_TAKEN' }, { status: 409, statusText: 'Conflict' });
      await refused;
      expect(component.rules()[0].kind).toBe('never-same-court');
      expect(component.rulesError()).toBe('ผู้เล่นคนนี้มีคู่กันอยู่แล้ว');
    });

    it('removes a rule', async () => {
      component.rules.set([rule('r1', 'must-pair')]);
      const done = component.deleteRule(component.rules()[0]);
      const req = httpMock.expectOne(`${B}/groups/group1/rules/r1`);
      expect(req.request.method).toBe('DELETE');
      req.flush({ deleted: true });
      await done;
      expect(component.rules()).toEqual([]);
    });
  });

  describe('LINE accounts', () => {
    const el = () => fixture.nativeElement as HTMLElement;
    const ACCOUNTS_URL = `${B}/groups/group1/line/accounts`;
    const chip = (id: string) => el().querySelector<HTMLElement>(`[data-line-chip="${id}"]`);
    const linkBtn = (id: string) => el().querySelector<HTMLButtonElement>(`[data-link-line="${id}"]`);
    const unlinkBtn = (id: string) => el().querySelector<HTMLButtonElement>(`[data-unlink-line="${id}"]`);
    const dialog = () => el().querySelector('dialog.line-account-picker') as HTMLDialogElement;
    const settle = async () => {
      await fixture.whenStable();
      fixture.detectChanges();
    };
    const showLinked = (lineAccount: ManagedLineAccount = LINE) => {
      component.players.set([{ ...PLAYERS[0], lineAccount }, PLAYERS[1]]);
      fixture.detectChanges();
    };
    async function openPicker(playerId: string, accounts = [account('a1', 'Tam LINE'), account('a2', 'Mod LINE'), account('a3', 'Other', { id: 'px', name: 'คนอื่น', linkedBy: 'host' })]) {
      linkBtn(playerId)!.click();
      httpMock.expectOne(ACCOUNTS_URL).flush(accounts);
      await settle();
    }

    it('a linked player\'s row shows the LINE avatar and name and an unlink button', () => {
      showLinked();
      expect(chip('p1')!.textContent).toContain('Tam LINE');
      expect(chip('p1')!.querySelector('img')!.getAttribute('referrerpolicy')).toBe('no-referrer');
      expect(unlinkBtn('p1')!.textContent!.trim()).toBe('ยกเลิกการผูก');
      expect(linkBtn('p1')).toBeNull();
      // The unlinked neighbour offers the link instead.
      expect(chip('p2')).toBeNull();
      expect(linkBtn('p2')!.textContent!.trim()).toBe('ผูก LINE');
      expect(unlinkBtn('p2')).toBeNull();
    });

    it('self-claimed links are labelled as claimed by the player', () => {
      showLinked({ ...LINE, linkedBy: 'self' });
      expect(chip('p1')!.textContent).toContain('ผู้เล่นผูกเอง');
      showLinked({ ...LINE, linkedBy: 'host' });
      expect(chip('p1')!.textContent).not.toContain('ผู้เล่นผูกเอง');
    });

    it('unlink calls the API and the row returns to the link button', async () => {
      showLinked();
      unlinkBtn('p1')!.click();
      const del = httpMock.expectOne(`${ACCOUNTS_URL}/a1/player`);
      expect(del.request.method).toBe('DELETE');
      del.flush({ ok: true });
      await settle();
      expect(chip('p1')).toBeNull();
      expect(linkBtn('p1')).not.toBeNull();
      expect(component.players().find((p) => p.id === 'p1')?.lineAccount).toBeNull();
    });

    it('a failed unlink leaves the row as it was and says so', async () => {
      showLinked();
      unlinkBtn('p1')!.click();
      httpMock.expectOne(`${ACCOUNTS_URL}/a1/player`).flush('x', { status: 500, statusText: 'Server Error' });
      await settle();
      expect(chip('p1')).not.toBeNull();
      expect(el().querySelector('[data-line-error]')).not.toBeNull();
    });

    it('an unlinked player\'s row shows a link button that opens the picker with only unlinked accounts', async () => {
      await openPicker('p2');
      expect(dialog().hasAttribute('open')).toBe(true);
      expect([...dialog().querySelectorAll('[data-account]')].map((r) => r.getAttribute('data-account'))).toEqual(['a1', 'a2']);
    });

    it('lists the accounts once and again only after a link or unlink changed them', async () => {
      await openPicker('p2');
      (dialog().querySelector('[data-close]') as HTMLButtonElement).click();
      fixture.detectChanges();
      linkBtn('p2')!.click();
      await settle();
      httpMock.expectNone(ACCOUNTS_URL);
      expect(dialog().hasAttribute('open')).toBe(true);
    });

    it('picking an account calls link and the row shows that account', async () => {
      await openPicker('p2');
      (dialog().querySelector('[data-account="a2"]') as HTMLButtonElement).click();
      const put = httpMock.expectOne(`${ACCOUNTS_URL}/a2/player`);
      expect(put.request.method).toBe('PUT');
      expect(put.request.body).toEqual({ playerId: 'p2' });
      put.flush({ ok: true });
      await settle();
      expect(chip('p2')!.textContent).toContain('Mod LINE');
      expect(unlinkBtn('p2')).not.toBeNull();
      expect(linkBtn('p2')).toBeNull();
      expect(component.players().find((p) => p.id === 'p2')?.lineAccount).toEqual({
        id: 'a2', displayName: 'Mod LINE', pictureUrl: null, linkedBy: 'host',
      });
      // The cached list is stale now: the next open reads it again.
      linkBtn('p1')!.click();
      httpMock.expectOne(ACCOUNTS_URL).flush([account('a1', 'Tam LINE')]);
      await settle();
    });

    it('a 409 shows the already-linked message, leaves the row unlinked, and re-reads the players and the accounts', async () => {
      await openPicker('p2');
      (dialog().querySelector('[data-account="a1"]') as HTMLButtonElement).click();
      httpMock
        .expectOne(`${ACCOUNTS_URL}/a1/player`)
        .flush({ code: 'ACCOUNT_ALREADY_LINKED' }, { status: 409, statusText: 'Conflict' });
      await settle();
      // The page reloads its players so a row linked elsewhere shows it.
      httpMock.expectOne(`${B}/groups/group1/players/manage`).flush([{ ...PLAYERS[0], lineAccount: LINE }, PLAYERS[1]]);
      await settle();
      await settle();
      expect(el().querySelector('[data-line-error]')!.textContent).toContain('บัญชีนี้ผูกกับผู้เล่นคนอื่นแล้ว');
      expect(chip('p1')!.textContent).toContain('Tam LINE');
      expect(chip('p2')).toBeNull();
      expect(linkBtn('p2')).not.toBeNull();
      expect(component.players().find((p) => p.id === 'p2')?.lineAccount).toBeNull();
      // The cached accounts were dropped: the next picker open reads them again.
      linkBtn('p2')!.click();
      httpMock.expectOne(ACCOUNTS_URL).flush([account('a2', 'Mod LINE')]);
      await settle();
    });

    it('a failed link that is not a 409 does not reload the players', async () => {
      await openPicker('p2');
      (dialog().querySelector('[data-account="a1"]') as HTMLButtonElement).click();
      httpMock.expectOne(`${ACCOUNTS_URL}/a1/player`).flush('x', { status: 500, statusText: 'Server Error' });
      await settle();
      httpMock.expectNone(`${B}/groups/group1/players/manage`);
      expect(el().querySelector('[data-line-error]')).not.toBeNull();
    });

    it('the link and unlink buttons name their player for assistive tech', () => {
      showLinked();
      expect(unlinkBtn('p1')!.getAttribute('aria-label')).toBe('ยกเลิกการผูก LINE ของ ตั้ม');
      expect(linkBtn('p2')!.getAttribute('aria-label')).toBe('ผูก LINE ให้ มด');
      expect(unlinkBtn('p1')!.getAttribute('aria-label')).toContain(PLAYERS[0].name);
      expect(linkBtn('p2')!.getAttribute('aria-label')).toContain(PLAYERS[1].name);
    });

    it('cannot read the accounts: says so and opens no picker', async () => {
      linkBtn('p2')!.click();
      httpMock.expectOne(ACCOUNTS_URL).flush('x', { status: 500, statusText: 'Server Error' });
      await settle();
      expect(dialog().hasAttribute('open')).toBe(false);
      expect(el().querySelector('[data-line-error]')).not.toBeNull();
    });

    it('offers no link or unlink while a row is being edited', () => {
      showLinked();
      component.startEdit(PLAYERS[1]);
      fixture.detectChanges();
      expect(linkBtn('p2')).toBeNull();
      expect(unlinkBtn('p1')).toBeNull();
      expect(chip('p1')).not.toBeNull();
    });
  });

  describe('group ladders (host feedback F)', () => {
    const custom = {
      mode: 'custom' as const,
      revision: 4,
      levels: [{ id: 'x', name: 'มือใหม่', startingElo: 1000 }, { id: 'y', name: 'กลาง', startingElo: 1200 }, { id: 'z', name: 'เก่ง', startingElo: 1400 }],
      assignedCounts: { x: 0, y: 0, z: 0 },
    };
    const trigger = () => (fixture.nativeElement as HTMLElement).querySelector('app-level-picker .level-trigger') as HTMLButtonElement;

    it('each row offers this group\'s own level names, never the built-in ones', () => {
      component.ladder.set(custom);
      fixture.detectChanges();
      trigger().click();
      fixture.detectChanges();
      const chips = [...(fixture.nativeElement as HTMLElement).querySelectorAll('app-level-picker .chip')].map((b) => b.textContent!.trim());
      expect(chips.slice(0, 4)).toEqual(['-', 'มือใหม่', 'กลาง', 'เก่ง']);
      expect(chips).not.toContain('BG');
    });

    it('sorting by level follows the group\'s order, highest first, untagged last', () => {
      component.ladder.set(custom);
      component.players.set([
        { ...PLAYERS[0], id: 'a', level: 'กลาง' },
        { ...PLAYERS[0], id: 'b', level: 'เก่ง' },
        { ...PLAYERS[0], id: 'c', level: null },
        { ...PLAYERS[0], id: 'd', level: 'มือใหม่' },
      ]);
      component.setSortKey('level');
      expect(component.sortedPlayers().map((p) => p.id)).toEqual(['b', 'a', 'd', 'c']);
    });

    it('a stale revision is shown to the host, the chip rolls back, and the ladder is read again', async () => {
      component.ladder.set(custom);
      const save = component.setLevel(PLAYERS[0], 'กลาง');
      httpMock.expectOne(`${B}/groups/group1/players/p1/level`).flush({ code: 'LEVEL_LADDER_STALE' }, { status: 409, statusText: 'Conflict' });
      await Promise.resolve();
      await Promise.resolve();
      const reread = httpMock.expectOne(`${B}/groups/group1/levels`);
      reread.flush({ ...custom, revision: 5 });
      await save;
      expect(component.levelSaveError()).toContain('มีการแก้ระดับ');
      expect(component.players().find((p) => p.id === 'p1')?.level).toBeNull();
      expect(component.ladder()?.revision).toBe(5);
    });

    it('when the ladder cannot be read the level choices are disabled, not guessed', () => {
      component.ladder.set(null);
      fixture.detectChanges();
      expect(trigger().disabled).toBe(true);
    });
  });

  describe('bulk level tagging', () => {
    const custom = {
      mode: 'custom' as const, revision: 3,
      levels: [{ id: 'x', name: 'มือใหม่', startingElo: 1000 }, { id: 'y', name: 'เก่ง', startingElo: 1400 }],
      assignedCounts: { x: 0, y: 0 },
    };
    const el = () => fixture.nativeElement as HTMLElement;
    const apply = () => [...el().querySelectorAll<HTMLButtonElement>('[data-bulk-apply]')];

    it('shows a toggle once the ladder is read, and the level chips only while bulk is on', () => {
      component.ladder.set(custom);
      fixture.detectChanges();
      expect(el().querySelector('[data-bulk-toggle]')).toBeTruthy();
      expect(el().querySelector('[data-bulk-level]')).toBeNull();
      (el().querySelector('[data-bulk-toggle]') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect([...el().querySelectorAll('[data-bulk-level]')].map((b) => b.textContent!.trim())).toEqual(['ล้างระดับ', 'มือใหม่', 'เก่ง']);
    });

    it('names do nothing until a level is picked; then each tap sends one write with the revision and no list reload', async () => {
      component.ladder.set(custom);
      await component.toggleBulk();
      fixture.detectChanges();
      expect(apply().every((b) => b.disabled)).toBe(true);
      component.pickBulkLevel('เก่ง');
      fixture.detectChanges();
      apply()[0].click();
      const put = httpMock.expectOne(`${B}/groups/group1/players/${PLAYERS[0].id}/level`);
      expect(put.request.body).toEqual({ level: 'เก่ง', expectedLadderRevision: 3 });
      put.flush({ id: PLAYERS[0].id, level: 'เก่ง' });
      await Promise.resolve();
      httpMock.expectNone(`${B}/groups/group1/players/manage`);
      expect(component.players().find((p) => p.id === PLAYERS[0].id)?.level).toBe('เก่ง');
    });

    it('tapping a player who already has that level sends nothing', async () => {
      component.ladder.set(custom);
      await component.toggleBulk();
      component.pickBulkLevel('P' as never);
      await component.bulkApply(PLAYERS[1]); // PLAYERS[1] is already 'P'
      httpMock.expectNone(`${B}/groups/group1/players/${PLAYERS[1].id}/level`);
    });

    it('"clear" removes a level, and finishing refreshes the ratings once', async () => {
      component.ladder.set(custom);
      await component.toggleBulk();
      component.pickBulkLevel(null);
      const save = component.bulkApply(PLAYERS[1]);
      const put = httpMock.expectOne(`${B}/groups/group1/players/${PLAYERS[1].id}/level`);
      expect(put.request.body).toEqual({ level: null, expectedLadderRevision: 3 });
      put.flush({ id: PLAYERS[1].id, level: null });
      await save;
      const done = component.toggleBulk();
      httpMock.expectOne(`${B}/groups/group1/players/manage`).flush(PLAYERS);
      await done;
      expect(component.bulkOn()).toBe(false);
      expect(component.bulkLevel()).toBeUndefined();
    });

    it('without a readable ladder there is no bulk control at all', () => {
      component.ladder.set(null);
      fixture.detectChanges();
      expect(el().querySelector('[data-bulk]')).toBeNull();
    });
  });

  it('its back link names the group and returns to the group home with settings open on this row', () => {
    const back = (fixture.nativeElement as HTMLElement).querySelector<HTMLAnchorElement>('a.back')!;
    expect(back.textContent).toContain('ก๊วนอังคาร');
    expect(back.textContent).toContain('←');
    expect(back.getAttribute('href')).toBe('/g/group1?settings=players');
    const style = getComputedStyle(back);
    expect(style.display).toBe('inline-flex');
    expect(style.minHeight).toBe('var(--tap)');
    expect(style.textDecoration).toBe('none');
  });

  it('the back link says ← กลับ until the group name arrives, and when it cannot be read', async () => {
    const again = TestBed.createComponent(PlayerRoster);
    httpMock.expectOne(`${B}/groups/group1/players/manage`).flush(PLAYERS);
    httpMock.expectOne(`${B}/groups/group1/rules`).flush([]);
    httpMock.expectOne(`${B}/groups/group1/levels`).flush(standardLadderFixture());
    await again.whenStable();
    again.detectChanges();
    const back = () => (again.nativeElement as HTMLElement).querySelector<HTMLAnchorElement>('a.back')!;
    expect(back().textContent!.trim()).toBe('← กลับ');
    expect(back().getAttribute('href')).toBe('/g/group1?settings=players');

    httpMock.expectOne(`${B}/groups/group1`).flush('x', { status: 500, statusText: 'Server Error' });
    await again.whenStable();
    again.detectChanges();
    await again.whenStable();
    expect(back().textContent!.trim()).toBe('← กลับ');
    expect(back().getAttribute('href')).toBe('/g/group1?settings=players');
    again.destroy();
  });

  it('while editing, the stand-in for the back link keeps its layout and the group name', () => {
    component.startEdit(PLAYERS[0]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('a.back')).toBeNull();
    const stand = el.querySelector<HTMLElement>('span.back')!;
    expect(stand.textContent).toContain('ก๊วนอังคาร');
    expect(getComputedStyle(stand).display).toBe('inline-flex');
    expect(getComputedStyle(stand).minHeight).toBe('var(--tap)');
  });
});

describe('PlayerRoster on a free plan', () => {
  let httpMock: HttpTestingController;
  let fixture: ComponentFixture<PlayerRoster>;
  let plan: ReturnType<typeof stubPlanService>;
  const el = () => fixture.nativeElement as HTMLElement;
  const FREE_PLAYERS = PLAYERS.map((p) => ({ ...p, rating: null, singlesRating: null, winRate: null }));
  const RULE = { id: 'r1', playerAId: 'p1', playerBId: 'p2', kind: 'must-pair' };

  async function open(answer: 'free' | 'host' | null, players: unknown[] = FREE_PLAYERS, ladder = standardLadderFixture()) {
    plan = stubPlanService();
    await TestBed.configureTestingModule({
      imports: [PlayerRoster],
      providers: [
        plan.provider,
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ groupCode: 'group1' }) } } },
      ],
    }).compileComponents();
    httpMock = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(PlayerRoster);
    httpMock.expectOne(`${B}/groups/group1/players/manage`).flush(players);
    httpMock.expectOne(`${B}/groups/group1/rules`).flush([RULE]);
    httpMock.expectOne(`${B}/groups/group1/levels`).flush(ladder);
    httpMock.expectOne(`${B}/groups/group1`).flush(GROUP);
    if (answer) plan.answer(answer);
    await fixture.whenStable();
    fixture.detectChanges();
  }
  afterEach(() => httpMock.verify());

  it('marks a regular with a named checkbox, and puts it back when the save fails', async () => {
    await open('free');
    expect(el().querySelector('.roster-table thead')!.textContent).toContain('ขาประจำ');
    const box = () => el().querySelector<HTMLInputElement>('[data-regular]')!;
    const id = box().dataset['regular']!;
    const url = `${B}/groups/group1/players/${id}/regular`;
    expect(box().checked).toBe(false);
    expect(box().getAttribute('aria-label')).toContain('ขาประจำ');
    expect(box().getAttribute('aria-label')!.length).toBeGreaterThan('ขาประจำ '.length);

    box().click();
    const req = httpMock.expectOne(url);
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ regular: true });
    req.flush({ id, regular: true });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(box().checked).toBe(true);

    box().click();
    httpMock.expectOne(url).flush('x', { status: 500, statusText: 'x' });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(box().checked).toBe(true);
    expect(el().textContent).toContain('บันทึกขาประจำไม่สำเร็จ');
  });

  const sortHeads = () => [...el().querySelectorAll('.sort-head')].map((b) => b.textContent!.trim());

  it('hides the rating, singles-rating and win-rate columns and keeps rank, name, level and the edit action', async () => {
    await open('free');
    expect(plan.calls).toEqual(['group1']);
    expect(sortHeads()).toEqual(['ระดับ']);
    const text = el().querySelector('.roster-table thead')!.textContent!;
    expect(text).not.toContain('เรตติ้ง');
    expect(text).not.toContain('อัตราชนะ');
    expect(el().querySelectorAll('tbody tr:first-child td')).toHaveLength(5);
    expect(el().querySelector('app-level-picker')).toBeTruthy();
    expect([...el().querySelectorAll('button')].some((b) => b.textContent!.trim() === 'แก้ไข')).toBe(true);
  });

  it('free on the standard ladder: no link into the locked levels page', async () => {
    await open('free');
    expect(el().querySelector('[data-levels-link]')).toBeNull();
  });

  it('free with a custom ladder: the levels link stays, so it can still be looked at', async () => {
    await open('free', FREE_PLAYERS, standardLadderFixture({ mode: 'custom' }));
    expect(el().querySelector('[data-levels-link]')).not.toBeNull();
  });

  it('host: the levels link shows', async () => {
    await open('host');
    expect(el().querySelector('[data-levels-link]')).not.toBeNull();
  });

  it('hides the per-player share link', async () => {
    await open('free');
    expect(el().querySelector('[data-share-player]')).toBeNull();
  });

  it('disables add-rule with a plan hint beside it, and the rule kind select, while delete stays', async () => {
    await open('free');
    expect(el().querySelector<HTMLButtonElement>('[data-add-rule]')!.disabled).toBe(true);
    expect(el().querySelector('.pair-rules app-plan-lock')).toBeTruthy();
    expect(el().querySelector<HTMLSelectElement>('.rule-row select')!.disabled).toBe(true);
    const del = [...el().querySelectorAll<HTMLButtonElement>('.rule-row button')].find((b) => b.textContent!.trim() === 'ลบ')!;
    expect(del.disabled).toBe(false);
  });

  it('an edit row spans only the five visible columns', async () => {
    await open('free');
    const page = fixture.componentInstance;
    page.startEdit(page.players()[0]);
    fixture.detectChanges();
    expect(el().querySelector('td[colspan]')?.getAttribute('colspan')).toBe('5');
  });

  it('sorts by level, not by a hidden all-empty rating, on free', async () => {
    await open('free', [
      { ...FREE_PLAYERS[0], level: null },
      { ...FREE_PLAYERS[1], level: 'P' },
    ]);
    const names = [...el().querySelectorAll('tbody tr')].map((r) => r.querySelectorAll('td')[1].textContent!.trim());
    expect(names).toEqual(['มด', 'ตั้ม']);
  });

  it('host: every column, the share link and add-rule are available, and no hint shows', async () => {
    await open('host', PLAYERS);
    expect(sortHeads()).toEqual(['ระดับ', 'เรตติ้งคู่', 'เรตติ้งเดี่ยว', 'อัตราชนะ']);
    expect(el().querySelector('[data-share-player]')).toBeTruthy();
    expect(el().querySelector<HTMLButtonElement>('[data-add-rule]')!.disabled).toBe(false);
    expect(el().querySelector('app-plan-lock')).toBeNull();
  });

  it('an unknown plan (never answered) locks nothing', async () => {
    await open(null, PLAYERS);
    expect(sortHeads()).toHaveLength(4);
    expect(el().querySelector<HTMLButtonElement>('[data-add-rule]')!.disabled).toBe(false);
    expect(el().querySelector('app-plan-lock')).toBeNull();
  });
});
