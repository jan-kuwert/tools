import assert from 'node:assert/strict';
import test from 'node:test';
import { actions, compatible, inputGroups, outputType, parseRecipe } from './workflow.ts';
import { tools } from '../tools.ts';
import { executeWorkflow } from './workflow/execute.ts';

const example = { version: 1, name: 'Photo scans', input: 'image', steps: [
  { action: 'resize', value: 1200 }, { action: 'convert', value: 'PNG' },
  { action: 'toPdf' }, { action: 'rotatePdf' },
] };

test('portable recipe round-trips with its parameters and step order', () => {
  assert.deepEqual(parseRecipe(JSON.parse(JSON.stringify(example))), example);
  assert.ok(compatible('pdf').includes('rotatePdf'));
  assert.ok(!compatible('image').includes('rotatePdf'));
});

test('drafts keep mismatched or empty chains for later editing, but still reject unsafe values', () => {
  const broken = { ...example, input: 'pdf', steps: [...example.steps, { action: 'resize', value: 0 }] };
  assert.throws(() => parseRecipe(broken), /Step 1/);
  assert.deepEqual(parseRecipe(broken, { draft: true }), broken);
  assert.deepEqual(parseRecipe({ ...example, steps: [] }, { draft: true }).steps, []);
  assert.throws(() => parseRecipe({ ...example, steps: [{ action: 'eval' }] }, { draft: true }), /unknown action/);
  assert.throws(() => parseRecipe({ ...example, steps: [{ action: 'resize', value: { x: 1 } }] }, { draft: true }), /Step 1/);
});

test('every hub tool has a reachable workflow action, including both cloud tools', () => {
  const expected = tools.filter(t => t.category !== 'workflows');
  const types = inputGroups.flatMap(g => [g.value, ...g.formats.map(f => f.value)]);
  const reachable = new Set(types.flatMap(compatible).map(id => actions[id].tool));
  assert.deepEqual(expected.filter(t => !reachable.has(t.slug)).map(t => t.slug), []);
  assert.deepEqual(expected.filter(t => t.mode === 'cloud').map(t => t.slug).sort(),
    Object.values(actions).filter(a => a.cloud).map(a => a.tool).sort());
});

test('specific formats, preserving steps and a narrowed extraction can be chained', () => {
  assert.equal(outputType('svg', { action: 'resize', value: 128 }), 'png');
  assert.equal(outputType('jpeg', { action: 'flip', value: 'Horizontal' }), 'jpeg');
  assert.equal(outputType('audio', { action: 'audioConvert', value: 'MP3' }), 'mp3');
  assert.ok(compatible('image').includes('removeBackground'));
  assert.ok(compatible('svg').includes('rasterizeSvg') && !compatible('jpeg').includes('rasterizeSvg'));
  const workflow = { ...example, input: 'zip', steps: [{ action: 'extract' },
    { action: 'checkType', value: 'Images' }, { action: 'flip', value: 'Vertical' }] };
  assert.deepEqual(parseRecipe(workflow), workflow);
  assert.throws(() => parseRecipe({ ...workflow, steps: workflow.steps.slice(1) }), /Step 1/);
});

test('chain fans out, processes compatible outputs, then collects them in order', async () => {
  const actionCalls = [], successes = [], failures = [];
  const file = (name, type) => new File(['x'], name, { type });
  const workflow = { ...example, input: 'zip', steps: [
    { action: 'extract' }, { action: 'checkType', value: 'Images' },
    { action: 'flip', value: 'Horizontal' }, { action: 'imagesToPdf' }, { action: 'rotatePdf' },
  ] };
  const apply = async (files, step) => {
    actionCalls.push([step.action, files.map(f => f.name)]);
    if (step.action === 'extract') return [file('a', 'jpeg'), file('b', 'txt'), file('c', 'png')];
    if (step.action === 'imagesToPdf') return [file('combined.pdf', 'pdf')];
    return files;
  };
  await executeWorkflow([file('photos.zip', 'zip')], workflow, new AbortController().signal,
    { progress() {}, failure: (_source, e) => failures.push(e), success: f => successes.push(f.name) }, async f => f.type, apply);
  assert.deepEqual(actionCalls.filter(([id]) => id === 'imagesToPdf'), [['imagesToPdf', ['a', 'c']]]);
  assert.deepEqual(successes, ['combined.pdf']);
  assert.equal(failures.length, 1);
  assert.match(failures[0], /Step 2.*b/);
});

test('steps that would not change a file are skipped and reported', async () => {
  const calls = [], skipped = [], successes = [];
  const file = (name, type) => new File(['x'], name, { type });
  const workflow = { ...example, input: 'image', steps: [{ action: 'convert', value: 'JPEG' }, { action: 'gzip' }] };
  await executeWorkflow([file('a.jpeg', 'jpeg'), file('b.png', 'png')], workflow, new AbortController().signal, {
    progress() {}, failure() {}, success: f => successes.push(f.name),
    skipped: (source, step, reason) => skipped.push([source, step, reason]),
  }, async f => f.type, async (files, step) => {
    calls.push([step.action, files.map(f => f.name)]);
    return step.action === 'convert' ? [file('b.jpeg', 'jpeg')] : [file(`${files[0].name}.gz`, 'gzip')];
  });
  assert.deepEqual(calls, [['gzip', ['a.jpeg']], ['convert', ['b.png']], ['gzip', ['b.jpeg']]]);
  assert.deepEqual(skipped, [['a.jpeg', 0, 'already JPEG']]);
  assert.deepEqual(successes, ['a.jpeg.gz', 'b.jpeg.gz']);
});

test('every edge in the chain is checked, including the first', () => {
  assert.throws(() => parseRecipe({ ...example, input: 'pdf' }), /Step 1/);
  assert.throws(() => parseRecipe({ ...example, steps: [...example.steps, { action: 'rotate' }] }), /Step 5/);
});

test('malformed recipes and invalid options are rejected before use', () => {
  for (const patch of [{ version: 2 }, { name: ' ' }, { steps: [] }, { input: 'file' }])
    assert.throws(() => parseRecipe({ ...example, ...patch }));
  for (const step of [null, { action: 'constructor' }, { action: 'rotate', value: 12 },
    { action: 'convert', value: 'BMP' }, ...[0, 1.5, '20', 8193, NaN].map(value => ({ action: 'resize', value }))])
    assert.throws(() => parseRecipe({ ...example, steps: [step] }), /Step 1/);
});
