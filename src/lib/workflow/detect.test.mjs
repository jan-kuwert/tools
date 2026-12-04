// Run: bun test src/lib/workflow/detect.test.mjs src/lib/audio.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { id3Offset, probeAudio } from '../audio.ts';
import { detectFormat } from './detect.ts';
import { executeWorkflow } from './execute.ts';

const mp3 = new Uint8Array([0xff, 0xfb, 0x90, 0]);
const flac = new Uint8Array(42);
flac.set([0x66, 0x4c, 0x61, 0x43, 0x80, 0, 0, 34]);
flac.set([0x0a, 0xc4, 0x40, 0xf0], 18);
new DataView(flac.buffer).setUint32(22, 44100);

function tagged(payload, size = 0, version = 4, footer = false) {
  const header = new Uint8Array([73, 68, 51, version, 0, footer ? 0x10 : 0,
    (size >> 21) & 127, (size >> 14) & 127, (size >> 7) & 127, size & 127]);
  const tail = footer ? new Uint8Array([51, 68, 73, ...header.subarray(3)]) : new Uint8Array();
  return new File([header, new Uint8Array(size), tail, payload], 'misleading.mp3', { type: 'audio/mpeg' });
}

test('audio bytes win over MP3 name/MIME, including tags larger than the prefix and ID3v2.4 footers', async () => {
  const files = [new File([flac], 'misleading.mp3', { type: 'audio/mpeg' }),
    tagged(flac, 32, 2), tagged(flac, 32, 3), tagged(flac, 8192), tagged(flac, 8192, 4, true)];
  for (const file of files) {
    assert.equal(await detectFormat(file), 'flac');
    const info = await probeAudio(file);
    assert.equal(info.format, 'FLAC');
    assert.equal(info.sampleRate, 44100);
    assert.equal(info.duration, 1);
  }
  for (const file of [new File([mp3], 'source.flac'), tagged(mp3, 32, 2), tagged(mp3, 8192, 3), tagged(mp3, 8192, 4, true)]) {
    assert.equal(await detectFormat(file), 'mp3');
  }
});

test('malformed, unsupported and truncated ID3 tags never imply MP3', async () => {
  const valid = new Uint8Array(await tagged(flac).arrayBuffer());
  const invalid = [valid.slice(0, 3), valid.slice(0, 9)];
  for (const [index, value] of [[3, 1], [3, 5], [4, 255], [5, 1], [6, 128], [7, 128], [8, 128], [9, 128], [9, 127]]) {
    const bytes = valid.slice();
    bytes[index] = value;
    invalid.push(bytes);
  }
  invalid.push(new Uint8Array(await tagged(flac, 0, 3, true).arrayBuffer()));
  invalid.push(new Uint8Array(await tagged(new Uint8Array(), 0, 4, true).slice(0, 19).arrayBuffer()));
  for (const bytes of invalid) {
    assert.notEqual(await detectFormat(new File([bytes], 'source.mp3', { type: 'audio/mpeg' })), 'mp3');
    assert.equal(id3Offset(bytes, bytes.length), undefined);
  }
  assert.equal(await detectFormat(new File([valid.slice(0, 10)], 'source.mp3')), 'any');
  assert.equal(await detectFormat(tagged(new Uint8Array([1, 2, 3, 4]))), 'any');
});

test('MP3 conversion runs for tagged FLAC while actual tagged MP3 passes through unchanged', async () => {
  const source = tagged(flac, 8192, 4, true);
  const passthrough = tagged(mp3, 8192, 4, true);
  const converted = new File([mp3], 'converted.mp3', { type: 'audio/mpeg' });
  const calls = [], skipped = [], successes = [], failures = [];
  await executeWorkflow([source, passthrough], {
    version: 1, name: 'MP3 export', input: 'audio', steps: [{ action: 'audioConvert', value: 'MP3' }],
  }, new AbortController().signal, {
    progress() {}, failure: (_source, message) => failures.push(message),
    skipped: (_source, _step, reason) => skipped.push(reason), success: file => successes.push(file),
  }, detectFormat, async (files, step) => {
    calls.push([files, step]);
    return [converted];
  });
  assert.deepEqual(failures, []);
  assert.deepEqual(calls, [[[source], { action: 'audioConvert', value: 'MP3' }]]);
  assert.deepEqual(skipped, ['already MP3']);
  assert.deepEqual(successes, [converted, passthrough]);
  assert.equal(successes[1], passthrough);
});
