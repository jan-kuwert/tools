// On an Astro dev origin: await (await import('<base>/src/lib/workflow/audio.browser.mjs')).default()
import { encodeWav } from '../audio';
import { runAudio } from './audio-run';
import { API_URL } from '../api';

export default async function checkWorkflowAudio() {
  const assert = (ok, message) => { if (!ok) throw new Error(message); };
  const rejects = async (promise, pattern) => {
    try { await promise; } catch (e) { assert(pattern.test(e.message), e.message); return; }
    throw new Error(`Expected rejection matching ${pattern}`);
  };
  const rate = 16000, signal = new AbortController().signal;
  const samples = new Float32Array(rate * 2);
  samples.fill(0.5, rate / 2, rate * 1.5);
  const input = new File([encodeWav([samples], rate)], 'source.wav', { type: 'audio/wav' });
  const run = async (action, value, file = input) => (await runAudio([file], { action, value }, signal))[0];
  const pcm = async f => new Int16Array(await f.arrayBuffer(), 44);
  const kept = await run('audioTrim', '.5, 1.5');
  const cut = await run('audioCut', '.5, 1.5');
  assert((await pcm(kept)).length === rate && (await pcm(kept)).every(x => x > 15000), 'trim keeps the tone');
  assert((await pcm(cut)).length === rate && (await pcm(cut)).every(x => !x), 'cut joins both silent ends');
  const fade = await pcm(await run('audioFade', '.2, .3', kept));
  assert(!fade[0] && !fade.at(-1) && fade[rate / 2] > 15000 && fade[rate / 10] > 7000 && fade[rate / 10] < 9000, 'fade envelope');
  const stripped = await pcm(await run('audioSilence'));
  assert(stripped.length === rate * 1.2 && !stripped[0] && stripped[rate / 2] > 15000, 'silence detection preserves the padding');
  for (const fmt of ['WAV', 'OGG', 'MP3']) {
    const file = await run('audioConvert', fmt);
    const decoded = await new OfflineAudioContext(1, 1, rate).decodeAudioData(await file.arrayBuffer());
    assert(file.name === `source.${fmt.toLowerCase()}` && Math.abs(decoded.duration - 2) < 0.1, `decodable ${fmt} output`);
  }
  await rejects(run('audioTrim', '1,0'), /sample/);
  await rejects(run('audioCut', '0,2'), /whole file/);
  await rejects(run('audioFade', '2,1'), /longer/);
  await rejects(run('audioConvert', 'AAC'), /format/);
  await rejects(runAudio([input, input], { action: 'audioTrim' }, signal), /one audio file/);
  await rejects(runAudio([input], { action: 'audioSilence' }, AbortSignal.abort()), /Cancelled/);

  if (!API_URL) {
    await rejects(run('audioCloud', 'FLAC'), /not configured/);
    return 'PASS: audio edits, all local encoders, validation and unconfigured cloud';
  }
  // Capture the raw upload at the network boundary: never send media to the configured endpoint.
  const { confirm, XMLHttpRequest: XHR } = window;
  const expected = new Uint8Array(await input.arrayBuffer());
  let allowed = false, prompts = 0, uploads = 0;
  try {
    window.confirm = text => { assert(text.includes(input.name), 'name shown before upload'); prompts++; return allowed; };
    window.XMLHttpRequest = class {
      upload = {};
      open(method, url) { assert(method === 'POST' && url === `${API_URL}/v1/audio/convert?format=flac`, 'cloud destination'); }
      async send(body) {
        uploads++;
        const same = body.type === 'application/octet-stream' && body.size === input.size &&
          new Uint8Array(await body.arrayBuffer()).every((v, i) => v === expected[i]);
        this.status = same ? 200 : 415;
        this.response = new Blob(['mock FLAC'], { type: 'audio/flac' });
        this.onload();
      }
    };
    await rejects(run('audioCloud', 'FLAC'), /declined/);
    assert(!uploads, 'declined file was never sent');
    allowed = true;
    const result = await run('audioCloud', 'FLAC');
    assert(result.name === 'source.flac' && result.type === 'audio/flac', 'cloud response becomes the output');
    allowed = false;
    await rejects(run('audioCloud', 'FLAC'), /declined/);
    assert(prompts === 3 && uploads === 1, 'consent must not persist');
  } finally { window.confirm = confirm; window.XMLHttpRequest = XHR; }
  return 'PASS: audio edits, all local encoders, validation and per-upload cloud consent';
}
