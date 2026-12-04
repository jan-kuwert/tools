import { actions, parseRecipe, outputType, skipReason, type Recipe, type Step } from '../workflow.ts';
import { accepts, describeType, typeLabel } from './formats.ts';

export interface BatchEvents {
  progress(file: string, index: number, step: number, count: number): void;
  success(file: File, source: string): void;
  failure(source: string, message: string): void;
  /** A step left out for one file because it would not change it. */
  skipped?(source: string, step: number, reason: string): void;
}
type Item = { file: File; source: string; type: string };
type Transform = (files: File[], step: Step, signal: AbortSignal) => Promise<File[]>;

/** Stream each file through individual steps. A group action is a barrier: it runs
 * once, in selection order, after all preceding outputs are ready. */
export async function executeWorkflow(files: File[], workflow: Recipe, signal: AbortSignal, events: BatchEvents,
  identify: (f: File) => Promise<string>, transform: Transform) {
  const { steps, input } = parseRecipe(workflow);
  const pending = new Map<number, Item[]>();
  const error = (e: unknown) => e instanceof Error ? e.message : String(e);
  async function apply(items: Item[], stepIndex: number, index: number, count: number): Promise<Item[]> {
    const step = steps[stepIndex], spec = actions[step.action];
    const source = items.length === 1 ? items[0].source : `${items.length} files`;
    events.progress(items.length === 1 ? items[0].file.name : source, index, stepIndex, count);
    try {
      for (const item of items) {
        if (!accepts(spec.input, item.type)) throw new Error(`${item.file.name} is not a supported input for this step.`);
      }
      signal.throwIfAborted();
      const produced = await transform(items.map(i => i.file), step, signal);
      signal.throwIfAborted();
      const outputs: Item[] = [];
      for (const [i, file] of produced.entries()) {
        const type = await identify(file);
        const original = items.length === produced.length ? items[i] : items[0];
        const expected = outputType(original.type, step);
        if (!accepts(expected, type)) throw new Error(`Expected ${typeLabel(expected)}, got ${typeLabel(type)} for ${file.name}.`);
        outputs.push({ file, type, source: spec.output === 'same' ? original.source : source });
      }
      return outputs;
    } catch (e) {
      signal.throwIfAborted();
      events.failure(source, `Step ${stepIndex + 1} (${spec.label}): ${error(e)}`);
      return [];
    }
  }
  async function advance(item: Item, at: number, index: number, count: number): Promise<void> {
    signal.throwIfAborted();
    if (at === steps.length) return events.success(item.file, item.source);
    if (actions[steps[at].action].batch) {
      const wait = pending.get(at) ?? [];
      wait.push(item);
      pending.set(at, wait);
      return;
    }
    const reason = skipReason(item.type, steps[at]);
    if (reason) {
      events.skipped?.(item.source, at, reason);
      return advance(item, at + 1, index, count);
    }
    for (const out of await apply([item], at, index, count)) await advance(out, at + 1, index, count);
  }

  for (const [i, file] of files.entries()) {
    signal.throwIfAborted();
    let type: string;
    try {
      type = await identify(file);
      if (!accepts(input, type)) throw new Error(`Expected ${describeType(input)}, but the file contents look like ${type === 'any' ? 'an unrecognized format' : typeLabel(type)}.`);
    } catch (e) {
      events.failure(file.name, error(e));
      continue;
    }
    await advance({ file, type, source: file.name }, 0, i, files.length);
  }
  for (const [at, items] of pending) {
    signal.throwIfAborted();
    pending.delete(at);
    const outputs = await apply(items, at, 0, 1);
    for (const [i, out] of outputs.entries()) await advance(out, at + 1, i, outputs.length);
  }
}
