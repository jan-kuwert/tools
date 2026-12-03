/** Portable, data-only recipe format. This catalog drives both the builder and the runner. */
export type Kind = 'image' | 'pdf';
interface Action {
  label: string;
  input: Kind;
  output: Kind;
  field?: { label: string; options?: readonly string[]; min?: number; max?: number; initial: string | number };
}
const catalog = {
  resize: { label: 'Resize to width', input: 'image', output: 'image', field: { label: 'Width (px)', min: 1, max: 8192, initial: 1200 } },
  rotate: { label: 'Rotate image 90° clockwise', input: 'image', output: 'image' },
  convert: { label: 'Convert image format', input: 'image', output: 'image', field: { label: 'Format', options: ['JPEG', 'PNG', 'WebP'], initial: 'JPEG' } },
  toPdf: { label: 'Make a one-page PDF', input: 'image', output: 'pdf' },
  rotatePdf: { label: 'Rotate PDF pages 90° clockwise', input: 'pdf', output: 'pdf' },
} satisfies Record<string, Action>;
export type ActionId = keyof typeof catalog;
export const actions: Record<ActionId, Action> = catalog;
export interface Step { action: ActionId; value?: string | number }
export interface Recipe { version: 1; name: string; input: Kind; steps: Step[] }
export const compatible = (kind: Kind): ActionId[] => (Object.keys(actions) as ActionId[]).filter(id => actions[id].input === kind);

function record(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Rebuild rather than retain imported objects. Never execute strings from a recipe. */
export function parseRecipe(v: unknown): Recipe {
  if (!record(v) || v.version !== 1) throw new Error('Expected a version 1 workflow.');
  if (typeof v.name !== 'string' || !v.name.trim() || v.name.trim().length > 100) throw new Error('Give the workflow a name (1–100 characters).');
  if (v.input !== 'image' && v.input !== 'pdf') throw new Error('Choose an image or PDF as the starting type.');
  if (!Array.isArray(v.steps) || !v.steps.length || v.steps.length > 100) throw new Error('A workflow needs between 1 and 100 steps.');
  let kind: Kind = v.input;
  const steps = v.steps.map((raw, i): Step => {
    const fail = (why: string) => new Error(`Step ${i + 1}: ${why}`);
    if (!record(raw) || typeof raw.action !== 'string' || !Object.hasOwn(actions, raw.action)) throw fail('unknown action.');
    const action = raw.action as ActionId;
    const spec = actions[action];
    if (spec.input !== kind) throw fail(`${spec.label} needs ${spec.input} input, but receives ${kind}.`);
    kind = spec.output;
    const { field } = spec;
    if (!field) {
      if (raw.value !== undefined) throw fail('this action takes no value.');
      return { action };
    }
    const value = raw.value;
    if (field.options) {
      if (typeof value !== 'string' || !field.options.includes(value)) throw fail(`choose ${field.options.join(', ')}.`);
    } else if (typeof value !== 'number' || !Number.isInteger(value) || value < field.min! || value > field.max!) {
      throw fail(`${field.label} must be a whole number between ${field.min} and ${field.max}.`);
    }
    return { action, value };
  });
  return { version: 1, name: v.name.trim(), input: v.input, steps };
}
