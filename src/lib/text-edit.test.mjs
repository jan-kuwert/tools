// Run: node --test src/lib/text-edit.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { textEdits } from './text-edit.ts';

test('line edits keep CRLF endings and the final newline', () => {
  assert.equal(textEdits.sort('b10\r\na\r\nb2\r\n'), 'a\r\nb2\r\nb10\r\n');
  assert.equal(textEdits.unique('x\ny\nx'), 'x\ny');
  assert.equal(textEdits['no-empty']('a\n\n  \nb\n'), 'a\nb\n');
  assert.equal(textEdits.trim('a  \nb\t\n'), 'a\nb\n');
});
