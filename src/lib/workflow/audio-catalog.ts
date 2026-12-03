import type { Action } from './types';

const base = { module: 'audio', input: 'audio', output: 'wav' } as const;
const selection = {
  label: 'Start, end (seconds)', initial: '0, 1',
  hint: 'Enter two times separated by a comma, e.g. 0.25, 1.5.',
};

export const audioCatalog: Record<string, Action> = {
  audioConvert: {
    ...base, tool: 'audio/convert', label: 'Convert audio', output: 'audio',
    field: { label: 'Format', options: ['MP3', 'WAV', 'OGG'], initial: 'MP3' },
  },
  audioTrim: { ...base, tool: 'audio/trim', label: 'Keep an audio selection', field: selection },
  audioCut: { ...base, tool: 'audio/cut', label: 'Cut out an audio selection', field: selection },
  audioFade: {
    ...base, tool: 'audio/fade', label: 'Fade audio in and out',
    field: { label: 'Fade in, fade out (seconds)', initial: '0.25, 0.25', hint: 'Use zero on either side for a one-sided fade.' },
  },
  audioSilence: { ...base, tool: 'audio/silence', label: 'Remove leading and trailing silence' },
  audioCloud: {
    ...base, tool: 'audio/cloud-export', label: 'Export audio via cloud', output: 'audio', cloud: true,
    field: { label: 'Format', options: ['M4A', 'FLAC', 'OPUS', 'MP3'], initial: 'M4A' },
  },
};
