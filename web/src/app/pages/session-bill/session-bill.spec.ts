import { TestBed, ComponentFixture } from '@angular/core/testing';
import { of } from 'rxjs';
import { SlipHostService } from '../../core/slip-host.service';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { SessionBill } from './session-bill';
import { environment } from '../../../environments/environment';
import type { BillResponse } from '../../core/bill.model';
import type { PaymentCardPanel } from '../../core/payment-card.model';

const B = environment.apiBaseUrl;

beforeAll(() => {
  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function () {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
  }
});

function response(): BillResponse {
  return {
    session: { code: 'sess1', date: null, venue: null, endedAt: null, shuttleCount: 0, shuttlePriceSatang: 0, shuttleToolsEnabled: false },
    config: {
      model: 'fair', courtFeeSatang: 20000, courtSplit: 'equal', shuttleSplit: 'byGames', perGameRateSatang: 0,
      entryFeeSatang: 0, capSatang: null, buffetPriceSatang: 0, buffetShuttlesIncluded: true, startingFeeSatang: 0, shuttleCharge: 'shared', perPlayerShuttleSatang: null, hostFeeSatang: 0,
      walkInFeeSatang: 2000, roundingBaht: 1, addedIds: [], removedIds: [], absentIds: [], overrides: [],
    },
    configSource: 'saved',
    players: [
      { playerId: 'a', name: 'Amp', games: 1, walkIn: false },
      { playerId: 'd', name: 'Dee', games: 1, walkIn: true },
      { playerId: 'z', name: 'Zed', games: 0, walkIn: false },
    ],
    settled: [],
    result: {
      rows: [
        { playerId: 'a', games: 1, status: 'billed', added: false, absent: false, walkIn: false, courtSatang: 10000, shuttleSatang: 0,
          baseSatang: 10000, hostFeeSatang: 0, walkInFeeSatang: 0, walkInDiscountSatang: 1000, overridden: false, amountSatang: 9000 },
        { playerId: 'd', games: 1, status: 'billed', added: false, absent: false, walkIn: true, courtSatang: 10000, shuttleSatang: 0,
          baseSatang: 10000, hostFeeSatang: 0, walkInFeeSatang: 2000, walkInDiscountSatang: 1000, overridden: false, amountSatang: 11000 },
      ],
      totals: { settledTotalSatang: 0, stillDueSatang: 0, excessCreditSatang: 0, uncoveredCostSatang: 0, unreturnedSurchargeSatang: 0, collectedSatang: 20000, costSatang: 20000, marginSatang: 0, billedCount: 2, walkInCount: 1 },
      warnings: [],
    },
    accounting: { recordedFinishedShuttles: 0, unknownFinishedMatches: 0, finishedMatches: 0, physicalCount: 0, effectiveCount: 0, source: 'ordinary', allocation: 'legacy-basic' },
    readyToCopy: true,
  };
}

function paymentPanel(over: Partial<PaymentCardPanel> = {}): PaymentCardPanel {
  return {
    target: 'group', ended: true, ready: true, contentHash: 'hash-1', warnings: [], notices: [],
    groupName: 'ตีชิล', date: '29 ต.ค. 2569', venue: null,
    rows: [{ playerId: 'a', name: 'Amp', amountSatang: 9000, absent: false }],
    settledCount: 0, totalSatang: 9000, groupAccount: null, account: null,
    confirmed: false, stale: false, lastSentAt: null, lastDmAt: null, shareUrl: null, groupCode: 'g1', collector: null, ...over,
  };
}

