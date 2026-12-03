import type { Action } from './types.ts';

export const filesCatalog: Record<string, Action> = {
  zip: {
    label: 'Create ZIP archive', module: 'files', tool: 'files/zip', input: 'any', output: 'zip', batch: true,
    field: { label: 'Compression', options: ['Store', 'Normal', 'Maximum'], initial: 'Normal' },
  },
  sevenZip: {
    label: 'Create 7z archive', module: 'files', tool: 'files/7z', input: 'any', output: '7z', batch: true,
    field: { label: 'Archive settings', options: ['Store', 'Normal', 'Maximum', 'Encrypted (AES-256)'], initial: 'Normal',
      hint: 'Encrypted archives ask for a password when the workflow runs. The password is not saved.' },
  },
  gzip: { label: 'Gzip file', module: 'files', tool: 'files/gzip', input: 'any', output: 'gzip' },
  gunzip: { label: 'Gunzip file', module: 'files', tool: 'files/gzip', input: 'gzip', output: 'any' },
  extract: {
    label: 'Extract archive', module: 'files', tool: 'files/extract',
    input: 'archive', output: 'any',
  },
  rename: {
    label: 'Bulk rename files', module: 'files', tool: 'files/rename', input: 'any', output: 'same', batch: true,
    field: {
      label: 'Name pattern', initial: '{id}-{name}',
      hint: 'Use {id}, {name}, {date}, {today}, {ext} or {size}. The original extension is kept.',
    },
  },
};
