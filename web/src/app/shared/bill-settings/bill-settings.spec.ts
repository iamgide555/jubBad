import { TestBed, ComponentFixture } from '@angular/core/testing';
import { BillSettings } from './bill-settings';
import type { BillConfig } from '../../core/bill.model';

const config: BillConfig = {
  model: 'fair', courtFeeSatang: 96000, courtRateSatang: 24000, courtMinutes: 240, courtSplit: 'equal',
  shuttleSplit: 'byGames', perGameRateSatang: 0, entryFeeSatang: 0, capSatang: null, buffetPriceSatang: 0,
  buffetShuttlesIncluded: true, startingFeeSatang: 0, shuttleCharge: 'shared', perPlayerShuttleSatang: null,
  hostFeeSatang: 0, walkInFeeSatang: 2000, roundingBaht: 1, addedIds: [], removedIds: [], absentIds: [], overrides: [],
};
const session = { shuttleCount: 0, shuttlePriceSatang: 0, courtRateSatang: 24000, courtCount: 2, listCourtCount: 2 };

describe('BillSettings court sum', () => {
  let fixture: ComponentFixture<BillSettings>;
  let changes: Partial<BillConfig>[];
  let invalid: string[];

  function render(over: Partial<BillConfig> = {}, sessionOver: object = {}, variant: 'bill' | 'checkout' = 'bill') {
    fixture = TestBed.createComponent(BillSettings);
    fixture.componentRef.setInput('config', { ...config, ...over });
    fixture.componentRef.setInput('session', { ...session, ...sessionOver });
    fixture.componentRef.setInput('variant', variant);
    changes = [];
    invalid = [];
    fixture.componentInstance.configChange.subscribe((c) => changes.push(c));
    fixture.componentInstance.invalid.subscribe((k) => invalid.push(k));
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }
  const input = (el: HTMLElement, selector: string) => el.querySelector<HTMLInputElement>(selector)!;
  function type(el: HTMLElement, selector: string, value: string) {
    input(el, selector).value = value;
    input(el, selector).dispatchEvent(new Event('change'));
  }

  it('shows the rate and the court-hours', () => {
    const el = render();
    expect(el.querySelector('[data-court-sum]')?.textContent).toContain('240');
    expect(input(el, '[data-court-hours]').value).toBe('4');
  });

  it('puts the unit and hint beside the box, never inside it, and names the box', () => {
    const el = render();
    const row = el.querySelector('[data-court-sum]')!;
    // The suffix slot fits one character: a word there lies on top of the number.
    expect(row.querySelector('.money-field')!.textContent!.trim()).toBe('');
    expect(row.querySelector('.setting-label')!.textContent).toContain('ชั่วโมงคอร์ท');
    expect(row.querySelector('.setting-label')!.textContent).toContain('รวมทุกคอร์ท');
    expect(input(el, '[data-court-hours]').getAttribute('aria-label')).toBe('ชั่วโมงคอร์ท');
  });

  it('shows half hours, and an empty box when the hours are unknown', () => {
    expect(input(render({ courtMinutes: 90 }), '[data-court-hours]').value).toBe('1.5');
    expect(input(render({ courtMinutes: null }), '[data-court-hours]').value).toBe('');
  });

  it('has no sum line without a rate or at checkout', () => {
    expect(render({ courtRateSatang: null }).querySelector('[data-court-sum]')).toBeNull();
    expect(render({}, {}, 'checkout').querySelector('[data-court-sum]')).toBeNull();
  });

  it.each([['6', 360], ['1.5', 90]])('sends %s hours as minutes', (text, minutes) => {
    type(render(), '[data-court-hours]', text as string);
    expect(changes).toEqual([{ courtMinutes: minutes }]);
  });

  it('sends blank hours as unknown', () => {
    type(render(), '[data-court-hours]', '');
    expect(changes).toEqual([{ courtMinutes: null }]);
  });

  it.each(['abc', '0', '-1', '1.234', '99999'])('refuses %s hours', (text) => {
    type(render(), '[data-court-hours]', text);
    expect(changes).toEqual([]);
    expect(invalid).toEqual(['amount']);
  });

  it('a hand-typed total drops the calculation', () => {
    type(render(), '[data-court-fee]', '1000');
    expect(changes).toEqual([{ courtFeeSatang: 100000, courtRateSatang: null, courtMinutes: null }]);
  });

  it('a cleared total asks for the session rate again', () => {
    type(render(), '[data-court-fee]', '');
    expect(changes).toEqual([{ courtFeeSatang: null, courtRateSatang: 24000, courtMinutes: null }]);
  });

  it('a cleared total with no session rate stays plain', () => {
    type(render({ courtRateSatang: null }, { courtRateSatang: null }), '[data-court-fee]', '');
    expect(changes).toEqual([{ courtFeeSatang: null, courtRateSatang: null, courtMinutes: null }]);
  });

  it('flags a session that runs a different number of courts from its list', () => {
    expect(render({}, { courtCount: 3 }).querySelector('[data-court-count-hint]')?.textContent).toContain('3');
    expect(render().querySelector('[data-court-count-hint]')).toBeNull();
    expect(render({}, { listCourtCount: null, courtCount: 3 }).querySelector('[data-court-count-hint]')).toBeNull();
    expect(render({ courtRateSatang: null }, { courtCount: 3 }).querySelector('[data-court-count-hint]')).toBeNull();
  });
});
