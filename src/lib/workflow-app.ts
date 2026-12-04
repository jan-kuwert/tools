import { archiveFiles, createZip } from './archive';
import { downloadBlob, el, formatBytes, saveBarFor } from './tool';
import { actions, type Recipe } from './workflow';
import { setupBuilder } from './workflow-builder';
import { runBatch } from './workflow-runner';

export function initWorkflowApp() {
  const builder = setupBuilder();
  const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector<T>(q)!;
  const root = $('[data-workflow-builder]');
  const picker = $<HTMLInputElement>('input[data-input]');
  const addFiles = $<HTMLButtonElement>('[data-add-files]');
  const run = $<HTMLButtonElement>('#run-batch');
  const clear = $<HTMLButtonElement>('#clear-batch');
  const cancel = $<HTMLButtonElement>('#cancel-batch');
  const zip = $<HTMLButtonElement>('#batch-zip');
  const results = $('#batch-results');
  const list = $('#batch-list');
  const queue = $('#selection');
  const count = $('[data-file-count]');
  const status = $('#batch-status');
  const xmark = () => root.querySelector<HTMLTemplateElement>('template[data-icon="xmark"]')!.content.cloneNode(true);
  const selected: File[] = [];
  let outputs: File[] = [];
  let controller: AbortController | undefined;

  function sync() {
    const running = !!controller;
    picker.disabled = clear.disabled = addFiles.disabled = running;
    clear.hidden = !selected.length;
    const problem = builder.problem();
    run.disabled = !selected.length || running || !!problem;
    run.title = problem || (selected.length ? `Run on ${selected.length} ${selected.length === 1 ? 'file' : 'files'}` : 'Add files to run the workflow');
    run.hidden = running;
    cancel.hidden = !running;
    zip.hidden = outputs.length < 2;
    zip.disabled = running;
    count.hidden = !selected.length;
    count.textContent = String(selected.length);
    for (const b of queue.querySelectorAll('button')) b.disabled = running;
    root.toggleAttribute('data-busy', running);
    builder.setBusy(running);
  }
  function renderQueue() {
    $('[data-queue-empty]').hidden = !!selected.length;
    $('[data-queue-label]').textContent = selected.length ? `${selected.length} ${selected.length === 1 ? 'file' : 'files'} to process` : 'Files to process';
    queue.replaceChildren(...selected.map((file, i) => {
      const remove = el('button', { type: 'button', className: 'wf-ib', title: 'Remove from the list' }, xmark());
      remove.setAttribute('aria-label', `Remove ${file.name}`);
      remove.onclick = () => {
        selected.splice(i, 1);
        renderQueue();
        sync();
        (queue.querySelectorAll('button')[Math.min(i, selected.length - 1)] ?? picker).focus();
      };
      return el('li', {}, el('span', { className: 'wf-nm', textContent: file.name, title: file.name }), el('span', { className: 'wf-size', textContent: formatBytes(file.size) }), remove);
    }));
  }
  function select(files: File[]) {
    if (controller || !files.length) return;
    selected.push(...files);
    renderQueue();
    sync();
    builder.showPanel('files');
    status.textContent = `Added ${files.length} ${files.length === 1 ? 'file' : 'files'}.`;
  }
  picker.onchange = () => { select(Array.from(picker.files ?? [])); picker.value = ''; };
  addFiles.onclick = () => picker.click();

  const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
  root.addEventListener('dragover', e => {
    if (!hasFiles(e) || controller) return;
    e.preventDefault();
    root.classList.add('wf-over');
  });
  root.addEventListener('dragleave', e => {
    if (!root.contains(e.relatedTarget as Node | null)) root.classList.remove('wf-over');
  });
  root.addEventListener('drop', e => {
    root.classList.remove('wf-over');
    if (!hasFiles(e)) return;
    e.preventDefault();
    select(Array.from(e.dataTransfer?.files ?? []));
  });
  document.addEventListener('paste', e => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, textarea, select')) return;
    const files = Array.from(e.clipboardData?.files ?? []);
    if (files.length) { e.preventDefault(); select(files); }
  });

  clear.onclick = () => {
    selected.length = 0;
    renderQueue();
    sync();
    status.textContent = 'Cleared the file list.';
    picker.focus();
  };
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
    builder.showPanel('files');
    sync();
    cancel.focus();
    let failures = 0;
    const fail = (text: string) => {
      failures++;
      list.append(el('li', { textContent: text }));
      (list.lastElementChild as HTMLElement).dataset.kind = 'error';
      results.hidden = false;
    };
    try {
      await runBatch(selected, recipe, signal, {
        progress(name, index, step, total) {
          status.textContent = `${index + 1}/${total} · ${name} · ${actions[recipe.steps[step].action].label}`;
        },
        success(out, source) {
          outputs.push(out);
          list.append(el('li', {}, el('span', { className: 'wf-from', textContent: `From ${source}` }), saveBarFor(out, out.name).el));
          results.hidden = false;
        },
        failure(source, message) { fail(`${source}: ${message}`); },
      });
    } catch (e) {
      if (!signal.aborted) fail(e instanceof Error ? e.message : String(e));
    } finally {
      status.textContent = `${signal.aborted ? 'Cancelled' : 'Finished'}: ${outputs.length} succeeded, ${failures} failed.`;
      controller = undefined;
      sync();
      (run.disabled ? picker : run).focus();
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
  root.addEventListener('workflow:change', () => { if (!controller) sync(); });
  renderQueue();
  sync();
}
