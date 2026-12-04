// Run: node --test src/lib/resize.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = ts.transpileModule(readFileSync(new URL('./resize.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ESNext },
}).outputText;

function fixture(stored = {}, max = 500) {
  const classes = new Set(), saved = [], applied = [];
  let observer;
  let prefs = { paneSizes: { other: 160, ...stored } };
  const context = vm.createContext({
    exports: {}, require: () => ({
      loadPrefs: () => prefs,
      savePrefs: (patch) => { saved.push(patch); prefs = { ...prefs, ...patch }; },
    }),
    document: { documentElement: { classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name) } } },
    ResizeObserver: class { constructor(callback) { observer = callback; } observe() {} },
  });
  vm.runInContext(source, context);
  const handle = new EventTarget();
  handle.setPointerCapture = () => {};
  const fire = (type, props = {}) => handle.dispatchEvent(Object.assign(new Event(type), props));
  context.exports.resizable(handle, {
    key: 'sidebar', min: () => 100, max: () => max, initial: 200,
    apply: (size) => applied.push(size), fromPointer: (e) => e.clientX,
    growKey: 'ArrowRight', shrinkKey: 'ArrowLeft', container: {},
  });
  return { handle, fire, classes, saved, applied, prefs: () => prefs, limit(value) { max = value; observer(); } };
}

test('each drag commits once and losing pointer capture stops resizing', () => {
  const { fire, classes, saved, applied } = fixture();
  for (const [end, size] of [['pointerup', 250], ['pointercancel', 300], ['lostpointercapture', 350]]) {
    const count = saved.length;
    fire('pointerdown', { button: 0, pointerId: 1, clientX: 200, clientY: 0 });
    fire('pointermove', { clientX: size });
    assert.equal(classes.has('pane-resizing'), true);
    fire(end);
    assert.equal(classes.has('pane-resizing'), false);
    assert.equal(saved.length, count + 1);
    assert.equal(saved.at(-1).paneSizes.sidebar, size);
    fire('pointermove', { clientX: 400 });
    fire('pointercancel');
    fire('lostpointercapture');
    assert.equal(applied.at(-1), size);
    assert.equal(saved.length, count + 1);
  }
});

test('keyboard resizing respects limits, persists sizes and resets only its own preference', () => {
  const f = fixture();
  for (const [key, expected] of [['ArrowRight', 216], ['ArrowLeft', 200], ['Home', 100], ['ArrowLeft', 100], ['End', 500], ['ArrowRight', 500]]) {
    f.fire('keydown', { key });
    assert.equal(f.applied.at(-1), expected);
    assert.equal(Number(f.handle.ariaValueNow), expected);
  }
  assert.equal(f.prefs().paneSizes.sidebar, 500);
  f.fire('dblclick');
  assert.equal(f.applied.at(-1), 200);
  assert.equal(f.prefs().paneSizes.sidebar, undefined);
  assert.equal(f.prefs().paneSizes.other, 160);
});

test('temporary viewport constraints do not erase the saved desktop width', () => {
  const f = fixture({ sidebar: 400 }, 150);
  assert.equal(f.applied.at(-1), 150);
  assert.equal(f.handle.ariaValueMax, '150');
  f.limit(500);
  assert.equal(f.applied.at(-1), 400);
  f.limit(250);
  assert.equal(f.applied.at(-1), 250);
  f.limit(500);
  assert.equal(f.applied.at(-1), 400);
  assert.equal(f.saved.length, 0);
});
