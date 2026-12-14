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
  'shared/bill-settings/bill-settings.html': 11,
  'shared/shuttle-details-dialog/shuttle-details-dialog.html': 2,
  'pages/session-bill/session-bill.html': 1,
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
