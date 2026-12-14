# Clearing a Filled Field Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the host replace or empty a filled field with one tap instead of backspacing it.

**Architecture:** A `SelectOnFocus` attribute directive for number boxes, and a `Clearable` wrapper component that adds a × inside a projected text input. The × writes `''` and fires the input's own events, so no caller changes how it binds. CSS alone decides whether the × shows.

**Tech Stack:** Angular 22 standalone components and signals, Angular vitest unit-test builder, `@angular/localize` XLIFF. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-15-clear-fields-design.md`

## Global Constraints

- Web only. No server or engine changes; nothing saves differently.
- × tap target is 44px (`var(--tap)`); typed text never runs under it.
- × shows only when the box has text and is not disabled.
- Label: Thai `ล้างช่องนี้`, English `Clear`, i18n id `@@clearable.clear`.
- Emptying behaves exactly like deleting by hand.
- Untouched: login, signup, reset password, line-link, line-signup, admin, delete-confirm boxes (`landing`, `#delete-confirm`), the LINE roster textarea, dates, checkboxes, radios, read-only boxes.
- Work on branch `feat/clear-fields`. Do not merge or deploy. Stage only files you changed (the tree already holds unrelated modified and untracked files).
- Run all commands from `web/`.

## Review Focus

1. Android Thai keyboard mid-word when × is tapped: the model must empty, not only the box (Task 2 test).
2. × on the roster review row search, which cancels on blur: the row editor must stay open (Task 2 and Task 3 tests).
3. Second tap inside a focused number box: places the cursor, does not reselect (Task 1 test).
4. Value that arrives after first render (editing an existing player): the × must appear (Task 2 test for the placeholder, Task 3 browser check).
5. Keyboard Tab from a search box must not land on × and blur the field (Task 2 test).

---

### Task 1: Select the whole number on focus

**Files:**
- Create: `web/src/app/shared/select-on-focus/select-on-focus.ts`
- Test: `web/src/app/shared/select-on-focus/select-on-focus.spec.ts`
- Test: `web/src/app/field-clearing.coverage.spec.ts`
- Modify, adding the attribute to each listed input and `SelectOnFocus` to that component's `imports`:

| Template (under `web/src/app/`) | Inputs | Count |
|---|---|---|
| `pages/session-dashboard/court-panel/court-panel.html` | `.score-a`, `.score-b` | 2 |
| `shared/result-correction-dialog/result-correction-dialog.html` | `#fixScoreA`, `#fixScoreB` | 2 |
| `pages/group-entry/group-entry.html` | court count | 1 |
| `pages/player-roster/player-roster.html` | age | 1 |
| `pages/group-levels/group-levels.html` | `.level-elo-input` | 1 |
| `shared/bill-settings/bill-settings.html` | every `<input type="text">` | 11 |
| `shared/shuttle-details-dialog/shuttle-details-dialog.html` | count, price | 2 |
| `pages/session-bill/session-bill.html` | override amount | 1 |
| `shared/slip-review/slip-review.html` | `[data-reviewed-amount]` | 1 |

**Interfaces:**
- Produces: `export class SelectOnFocus`, selector `[appSelectOnFocus]`, no inputs or outputs.
- Produces: the coverage spec, which Task 3 extends.

- [ ] **Step 1: Create the branch**

```bash
git checkout -b feat/clear-fields
```

- [ ] **Step 2: Write the failing directive test**

Host template: `<input type="text" value="21" appSelectOnFocus /><input type="number" value="15" appSelectOnFocus />`, attached to the document.

```ts
it('selects the whole value on focus', async () => {
  text.focus();
  await new Promise((r) => setTimeout(r));
  expect([text.selectionStart, text.selectionEnd]).toEqual([0, 2]);
});

it('calls select on a number box', async () => {
  const spy = vi.spyOn(number, 'select');
  number.focus();
  await new Promise((r) => setTimeout(r));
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
```

- [ ] **Step 3: Write the failing coverage test**

Read templates through `process.getBuiltinModule('node:fs')`, the way `src/styles.contrast.spec.ts:17-28` does (the test tsconfig has no Node typings).

