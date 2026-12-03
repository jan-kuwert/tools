import { archiveFiles, createZip } from './archive';
import { downloadBlob, el, saveBarFor } from './tool';
import { actions, type Recipe } from './workflow';
import { setupBuilder } from './workflow-builder';
import { runFile } from './workflow-runner';

export function initWorkflowApp() {
  const builder = setupBuilder();
  const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector<T>(q)!;
  const picker = $<HTMLInputElement>('input[data-input]');
  const drop = $('#batch-drop');
  const run = $<HTMLButtonElement>('#run-batch');
  const clear = $<HTMLButtonElement>('#clear-batch');
  const cancel = $<HTMLButtonElement>('#cancel-batch');
  const zip = $<HTMLButtonElement>('#batch-zip');
  const results = $('#batch-results');
  const list = $('#batch-list');
  const status = $('#batch-status');
  const selected: File[] = [];
  let outputs: File[] = [];
  let controller: AbortController | undefined;

  function sync() {
    picker.disabled = clear.disabled = !!controller;
    clear.hidden = !selected.length;
    run.disabled = !selected.length || !!controller;
    cancel.hidden = !controller;
    zip.hidden = outputs.length < 2;
    zip.disabled = !!controller;
    builder.setBusy(!!controller);
  }
  function select(files: File[]) {
    if (controller) return;
    selected.push(...files);
    $('#selection').hidden = !selected.length;
    $('#selection summary').textContent = `${selected.length} selected`;
    $('#selection ul').replaceChildren(...selected.map(f => el('li', { textContent: f.name })));
    sync();
  }
  picker.onchange = () => { select(Array.from(picker.files ?? [])); picker.value = ''; };
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = e => {
    e.preventDefault();
    drop.classList.remove('over');
    select(Array.from(e.dataTransfer?.files ?? []));
  };
  clear.onclick = () => { selected.length = 0; select([]); };
  cancel.onclick = () => controller?.abort();

  run.onclick = async () => {
    if (controller || !selected.length) return;
    let recipe: Recipe;
    try { recipe = builder.recipe(); }
    catch (e) { status.textContent = (e as Error).message; return; }
    controller = new AbortController();
    const { signal } = controller;
    list.replaceChildren();
    results.hidden = true;
    outputs = [];
    sync();
    let failures = 0;
    try {
      for (const [i, file] of selected.entries()) {
        if (signal.aborted) break;
        let row: HTMLElement;
        try {
          const out = await runFile(file, recipe, signal, step => {
            status.textContent = `File ${i + 1} of ${selected.length}: ${file.name} · ${actions[recipe.steps[step].action].label}`;
          });
          signal.throwIfAborted();
          outputs.push(out);
          row = el('li', { className: 'result' }, el('span', { className: 'result-body', textContent: `${file.name} → ${out.name}` }), saveBarFor(out, out.name).el);
        } catch (e) {
          if (signal.aborted) break;
          failures++;
          row = el('li', { className: 'result', textContent: `${file.name} — ${(e as Error).message}` });
        }
        list.append(row);
        results.hidden = false;
      }
    } finally {
      status.textContent = `${signal.aborted ? 'Cancelled' : 'Finished'}: ${outputs.length} succeeded, ${failures} failed.`;
      controller = undefined;
      sync();
    }
  };

  zip.onclick = async () => {
    if (controller || outputs.length < 2) return;
    controller = new AbortController();
    const { signal } = controller;
    sync();
    try {
      status.textContent = 'Preparing ZIP…';
      const entries = archiveFiles(outputs.map(file => ({ file, dir: '' })));
      downloadBlob(await createZip(entries, 0, signal, () => {}), 'workflow-results.zip');
      status.textContent = 'ZIP downloaded.';
    } catch (e) {
      status.textContent = signal.aborted ? 'ZIP cancelled.' : `Could not build ZIP: ${(e as Error).message}. Individual files are still available.`;
    } finally {
      controller = undefined;
      sync();
    }
  };
  sync();
}
