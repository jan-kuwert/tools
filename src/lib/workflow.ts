import { mediaCatalog } from './workflow/media-catalog.ts';
import { audioCatalog } from './workflow/audio-catalog.ts';
import { docsCatalog } from './workflow/docs-catalog.ts';
import { filesCatalog } from './workflow/files-catalog.ts';
import { accepts, inputGroups, knownType, typeLabel } from './workflow/formats.ts';
import type { Action, Step } from './workflow/types.ts';
export { typeLabel, inputGroups } from './workflow/formats.ts';
export type { Action, Step };
export type Kind = string;
export type ActionId = string;
// After extraction, the file type isn't known until runtime. A type check lets users
// narrow a mixed batch before applying a format-specific tool without relabelling bytes.
const checks = inputGroups.flatMap(g => [g.value, ...g.formats.map(f => f.value)]).filter(t => t !== 'any');
const checkLabels = new Map([...new Set(checks)].map(t => [typeLabel(t), t]));
export const actions: Record<string, Action> = {
  ...mediaCatalog, ...audioCatalog, ...docsCatalog, ...filesCatalog,
  checkType: {
    label: 'Check file type', module: 'files', tool: 'files', input: 'any', output: 'any',
    field: { label: 'Required file type', options: [...checkLabels.keys()], initial: typeLabel('image'),
      hint: 'Only matching files continue. Useful after extracting an archive; other files are reported as mismatches.' },
  },
};
export interface Recipe { version: 1; name: string; input: Kind; steps: Step[] }
const canUse = (id: string, type: string) => id === 'checkType' ? type === 'any' : accepts(actions[id].input, type);
export const compatible = (kind: Kind): ActionId[] => Object.keys(actions).filter(id => canUse(id, kind));

export function outputType(input: string, step: Step): string {
  const { output } = actions[step.action];
  if (step.action === 'checkType') return checkLabels.get(String(step.value)) ?? 'any';
  if (output === 'same') return input;
  if (['convert', 'audioConvert', 'audioCloud'].includes(step.action)) return String(step.value).toLowerCase();
  // Raster operations keep the encoding, except that editing an SVG produces a PNG.
  if (output === 'image' && accepts('image', input)) return input === 'svg' ? 'png' : input;
  return output;
}

/** Why a step would leave a file of this type unchanged, e.g. converting a JPEG to JPEG. Such steps are skipped. */
export function skipReason(type: string, step: Step): string | undefined {
  if (['convert', 'audioConvert', 'audioCloud'].includes(step.action) && String(step.value).toLowerCase() === type) return `already ${typeLabel(type)}`;
  if (step.action === 'gzip' && type === 'gzip') return 'already gzip-compressed';
  return undefined;
}

function record(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Rebuild rather than retain imported objects. Never execute strings from a recipe.
 * A draft may be empty or contain steps that don't fit together yet; it is saved for later editing but never run.
 */
export function parseRecipe(v: unknown, { draft = false } = {}): Recipe {
  if (!record(v) || v.version !== 1) throw new Error('Expected a version 1 workflow.');
  if (typeof v.name !== 'string' || !v.name.trim() || v.name.trim().length > 100) throw new Error('Give the workflow a name (1–100 characters).');
  if (typeof v.input !== 'string' || !knownType(v.input)) throw new Error('Choose a supported starting file type.');
  if (!Array.isArray(v.steps) || (!draft && !v.steps.length) || v.steps.length > 100) throw new Error('A workflow needs between 1 and 100 steps.');
  let kind: Kind = v.input;
  const steps = v.steps.map((raw, i): Step => {
    const fail = (why: string) => new Error(`Step ${i + 1}: ${why}`);
    if (!record(raw) || typeof raw.action !== 'string' || !Object.hasOwn(actions, raw.action)) throw fail('unknown action.');
    const action = raw.action as ActionId;
    const spec = actions[action];
    if (!draft && !canUse(action, kind)) throw fail(`${spec.label} cannot use ${typeLabel(kind)} input.`);
    const { field } = spec;
    if (!field) {
      if (raw.value !== undefined) throw fail('this action takes no value.');
      kind = outputType(kind, { action });
      return { action };
    }
    const value = raw.value;
    if (draft) {
      const plain = (typeof value === 'string' && value.length <= 4096) || (typeof value === 'number' && Number.isFinite(value));
      if (!plain) throw fail(`enter ${field.label}.`);
      kind = outputType(kind, { action, value });
      return { action, value };
    }
    if (field.options) {
      if (typeof value !== 'string' || !field.options.includes(value)) throw fail(`choose ${field.options.join(', ')}.`);
    } else if (typeof field.initial === 'string') {
      if (typeof value !== 'string' || !value.trim() || value.length > 4096) throw fail(`enter ${field.label} (up to 4096 characters).`);
    } else if (typeof value !== 'number' || !Number.isInteger(value) || value < field.min! || value > field.max!) {
      throw fail(`${field.label} must be a whole number between ${field.min} and ${field.max}.`);
    }
    kind = outputType(kind, { action, value });
    return { action, value };
  });
  return { version: 1, name: v.name.trim(), input: v.input, steps };
}
