import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { COMPOSITION_BUFFER_MODE, FormsModule } from '@angular/forms';
import { Clearable } from './clearable';

@Component({
  imports: [FormsModule, Clearable],
  template: `<app-clearable>
    <input [ngModel]="name()" (ngModelChange)="name.set($event)" (blur)="blurs = blurs + 1" />
  </app-clearable>`,
})
class Host {
  readonly name = signal('บอล');
  blurs = 0;
}

describe('Clearable', () => {
  let host: Host;
  let input: HTMLInputElement;
  let button: HTMLButtonElement;

  beforeEach(async () => {
    // Buffer composition the way Angular does everywhere but Android (iPhone, desktop).
    TestBed.configureTestingModule({
      providers: [{ provide: COMPOSITION_BUFFER_MODE, useValue: true }],
    });
    const fixture = TestBed.createComponent(Host);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    await fixture.whenStable();
    host = fixture.componentInstance;
    input = fixture.nativeElement.querySelector('input');
    button = fixture.nativeElement.querySelector('button[data-clear]');
  });

  afterEach(() => (document.body.innerHTML = ''));

  it('empties the box and the model, and keeps focus', () => {
    button.click();
    expect(input.value).toBe('');
    expect(host.name()).toBe('');
    expect(document.activeElement).toBe(input);
  });

  it('empties the model while a word is still being composed', () => {
    input.dispatchEvent(new CompositionEvent('compositionstart'));
    button.click();
    expect(host.name()).toBe('');
  });

  it('does not steal focus on press, so a blur handler never runs', () => {
    input.focus();
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    button.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    expect(host.blurs).toBe(0);
  });

  it('is a labelled non-submit button outside the tab order', () => {
    expect(button.type).toBe('button');
    expect(button.tabIndex).toBe(-1);
    expect(button.getAttribute('aria-label')).toBe('ล้างช่องนี้');
  });

  it('gives an input with no placeholder a blank one, so CSS can tell it is empty', () => {
    expect(input.getAttribute('placeholder')).toBe(' ');
  });
});
