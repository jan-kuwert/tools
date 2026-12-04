import type { ImageType, Rect } from '../image';
import { replaceExt, sniff, throwIfAborted, tick, UserError } from '../tool';
import { mediaCatalog } from './media-catalog';
import type { Step } from './types';

const MB = 1024 * 1024;
const formats: Record<string, ImageType> = { JPEG: 'image/jpeg', PNG: 'image/png', WebP: 'image/webp' };
const pdfType = 'application/pdf';
const asPdf = (bytes: BlobPart, name: string) => new File([bytes], replaceExt(name, 'pdf'), { type: pdfType });
const aspectHeight = (width: number, w: number, h: number) => Math.max(1, Math.round(width * h / w));

function cropRect(value: string, w: number, h: number): Rect {
  const ratio = /^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/.exec(value.trim());
  if (ratio) {
    const r = Number(ratio[1]) / Number(ratio[2]);
    if (!(r > 0 && Number.isFinite(r))) throw new UserError('Enter a positive aspect ratio, e.g. 16:9.');
    const width = Math.max(1, Math.min(w, Math.round(h * r)));
    const height = Math.max(1, Math.min(h, Math.round(w / r)));
    return { x: Math.floor((w - width) / 2), y: Math.floor((h - height) / 2), w: width, h: height };
  }
  const parts = value.split(',').map(p => p.trim());
  if (parts.length !== 4 || parts.some(p => !/^\d+$/.test(p))) throw new UserError('Enter a ratio, or x, y, width, height in whole pixels.');
  const [x, y, width, height] = parts.map(Number);
  if (!width || !height || x + width > w || y + height > h) throw new UserError(`The crop must fit inside the ${w} × ${h} image.`);
  return { x, y, w: width, h: height };
}

async function imageEdit(file: File, step: Step, signal: AbortSignal) {
  const { canvasOf, decodeImage, drawImage, encodeCanvas, EXT, imageKind, rasterizeSvg, svgSize } = await import('../image');
  const kind = await imageKind(file);
  throwIfAborted(signal);
  const out = (blob: Blob, type: ImageType) => new File([blob], replaceExt(file.name, EXT[type]), { type });
  if (step.action === 'rasterizeSvg') {
    if (kind !== 'svg') throw new UserError('Choose an SVG to rasterize.');
    const [w, h] = await svgSize(file);
    const width = Number(step.value);
    const canvas = await rasterizeSvg(file, width, aspectHeight(width, w, h));
    return out(await encodeCanvas(canvas, 'image/png'), 'image/png');
  }
  const { bitmap, type } = await decodeImage(file);
  try {
    throwIfAborted(signal);
    let { width: w, height: h } = bitmap;
    let canvas: HTMLCanvasElement;
    let target = type, quality = 0.92;
    switch (step.action) {
      case 'resize':
      case 'convert':
      case 'compressImage':
        if (step.action === 'resize') {
          w = Number(step.value);
          h = aspectHeight(w, bitmap.width, bitmap.height);
        } else if (step.action === 'convert') target = formats[String(step.value)];
        else { target = 'image/webp'; quality = Number(step.value) / 100; }
        if (step.action !== 'compressImage' && kind !== 'svg' && type === target && w === bitmap.width) return out(file, type);
        canvas = drawImage(bitmap, w, h, target === 'image/jpeg' ? '#fff' : undefined);
        break;
      case 'crop': {
        const crop = cropRect(String(step.value), w, h);
        canvas = drawImage(bitmap, crop.w, crop.h, undefined, crop);
        break;
      }
      case 'rotate':
      case 'flip': {
        const rotate = step.action === 'rotate';
        canvas = canvasOf(rotate ? h : w, rotate ? w : h);
        const ctx = canvas.getContext('2d')!;
        if (rotate) ctx.setTransform(0, 1, -1, 0, h, 0);
        else if (step.value === 'Horizontal') ctx.setTransform(-1, 0, 0, 1, w, 0);
        else ctx.setTransform(1, 0, 0, -1, 0, h);
        ctx.drawImage(bitmap, 0, 0);
        break;
      }
      default: throw new UserError('Unknown image edit.');
    }
    return out(await encodeCanvas(canvas, target, quality), target);
  } finally { bitmap.close(); }
}

