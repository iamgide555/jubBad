import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SelectOnFocus } from './select-on-focus';

@Component({
  imports: [SelectOnFocus],
  template: `<input type="text" value="21" appSelectOnFocus /><input type="number" value="15" appSelectOnFocus />`,
})
class Host {}

const tick = () => new Promise((resolve) => setTimeout(resolve));

describe('SelectOnFocus', () => {
  let text: HTMLInputElement;
  let number: HTMLInputElement;

  beforeEach(() => {
    const fixture = TestBed.createComponent(Host);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    [text, number] = fixture.nativeElement.querySelectorAll('input');
  });

  afterEach(() => (document.body.innerHTML = ''));

  it('selects the whole value on focus', async () => {
    text.focus();
    await tick();
    expect([text.selectionStart, text.selectionEnd]).toEqual([0, 2]);
  });

  it('calls select on a number box', async () => {
    const spy = vi.spyOn(number, 'select');
    number.focus();
    await tick();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('keeps the selection through the first tap, then lets a second tap place the cursor', () => {
    const tap = () => {
      text.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      text.focus();
      const up = new MouseEvent('mouseup', { bubbles: true, cancelable: true });
      text.dispatchEvent(up);
      return up.defaultPrevented;
    };
    expect(tap()).toBe(true);
    expect(tap()).toBe(false);
  });
});
