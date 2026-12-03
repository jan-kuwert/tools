// The one save flow shared by every tool: name the file, then download it (and keep a copy in the hub's
// Outputs) or only copy it to Outputs. Tools call saveFile(); nothing reaches Outputs before the user saves.

const published = new WeakMap<Blob, Set<string>>();

/**
 * Hand a file to the home hub's shared Outputs panel (message `{ type: 'tools:output', name, blob }`).
 * No-op outside the hub frame; the same Blob under the same name is published once.
 */
export const publishOutput = (blob: Blob, name: string): void => {
  if (window === parent) return;
  const names = published.get(blob) ?? new Set<string>();
  if (names.has(name)) return;
  published.set(blob, names.add(name));
  parent.postMessage({ type: 'tools:output', name, blob }, location.origin);
};

/** True when the page runs inside the home hub, which provides the shared Outputs panel. */
export const hasOutputs = (): boolean => window !== parent;

/** Start the browser download, then keep a copy in the hub's Outputs so it can be downloaded again later. */
export const downloadBlob = (blob: Blob, name: string): void => {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name, hidden: true });
  // Some browsers ignore clicks on anchors that are not in the document.
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
  publishOutput(blob, name);
};

const splitName = (name: string): { stem: string; ext: string } => {
  const m = /^(.*?)\.([^./\s]+)$/.exec(name);
  return m && m[1] ? { stem: m[1], ext: m[2].toLowerCase() } : { stem: name, ext: '' };
};

/** Keep the typed name usable as a file name: no path parts or control characters. */
export const cleanStem = (typed: string, fallback: string): string => typed.replace(/[\\/\u0000-\u001f]/g, '').trim().replace(/^\.+$/, '') || fallback;

/** One entry of the file type dropdown. `make` produces the blob for this type; without it the file is only renamed. */
export interface SaveType {
  ext: string;
  make?: () => Promise<Blob>;
}

const RASTER: Record<string, { ext: string; mime: string }> = {
  png: { ext: 'png', mime: 'image/png' },
  jpg: { ext: 'jpg', mime: 'image/jpeg' },
  webp: { ext: 'webp', mime: 'image/webp' },
};
const TEXT_EXTS = ['txt', 'md', 'json', 'csv', 'html', 'css', 'js', 'xml', 'svg'];

const convertRaster = async (blob: Blob, mime: string): Promise<Blob> => {
  const bitmap = await createImageBitmap(blob);
  const canvas = Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height });
  const ctx = canvas.getContext('2d')!;
  if (mime === 'image/jpeg') {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const out = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, 0.92));
  canvas.width = 0;
  if (!out || out.type !== mime) throw new Error(`This browser cannot encode ${mime}.`);
  return out;
};

/** Types a tool did not specify itself: raster images convert, text-like files can be renamed, everything else keeps its type. */
const defaultTypes = (blob: Blob, ext: string): SaveType[] => {
  const rasterExt = ext === 'jpeg' ? 'jpg' : ext;
  if (/^image\/(png|jpeg|webp)$/.test(blob.type) && RASTER[rasterExt]) {
    return Object.values(RASTER).map((t) => ({ ext: t.ext, make: t.ext === rasterExt ? undefined : () => convertRaster(blob, t.mime) }));
  }
  const textual = /^text\/|json|xml|javascript/.test(blob.type) || TEXT_EXTS.includes(ext);
  if (textual) return [...new Set([ext, ...TEXT_EXTS])].map((e) => ({ ext: e }));
  return ext ? [{ ext }] : [];
};

export type SaveChoice = 'download' | 'copy';
export interface SaveResult {
  choice: SaveChoice;
  name: string;
}

let open: Promise<SaveResult | undefined> | undefined;

/**
 * Name the file and pick its type, then download it (and keep a copy in Outputs) or only copy it to Outputs.
 * `types` lets a tool supply its own conversions; without it raster images convert and text files can be renamed.
 * Resolves with the choice and final name, or undefined when the user closed the dialog.
 */
