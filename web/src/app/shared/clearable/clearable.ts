import { Component, ElementRef, inject } from '@angular/core';
import type { AfterContentChecked } from '@angular/core';
import { Icon } from '../icon/icon';

/**
 * Wraps one text input and adds a × that empties it, as if it had been deleted by hand.
 * Whether the × shows is pure CSS (styles.css): hidden while the input shows its
 * placeholder or is disabled, so a value written by any binding counts.
 *
 * The button never takes focus: several fields act on blur. It is out of the tab
 * order for the same reason, like the browser's own search cancel button.
 */
@Component({
  selector: 'app-clearable',
  imports: [Icon],
  template: `<ng-content />
    <button
      type="button"
      tabindex="-1"
      data-clear
      (mousedown)="$event.preventDefault()"
      (click)="clear()"
      i18n-aria-label="@@clearable.clear"
      aria-label="ล้างช่องนี้"
    >
      <app-icon name="close" [size]="16" />
    </button>`,
})
export class Clearable implements AfterContentChecked {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  ngAfterContentChecked(): void {
    // :placeholder-shown only matches an input that has a placeholder.
    const field = this.field();
    if (field && !field.placeholder) field.placeholder = ' ';
  }

  clear(): void {
    const field = this.field();
    if (!field) return;
    field.value = '';
    // Except on Android, Angular holds input back while a keyboard is composing; end that first.
    // There ngModel may then hear '' twice, which every caller tolerates.
    field.dispatchEvent(new Event('compositionend'));
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.focus();
  }

  private field(): HTMLInputElement | null {
    return this.host.querySelector('input');
  }
}