async function mergeImages(files: File[], layout: string, signal: AbortSignal) {
  if (files.length < 2) throw new UserError('Choose at least two images to merge.');
  const { canvasOf, decodeImage, encodeCanvas, MAX_PIXELS } = await import('../image');
  const { bounds, layoutRow, layoutColumn, layoutGrid } = await import('../arrange');
  const bitmaps: ImageBitmap[] = [];
  try {
    // The final layout cannot be smaller than the sum of its non-overlapping image areas.
    let pixels = 0;
    for (const file of files) {
      throwIfAborted(signal);
      const { bitmap } = await decodeImage(file);
      bitmaps.push(bitmap);
      pixels += bitmap.width * bitmap.height;
      if (pixels > MAX_PIXELS) throw new UserError('The merged image exceeds 16.7 megapixels. Resize the inputs first.');
    }
    const sizes = bitmaps.map((b): [number, number] => [b.width, b.height]);
    const boxes = layout === 'Grid' ? layoutGrid(sizes, Math.ceil(Math.sqrt(sizes.length)), 0, 'center') :
      (layout === 'Row' ? layoutRow : layoutColumn)(sizes, 0, 'center');
    const { x, y, w, h } = bounds(boxes);
    if (w * h > MAX_PIXELS) throw new UserError('This layout exceeds 16.7 megapixels. Resize the inputs first.');
    throwIfAborted(signal);
    const canvas = canvasOf(w, h);
    const ctx = canvas.getContext('2d')!;
    boxes.forEach((box, i) => ctx.drawImage(bitmaps[i], box.x - x, box.y - y));
    return new File([await encodeCanvas(canvas, 'image/png')], 'merged.png', { type: 'image/png' });
  } finally { bitmaps.forEach(b => b.close()); }
}

async function imagesToPdf(files: File[], signal: AbortSignal) {
  if (files.length > 100) throw new UserError('Choose at most 100 images for one PDF.');
  const { PDFDocument } = await import('@cantoo/pdf-lib');
  const { decodeImage, drawImage, encodeCanvas, imageKind } = await import('../image');
  const { readExif } = await import('../metadata');
  const doc = await PDFDocument.create();
  for (const file of files) {
    throwIfAborted(signal);
    const kind = await imageKind(file);
    const { bitmap } = await decodeImage(file);
    try {
      const { width, height } = bitmap;
      // Reuse JPEG/PNG bytes unless we must bake the displayed EXIF orientation into the pixels.
      const direct = (kind === 'jpeg' || kind === 'png') && !(await readExif(file));
      throwIfAborted(signal);
      const blob = direct ? file : await encodeCanvas(drawImage(bitmap, width, height), 'image/png');
      const bytes = await blob.arrayBuffer();
      const embedded = direct && kind === 'jpeg' ? await doc.embedJpg(bytes) : await doc.embedPng(bytes);
      doc.addPage([width, height]).drawImage(embedded, { x: 0, y: 0, width, height });
    } finally { bitmap.close(); }
  }
  return asPdf(await doc.save() as BlobPart, files.length === 1 ? files[0].name : 'images.pdf');
}

async function removeBackground(file: File, signal: AbortSignal, confirmed: boolean) {
  if (file.size > 20 * MB) throw new UserError('The image exceeds 20 MB.');
  const { imageKind, svgSize, rasterizeSvg, encodeCanvas } = await import('../image');
  const kind = await imageKind(file);
  if (!kind) throw new UserError('Choose a JPEG, PNG, WebP or SVG image.');
  const { API_URL, uploadForResult } = await import('../api');
  if (!API_URL) throw new UserError('The cloud service is not configured on this site.');
  throwIfAborted(signal);
  const payload = kind === 'svg'
    ? await encodeCanvas(await rasterizeSvg(file, ...await svgSize(file)), 'image/png')
    : file.slice(0, file.size, `image/${kind}`);
  if (payload.size > 20 * MB) throw new UserError('The rasterized image exceeds the 20 MB upload limit.');
  throwIfAborted(signal);
  if (!confirmed && !window.confirm(`Upload ${kind === 'svg' ? 'a PNG rendering of ' : ''}“${file.name}” to the server in Belgium (EU) to remove its background?`)) throw new UserError('Upload declined. No file was sent.');
  const blob = await uploadForResult('/v1/remove-background', payload, {
    signal, messages: { 413: 'The image exceeds 20 MB.', 415: 'Unsupported image format.', 422: 'The image may be damaged or larger than 24 megapixels.' },
  });
  if (await sniff(blob) !== 'png') throw new UserError('The cloud service did not return a PNG.');
  return new File([blob], file.name.replace(/\.[^./]*$/, '') + '-no-background.png', { type: 'image/png' });
}

async function optimizePdf(file: File, signal: AbortSignal) {
  const [{ default: createQpdf }, { default: wasmUrl }] = await Promise.all([
    import('@neslinesli93/qpdf-wasm'), import('@neslinesli93/qpdf-wasm/dist/qpdf.wasm?url'),
  ]);
  const qpdf = await createQpdf({ locateFile: () => wasmUrl });
  const fs = qpdf.FS as typeof qpdf.FS & { writeFile(path: string, data: Uint8Array): void; unlink(path: string): void };
  const bytes = new Uint8Array(await file.arrayBuffer());
  throwIfAborted(signal);
  try {
    fs.writeFile('/in.pdf', bytes);
    const rc = qpdf.callMain(['--object-streams=generate', '--compress-streams=y', '--recompress-flate', '--compression-level=9', '/in.pdf', '/out.pdf']);
    if (rc !== 0 && rc !== 3) throw new UserError('This PDF could not be optimized.');
    const out = fs.readFile('/out.pdf');
    return asPdf(out.length < file.size ? out as BlobPart : file, file.name);
  } finally {
    for (const p of ['/in.pdf', '/out.pdf']) try { fs.unlink(p); } catch { /* not created */ }
  }
}

