import type { Action } from './types';

const ranges = 'Page numbers start at 1. Use commas and ranges, e.g. 1-3, 5, 8-.';

export const mediaCatalog: Record<string, Action> = {
  resize: { label: 'Resize to width', module: 'images', tool: 'images/resize', input: 'image', output: 'image', field: { label: 'Width (px)', min: 1, max: 8192, initial: 1200 } },
  rotate: { label: 'Rotate image 90° clockwise', module: 'images', tool: 'images/flip', input: 'image', output: 'image' },
  convert: { label: 'Convert image format', module: 'images', tool: 'images/convert', input: 'image', output: 'image', field: { label: 'Format', options: ['JPEG', 'PNG', 'WebP'], initial: 'JPEG' } },
  toPdf: { label: 'Make a one-page PDF', module: 'pdf', tool: 'pdf/from-images', input: 'image', output: 'pdf' },
  rotatePdf: { label: 'Rotate PDF pages 90° clockwise', module: 'pdf', tool: 'pdf/rotate', input: 'pdf', output: 'pdf' },
  crop: { label: 'Crop image', module: 'images', tool: 'images/crop', input: 'image', output: 'image', field: {
    label: 'Aspect ratio or rectangle', initial: '1:1', hint: 'Center a ratio (e.g. 16:9), or enter x, y, width, height in pixels from the top left.',
  } },
  flip: { label: 'Flip image', module: 'images', tool: 'images/flip', input: 'image', output: 'image', field: { label: 'Direction', options: ['Horizontal', 'Vertical'], initial: 'Horizontal' } },
  compressImage: { label: 'Compress image as WebP', module: 'images', tool: 'images/editor', input: 'image', output: 'webp', field: { label: 'Quality (%)', min: 1, max: 100, initial: 80 } },
  rasterizeSvg: { label: 'Rasterize SVG to PNG', module: 'images', tool: 'images/svg', input: 'svg', output: 'png', field: { label: 'Width (px)', min: 1, max: 8192, initial: 1200 } },
  mergeImages: { label: 'Merge images into one PNG', module: 'images', tool: 'images/merge', input: 'image', output: 'png', batch: true, field: {
    label: 'Layout', options: ['Row', 'Column', 'Grid'], initial: 'Row',
  } },
  removeBackground: { label: 'Remove image background', module: 'images', tool: 'images/remove-background', input: 'image', output: 'png', cloud: true },
  imagesToPdf: { label: 'Combine images into a PDF', module: 'pdf', tool: 'pdf/from-images', input: 'image', output: 'pdf', batch: true },
  mergePdf: { label: 'Merge PDFs in input order', module: 'pdf', tool: 'pdf/merge', input: 'pdf', output: 'pdf', batch: true },
  splitPdf: { label: 'Split PDF into separate files', module: 'pdf', tool: 'pdf/split', input: 'pdf', output: 'pdf', field: {
    label: 'One file per range', initial: 'each', hint: `Enter “each” for one file per page. ${ranges}`,
  } },
  extractPdf: { label: 'Extract pages into one PDF', module: 'pdf', tool: 'pdf/split', input: 'pdf', output: 'pdf', field: { label: 'Pages to keep, in order', initial: '1', hint: ranges } },
  reorderPdf: { label: 'Reorder PDF pages', module: 'pdf', tool: 'pdf/organize', input: 'pdf', output: 'pdf', field: {
    label: 'Page order', initial: 'reverse', hint: 'Enter “reverse” or list all pages exactly once in the new order, e.g. 3, 1-2.',
  } },
  deletePdf: { label: 'Delete PDF pages', module: 'pdf', tool: 'pdf/delete', input: 'pdf', output: 'pdf', field: { label: 'Pages to remove', initial: '1', hint: ranges } },
  rotateSelectedPdf: { label: 'Rotate selected PDF pages 90° clockwise', module: 'pdf', tool: 'pdf/rotate', input: 'pdf', output: 'pdf', field: { label: 'Pages to rotate', initial: '1', hint: ranges } },
  optimizePdf: { label: 'Optimize PDF losslessly', module: 'pdf', tool: 'pdf/compress', input: 'pdf', output: 'pdf' },
};
