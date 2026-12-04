/** Whole-text edits for the Text app's Edit section. Line endings (LF or CRLF) and a final newline are kept. */
const collator = new Intl.Collator(undefined, { numeric: true });

function byLine(text: string, edit: (lines: string[]) => string[]): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const final = text.endsWith('\n');
  const lines = (final ? text.replace(/\r?\n$/, '') : text).split(/\r?\n/);
  return edit(lines).join(eol) + (final ? eol : '');
}

export const textEdits = {
  trim: (t: string) => byLine(t, (l) => l.map((s) => s.trimEnd())),
  sort: (t: string) => byLine(t, (l) => l.sort(collator.compare)),
  unique: (t: string) => byLine(t, (l) => [...new Set(l)]),
  'no-empty': (t: string) => byLine(t, (l) => l.filter((s) => s.trim())),
  upper: (t: string) => t.toUpperCase(),
  lower: (t: string) => t.toLowerCase(),
} satisfies Record<string, (text: string) => string>;

export type TextEdit = keyof typeof textEdits;
