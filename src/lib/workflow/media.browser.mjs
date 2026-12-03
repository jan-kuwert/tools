// On the Astro dev origin: await (await import('./src/lib/workflow/media.browser.mjs')).default()
import { loadPdf } from '../pdf';
import { runMedia } from './media-run';

export default async function checkMedia() {
  const signal = new AbortController().signal;
  const run = (action, files, value) => runMedia(files, { action, value }, signal);
  const assert = (ok, message) => { if (!ok) throw new Error(message); };
  const expectError = async (fn, re) => {
    try { await fn(); } catch (e) { if (re.test(e.message)) return; throw e; }
    throw new Error(`Expected failure: ${re}`);
  };
  const svg = new File(['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2"><path fill="red" d="M0 0H1V1H0z"/></svg>'], 'corner.svg');
  const [png] = await run('rasterizeSvg', [svg], 12);
  const [horizontal] = await run('flip', [png], 'Horizontal');
  const [vertical] = await run('flip', [horizontal], 'Vertical');
  const [corner] = await run('crop', [vertical], '6,6,6,6');
  const [merged] = await run('mergeImages', [corner, png], 'Row');
  const bitmap = await createImageBitmap(merged);
  try {
    assert(bitmap.width === 18 && bitmap.height === 12, 'Merged dimensions');
    const canvas = Object.assign(document.createElement('canvas'), { width: 18, height: 12 });
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    for (const [x, y] of [[1, 4], [7, 1]]) assert(ctx.getImageData(x, y, 1, 1).data.join() === '255,0,0,255', 'Flip, crop or layout lost the red corner');
    assert(ctx.getImageData(7, 10, 1, 1).data[3] === 0, 'Lost transparency');
  } finally { bitmap.close(); }
  const [webp] = await run('compressImage', [merged], 60);
  assert(webp.type === 'image/webp', 'Compressed image is WebP');
  const [jpg] = await run('convert', [webp], 'JPEG');
  const [noop] = await run('convert', [jpg], 'JPEG');
  assert((await noop.bytes()).join() === (await jpg.bytes()).join(), 'No-op conversion changed original bytes');
  const [resized] = await run('resize', [jpg], 6);
  const [rotated] = await run('rotate', [resized]);
  const [pdf] = await run('imagesToPdf', [png, rotated, merged]);
  const [reordered] = await run('reorderPdf', [pdf], '3,1-2');
  const [turned] = await run('rotateSelectedPdf', [reordered], '2');
  const [extracted] = await run('extractPdf', [turned], '2,1,1');
  const [pruned] = await run('deletePdf', [extracted], '2');
  const parts = await run('splitPdf', [pruned], 'each');
  assert(parts.length === 2 && parts[0].name !== parts[1].name, 'Split outputs must be distinct files');
  const [single] = await run('toPdf', [rotated]);
  const [joined] = await run('mergePdf', [...parts, single]);
  const [result] = await run('rotatePdf', [joined]);
  const [optimized] = await run('optimizePdf', [result]);
  assert(optimized.size <= result.size, 'Optimizer must not enlarge output');
  const { doc } = await loadPdf(optimized);
  assert(doc.getPages().map(p => [p.getWidth(), p.getHeight(), p.getRotation().angle].join()).join(';') ===
    '12,12,180;18,12,90;4,6,90', 'Wrong output page dimensions, order or rotation');
  await expectError(() => run('crop', [png], '11,0,2,2'), /fit inside/);
  await expectError(() => run('deletePdf', [pdf], '1-'), /one page must remain/);
  await expectError(() => run('reorderPdf', [pdf], '3,3,1'), /exactly once/);
  await expectError(() => run('extractPdf', [pdf], '4'), /outside/);
  const { API_URL } = await import('../api');
  if (!API_URL) await expectError(() => run('removeBackground', [png]), /not configured/);
  else {
    // Nothing leaves the browser. Approve once, then decline the same file on a second run.
    const original = { confirm: window.confirm, xhr: window.XMLHttpRequest };
    let asks = 0, requests = 0;
    try {
      window.confirm = () => ++asks === 1;
      window.XMLHttpRequest = class {
        upload = {};
        open(method, url) { assert(method === 'POST' && url.endsWith('/v1/remove-background'), 'Wrong endpoint'); }
        send(body) {
          assert(asks === 1 && body.type === 'image/png', 'Sent without confirmation or with wrong MIME type');
          requests++;
          this.status = 200;
          this.response = png;
          this.onload();
        }
      };
      const [cutout] = await run('removeBackground', [png]);
      assert(cutout.name.endsWith('-no-background.png'), 'Cloud output name');
      await expectError(() => run('removeBackground', [png]), /declined/);
      assert(asks === 2 && requests === 1, 'Every upload needs fresh consent');
    } finally { window.confirm = original.confirm; window.XMLHttpRequest = original.xhr; }
  }
  return 'PASS: image pixels, formats, pass-through bytes, PDF page order/rotation, split/merge, optimization and invalid parameters';
}