export function saveFile(blob: Blob, name: string, types?: SaveType[]): Promise<SaveResult | undefined> {
  if (open) return open;
  const { promise, resolve } = Promise.withResolvers<SaveResult | undefined>();
  open = promise;
  void promise.finally(() => (open = undefined));

  const { stem, ext } = splitName(name);
  const choices = types?.length ? types : defaultTypes(blob, ext);
  const initial = choices.find((t) => t.ext === (ext === 'jpeg' ? 'jpg' : ext)) ?? choices[0];

  const dialog = document.createElement('dialog');
  dialog.className = 'save-dialog';
  dialog.setAttribute('aria-labelledby', 'save-title');

  const head = document.createElement('div');
  head.className = 'save-head';
  const title = Object.assign(document.createElement('h2'), { id: 'save-title', textContent: 'Save file' });
  const close = Object.assign(document.createElement('button'), { type: 'button', className: 'icon-btn', title: 'Close', textContent: '✕' });
  close.setAttribute('aria-label', 'Close');
  head.append(title, close);

  const fields = document.createElement('div');
  fields.className = 'save-fields';
  const input = Object.assign(document.createElement('input'), { type: 'text', value: initial ? stem : name, spellcheck: false, autocomplete: 'off' });
  input.setAttribute('aria-label', 'File name');
  const select = document.createElement('select');
  select.setAttribute('aria-label', 'File type');
  select.disabled = choices.length < 2;
  for (const t of choices.length ? choices : [{ ext: '' }]) select.append(Object.assign(document.createElement('option'), { value: t.ext, textContent: t.ext ? `.${t.ext}` : 'no type' }));
  select.value = initial?.ext ?? '';
  fields.append(input, select);

  const actions = document.createElement('div');
  actions.className = 'save-actions';
  const download = Object.assign(document.createElement('button'), { type: 'button', className: 'btn btn-primary', textContent: 'Download' });
  const copy = Object.assign(document.createElement('button'), { type: 'button', className: 'btn btn-sm', textContent: 'Copy to Outputs' });
  actions.append(download, ...(hasOutputs() ? [copy] : []));

  const hint = Object.assign(document.createElement('p'), { className: 'save-hint' });
  hint.textContent = hasOutputs() ? 'Download also keeps a copy in Outputs. Copy to Outputs adds it there without downloading.' : 'The file is saved to your downloads.';
  const error = Object.assign(document.createElement('p'), { className: 'save-hint save-error', hidden: true });
  error.setAttribute('role', 'alert');
  dialog.append(head, fields, actions, hint, error);

  let busy = false;
  const finish = async (picked: SaveChoice) => {
    if (busy) return;
    busy = true;
    const controls = [input, select, download, copy];
    const wasDisabled = controls.map((c) => c.disabled);
    controls.forEach((c) => (c.disabled = true));
    error.hidden = true;
    try {
      const type = choices.find((t) => t.ext === select.value);
      const out = type?.make ? await type.make() : blob;
      const base = cleanStem(input.value, stem || 'file');
      const final = select.value ? `${base}.${select.value}` : base;
      // Acts right after the click (conversion is quick) so the browser still treats the download as user-initiated.
      if (picked === 'download') downloadBlob(out, final);
      else publishOutput(out, final);
      dialog.close();
      resolve({ choice: picked, name: final });
    } catch (err) {
      error.textContent = err instanceof Error ? err.message : 'Could not prepare the file.';
      error.hidden = false;
      controls.forEach((c, i) => (c.disabled = wasDisabled[i]));
    } finally {
      busy = false;
    }
  };
  download.onclick = () => void finish('download');
  copy.onclick = () => void finish('copy');
  close.onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    dialog.remove();
    resolve(undefined);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      void finish('download');
    }
  });
  dialog.addEventListener('click', (e) => e.target === dialog && dialog.close());

  document.body.append(dialog);
  dialog.showModal();
  input.focus();
  input.select();
  return promise;
}
