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

/** Keep the user's name usable as a file name: no path parts or control characters, and the original extension if they dropped it. */
export const cleanFileName = (typed: string, original: string): string => {
  const name = typed.replace(/[\\/\u0000-\u001f]/g, '').trim().replace(/^\.+$/, '');
  if (!name) return original;
  const ext = /\.[^./]+$/.exec(original)?.[0];
  return ext && !/\.[^./\s]+$/.test(name) ? name + ext : name;
};

export type SaveChoice = 'download' | 'copy';

let open: Promise<SaveChoice | undefined> | undefined;

/**
 * Ask for a file name, then download the file and add it to Outputs, or just copy it to Outputs.
 * Resolves with the choice, or undefined when the user cancelled.
 */
export function saveFile(blob: Blob, name: string): Promise<SaveChoice | undefined> {
  if (open) return open;
  const { promise, resolve } = Promise.withResolvers<SaveChoice | undefined>();
  open = promise;
  void promise.finally(() => (open = undefined));

  const dialog = document.createElement('dialog');
  dialog.className = 'save-dialog';
  dialog.setAttribute('aria-labelledby', 'save-title');

  const title = Object.assign(document.createElement('h2'), { id: 'save-title', textContent: 'Save file' });
  const label = Object.assign(document.createElement('label'), { className: 'field', htmlFor: 'save-name' });
  label.append('File name');
  const input = Object.assign(document.createElement('input'), { type: 'text', id: 'save-name', value: name, spellcheck: false, autocomplete: 'off' });
  label.append(input);
  const hint = Object.assign(document.createElement('p'), { className: 'save-hint' });
  hint.textContent = hasOutputs() ? 'Downloading also keeps a copy in Outputs. Copy to Outputs saves it there without downloading.' : 'The file is saved to your downloads.';

  const actions = document.createElement('div');
  actions.className = 'save-actions';
  const button = (text: string, className: string, choice?: SaveChoice) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: `btn ${className}`.trim(), textContent: text });
    b.onclick = () => finish(choice);
    return b;
  };
  const cancel = button('Cancel', 'btn-ghost');
  const copy = button('Copy to Outputs', '', 'copy');
  const download = button('Download', 'btn-primary', 'download');
  actions.append(cancel, ...(hasOutputs() ? [copy] : []), download);
  dialog.append(title, label, hint, actions);

  // Acts inside the click so the browser still counts the download as user-initiated.
  const finish = (picked?: SaveChoice) => {
    const final = cleanFileName(input.value, name);
    if (picked === 'download') downloadBlob(blob, final);
    else if (picked === 'copy') publishOutput(blob, final);
    dialog.close();
    resolve(picked);
  };
  dialog.addEventListener('close', () => dialog.remove());
  dialog.addEventListener('cancel', () => resolve(undefined));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      finish('download');
    }
  });
  dialog.addEventListener('click', (e) => e.target === dialog && finish());

  document.body.append(dialog);
  dialog.showModal();
  input.focus();
  // Select the base name so typing replaces it and the extension stays.
  input.setSelectionRange(0, name.replace(/\.[^./]+$/, '').length || name.length);
  return promise;
}
