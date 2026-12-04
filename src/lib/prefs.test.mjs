// Run: node --test src/lib/prefs.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const source = ts.transpileModule(readFileSync(new URL('./prefs.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ESNext },
}).outputText;

function fixture(value = '{}', blocked = false) {
  const localStorage = {
    getItem() { if (blocked) throw new Error('Blocked'); return value; },
    setItem(_key, next) { if (blocked) throw new Error('Blocked'); value = next; },
    removeItem() { if (blocked) throw new Error('Blocked'); value = null; },
  };
  const document = { documentElement: { dataset: { theme: 'dark' } } };
  const context = vm.createContext({ exports: {}, localStorage, document });
  vm.runInContext(source, context);
  return { ...context.exports, document, read: () => JSON.parse(value ?? '{}') };
}

const plain = (value) => JSON.parse(JSON.stringify(value));

test('corrupt preferences never break app initialization', () => {
  for (const value of ['null', '[]', '1', 'true', '"dark"', '{']) {
    assert.deepEqual(plain(fixture(value).loadPrefs()), {});
  }
  const prefs = fixture(JSON.stringify({
    theme: 'old-theme', imageFormat: 'bad"selector', imageQuality: -10,
    editorRatio: 'bad"selector', editorSize: 123,
    paneSizes: { sidebar: 320, invalid: 'wide', negative: -1, empty: null },
  })).loadPrefs();
  assert.deepEqual(plain(prefs), { paneSizes: { sidebar: 320 } });
});

test('valid preferences survive partial saves and reset', () => {
  const stored = { theme: 'dark', imageFormat: 'image/webp', imageQuality: 82, editorRatio: '4:3', editorSize: '1920', paneSizes: { sidebar: 320 } };
  const prefs = fixture(JSON.stringify(stored));
  assert.deepEqual(plain(prefs.loadPrefs()), stored);
  assert.equal(prefs.savePrefs({ theme: 'light' }), true);
  assert.deepEqual(prefs.read(), { ...stored, theme: 'light' });
  assert.equal(prefs.resetPrefs(), true);
  assert.deepEqual(prefs.read(), {});
  assert.equal(prefs.document.documentElement.dataset.theme, undefined);
});

test('unavailable storage is reported without breaking theme or pane controls', () => {
  const prefs = fixture('{}', true);
  assert.deepEqual(plain(prefs.loadPrefs()), {});
  assert.equal(prefs.savePrefs({ theme: 'light' }), false);
  prefs.applyTheme('light');
  assert.equal(prefs.document.documentElement.dataset.theme, 'light');
  assert.equal(prefs.resetPrefs(), false);
  assert.equal(prefs.document.documentElement.dataset.theme, undefined);
});