describe('SessionBill', () => {
  let fixture: ComponentFixture<SessionBill>;
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SessionBill],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        // A confirmed card embeds the slip review, which reads its own routes (covered in slip-review.spec.ts).
        { provide: SlipHostService, useValue: { panel: () => of({ paid: [], waiting: [], duplicates: [], links: [] }) } },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ sessionCode: 'sess1' }) } } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(SessionBill);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => {
    // The page also reads the group's plan (session -> group -> plan) as a fire-and-forget
    // side effect; most tests are not about it, so whatever is still open is drained here.
    for (const req of http.match((r) => r.url === `${B}/sessions/sess1`)) {
      req.flush({}, { status: 500, statusText: 'Server Error' });
    }
    for (const req of http.match((r) => r.url === `${B}/groups/group1/plan`)) {
      req.flush({ plan: 'club', renewsAt: null });
    }
    // Availability is re-read whenever the bill changes; the modal panel has its own spec.
    for (const req of http.match((r) => r.url === `${B}/sessions/sess1/payment-card`)) {
      req.flush({}, { status: 500, statusText: 'Server Error' });
    }
    for (const req of http.match(r => r.url === `${B}/sessions/sess1/bill`)) {
      req.flush({}, { status: 500, statusText: 'Server Error' });
    }
    http.verify();
  });

  async function load(body = response()) {
    fixture.detectChanges();
    http.expectOne(`${B}/sessions/sess1/bill`).flush(body);
    await new Promise((r) => setTimeout(r, 0));
    fixture.detectChanges();
  }

  it.each(['config', 'shuttle', 'walkIn'])('explains a closed collection when saving %s', async kind => {
    await load();
    const el = fixture.nativeElement as HTMLElement;
    let url: string;
    if (kind === 'config') {
      el.querySelector<HTMLButtonElement>('[data-model="buffet"]')!.click();
      url = `${B}/sessions/sess1/bill-config`;
    } else if (kind === 'shuttle') {
      const input = el.querySelector<HTMLInputElement>('[data-shuttle-price]')!;
      input.value = '85'; input.dispatchEvent(new Event('change'));
      url = `${B}/sessions/sess1/shuttle-details`;
    } else {
      el.querySelector<HTMLButtonElement>('[data-walk-in="a"]')!.click();
      url = `${B}/sessions/sess1/roster/a/walk-in`;
    }
    http.expectOne(url).flush({ code: 'COLLECTION_CLOSED' }, { status: 409, statusText: 'Conflict' });
    await new Promise(r => setTimeout(r, 0)); fixture.detectChanges();
    expect(el.querySelector('.error')?.textContent).toContain('ปิดการเก็บเงินแล้ว แก้ไขบิลไม่ได้');
  });

  it.each([
    {confirmed: false, lastSentAt: null, lastDmAt: null, visible: false},
    {confirmed: true, lastSentAt: null, lastDmAt: '2026-10-30', visible: false},
    {confirmed: true, lastSentAt: '2026-10-30', lastDmAt: null, visible: true},
  ])('gates direct payment status on confirmed group delivery: %j', async state => {
    await load(); http.expectOne(`${B}/sessions/sess1/payment-card`).flush(paymentPanel(state));
    await new Promise(r => setTimeout(r, 0)); fixture.detectChanges();
    const button = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[data-open-payment-status]');
    expect(!!button).toBe(state.visible);
    if (button) {
      button.click(); fixture.detectChanges();
      http.expectOne(`${B}/sessions/sess1/payment-card`).flush(paymentPanel({...state, confirmed: true}));
      await new Promise(r => setTimeout(r, 0)); fixture.detectChanges();
      await new Promise(r => setTimeout(r, 0)); fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('app-payment-status-sheet [data-slip-review]')).not.toBeNull();
      expect(fixture.nativeElement.querySelector('app-payment-status-sheet app-payment-panel')).toBeNull();
    }
  });

  it('opens the shared payment modal from above bill settings, with fresh amounts after a save', async () => {
    await load();
    http.expectOne(`${B}/sessions/sess1/payment-card`).flush(paymentPanel());
    await new Promise((r) => setTimeout(r, 0));
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const opener = el.querySelector<HTMLButtonElement>('[data-open-payment]')!;
    expect(opener?.textContent).toContain('เปิดใบเก็บเงิน');
    expect(opener.compareDocumentPosition(el.querySelector('.scope-toggle')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(el.querySelector('app-payment-panel')).toBeNull();
    opener.click();
    fixture.detectChanges();
    http.expectOne(`${B}/sessions/sess1/payment-card`).flush(paymentPanel());
    await new Promise((r) => setTimeout(r, 0));
    fixture.detectChanges();
    expect(el.querySelector('app-payment-sheet dialog[open] [data-payment-panel]')).toBeTruthy();
    el.querySelector<HTMLButtonElement>('.close-top')!.click();
    fixture.detectChanges();
    expect(el.querySelector('dialog[open]')).toBeNull();
    expect(el.querySelector('app-payment-panel')).toBeNull();
    http.expectOne(`${B}/sessions/sess1/payment-card`).flush(paymentPanel());
    await new Promise(r => setTimeout(r, 0)); fixture.detectChanges();

    (fixture.nativeElement.querySelector('[data-model="buffet"]') as HTMLButtonElement).click();
    http.expectOne(`${B}/sessions/sess1/bill-config`).flush(response());
    await new Promise((r) => setTimeout(r, 0));
    fixture.detectChanges();
    http.expectOne(`${B}/sessions/sess1/payment-card`).flush(paymentPanel({ totalSatang: 12000 }));
    await new Promise((r) => setTimeout(r, 0));
    fixture.detectChanges();
    opener.click();
    fixture.detectChanges();
    http.expectOne(`${B}/sessions/sess1/payment-card`).flush(paymentPanel({ totalSatang: 12000 }));
    await new Promise((r) => setTimeout(r, 0));
    fixture.detectChanges();
    expect(el.querySelector('[data-total]')!.textContent).toContain('฿120');
  });

  it('sends changed court-hours and shows the total the server answers with', async () => {
    const body = response();
    body.config = { ...body.config, courtRateSatang: 24000, courtMinutes: 240, courtFeeSatang: 96000 };
    await load(body);
    const el = fixture.nativeElement as HTMLElement;
    const hours = el.querySelector<HTMLInputElement>('[data-court-hours]')!;
    hours.value = '6';
    hours.dispatchEvent(new Event('change'));
    const req = http.expectOne(`${B}/sessions/sess1/bill-config`);
    expect(req.request.body.courtMinutes).toBe(360);
    expect(req.request.body.courtRateSatang).toBe(24000);
    req.flush({ ...body, config: { ...body.config, courtMinutes: 360, courtFeeSatang: 144000 } });
    await new Promise((r) => setTimeout(r, 0));
    fixture.detectChanges();
    expect(el.querySelector<HTMLInputElement>('[data-court-fee]')!.value).toBe('1440');
  });

  it('shows no payment panel when the group has no LINE target', async () => {
    await load();
    http.expectOne(`${B}/sessions/sess1/payment-card`).flush(paymentPanel({ target: null }));
    await new Promise((r) => setTimeout(r, 0));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[data-payment-panel]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-open-payment]')).toBeNull();
  });

  it('keeps the payment modal reachable when availability fails so its retry can recover', async () => {
    await load();
    http.expectOne(`${B}/sessions/sess1/payment-card`).flush({}, { status: 500, statusText: 'Server Error' });
    await new Promise((r) => setTimeout(r, 0));
    fixture.detectChanges();
    const opener = fixture.nativeElement.querySelector('[data-open-payment]') as HTMLButtonElement;
    expect(opener).not.toBeNull();
    opener.click();
    fixture.detectChanges();
    http.expectOne(`${B}/sessions/sess1/payment-card`).flush({}, { status: 500, statusText: 'Server Error' });
    await new Promise((r) => setTimeout(r, 0));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('dialog[open] [data-load-failed] button')).not.toBeNull();
  });

  it('closes a blocked payment sheet and focuses existing bill settings', async () => {
    await load();
    const missing = paymentPanel({ ready: false, warnings: ['MISSING_COURT_FEE'] });
    http.expectOne(`${B}/sessions/sess1/payment-card`).flush(missing);
    await new Promise(r => setTimeout(r, 0));
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('[data-open-payment]') as HTMLButtonElement).click();
    fixture.detectChanges();
    http.expectOne(`${B}/sessions/sess1/payment-card`).flush(missing);
    await new Promise(r => setTimeout(r, 0));
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('dialog[open] button[data-settings-link]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('dialog[open]')).toBeNull();
    const first = fixture.nativeElement.querySelector('[data-bill-settings] input');
    expect(document.activeElement).toBe(first);
    http.expectNone(`${B}/sessions/sess1/bill-method`);
  });

  it('goes back to the live session while the night is on', async () => {
    await load();
    expect(fixture.nativeElement.querySelector('[data-back-live]')).toBeTruthy();
  });

  it('goes back to the summary once the session has ended', async () => {
    const ended = response();
    ended.session.endedAt = '2026-10-05T14:00:00.000Z';
    await load(ended);
    expect(fixture.nativeElement.querySelector('[data-back-live]')).toBeNull();
    expect((fixture.nativeElement.querySelector('a.back') as HTMLAnchorElement).getAttribute('href')).toContain('summary');
  });

  it('renders billed rows with amounts and the walk-in mark', async () => {
    await load();
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Amp');
    expect(text).toContain('90');
    expect(text).toContain('110');
    const chip = fixture.nativeElement.querySelector('[data-walk-in="d"]') as HTMLButtonElement;
    expect(chip.getAttribute('aria-pressed')).toBe('true');
  });

  it('switching model posts the full config with the new model', async () => {
    await load();
    (fixture.nativeElement.querySelector('[data-model="buffet"]') as HTMLButtonElement).click();
    const req = http.expectOne(`${B}/sessions/sess1/bill-config`);
    expect(req.request.method).toBe('POST');
    expect(req.request.body.model).toBe('buffet');
    expect(req.request.body.walkInFeeSatang).toBe(2000);
    req.flush(response());
  });

  it('toggling walk-in posts to the roster route then reloads the bill', async () => {
    await load();
    (fixture.nativeElement.querySelector('[data-walk-in="a"]') as HTMLButtonElement).click();
    const req = http.expectOne(`${B}/sessions/sess1/roster/a/walk-in`);
    expect(req.request.body).toEqual({ walkIn: true });
    req.flush({ playerId: 'a', walkIn: true });
    await new Promise((r) => setTimeout(r, 0));
    http.expectOne(`${B}/sessions/sess1/bill`).flush(response());
  });

  it('adding a roster player with no games posts addedIds', async () => {
    await load();
    (fixture.nativeElement.querySelector('[data-add="z"]') as HTMLButtonElement).click();
    const req = http.expectOne(`${B}/sessions/sess1/bill-config`);
    expect(req.request.body.addedIds).toEqual(['z']);
    req.flush(response());
  });

  it('an overridden row shows its walk-in chip off and disabled even if the roster marks it', async () => {
    const body = response();
    // d is a walk-in on the roster, but its amount is overridden: the engine
    // reports row.walkIn false and charges no fee.
    body.config.overrides = [{ playerId: 'd', amountSatang: 5000 }];
    body.result.rows[1] = { ...body.result.rows[1], walkIn: false, walkInFeeSatang: 0, walkInDiscountSatang: 0,
      overridden: true, amountSatang: 5000 };
    await load(body);
    const chip = fixture.nativeElement.querySelector('[data-walk-in="d"]') as HTMLButtonElement;
    expect(chip.classList.contains('selected')).toBe(false);
    expect(chip.getAttribute('aria-pressed')).toBe('false');
    expect(chip.disabled).toBe(true);
    expect(chip.getAttribute('title')).toBeTruthy();
    const other = fixture.nativeElement.querySelector('[data-walk-in="a"]') as HTMLButtonElement;
    expect(other.disabled).toBe(false);
    expect(other.getAttribute('title')).toBeNull();
  });

  describe('row breakdown', () => {
    const rowsOf = () => Array.from(fixture.nativeElement.querySelectorAll('.bill-rows > li')) as HTMLElement[];
    const lineOf = (li: HTMLElement, kind: string) => li.querySelector(`[data-bd="${kind}"]`) as HTMLElement | null;
    const amountOf = (li: HTMLElement, kind: string) => lineOf(li, kind)?.querySelector('dd')?.textContent?.trim();

    it('explains a walk-in row term by term and ends on the amount shown on the row', async () => {
      await load();
      const dee = rowsOf()[1];
      expect(amountOf(dee, 'court')).toBe('100฿');
      expect(amountOf(dee, 'walkInFee')).toBe('20฿');
      expect(amountOf(dee, 'walkInDiscount')).toBe('-10฿');
      expect(amountOf(dee, 'total')).toBe('110฿');
      expect(dee.querySelector('summary .amount')!.textContent!.trim()).toBe('110฿');
    });

    it('says how the court cost was shared', async () => {
      await load();
      expect(lineOf(rowsOf()[0], 'court')!.textContent).toContain('หารเท่า');
    });

    it('an overridden row shows the computed amount struck through, then the override', async () => {
      const body = response();
      body.config.overrides = [{ playerId: 'a', amountSatang: 5000 }];
      body.result.rows[0] = { ...body.result.rows[0], walkInDiscountSatang: 0, overridden: true, amountSatang: 5000 };
      await load(body);
      const amp = rowsOf()[0];
      expect(lineOf(amp, 'computed')!.querySelector('s')!.textContent!.trim()).toBe('100฿');
      expect(amountOf(amp, 'total')).toBe('50฿');
    });

    it('stays hidden while the bill is not ready, like the amounts', async () => {
      const body = response();
      body.readyToCopy = false;
      await load(body);
      expect(fixture.nativeElement.querySelector('[data-breakdown]')).toBeNull();
    });
  });

  const zedRow = (over: Record<string, unknown> = {}) => ({ playerId: 'z', games: 0, status: 'billed' as const, added: true,
    absent: false, walkIn: false, courtSatang: 0, shuttleSatang: 0, baseSatang: 0, hostFeeSatang: 0, walkInFeeSatang: 0,
    walkInDiscountSatang: 0, overridden: false, amountSatang: 0, ...over });

  it('ไม่มา chip: shown on a fair row with no games, hidden for someone who played; pressing posts absentIds', async () => {
    const body = response();
    body.config.addedIds = ['z'];
    body.result.rows.push(zedRow());
    await load(body);
    expect(fixture.nativeElement.querySelector('[data-absent="a"]')).toBeNull();
    const chip = fixture.nativeElement.querySelector('[data-absent="z"]') as HTMLButtonElement;
    expect(chip.getAttribute('aria-pressed')).toBe('false');
    fixture.componentInstance['toggleAbsent']('z');
    const req = http.expectOne(`${B}/sessions/sess1/bill-config`);
    expect(req.request.body.absentIds).toEqual(['z']);
    req.flush(response());
  });

  it('pressing ไม่มา again undoes it', async () => {
    const body = response();
    body.config.absentIds = ['z'];
    body.result.rows.push(zedRow({ added: false, absent: true, courtSatang: 5000, amountSatang: 5000 }));
    await load(body);
    const chip = fixture.nativeElement.querySelector('[data-absent="z"]') as HTMLButtonElement;
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    fixture.componentInstance['toggleAbsent']('z');
    const req = http.expectOne(`${B}/sessions/sess1/bill-config`);
    expect(req.request.body.absentIds).toEqual([]);
    req.flush(response());
  });

  it('ไม่มา is not offered outside fair', async () => {
    const body = response();
    body.config.model = 'perGame';
    body.config.addedIds = ['z'];
    body.result.rows.push(zedRow());
    await load(body);
    expect(fixture.nativeElement.querySelector('[data-absent="z"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[data-absent-add="z"]')).toBeNull();
  });

  it('a not-yet-added roster player can be marked ไม่มา straight from the add list', async () => {
    await load();
    const chip = fixture.nativeElement.querySelector('[data-absent-add="z"]') as HTMLButtonElement;
    expect(chip).not.toBeNull();
    chip.click();
    const req = http.expectOne(`${B}/sessions/sess1/bill-config`);
    expect(req.request.body.absentIds).toEqual(['z']);
    req.flush(response());
  });

  it('removing an absent player takes them out of absentIds too', async () => {
    const body = response();
    body.config.absentIds = ['z'];
    body.result.rows.push(zedRow({ added: false, absent: true }));
    await load(body);
    fixture.componentInstance['remove']('z');
    const req = http.expectOne(`${B}/sessions/sess1/bill-config`);
    expect(req.request.body.absentIds).toEqual([]);
    expect(req.request.body.removedIds).toEqual(['z']);
    req.flush(response());
  });

  it('removing a player who played puts them in removedIds', async () => {
    await load();
    fixture.componentInstance['remove']('a');
    const req = http.expectOne(`${B}/sessions/sess1/bill-config`);
    expect(req.request.body.removedIds).toEqual(['a']);
    req.flush(response());
  });

  it('removing an added no-show who has no games just un-adds them', async () => {
    const body = response();
    body.config.addedIds = ['z'];
    body.result.rows.push({ playerId: 'z', games: 0, status: 'billed', added: true, absent: false, walkIn: false, courtSatang: 0,
      shuttleSatang: 0, baseSatang: 0, hostFeeSatang: 0, walkInFeeSatang: 0, walkInDiscountSatang: 0, overridden: false,
      amountSatang: 0 });
    await load(body);
    fixture.componentInstance['remove']('z');
    const req = http.expectOne(`${B}/sessions/sess1/bill-config`);
    expect(req.request.body.addedIds).toEqual([]);
    expect(req.request.body.removedIds).toEqual([]);
    req.flush(response());
  });

  it('removing a player added as a no-show who then played also puts them in removedIds', async () => {
    const body = response();
    // a was added before playing and has since played a game: a real row with
    // games > 0, still listed in addedIds. Un-adding alone would bill them anyway.
    body.config.addedIds = ['a'];
    await load(body);
    fixture.componentInstance['remove']('a');
    const req = http.expectOne(`${B}/sessions/sess1/bill-config`);
    expect(req.request.body.addedIds).toEqual([]);
    expect(req.request.body.removedIds).toEqual(['a']);
    req.flush(response());
  });

  it('rejects a malformed money entry without posting', async () => {
    await load();
    const input = fixture.nativeElement.querySelector('[data-rate="hostFee"]') as HTMLInputElement;
    input.value = '12.345';
    input.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    http.expectNone(`${B}/sessions/sess1/bill-config`);
    expect(fixture.nativeElement.querySelector('[role="alert"]')).not.toBeNull();
  });

  describe('shuttle accounting and the copy guard', () => {
    const el = () => fixture.nativeElement as HTMLElement;
    const copyButton = () => el().querySelector('.bill-footer button.primary') as HTMLButtonElement;
    const withAccounting = (over: Partial<BillResponse['accounting']>, extra: Partial<BillResponse> = {}): BillResponse => {
      const base = response();
      return {
        ...base,
        session: { ...base.session, shuttleToolsEnabled: true },
        accounting: { ...base.accounting, source: 'physical', allocation: 'identities', ...over },
        ...extra,
      };
    };
    const incomplete = (): BillResponse => {
      const base = response();
      return { ...base, readyToCopy: false, result: { ...base.result, warnings: ['MISSING_SHUTTLE_COUNT'] }, accounting: { ...base.accounting, source: 'missing', effectiveCount: null, physicalCount: null } };
    };

    it('hides the per-person amounts and the total, and disables copy, while a required input is missing', async () => {
      await load(incomplete());
      expect(el().textContent).toContain('ยังไม่ได้ใส่จำนวนลูก');
      expect(el().querySelectorAll('.amount').length).toBe(0);
      expect(el().querySelector('.total')).toBeNull();
      expect(copyButton().disabled).toBe(true);
      expect(el().textContent).toContain('ยังคัดลอกไม่ได้');
    });

    it('does not touch the clipboard or show fallback text when copy() is called anyway', async () => {
      await load(incomplete());
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
      await (fixture.componentInstance as unknown as { copy(): Promise<void> }).copy();
      fixture.detectChanges();
      expect(writeText).not.toHaveBeenCalled();
      expect(el().querySelector('.clipboard-fallback')).toBeNull();
    });

    it('shows amounts and copies when the bill is ready, including perGame with no shuttle inputs', async () => {
      await load({ ...response(), config: { ...response().config, model: 'perGame' } });
      expect(el().querySelectorAll('.amount').length).toBeGreaterThan(0);
      expect(copyButton().disabled).toBe(false);
    });

    it('explains the billed shuttle count and where it came from', async () => {
      await load(withAccounting({ source: 'games', recordedFinishedShuttles: 3, physicalCount: null, effectiveCount: 3 }));
      expect(el().textContent).toContain('3');
      expect(el().textContent).toContain('นับจากแมตช์ที่บันทึกไว้');
    });

    it('says when a physical count is used, and shows the difference only when every game is recorded', async () => {
      await load(withAccounting({ source: 'physical', recordedFinishedShuttles: 3, unknownFinishedMatches: 0, finishedMatches: 3, physicalCount: 5, effectiveCount: 5 }));
      expect(el().textContent).toContain('นับจริง');
      expect(el().textContent).toContain('+2');
    });

    it('does not show a difference while some game has no recorded shuttles', async () => {
      await load(withAccounting({ source: 'physical', recordedFinishedShuttles: 3, unknownFinishedMatches: 1, finishedMatches: 3, physicalCount: 5, effectiveCount: 5, allocation: 'legacy-unknown' }));
      expect(el().textContent).not.toContain('+2');
    });

    it('announces the equal-per-match fallback instead of mixing guessed and known uses', async () => {
      await load(withAccounting({ source: 'physical', unknownFinishedMatches: 2, finishedMatches: 3, physicalCount: 5, effectiveCount: 5, allocation: 'legacy-unknown' }));
      expect(el().textContent).toContain('หารค่าลูกเท่ากันทุกแมตช์');
    });

    it('explains the no-recorded-uses fallback too', async () => {
      await load(withAccounting({ source: 'physical', finishedMatches: 2, physicalCount: 5, effectiveCount: 5, allocation: 'legacy-no-uses' }));
      expect(el().textContent).toContain('ไม่ได้บันทึกลูกแบด');
    });

    it('shows no shuttle accounting panel on an ordinary session', async () => {
      await load(response());
      expect(el().querySelector('.shuttle-accounting')).toBeNull();
    });
  });

  describe('early checkouts and the fourth model', () => {
    const advanced = (over: Partial<BillResponse> = {}): BillResponse => {
      const b = response();
      b.session.shuttleToolsEnabled = true;
      return { ...b, ...over };
    };
    const settledBill = (): BillResponse => {
      const b = advanced();
      b.settled = [{ id: 'r1', playerId: 'z', name: 'Zed', model: 'perGame', amountSatang: 5000, settledAt: '2026-10-01T10:00:00Z' }];
      b.result.totals = { ...b.result.totals, settledTotalSatang: 5000, stillDueSatang: 20000, collectedSatang: 25000 };
      return b;
    };
    const el = () => fixture.nativeElement as HTMLElement;

    it('an advanced session offers the fourth model; an ordinary one keeps three', async () => {
      await load(advanced());
      expect(el().querySelector('[data-model="perShuttle"]')).toBeTruthy();
      expect(el().querySelectorAll('[data-model]')).toHaveLength(4);
    });

    it('an ordinary bill never offers perShuttle, whatever the group switch is now', async () => {
      await load();
      expect(el().querySelector('[data-model="perShuttle"]')).toBeNull();
      expect(el().querySelectorAll('[data-model]')).toHaveLength(3);
    });

    it('perShuttle shows the starting fee input and the switch, with no detour to the summary page', async () => {
      const b = advanced();
      b.config.model = 'perShuttle';
      await load(b);
      expect(el().querySelector('[data-starting-fee]')).toBeTruthy();
      expect(el().querySelector('[data-charge-mode="shared"]')).toBeTruthy();
      expect(el().querySelector('[data-charge-mode="full"]')).toBeTruthy();
      expect(el().querySelector('[data-per-shuttle-hint] a')).toBeNull();
    });

    it('the per-player charge field appears only under full, with the shuttle price as its placeholder', async () => {
      const b = advanced();
      b.config.model = 'perShuttle';
      b.session.shuttlePriceSatang = 8500;
      await load(b);
      expect(el().querySelector('[data-charge-input]')).toBeNull();

      const full = advanced();
      full.config.model = 'perShuttle';
      full.config.shuttleCharge = 'full';
      full.session.shuttlePriceSatang = 8500;
      fixture = TestBed.createComponent(SessionBill);
      await load(full);
      const input = el().querySelector('[data-charge-input]') as HTMLInputElement;
      expect(input.placeholder).toBe('85');
      expect(input.value).toBe('');
    });

    it('tapping the full switch posts the whole config with shuttleCharge full', async () => {
      const b = advanced();
      b.config.model = 'perShuttle';
      await load(b);
      (el().querySelector('[data-charge-mode="full"]') as HTMLButtonElement).click();
      const req = http.expectOne(`${B}/sessions/sess1/bill-config`);
      expect(req.request.body).toMatchObject({ model: 'perShuttle', shuttleCharge: 'full' });
      req.flush(b);
      await new Promise((r) => setTimeout(r, 0));
    });

    it('typing a charge posts it; clearing it posts null', async () => {
      const b = advanced();
      b.config.model = 'perShuttle';
      b.config.shuttleCharge = 'full';
      await load(b);
      const input = el().querySelector('[data-charge-input]') as HTMLInputElement;
      input.value = '20';
      input.dispatchEvent(new Event('change'));
      const set = http.expectOne(`${B}/sessions/sess1/bill-config`);
      expect(set.request.body).toMatchObject({ perPlayerShuttleSatang: 2000 });
      set.flush(b);
      await new Promise((r) => setTimeout(r, 0));

      input.value = '';
      input.dispatchEvent(new Event('change'));
      const cleared = http.expectOne(`${B}/sessions/sess1/bill-config`);
      expect(cleared.request.body.perPlayerShuttleSatang).toBeNull();
      cleared.flush(b);
      await new Promise((r) => setTimeout(r, 0));
    });

    it('the shuttle price and count fields save through shuttle-details, then re-read the bill', async () => {
      await load();
      const price = el().querySelector('[data-shuttle-price]') as HTMLInputElement;
      price.value = '85';
      price.dispatchEvent(new Event('change'));
      const post = http.expectOne(`${B}/sessions/sess1/shuttle-details`);
      expect(post.request.body).toEqual({ shuttlePriceSatang: 8500 });
      post.flush({});
      await new Promise((r) => setTimeout(r, 0));
      http.expectOne(`${B}/sessions/sess1/bill`).flush(response());
      await new Promise((r) => setTimeout(r, 0));

      const count = el().querySelector('[data-shuttle-count]') as HTMLInputElement;
      count.value = '12';
      count.dispatchEvent(new Event('change'));
      const countPost = http.expectOne(`${B}/sessions/sess1/shuttle-details`);
      expect(countPost.request.body).toEqual({ shuttleCount: 12 });
      countPost.flush({});
      await new Promise((r) => setTimeout(r, 0));
      http.expectOne(`${B}/sessions/sess1/bill`).flush(response());
      await new Promise((r) => setTimeout(r, 0));
    });

    it('locks the basis switch while a perShuttle receipt exists, and says why', async () => {
      const b = settledBill();
      b.config.model = 'perShuttle';
      b.settled = [{ ...b.settled[0], model: 'perShuttle' }];
      await load(b);
      expect((el().querySelector('[data-charge-mode="full"]') as HTMLButtonElement).disabled).toBe(true);
      expect((el().querySelector('[data-charge-mode="shared"]') as HTMLButtonElement).disabled).toBe(true);
      expect(el().querySelector('[data-charge-locked]')).toBeTruthy();
    });

    it('a perGame receipt does not lock the basis switch', async () => {
      const b = settledBill();
      b.config.model = 'perShuttle';
      await load(b);
      expect((el().querySelector('[data-charge-mode="full"]') as HTMLButtonElement).disabled).toBe(false);
      expect(el().querySelector('[data-charge-locked]')).toBeNull();
    });

    it('a locked-switch answer from the server explains itself instead of a generic failure', async () => {
      const b = advanced();
      b.config.model = 'perShuttle';
      await load(b);
      (el().querySelector('[data-charge-mode="full"]') as HTMLButtonElement).click();
      http.expectOne(`${B}/sessions/sess1/bill-config`).flush({ code: 'SHUTTLE_CHARGE_LOCKED' }, { status: 409, statusText: 'Conflict' });
      await new Promise((r) => setTimeout(r, 0));
      fixture.detectChanges();
      expect(el().querySelector('.error')!.textContent).toContain('เช็คเอาต์');
    });

    it('saving a starting fee posts it in the full config', async () => {
      const b = advanced();
      b.config.model = 'perShuttle';
      await load(b);
      const input = el().querySelector('[data-starting-fee]') as HTMLInputElement;
      input.value = '30';
      input.dispatchEvent(new Event('change'));
      const req = http.expectOne(`${B}/sessions/sess1/bill-config`);
      expect(req.request.body).toMatchObject({ model: 'perShuttle', startingFeeSatang: 3000 });
      req.flush(b);
      await new Promise((r) => setTimeout(r, 0));
    });

    it('a settled leaver appears once, read-only, and is not a still-due row, removable row or addable chip', async () => {
      await load(settledBill());
      const rows = el().querySelector('[data-settled-rows]')!;
      expect(rows.textContent).toContain('Zed');
      expect(rows.textContent).toContain('50');
      expect(rows.querySelector('button, input')).toBeNull();
      expect(el().querySelector('[data-add="z"]')).toBeNull();
      expect(el().textContent).toContain('ยังต้องจ่าย');
    });

    it('shows settled and still-due totals next to the whole', async () => {
      await load(settledBill());
      const split = el().querySelector('[data-split-totals]')!.textContent!;
      expect(split).toContain('50');
      expect(split).toContain('200');
      expect(el().textContent).toContain('250');
    });

    it('an excess or shortfall warning blocks copying and shows the amount to resolve', async () => {
      const b = settledBill();
      b.readyToCopy = false;
      b.result.warnings = ['EXCESS_CREDIT'];
      b.result.totals = { ...b.result.totals, excessCreditSatang: 2000 };
      await load(b);
      expect(el().textContent).toContain('20฿');
      expect(el().textContent).toContain('คืนเงินเอง');
      const copy = el().querySelector('button.primary') as HTMLButtonElement;
      expect(copy.disabled).toBe(true);
      const clip = vi.fn();
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: clip }, configurable: true });
      await (fixture.componentInstance as unknown as { copy(): Promise<void> }).copy();
      expect(clip).not.toHaveBeenCalled();
      expect(el().querySelector('textarea.clipboard-fallback')).toBeNull();
    });

    it('uncovered cost and unreturned surcharge are explained too', async () => {
      const b = settledBill();
      b.readyToCopy = false;
      b.result.warnings = ['UNCOVERED_COST', 'UNRETURNED_SURCHARGE'];
      b.result.totals = { ...b.result.totals, uncoveredCostSatang: 4000, unreturnedSurchargeSatang: 2000 };
      await load(b);
      expect(el().textContent).toContain('ไม่มีใครเหลือจ่าย');
      expect(el().textContent).toContain('40฿');
      expect(el().textContent).toContain('ไม่นับเป็นกำไร');
    });

    it('a bill with no checkouts shows no settled section or split', async () => {
      await load(advanced());
      expect(el().querySelector('[data-settled-rows]')).toBeNull();
      expect(el().querySelector('[data-split-totals]')).toBeNull();
    });
  });

  describe('plan lock', () => {
    type PlanReply = 'free' | 'host' | 'club' | 'error' | 'pending';

    async function loadWithPlan(reply: PlanReply, body = response()) {
      fixture.detectChanges();
      http.expectOne(`${B}/sessions/sess1/bill`).flush(body);
      http.expectOne(`${B}/sessions/sess1`).flush({ groupCode: 'group1' });
      await new Promise((r) => setTimeout(r, 0));
      const planReq = http.expectOne(`${B}/groups/group1/plan`);
      if (reply === 'error') planReq.flush({}, { status: 500, statusText: 'Server Error' });
      else if (reply !== 'pending') planReq.flush({ plan: reply, renewsAt: null });
      await new Promise((r) => setTimeout(r, 0));
      fixture.detectChanges();
    }
    const el = () => fixture.nativeElement as HTMLElement;
    const input = (rate: string) => el().querySelector(`[data-rate="${rate}"]`) as HTMLInputElement;
    const feeFree = () => {
      const b = response();
      b.config.walkInFeeSatang = 0;
      return b;
    };
    const withZed = (b = response(), over: Record<string, unknown> = {}) => {
      b.config.addedIds = ['z'];
      b.result.rows.push({ playerId: 'z', games: 0, status: 'billed' as const, added: true, absent: false, walkIn: false,
        courtSatang: 0, shuttleSatang: 0, baseSatang: 0, hostFeeSatang: 0, walkInFeeSatang: 0, walkInDiscountSatang: 0,
        overridden: false, amountSatang: 0, ...over });
      return b;
    };

    it('free: host fee and walk-in fee inputs are disabled, under one shared lock', async () => {
      await loadWithPlan('free', feeFree());
      expect(input('hostFee').disabled).toBe(true);
      expect(input('walkInFee').disabled).toBe(true);
      expect(el().querySelectorAll('app-bill-settings app-plan-lock').length).toBe(1);
      expect(el().querySelector('.setting-row app-plan-lock')).toBeNull();
      // One lock for two fields, so it names them.
      expect(el().querySelector('app-bill-settings app-plan-lock')?.textContent).toContain('ค่าจัดก๊วนและค่า walk-in');
    });

    it('free: the fees lock stays while only one of the two is locked', async () => {
      await loadWithPlan('free');
      expect(input('walkInFee').disabled).toBe(false);
      expect(input('hostFee').disabled).toBe(true);
      expect(el().querySelectorAll('app-bill-settings app-plan-lock').length).toBe(1);
    });

    it('free: a saved non-zero walk-in fee stays editable so the host can clear it', async () => {
      await loadWithPlan('free');
      expect(input('walkInFee').disabled).toBe(false);
      expect(input('hostFee').disabled).toBe(true);
    });

    it('free: an unrelated edit posts the fees exactly as the bill returned them, and a 403 reaches the host', async () => {
      await loadWithPlan('free');
      const court = el().querySelector('.money-field input') as HTMLInputElement;
      court.value = '300';
      court.dispatchEvent(new Event('change'));
      const req = http.expectOne(`${B}/sessions/sess1/bill-config`);
      expect(req.request.body.walkInFeeSatang).toBe(2000);
      expect(req.request.body.hostFeeSatang).toBe(0);
      req.flush({ code: 'PLAN_REQUIRED', requiredPlan: 'host' }, { status: 403, statusText: 'Forbidden' });
      await new Promise((r) => setTimeout(r, 0));
      fixture.detectChanges();
      expect(el().textContent).toContain('ฟีเจอร์นี้ใช้ได้ในแพ็ก⁠เกจโฮสต์');
    });

    it('free: ไม่มา is disabled on a row with no games', async () => {
      const b = withZed();
      b.config.addedIds = [];
      await loadWithPlan('free', b);
      expect((el().querySelector('[data-absent="z"]') as HTMLButtonElement).disabled).toBe(true);
      // One lock for the whole ไม่มา group, never one per person row.
      expect(el().querySelector('.row-detail app-plan-lock')).toBeNull();
      expect(el().querySelectorAll('app-plan-lock.absent-lock').length).toBe(1);
      expect(el().querySelector('app-plan-lock.absent-lock')?.textContent).toContain('ไม่มา');
    });

    it('free: ไม่มา on someone already marked can still be undone', async () => {
      const b = withZed(response(), { added: false, absent: true, courtSatang: 5000, amountSatang: 5000 });
      b.config.absentIds = ['z'];
      await loadWithPlan('free', b);
      expect((el().querySelector('[data-absent="z"]') as HTMLButtonElement).disabled).toBe(false);
    });

    it('free: the add-section ไม่มา chip is disabled with a lock hint', async () => {
      await loadWithPlan('free');
      expect((el().querySelector('[data-absent-add="z"]') as HTMLButtonElement).disabled).toBe(true);
      expect((el().querySelector('[data-add="z"]') as HTMLButtonElement).disabled).toBe(false);
      expect(el().querySelectorAll('app-plan-lock.absent-lock').length).toBe(1);
      expect(el().querySelector('.add-section app-plan-lock')).toBeNull();
    });

    for (const reply of ['host', 'club', 'error', 'pending'] as const) {
      it(`${reply}: every bill control is enabled and no lock hint shows`, async () => {
        await loadWithPlan(reply, feeFree());
        expect(input('hostFee').disabled).toBe(false);
        expect(input('walkInFee').disabled).toBe(false);
        expect((el().querySelector('[data-absent-add="z"]') as HTMLButtonElement).disabled).toBe(false);
        expect(el().querySelector('app-plan-lock')).toBeNull();
      });

      it(`${reply}: the row ไม่มา chip is enabled`, async () => {
        const b = withZed();
        b.config.addedIds = [];
        await loadWithPlan(reply, b);
        expect((el().querySelector('[data-absent="z"]') as HTMLButtonElement).disabled).toBe(false);
      });
    }
  });
});
