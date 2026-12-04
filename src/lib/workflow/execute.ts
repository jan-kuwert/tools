import { actions, parseRecipe, outputType, skipReason, type Recipe, type Step } from '../workflow.ts';
import { accepts, describeType, typeLabel } from './formats.ts';

/** One file on its way through the chain. Selected files have the id of their position in the selection;
 * `origin` lists the selected files it came from (several after a whole-batch step). */
export interface Tracked { id: number; name: string; origin: number[] }
export interface BatchEvents {
  progress(file: string, index: number, step: number, count: number): void;
  success(file: File, source: string, item?: Tracked): void;
  failure(source: string, message: string, items?: Tracked[]): void;
  /** A step left out for one file because it would not change it. */
  skipped?(source: string, step: number, reason: string): void;
  /** Files reached a step: they are being processed there, or wait for the rest of the batch. */
  at?(items: Tracked[], step: number, state: 'running' | 'waiting'): void;
  /** Files were replaced by outputs with new ids (a step that splits or combines files). */
  left?(ids: number[]): void;
}
type Item = { file: File; source: string; type: string; id: number; origin: number[] };
type Transform = (files: File[], step: Step, signal: AbortSignal) => Promise<File[]>;

/** Stream each file through individual steps. A group action is a barrier: it runs
 * once, in selection order, after all preceding outputs are ready. */
export async function executeWorkflow(files: File[], workflow: Recipe, signal: AbortSignal, events: BatchEvents,
  identify: (f: File) => Promise<string>, transform: Transform) {
  const { steps, input } = parseRecipe(workflow);
  const pending = new Map<number, Item[]>();
  let nextId = files.length;
  const error = (e: unknown) => e instanceof Error ? e.message : String(e);
  const tracked = (items: Item[]): Tracked[] => items.map(({ id, file, origin }) => ({ id, name: file.name, origin }));
  async function apply(items: Item[], stepIndex: number, index: number, count: number): Promise<Item[]> {
    const step = steps[stepIndex], spec = actions[step.action];
    const source = items.length === 1 ? items[0].source : `${items.length} files`;
    events.at?.(tracked(items), stepIndex, 'running');
    events.progress(items.length === 1 ? items[0].file.name : source, index, stepIndex, count);
    try {
      for (const item of items) {
        if (!accepts(spec.input, item.type)) throw new Error(`${item.file.name} is not a supported input for this step.`);
      }
      signal.throwIfAborted();
      const produced = await transform(items.map(i => i.file), step, signal);
      signal.throwIfAborted();
      const same = items.length === produced.length;
      const origin = [...new Set(items.flatMap(i => i.origin))];
      const outputs: Item[] = [];
      for (const [i, file] of produced.entries()) {
        const type = await identify(file);
        const original = same ? items[i] : items[0];
        const expected = outputType(original.type, step);
        if (!accepts(expected, type)) throw new Error(`Expected ${typeLabel(expected)}, got ${typeLabel(type)} for ${file.name}.`);
        outputs.push({
          file, type, source: spec.output === 'same' ? original.source : source,
          id: same ? original.id : nextId++, origin: same ? original.origin : origin,
        });
      }
      if (!same) {
        events.left?.(items.map(i => i.id));
        // Keep unstarted branches tracked so cancellation can return their inputs.
        events.at?.(tracked(outputs), stepIndex + 1, 'waiting');
      }
      return outputs;
    } catch (e) {
      signal.throwIfAborted();
      events.failure(source, `Step ${stepIndex + 1} (${spec.label}): ${error(e)}`, tracked(items));
      return [];
    }
  }
  async function advance(item: Item, at: number, index: number, count: number): Promise<void> {
    signal.throwIfAborted();
    if (at === steps.length) return events.success(item.file, item.source, tracked([item])[0]);
    if (actions[steps[at].action].batch) {
      const wait = pending.get(at) ?? [];
      wait.push(item);
      pending.set(at, wait);
      events.at?.(tracked([item]), at, 'waiting');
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
    const item = { file, source: file.name, type: '', id: i, origin: [i] };
    try {
      item.type = await identify(file);
      if (!accepts(input, item.type)) throw new Error(`Expected ${describeType(input)}, but the file contents look like ${item.type === 'any' ? 'an unrecognized format' : typeLabel(item.type)}.`);
    } catch (e) {
      events.failure(file.name, error(e), tracked([item]));
      continue;
    }
    await advance(item, 0, i, files.length);
  }
  // A later whole-batch step only runs once every earlier one has passed its files on.
  for (let at = 0; at < steps.length; at++) {
    const items = pending.get(at);
    if (!items) continue;
    signal.throwIfAborted();
    pending.delete(at);
    const outputs = await apply(items, at, 0, 1);
    for (const [i, out] of outputs.entries()) await advance(out, at + 1, i, outputs.length);
  }
}
