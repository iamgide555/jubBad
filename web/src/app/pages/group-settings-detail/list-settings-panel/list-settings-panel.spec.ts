import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { environment } from '../../../../environments/environment';
import { ListSettingsPanel } from './list-settings-panel';

const url = `${environment.apiBaseUrl}/groups/group1/list-settings`;
const slot = { start: '19:00', end: '22:00', courts: 2 };

describe('ListSettingsPanel', () => {
  let fixture: ComponentFixture<ListSettingsPanel>;
  let http: HttpTestingController;
  const el = () => fixture.nativeElement as HTMLElement;
  const all = <T extends Element>(selector: string) => Array.from(el().querySelectorAll<T & HTMLElement>(selector));
  const one = <T extends Element>(selector: string) => el().querySelector<T & HTMLElement>(selector)!;
  const settle = async () => {
    await new Promise((r) => setTimeout(r, 0));
    fixture.detectChanges();
  };
  function type(input: HTMLInputElement, value: string) {
    input.value = value;
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('change'));
    fixture.detectChanges();
  }
  const save = () => {
    one<HTMLButtonElement>('[data-list-save]').click();
    fixture.detectChanges();
  };

  async function open(saved: object = { defaultVenue: null, playDays: [], slots: [], size: 12 }) {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(ListSettingsPanel);
    fixture.componentRef.setInput('groupCode', 'group1');
    fixture.detectChanges();
    http.expectOne(url).flush(saved);
    await settle();
  }

  it('loads the saved values', async () => {
    await open({ defaultVenue: 'KIP', playDays: [4], slots: [slot], size: 16 });
    expect(one<HTMLInputElement>('app-venue-search input').value).toBe('KIP');
    expect(all<HTMLInputElement>('[data-play-day]').map((b) => b.checked)).toEqual([false, false, false, false, true, false, false]);
    expect(one<HTMLInputElement>('[data-slot-start]').value).toBe('19:00');
    expect(one<HTMLInputElement>('[data-slot-end]').value).toBe('22:00');
    expect(one<HTMLInputElement>('[data-slot-courts]').value).toBe('2');
    expect(one<HTMLInputElement>('[data-list-size]').value).toBe('16');
    expect(el().textContent).toContain('/list');
  });

  it('does not open the venue suggestions for the venue it loaded, only for typing', async () => {
    await open({ defaultVenue: 'KIP', playDays: [], slots: [], size: 12 });
    const searches = () => http.match((r) => r.url.includes('/venues/')).length;
    await new Promise((r) => setTimeout(r, 300));
    expect(searches()).toBe(0);
    type(one<HTMLInputElement>('app-venue-search input'), 'KIP 2');
    await new Promise((r) => setTimeout(r, 300));
    expect(searches()).toBe(1);
  });

  it('saves every field together', async () => {
    await open();
    type(one<HTMLInputElement>('app-venue-search input'), 'KIP');
    for (const day of [4, 0]) all<HTMLInputElement>('[data-play-day]')[day].click();
    one<HTMLButtonElement>('[data-slot-add]').click();
    fixture.detectChanges();
    type(one<HTMLInputElement>('[data-slot-start]'), '19:00');
    type(one<HTMLInputElement>('[data-slot-end]'), '22:00');
    type(one<HTMLInputElement>('[data-slot-courts]'), '2');
    save();
    const body = { defaultVenue: 'KIP', playDays: [0, 4], slots: [slot], size: 12 };
    const req = http.match((r) => r.url === url)[0];
    expect(req.request.body).toEqual(body);
    req.flush(body);
    await settle();
    expect(el().querySelector('[data-list-saved]')).not.toBeNull();
    http.match((r) => r.url.includes('/venues/'));
  });

  it('stops at four time rows, and removes one', async () => {
    await open({ defaultVenue: null, playDays: [], slots: [slot, slot, slot], size: 12 });
    one<HTMLButtonElement>('[data-slot-add]').click();
    fixture.detectChanges();
    expect(all('[data-slot-start]')).toHaveLength(4);
    expect(el().querySelector('[data-slot-add]')).toBeNull();
    one<HTMLButtonElement>('[data-slot-remove]').click();
    fixture.detectChanges();
    expect(all('[data-slot-start]')).toHaveLength(3);
  });

  it.each([
    ['a row with no end', { slots: [{ start: '19:00', end: '', courts: 2 }] }],
    ['a row that ends when it starts', { slots: [{ start: '19:00', end: '19:00', courts: 2 }] }],
    ['no courts', { slots: [{ start: '19:00', end: '22:00', courts: 0 }] }],
    ['too few places', { size: 3 }],
    ['too many places', { size: 61 }],
  ])('sends nothing for %s', async (_, over) => {
    await open({ defaultVenue: null, playDays: [], slots: [], size: 12, ...over });
    save();
    http.expectNone(url);
    expect(one('[role="alert"]')).not.toBeNull();
  });

  it('cannot save what it could not load, and says when a save fails', async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(ListSettingsPanel);
    fixture.componentRef.setInput('groupCode', 'group1');
    fixture.detectChanges();
    http.expectOne(url).flush('x', { status: 500, statusText: 'x' });
    await settle();
    expect(one<HTMLButtonElement>('[data-list-save]').disabled).toBe(true);
    expect(one('[role="alert"]')).not.toBeNull();
  });

  it('keeps what was typed when the save fails', async () => {
    await open();
    save();
    http.expectOne(url).flush('x', { status: 500, statusText: 'x' });
    await settle();
    expect(one('[role="alert"]')).not.toBeNull();
    expect(one<HTMLInputElement>('[data-list-size]').value).toBe('12');
  });
});
