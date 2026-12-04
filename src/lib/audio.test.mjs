// Run: bun test src/lib/audio.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { encodeLossy } from './audio.ts';

const require = createRequire(import.meta.url);

test('cancelling during the last encoding chunk does not publish an MP3', async () => {
  const controller = new AbortController();
  const wasm = new Uint8Array(readFileSync(require.resolve('wasm-media-encoders/wasm/mp3')));
  await assert.rejects(
    encodeLossy([new Float32Array(1152)], { format: 'mp3', sampleRate: 44100, channels: 1, kbps: 128 }, wasm, controller.signal, () => controller.abort()),
    { name: 'AbortError' },
  );
});
