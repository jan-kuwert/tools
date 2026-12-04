// Saving shared by every tool. createSaveBar() is the inline control (file name, file type, Copy, Download);
// downloadBlob() is the plain download for shortcuts and icon buttons. Downloads also keep a copy in the hub's Outputs.

const published = new WeakMap<Blob, Set<string>>();

/** Files from one batch (a workflow run) that the Outputs panel shows as one card. */
export interface OutputGroup { id: string; name: string }
/**
 * Hand a file to the home hub's shared Outputs panel (message `{ type: 'tools:output', name, blob, group? }`).
 * No-op outside the hub frame; the same Blob under the same name is published once.
 */
export const publishOutput = (blob: Blob, name: string, group?: OutputGroup): void => {
  if (window === parent) return;
  const names = published.get(blob) ?? new Set<string>();
  if (names.has(name)) return;
  published.set(blob, names.add(name));
  parent.postMessage({ type: 'tools:output', name, blob, group }, location.origin);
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

const COPY_SVG = '<svg width="24" height="24" stroke-width="1.5" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M19.4 20H9.6C9.27 20 9 19.73 9 19.4V9.6C9 9.27 9.27 9 9.6 9H19.4C19.73 9 20 9.27 20 9.6V19.4C20 19.73 19.73 20 19.4 20Z" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"/><path d="M15 9V4.6C15 4.27 14.73 4 14.4 4H4.6C4.27 4 4 4.27 4 4.6V14.4C4 14.73 4.27 15 4.6 15H9" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const DOWNLOAD_SVG = '<svg width="24" height="24" stroke-width="1.5" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3L12 21M12 21L20.5 12.5M12 21L3.5 12.5" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const splitName = (name: string): { stem: string; ext: string } => {
  const m = /^(.*?)\.([^./\s]+)$/.exec(name);
  return m && m[1] ? { stem: m[1], ext: m[2].toLowerCase() } : { stem: name, ext: '' };
};

/** Keep the typed name usable as a file name: no path parts or control characters. */
export const cleanStem = (typed: string, fallback: string): string => typed.replace(/[\\/\u0000-\u001f]/g, '').trim().replace(/^\.+$/, '') || fallback;

/** One file type option: `value` is passed to getBlob, `ext` ends the file name. */
export interface SaveType {
  value: string;
  ext: string;
  label: string;
}

export interface SaveBarOptions {
  /** Default file name including its extension; see SaveBar.setName for later changes. */
  name: string;
  /** Produce the file for the selected type (`value` of a SaveType, or '' without types). */
  getBlob(type: string): Blob | Promise<Blob>;
  /** File type options. Without them the dropdown shows the name's extension and cannot change. */
  types?: SaveType[];
  /** Use this existing select as the type dropdown (it is moved into the bar); its options' values map to extensions via `types`. */
  typeSelect?: HTMLSelectElement;
  /** What Copy puts on the clipboard; omit to hide Copy. */
  copy?: 'image' | 'text';
  copyLabel?: string;
  /** PNG for "Copy image"; defaults to converting getBlob's result. */
  copyBlob?(): Promise<Blob>;
  /** Runs each action, e.g. to show the tool's busy state and errors; defaults to the bar's own status line. */
  wrap?(task: () => Promise<void>): Promise<void>;
  onDone?(message: string): void;
}

export interface SaveBar {
  el: HTMLElement;
  /** Update the default name; a name the user typed is kept unless `reset`. */
  setName(name: string, reset?: boolean): void;
  setDisabled(disabled: boolean): void;
}

const toPng = async (blob: Blob): Promise<Blob> => {
  if (blob.type === 'image/png') return blob;
  return convertRaster(blob, 'image/png');
};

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
  if (!out || out.type !== mime) throw new Error(`This browser cannot create ${mime} files.`);
  return out;
};

function tag<K extends keyof HTMLElementTagNameMap>(name: K, props: Record<string, unknown> = {}): HTMLElementTagNameMap[K] {
  return Object.assign(document.createElement(name), props);
}

