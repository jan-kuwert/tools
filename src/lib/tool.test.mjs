// Run: node --test src/lib/tool.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = ts.transpileModule(readFileSync(new URL('./tool.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ESNext },
}).outputText;

function fixture(options) {
  class Element extends EventTarget {
    hidden = true;
    dataset = {};
    style = { setProperty() {} };
    classList = { toggle() {}, add() {}, remove() {} };
    children = [];
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; }
    removeAttribute() {}
    querySelector() { return new Element(); }
    focus() {}
    reportValidity() { return this.valid !== false; }
  }
  const nodes = Object.fromEntries(['tool', 'input', 'drop', 'files', 'options', 'run', 'cancel', 'clear', 'status', 'progress', 'results', 'consent'].map((key) => [`[data-${key}]`, new Element()]));
  nodes['[data-tool]'].querySelector = (selector) => nodes[selector];
  nodes['[data-input]'].multiple = true;
  const document = Object.assign(new EventTarget(), { querySelector: (selector) => nodes[selector], createElement: () => new Element() });
  const window = {};
  const context = vm.createContext({ exports: {}, require: () => ({ saveBarFor: () => new Element() }), document, window, parent: window, AbortController, DOMException, Blob, console, setTimeout, URL });
  vm.runInContext(source, context);
  return { ...Object.fromEntries(Object.entries(nodes).map(([key, value]) => [key.slice(6, -1), value])), api: context.exports.createTool(options) };
}
const file = (name) => ({ name, size: 1 });
const result = [{ name: 'out.txt', blob: new Blob(['output']) }];

test('native form constraints prevent processing invalid options', async () => {
  let runs = 0;
  const f = fixture({ run: async () => { runs++; return result; } });
  f.api.setFiles([file('input')]);
  f.options.valid = false;
  await f.run.onclick();
  assert.equal(runs, 0);
  assert.equal(f.results.hidden, true);
});

test('cancelled work cannot publish a late result', async () => {
  let finish;
  const f = fixture({ run: () => new Promise((resolve) => { finish = resolve; }) });
  f.api.setFiles([file('input')]);
  const pending = f.run.onclick();
  f.cancel.onclick();
  finish(result);
  await pending;
  assert.equal(f.results.hidden, true);
  assert.equal(f.status.textContent, 'Cancelled.');
  assert.equal(f.run.disabled, false);
});

test('replacing inputs cancels the old run and prevents overlapping work', async () => {
  let finish, context, runs = 0;
  const f = fixture({ run: (_files, ctx) => {
    runs++;
    context = ctx;
    return new Promise((resolve) => { finish = resolve; });
  } });
  f.api.setFiles([file('old')]);
  const pending = f.run.onclick();
  f.api.setFiles([file('new')]);
  assert.equal(context.signal.aborted, true);
  assert.equal(f.run.disabled, true);
  context.progress('stale progress');
  assert.notEqual(f.status.textContent, 'stale progress');
  await f.run.onclick();
  assert.equal(runs, 1);
  finish(result);
  await pending;
  assert.equal(f.results.hidden, true);
  assert.equal(f.api.files()[0].name, 'new');
  const next = f.run.onclick();
  finish(result);
  await next;
  assert.equal(runs, 2);
  assert.equal(f.results.hidden, false);
});

test('overlapping cloud clicks share one consent dialog and cancellation never uploads', async () => {
  let runs = 0, dialogs = 0;
  const f = fixture({ cloud: true, run: async () => { runs++; return result; } });
  f.consent.showModal = () => dialogs++;
  f.api.setFiles([file('input')]);
  const pending = f.run.onclick();
  await f.run.onclick();
  assert.equal(dialogs, 1);
  f.consent.returnValue = 'cancel';
  f.consent.dispatchEvent(new Event('close'));
  await pending;
  assert.equal(runs, 0);
  assert.equal(f.run.disabled, false);
});
