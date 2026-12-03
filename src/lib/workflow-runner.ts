import { canvasOf, decodeImage, drawImage, encodeCanvas, EXT, imageKind, type ImageKind, type ImageType } from './image';
import { readExif } from './metadata';
import { loadPdf, pdfBlob } from './pdf';
import { replaceExt, sniff, throwIfAborted, tick, UserError } from './tool';
import { actions, parseRecipe, type Kind, type Recipe, type Step } from './workflow';

async function checkContent(file: File, expected: Kind): Promise<ImageKind | 'pdf'> {
  if (expected === 'image') {
    const kind = await imageKind(file);
    if (kind) return kind;
    throw new UserError(`“${file.name}” is not a JPEG, PNG, WebP or SVG image.`);
  }
  if (file.size > 200 * 1024 * 1024) throw new UserError('The PDF exceeds 200 MB.');
  if (await sniff(file) !== 'pdf') throw new UserError(`“${file.name}” is not a PDF.`);
  return 'pdf';
}

function output(blob: Blob, name: string, type: ImageType | 'application/pdf'): File {
  return new File([blob], replaceExt(name, type === 'application/pdf' ? 'pdf' : EXT[type]), { type });
}

async function imageStep(file: File, kind: ImageKind, step: Step, signal: AbortSignal): Promise<File> {
  // Decoding also checks source pixel limits, including on the pass-through paths below.
  const { bitmap, type } = await decodeImage(file);
  try {
    throwIfAborted(signal);
    let w = bitmap.width, h = bitmap.height, target = type;
    let canvas: HTMLCanvasElement;
    switch (step.action) {
      case 'toPdf': {
        const { PDFDocument } = await import('@cantoo/pdf-lib');
        const doc = await PDFDocument.create();
        // PDF images ignore EXIF orientation. Bake the displayed pixels in when metadata is present.
        const direct = (kind === 'jpeg' || kind === 'png') && !(await readExif(file));
        throwIfAborted(signal);
        const blob = direct ? file : await encodeCanvas(drawImage(bitmap, w, h), 'image/png');
        const bytes = await blob.arrayBuffer();
        throwIfAborted(signal);
        const embedded = direct && kind === 'jpeg' ? await doc.embedJpg(bytes) : await doc.embedPng(bytes);
        doc.addPage([w, h]).drawImage(embedded, { x: 0, y: 0, width: w, height: h });
        return output(pdfBlob(await doc.save()), file.name, 'application/pdf');
      }
      case 'rotate': {
        canvas = canvasOf(h, w);
        const ctx = canvas.getContext('2d')!;
        ctx.translate(h, 0);
        ctx.rotate(Math.PI / 2);
        ctx.drawImage(bitmap, 0, 0);
        break;
      }
      case 'resize':
      case 'convert': {
        if (step.action === 'resize') {
          w = step.value as number; // validated by parseRecipe
          h = Math.max(1, Math.round(bitmap.height * w / bitmap.width));
        } else {
          const formats = { JPEG: 'image/jpeg', PNG: 'image/png', WebP: 'image/webp' } as const;
          target = formats[step.value as keyof typeof formats];
        }
        if (kind !== 'svg' && type === target && w === bitmap.width) return output(file, file.name, target);
        canvas = drawImage(bitmap, w, h, target === 'image/jpeg' ? '#fff' : undefined);
        break;
      }
      default: throw new UserError('Not an image action.');
    }
    return output(await encodeCanvas(canvas, target, 0.92), file.name, target);
  } finally {
    bitmap.close();
  }
}

async function rotatePdf(file: File, signal: AbortSignal): Promise<File> {
  const { doc } = await loadPdf(file);
  const { degrees } = await import('@cantoo/pdf-lib');
  for (const [i, page] of doc.getPages().entries()) {
    if (i && i % 100 === 0) await tick();
    throwIfAborted(signal);
    page.setRotation(degrees((page.getRotation().angle + 90) % 360));
  }
  return output(pdfBlob(await doc.save({ updateFieldAppearances: false })), file.name, 'application/pdf');
}

export async function runFile(file: File, recipe: Recipe, signal: AbortSignal, onStep: (index: number) => void): Promise<File> {
  throwIfAborted(signal);
  recipe = parseRecipe(recipe);
  for (const [index, step] of recipe.steps.entries()) {
    const action = actions[step.action];
    throwIfAborted(signal);
    onStep(index);
    try {
      await tick();
      throwIfAborted(signal);
      const kind = await checkContent(file, action.input);
      throwIfAborted(signal);
      file = kind === 'pdf' ? await rotatePdf(file, signal) : await imageStep(file, kind, step, signal);
      throwIfAborted(signal);
      if (index === recipe.steps.length - 1) await checkContent(file, action.output);
      throwIfAborted(signal);
    } catch (error) {
      throwIfAborted(signal);
      throw new UserError(`Step ${index + 1} (${action.label}): ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return file;
}