/** Inline save control: file name and type on top, then Copy and Download of equal height. */
export function createSaveBar(opts: SaveBarOptions): SaveBar {
  const el = tag('div', { className: 'save-bar' });
  const fields = tag('div', { className: 'save-fields' });
  const input = tag('input', { type: 'text', spellcheck: false, autocomplete: 'off', title: 'File name' });
  input.setAttribute('aria-label', 'File name');
  const select: HTMLSelectElement = opts.typeSelect ?? tag('select');
  select.setAttribute('aria-label', 'File type');
  fields.append(input, select);

  const actions = tag('div', { className: 'save-actions' });
  const copy = tag('button', { type: 'button', className: 'btn' });
  copy.innerHTML = COPY_SVG;
  copy.append(opts.copyLabel ?? (opts.copy === 'image' ? 'Copy image' : 'Copy text'));
  const download = tag('button', { type: 'button', className: 'btn btn-primary' });
  download.innerHTML = DOWNLOAD_SVG;
  download.append('Download');
  actions.append(...(opts.copy ? [copy] : []), download);
  const status = tag('p', { className: 'save-status' });
  status.setAttribute('role', 'status');
  el.append(fields, actions, status);

  let fallbackExt = '';
  let edited = false;
  let disabled = false;
  const extOf = (value: string) => opts.types?.find((t) => t.value === value)?.ext ?? fallbackExt;

  if (!opts.typeSelect) {
    if (opts.types?.length) for (const t of opts.types) select.append(tag('option', { value: t.value, textContent: t.label }));
  }
  const syncFixedType = () => {
    if (opts.typeSelect || opts.types?.length) return;
    select.replaceChildren(tag('option', { value: '', textContent: fallbackExt ? `.${fallbackExt}` : 'no type' }));
    select.disabled = true;
  };

  const setName = (name: string, reset = false) => {
    const { stem, ext } = splitName(name);
    fallbackExt = ext;
    syncFixedType();
    if (opts.types?.length && !opts.typeSelect) {
      const match = opts.types.find((t) => t.ext === ext);
      if (match && (reset || !edited)) select.value = match.value;
    }
    if (reset) edited = false;
    if (!edited) input.value = stem;
    input.dataset.fallback = stem || 'file';
  };
  input.addEventListener('input', () => (edited = input.value.trim() !== ''));
  setName(opts.name, true);

  const fileName = () => {
    const ext = extOf(select.value);
    const stem = cleanStem(input.value, input.dataset.fallback ?? 'file');
    return ext ? `${stem}.${ext}` : stem;
  };

  let timer = 0;
  const say = (text: string, error = false) => {
    status.textContent = text;
    status.classList.toggle('error', error);
    clearTimeout(timer);
    if (text && !error) timer = window.setTimeout(() => (status.textContent = ''), 3000);
  };
  const report = (message: string) => (opts.onDone ? opts.onDone(message) : say(message));
  const wrap =
    opts.wrap ??
    (async (task: () => Promise<void>) => {
      try {
        say('');
        await task();
      } catch (err) {
        console.error(err);
        say(err instanceof Error ? err.message : 'Something went wrong.', true);
      }
    });

  let busy = false;
  const act = (task: () => Promise<void>) => async () => {
    if (busy || disabled) return;
    busy = true;
    copy.disabled = download.disabled = true;
    try {
      await wrap(task);
    } finally {
      busy = false;
      copy.disabled = download.disabled = disabled;
    }
  };

  const doDownload = act(async () => {
    const name = fileName();
    downloadBlob(await opts.getBlob(select.value), name);
    report(hasOutputs() ? `Downloaded ${name}. A copy is in Outputs.` : `Downloaded ${name}.`);
  });
  download.addEventListener('click', doDownload);
  copy.addEventListener(
    'click',
    act(async () => {
      if (opts.copy === 'text') {
        await navigator.clipboard.writeText(await (await opts.getBlob(select.value)).text());
      } else {
        // The clipboard takes a pending blob, so the copy still counts as part of the click while the image is prepared.
        const png = opts.copyBlob ? opts.copyBlob() : Promise.resolve(opts.getBlob(select.value)).then(toPng);
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
      }
      report(opts.copy === 'text' ? 'Copied to the clipboard.' : 'Image copied to the clipboard.');
    }),
  );
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      void doDownload();
    }
  });

  return {
    el,
    setName,
    setDisabled(next) {
      disabled = next;
      copy.disabled = download.disabled = next || busy;
    },
  };
}

const RASTER: SaveType[] = [
  { value: 'image/png', ext: 'png', label: 'PNG' },
  { value: 'image/jpeg', ext: 'jpg', label: 'JPEG' },
  { value: 'image/webp', ext: 'webp', label: 'WebP' },
];
const TEXT_EXTS = ['txt', 'md', 'json', 'csv', 'html', 'css', 'js', 'xml', 'svg'];

/** Text keeps its content under any of these extensions; `ext` comes first so the default stays selected. */
export const textTypes = (ext: string): SaveType[] => [...new Set([ext, ...TEXT_EXTS])].map((e) => ({ value: e, ext: e, label: e ? `.${e}` : 'no type' }));

/** Save bar for a finished file: raster images convert between PNG/JPEG/WebP, text files can change extension, others keep their type. */
export function saveBarFor(blob: Blob, name: string, extra: Partial<SaveBarOptions> = {}): SaveBar {
  const { ext } = splitName(name);
  const norm = ext === 'jpeg' ? 'jpg' : ext;
  if (/^image\/(png|jpeg|webp)$/.test(blob.type) && RASTER.some((t) => t.ext === norm)) {
    return createSaveBar({
      name: name.replace(/\.jpeg$/i, '.jpg'),
      types: RASTER,
      copy: 'image',
      getBlob: (type) => (type === blob.type ? blob : convertRaster(blob, type)),
      ...extra,
    });
  }
  if (blob.type.startsWith('image/')) return createSaveBar({ name, getBlob: () => blob, copy: blob.type === 'image/png' ? 'image' : undefined, ...extra });
  if (/^text\/|json|xml|javascript/.test(blob.type) || TEXT_EXTS.includes(ext)) {
    return createSaveBar({ name, types: textTypes(ext), copy: 'text', getBlob: () => blob, ...extra });
  }
  return createSaveBar({ name, getBlob: () => blob, ...extra });
}