type PdfSource = { bytes: Uint8Array; indices: number[] };
async function compose(sources: PdfSource[], name: string, signal: AbortSignal) {
  const { preparePdf, finishPdf } = await import('../pdf-compose');
  throwIfAborted(signal);
  const { doc, pages } = await preparePdf(sources);
  for (const group of pages) for (const page of group) doc.addPage(page);
  finishPdf(doc);
  throwIfAborted(signal);
  return asPdf(await doc.save({ updateFieldAppearances: false }) as BlobPart, name);
}

async function pdfEdit(files: File[], step: Step, signal: AbortSignal): Promise<File[]> {
  const { loadPdf, parseRanges } = await import('../pdf');
  const [file] = files;
  const large = ['mergePdf', 'rotatePdf', 'rotateSelectedPdf', 'deletePdf'].includes(step.action);
  const limit = large ? 200 : 100;
  if (files.reduce((sum, f) => sum + f.size, 0) > limit * MB) throw new UserError(`PDF input exceeds ${limit} MB.`);
  if (step.action === 'mergePdf') {
    if (files.length < 2) throw new UserError('Choose at least two PDFs to merge.');
    const sources: PdfSource[] = [];
    for (const f of files) {
      throwIfAborted(signal);
      const { doc } = await loadPdf(f);
      sources.push({ bytes: new Uint8Array(await f.arrayBuffer()), indices: doc.getPageIndices() });
    }
    return [await compose(sources, 'merged.pdf', signal)];
  }
  const { doc } = await loadPdf(file);
  throwIfAborted(signal);
  if (step.action === 'optimizePdf') return [await optimizePdf(file, signal)];
  const indices = doc.getPageIndices();
  if (!indices.length) throw new UserError('This PDF has no pages.');
  const value = String(step.value ?? '').trim();
  if (step.action === 'rotatePdf' || step.action === 'rotateSelectedPdf') {
    const { degrees } = await import('@cantoo/pdf-lib');
    const selected = step.action === 'rotatePdf' ? indices : [...new Set(parseRanges(value, indices.length).flat())];
    for (const [i, index] of selected.entries()) {
      if (i && i % 100 === 0) await tick();
      throwIfAborted(signal);
      const page = doc.getPage(index);
      page.setRotation(degrees((page.getRotation().angle + 90) % 360));
    }
    return [asPdf(await doc.save({ updateFieldAppearances: false }) as BlobPart, file.name)];
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (step.action === 'splitPdf') {
    const groups = value === 'each' ? indices.map(i => [i]) : parseRanges(value, indices.length);
    const results: File[] = [];
    for (const [i, group] of groups.entries()) {
      results.push(await compose([{ bytes, indices: group }], file.name.replace(/\.[^./]*$/, '') + `-part-${i + 1}.pdf`, signal));
    }
    return results;
  }
  let order = step.action === 'reorderPdf' && value === 'reverse' ? indices.reverse() : parseRanges(value, indices.length).flat();
  if (step.action === 'deletePdf') {
    const removed = new Set(order);
    order = indices.filter(i => !removed.has(i));
    if (!order.length) throw new UserError('At least one page must remain.');
  } else if (step.action === 'reorderPdf' && (order.length !== indices.length || new Set(order).size !== indices.length)) {
    throw new UserError('List every page exactly once to reorder the PDF.');
  }
  return [await compose([{ bytes, indices: order }], file.name, signal)];
}

/** `confirmed`: the user already agreed to upload every file for cloud steps. */
export async function runMedia(files: File[], step: Step, signal: AbortSignal, confirmed = false): Promise<File[]> {
  throwIfAborted(signal);
  if (!Object.hasOwn(mediaCatalog, step.action)) throw new UserError('Unknown media action.');
  const { field, batch, module } = mediaCatalog[step.action];
  if (!files.length || (!batch && files.length !== 1)) throw new UserError('Unexpected number of input files.');
  const value = step.value;
  if (!field ? value !== undefined :
    field.options ? typeof value !== 'string' || !field.options.includes(value) :
    typeof field.initial === 'number' ? typeof value !== 'number' || !Number.isInteger(value) || value < field.min! || value > field.max! :
    typeof value !== 'string' || !value.trim()) throw new UserError(`Invalid ${field?.label ?? 'action parameter'}.`);
  let result: File[];
  if (step.action === 'removeBackground') result = [await removeBackground(files[0], signal, confirmed)];
  else if (step.action === 'mergeImages') result = [await mergeImages(files, String(value), signal)];
  else if (step.action === 'toPdf' || step.action === 'imagesToPdf') result = [await imagesToPdf(files, signal)];
  else if (module === 'pdf') result = await pdfEdit(files, step, signal);
  else result = [await imageEdit(files[0], step, signal)];
  throwIfAborted(signal);
  return result;
}