```ts
const SELECT: Record<string, number> = { /* the nine paths and counts from the table above */ };

for (const [path, count] of Object.entries(SELECT)) {
  it(`${path} selects on focus and imports the directive`, () => {
    expect(read(path).match(/appSelectOnFocus/g)?.length ?? 0).toBe(count);
    // A plain attribute with no import compiles and silently does nothing.
    expect(read(path.replace(/\.html$/, '.ts'))).toMatch(/imports:\s*\[[^\]]*\bSelectOnFocus\b/);
  });
}
```

- [ ] **Step 4: Run both and verify they fail**

Run: `npm test -- --watch=false`
Expected: FAIL, cannot resolve `./select-on-focus`; coverage counts are 0.

- [ ] **Step 5: Implement `SelectOnFocus`**

On `focus`: `setTimeout`, then `select()` if the element is still `document.activeElement` (iOS Safari drops a synchronous select). On `mousedown`: remember whether the element was not yet focused. On `mouseup`: if it was, `preventDefault()` once and forget.

- [ ] **Step 6: Apply the attribute and imports per the table**

- [ ] **Step 7: Run the tests**

Run: `npm test -- --watch=false`
Expected: PASS, whole suite.

- [ ] **Step 8: Commit**

```bash
git add src/app
git commit -m "feat(web): select the whole value when a number box is focused"
```

---

### Task 2: The × wrapper

**Files:**
- Create: `web/src/app/shared/clearable/clearable.ts`
- Test: `web/src/app/shared/clearable/clearable.spec.ts`
- Modify: `web/src/styles.css`, `web/src/locale/messages.en.xlf`, `web/src/locale/messages.xlf`

**Interfaces:**
- Produces: `export class Clearable`, selector `app-clearable`, no inputs or outputs. Usage: `<app-clearable><input ... /></app-clearable>`, exactly one projected input. The button is `button[data-clear]`.

- [ ] **Step 1: Write the failing tests**

Host: one `app-clearable` around `<input [ngModel]="name()" (ngModelChange)="name.set($event)" (blur)="blurs = blurs + 1">`, attached to the document. Provide `{ provide: COMPOSITION_BUFFER_MODE, useValue: true }` to act like Android.

```ts
it('empties the box and the model, and keeps focus', async () => {
  button.click();
  expect(input.value).toBe('');
  expect(host.name()).toBe('');
  expect(document.activeElement).toBe(input);
});

it('empties the model while a word is still being composed', async () => {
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
```

- [ ] **Step 2: Run and verify they fail**

Run: `npm test -- --watch=false --include='**/clearable.spec.ts'`
Expected: FAIL, cannot resolve `./clearable`.

- [ ] **Step 3: Implement `Clearable`**

Inline template: `<ng-content />` then the button holding `<app-icon name="close" [size]="16" />`, with `(mousedown)="$event.preventDefault()"`. Find the input with `host.nativeElement.querySelector('input')`. In `ngAfterContentChecked`, set `placeholder = ' '` when it is empty.

```ts
clear(): void {
  const field = this.field();
  field.value = '';
  // Angular buffers input while an Android keyboard is composing; end that first.
  field.dispatchEvent(new Event('compositionend'));
  field.dispatchEvent(new Event('input', { bubbles: true }));
  field.focus();
}
```

- [ ] **Step 4: Add the global styles to `styles.css`**

- `app-clearable`: `display: block; position: relative; flex: 1 1 auto; min-width: 0`
- `app-clearable > input`: `padding-right: var(--tap)`
- `app-clearable > button[data-clear]`: absolute, right edge, full height, `width: var(--tap)`, `min-height: 0; padding: 0; margin: 0`, transparent background, `color: var(--ink-soft)`
- hidden under `app-clearable:has(> input:placeholder-shown)` and `app-clearable:has(> input:disabled)`
- `label > app-clearable`: `margin-top: 0.35rem; font-weight: 400; color: var(--ink)` (replaces what `label > input` gave the unwrapped box)

- [ ] **Step 5: Add `clearable.clear` to both XLIFF files by hand**

Source `ล้างช่องนี้`, English target `Clear`. Follow the shape of the `password.show` unit.

- [ ] **Step 6: Run the tests**

