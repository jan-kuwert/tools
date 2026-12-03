import assert from 'node:assert/strict';
import test from 'node:test';
import { compatible, parseRecipe } from './workflow.ts';

const example = { version: 1, name: 'Photo scans', input: 'image', steps: [
  { action: 'resize', value: 1200 }, { action: 'convert', value: 'PNG' },
  { action: 'toPdf' }, { action: 'rotatePdf' },
] };

test('portable recipe round-trips with its parameters and step order', () => {
  assert.deepEqual(parseRecipe(JSON.parse(JSON.stringify(example))), example);
  assert.deepEqual(compatible('pdf'), ['rotatePdf']);
  assert.ok(!compatible('image').includes('rotatePdf'));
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
