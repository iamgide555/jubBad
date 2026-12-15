import { Directive, ElementRef, inject } from '@angular/core';

/**
 * A number box selects its whole value on focus, so typing replaces it and one
 * backspace empties it. A second tap places the cursor as usual.
 */
@Directive({
  selector: '[appSelectOnFocus]',
  host: {
    '(focus)': 'onFocus()',
    '(mousedown)': 'onMouseDown()',
    '(mouseup)': 'onMouseUp($event)',
  },
})
export class SelectOnFocus {
  private readonly field = inject<ElementRef<HTMLInputElement>>(ElementRef).nativeElement;
  /** True between the press that focuses the box and its release. */
  private focusingTap = false;

  onFocus(): void {
    // iOS Safari drops a select() made synchronously inside the focus event.
    setTimeout(() => {
      if (document.activeElement === this.field) this.field.select();
    });
  }

  onMouseDown(): void {
    this.focusingTap = document.activeElement !== this.field;
  }

  onMouseUp(event: Event): void {
    // The release of the focusing tap would otherwise collapse the selection to a cursor.
    if (this.focusingTap) event.preventDefault();
    this.focusingTap = false;
  }
}