Run: `npm test -- --watch=false`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/app/shared/clearable src/styles.css src/locale
git commit -m "feat(web): add a clear button wrapper for text fields"
```

---

### Task 3: Put the × on the text fields

**Files:**
- Modify (wrap each listed input in `<app-clearable>`, add `Clearable` to `imports`):

| Template (under `web/src/app/`) | Inputs | Count |
|---|---|---|
| `shared/player-search-field/player-search-field.html` | search | 1 |
| `pages/group-entry/group-entry.html` | `#manual-add-input` | 1 |
| `shared/add-walk-in-dialog/add-walk-in-dialog.html` | search | 1 |
| `pages/session-dashboard/early-checkout-dialog/early-checkout-dialog.html` | search, also change `type="search"` to `type="text"` | 1 |
| `shared/add-rule-dialog/add-rule-dialog.html` | player filter | 1 |
| `shared/line-account-picker/line-account-picker.html` | account filter | 1 |
| `shared/venue-search/venue-search.html` | venue | 1 |
| `shared/bank-field/bank-field.html` | bank name | 1 |
| `pages/session-dashboard/court-label-editor/court-label-editor.html` | court label | 1 |
| `pages/group-create/group-create.html` | group name | 1 |
| `pages/group-settings-detail/group-settings-detail.html` | `#rename-input` | 1 |
| `pages/group-levels/group-levels.html` | `.level-name-input` (class stays on the input) | 1 |
| `pages/player-roster/player-roster.html` | name, email, phone | 3 |
| `pages/group-settings-detail/pay-account-panel/pay-account-panel.html` | number, name | 2 |
| `shared/payment-panel/payment-panel.html` | number, name | 2 |

- Modify CSS where the wrapper is now the flex child or margin holder: `shared/venue-search/venue-search.css` (move `margin-top: 0.35rem` from `input` to `app-clearable`), `pages/group-levels/group-levels.css` (give the name's wrapper the `flex: 1 1 8rem` that `.level-name-input` had).
- Test: `web/src/app/field-clearing.coverage.spec.ts`, `web/src/app/shared/player-search-field/player-search-field.spec.ts`, `web/src/app/shared/venue-search/venue-search.spec.ts` (create either if absent)

**Interfaces:**
- Consumes: `Clearable` from `shared/clearable/clearable`, button `button[data-clear]`.

- [ ] **Step 1: Write the failing tests**

In the coverage spec, a `CLEAR` record of the paths and counts above, asserting for each that `<app-clearable` occurs `count` times.

```ts
// player-search-field.spec.ts
it('clearing the search keeps the row editor open', async () => {
  let cancelled = 0;
  fixture.componentInstance.cancel.subscribe(() => cancelled++);
  const button = el.querySelector<HTMLButtonElement>('button[data-clear]')!;
  const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
  button.dispatchEvent(down);
  button.click();
  expect(down.defaultPrevented).toBe(true);
  expect(el.querySelector('input')!.value).toBe('');
  expect(cancelled).toBe(0);
});

// venue-search.spec.ts
it('clearing empties the venue value and its suggestions', async () => {
  // set value to 'สนาม', let the list load, click button[data-clear]
  expect(component.value()).toBe('');
  expect(component.options()).toEqual([]);
});
```

- [ ] **Step 2: Run and verify they fail**

Run: `npm test -- --watch=false`
Expected: FAIL, no `button[data-clear]`, coverage counts 0.

- [ ] **Step 3: Wrap the inputs and adjust the two stylesheets**

- [ ] **Step 4: Run tests and build both locales**

Run: `npm test -- --watch=false && npm run build`
Expected: all PASS; build succeeds with no missing-translation warning for `clearable.clear`.

- [ ] **Step 5: Check in a real browser at 390px width**

Use an isolated scratch database and unused ports; do not touch the owner's running dev servers.

- × appears in an edit field already holding a value (player edit), disappears when emptied or disabled
- Roster review row: × empties and the row stays open
- Venue, bank, court label, level name, group rename: same height and alignment as before, text does not run under ×
- Score boxes: tapping a filled box selects the value, typing replaces it
- Both themes: × is visible and has no filled-button background on hover

- [ ] **Step 6: Commit**

```bash
git add src/app
git commit -m "feat(web): clear button on name, venue and search fields"
```

- [ ] **Step 7: Hand the iPhone check to the owner**

Open item until confirmed: on a real iPhone, tap a filled score box and check the number is selected. Keep the spec and this plan in place; move both to `docs/archive/` once the owner confirms.
