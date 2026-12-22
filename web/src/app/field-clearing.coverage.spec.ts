/**
 * Every field the clear-fields design lists, so one dropped in a later template
 * edit fails here. Reads the templates as text, the way styles.contrast.spec.ts
 * reads the stylesheet: the test tsconfig has no Node typings.
 */
const proc = (
  globalThis as unknown as {
    process: { cwd(): string; getBuiltinModule(id: string): unknown };
  }
).process;
const nodeFs = proc.getBuiltinModule('node:fs') as {
  readFileSync(path: string, encoding: 'utf8'): string;
};
const read = (path: string) => nodeFs.readFileSync(`${proc.cwd()}/src/app/${path}`, 'utf8');

/** Number boxes: template -> how many select their value on focus. */
const SELECT: Record<string, number> = {
  'pages/session-dashboard/court-panel/court-panel.html': 2,
  'shared/result-correction-dialog/result-correction-dialog.html': 2,
  'pages/group-entry/group-entry.html': 1,
  'pages/player-roster/player-roster.html': 1,
  'pages/group-levels/group-levels.html': 1,
  'shared/bill-settings/bill-settings.html': 12,
  'shared/shuttle-details-dialog/shuttle-details-dialog.html': 2,
  'pages/session-bill/session-bill.html': 1,
  'pages/group-settings-detail/list-settings-panel/list-settings-panel.html': 2,
  'shared/slip-review/slip-review.html': 1,
};

describe('number fields', () => {
  for (const [path, count] of Object.entries(SELECT)) {
    it(`${path} selects on focus and imports the directive`, () => {
      expect(read(path).match(/appSelectOnFocus/g)?.length ?? 0).toBe(count);
      // A plain attribute with no import compiles and silently does nothing.
      expect(read(path.replace(/\.html$/, '.ts'))).toMatch(/imports:\s*\[[^\]]*\bSelectOnFocus\b/);
    });
  }
});

/** Text boxes: template -> how many carry the × wrapper. */
const CLEAR: Record<string, number> = {
  'shared/player-search-field/player-search-field.html': 1,
  'pages/group-entry/group-entry.html': 1,
  'shared/add-walk-in-dialog/add-walk-in-dialog.html': 1,
  'pages/session-dashboard/early-checkout-dialog/early-checkout-dialog.html': 1,
  'shared/add-rule-dialog/add-rule-dialog.html': 1,
  'shared/line-account-picker/line-account-picker.html': 1,
  'shared/venue-search/venue-search.html': 1,
  'shared/bank-field/bank-field.html': 1,
  'pages/session-dashboard/court-label-editor/court-label-editor.html': 1,
  'pages/group-create/group-create.html': 1,
  'pages/group-settings-detail/group-settings-detail.html': 1,
  'pages/group-levels/group-levels.html': 1,
  'pages/player-roster/player-roster.html': 3,
  'pages/group-settings-detail/pay-account-panel/pay-account-panel.html': 2,
  'shared/payment-panel/payment-panel.html': 2,
};

describe('text fields', () => {
  for (const [path, count] of Object.entries(CLEAR)) {
    it(`${path} has a clear button`, () => {
      expect(read(path).match(/<app-clearable\b/g)?.length ?? 0).toBe(count);
    });
  }
});
