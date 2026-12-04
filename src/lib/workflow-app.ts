import { archiveFiles, createZip } from './archive';
import { cleanStem } from './save';
import { downloadBlob, el, formatBytes, publishOutput, saveBarFor } from './tool';
import { actions, type Recipe, type Step } from './workflow';
import { setupBuilder } from './workflow-builder';
import { runBatch } from './workflow-runner';

/** A file in a run. `step` -1 is the input; `origin` holds positions in the run's batch. */
type Chip = { id: number; name: string; origin: number[]; step: number; state: 'queued' | 'running' | 'waiting' | 'failed'; message?: string };
type Output = { file: File; name: string; source: string; notes: string[]; origin: number[]; item: HTMLLIElement; run: number; url?: string };
type Kind = 'image' | 'pdf' | 'audio' | 'text' | 'other';

const extOf = (name: string) => /\.([^./]+)$/.exec(name)?.[1].toLowerCase() ?? '';
function kindOf(file: File): Kind {
  const ext = extOf(file.name), type = file.type;
  if (/^image\/(png|jpeg|webp|gif|svg\+xml|avif)$/.test(type) || ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'avif'].includes(ext)) return 'image';
  if (type === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (type.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'flac', 'weba'].includes(ext)) return 'audio';
  if (/^text\/|json|xml|javascript/.test(type) || ['txt', 'json', 'md', 'markdown', 'csv', 'css', 'js', 'mjs', 'html', 'htm', 'gpx', 'xml', 'svg'].includes(ext)) return 'text';
  return 'other';
}
const kindIcon: Record<Kind, string> = { image: 'images', pdf: 'pdf', audio: 'audio', text: 'text', other: 'files' };

export function initWorkflowApp() {
  const builder = setupBuilder();
  const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector<T>(q)!;
  const root = $('[data-workflow-builder]');
  const picker = $<HTMLInputElement>('input[data-input]');
  const addFiles = $<HTMLButtonElement>('[data-add-files]');
  const run = $<HTMLButtonElement>('#run-batch');
  const stop = $<HTMLButtonElement>('#stop-batch');
  const clear = $<HTMLButtonElement>('#clear-batch');
  const clearResults = $<HTMLButtonElement>('[data-clear-results]');
  const zip = $<HTMLButtonElement>('#batch-zip');
  const results = $('#batch-results');
  const list = $('#batch-list');
  const queue = $('#selection');
  const status = $('#batch-status');
  const cloudDialog = $<HTMLDialogElement>('[data-cloud-dlg]');
  const preview = $<HTMLDialogElement>('[data-preview]');
  const stepRows = () => Array.from(root.querySelectorAll<HTMLElement>('[data-steps] > li'));
  const icon = (n: string) => (root.querySelector<HTMLTemplateElement>(`template[data-icon="${n}"]`)
    ?? root.querySelector<HTMLTemplateElement>(`template[data-module="${n}"]`))!.content.cloneNode(true);
  const plural = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`;
  const selected: File[] = [];
  const live = new Map<number, Chip>();
  let failed: Chip[] = [];
  let outputs: Output[] = [];
  let runs = 0;
  let controller: AbortController | undefined;
  let runTotal = 0;
  let runName = '';

  function sync() {
    const running = !!controller;
    const problem = builder.problem();
    picker.disabled = clear.disabled = addFiles.disabled = running;
    clear.hidden = !selected.length || running;
    run.disabled = !selected.length || running || !!problem;
    run.title = problem || (selected.length ? `Run the workflow on ${plural(selected.length)}` : 'Drop or choose files first');
    $('[data-run-label]').textContent = selected.length ? `Run on ${plural(selected.length)}` : 'Run';
    run.hidden = running;
    stop.hidden = !running;
    zip.hidden = !outputs.length;
    zip.disabled = running && outputs.length > 1;
    zip.title = outputs.length > 1 ? `Download all ${outputs.length} files as one ZIP` : 'Download the file';
    $('[data-result-count]').textContent = outputs.length ? `· ${plural(outputs.length)}` : '';
    clearResults.hidden = running || (!outputs.length && !failed.length);
    const issue = $('[data-run-problem]');
    issue.hidden = !problem || running;
    issue.textContent = problem ? `${problem} Switch to Edit to fix it.` : '';
    results.hidden = !outputs.length;
    $('[data-results-empty]').hidden = !!outputs.length;
    root.toggleAttribute('data-busy', running);
    builder.setBusy(running);
  }

  function chip(key: string, name: string, title = name) {
    const item = el('li', { className: 'wf-chip', title });
    item.dataset.key = key;
    item.append(el('span', { className: 'wf-nm', textContent: name }));
    return item;
  }
  function failures(container: HTMLElement, items: Chip[]) {
    let box = container.querySelector<HTMLElement>(':scope > .wf-failed-list');
    if (!box) box = container.appendChild(el('span', { className: 'wf-failed-list' }));
    box.replaceChildren(...items.map(c => el('span', {}, icon('warning'), el('span', { textContent: `${c.name}: ${c.message}` }))));
  }
  function queuedChips() {
    return selected.map((file, i) => {
      const item = chip(`q${i}`, file.name, `${file.name} · ${formatBytes(file.size)}`);
      item.append(el('span', { className: 'wf-size', textContent: formatBytes(file.size) }));
      const remove = el('button', { type: 'button', className: 'wf-ib', title: 'Remove from the list' }, icon('xmark'));
      remove.setAttribute('aria-label', `Remove ${file.name}`);
      remove.onclick = () => {
        selected.splice(i, 1);
        render();
        sync();
        (queue.querySelectorAll('button')[Math.min(i, selected.length - 1)] ?? picker).focus();
      };
      item.append(remove);
      return item;
    });
  }
  const flow = $('.wf-flow');
  let deepest = -1;
  /** Fills the rail down to the furthest step files have reached in this run; the step icons show what happens there. */
  function render() {
    const all = [...live.values()];
    const at = (step: number) => all.filter(c => c.step === step);
    const stuck = (step: number) => failed.filter(c => c.step === step);
    const waiting = at(-1);
    queue.replaceChildren(...(controller ? waiting.map(c => chip(`f${c.id}`, c.name)) : queuedChips()));
    failures(queue.parentElement!, stuck(-1));
    const count = controller ? waiting.length : selected.length;
    $('[data-queue-head]').hidden = !count;
    $('[data-queue-label]').textContent = controller ? `${plural(count)} waiting to start` : `${plural(count)} to process`;
    const active = all.reduce((n, c) => c.state === 'queued' ? n : Math.max(n, c.step), -1);
    if (controller) deepest = Math.max(deepest, active);
    const rows = stepRows();
    rows.forEach((row, i) => {
      const here = at(i);
      row.toggleAttribute('data-failed', !here.length && stuck(i).length > 0);
      failures(row.querySelector('[data-select]')!, stuck(i));
    });
    showProgress(all);
    if (!controller) { flow.removeAttribute('data-flowing'); return; }
    const target = (deepest >= rows.length ? $('[data-end]') : rows[deepest])?.querySelector<HTMLElement>('.wf-dot');
    const top = flow.getBoundingClientRect().top;
    flow.style.setProperty('--reach', target && deepest >= 0 ? `${target.getBoundingClientRect().top + target.offsetHeight / 2 - top}px` : '0px');
    flow.toggleAttribute('data-flowing', true);
  }
  function showProgress(all: Chip[]) {
    const box = $('[data-run-box]');
    box.hidden = !runTotal;
    $('.wf-bigdrop').hidden = !!runTotal;
    if (!runTotal) return;
    const done = runTotal - new Set(all.flatMap(c => c.origin)).size;
    $('[data-run-title]').textContent = `Running ${runName}`;
    $('[data-run-count]').textContent = `${done} of ${plural(runTotal)} done`;
    const bar = $('[data-run-bar]');
    bar.setAttribute('aria-valuemax', String(runTotal));
    bar.setAttribute('aria-valuenow', String(done));
    bar.style.setProperty('--done', `${(done / runTotal) * 100}%`);
  }
  let frame = 0;
  const schedule = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; render(); }); };

  function select(files: File[]) {
    if (!files.length) return;
    if (controller) { status.textContent = 'Files can be added again when the workflow has finished.'; return; }
    if (builder.view() !== 'run') builder.setView('run');
    selected.push(...files);
    render();
    sync();
    status.textContent = `Added ${plural(files.length)}.`;
  }
  picker.onchange = () => { select(Array.from(picker.files ?? [])); picker.value = ''; };
  addFiles.onclick = () => picker.click();

  const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
  root.addEventListener('dragover', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (controller) { e.dataTransfer!.dropEffect = 'none'; return; }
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
    render();
    sync();
    status.textContent = 'Cleared the file list.';
    picker.focus();
  };
  clearResults.onclick = () => {
    for (const o of outputs) drop(o);
    outputs = [];
    failed = [];
    render();
    sync();
    status.textContent = 'Cleared the results.';
  };
  stop.onclick = () => controller?.abort();

  function drop(o: Output) {
    o.item.remove();
    if (o.url) URL.revokeObjectURL(o.url);
  }
  /** One compact line per processed file; the preview holds the bigger view and the save options. */
  function row(o: Output) {
    const { file } = o;
    const kind = kindOf(file);
    const thumb = el('span', { className: 'wf-thumb' });
    if (kind === 'image') {
      o.url = URL.createObjectURL(file);
      thumb.append(el('img', { src: o.url, alt: '', loading: 'lazy', decoding: 'async' }));
    } else thumb.append(icon(kindIcon[kind]));
    const ext = /\.[^./]+$/.exec(o.name)?.[0] ?? '';
    const stem = () => o.name.slice(0, o.name.length - ext.length);
    const name = el('input', { type: 'text', className: 'wf-out-name', value: stem(), spellcheck: false, maxLength: 200, title: 'Click to rename' });
    name.setAttribute('aria-label', `Name of ${o.name}`);
    name.onkeydown = e => {
      if (e.key === 'Enter') name.blur();
      if (e.key === 'Escape') { name.value = stem(); name.blur(); }
    };
    name.onchange = () => {
      o.name = cleanStem(name.value, stem()) + ext;
      name.value = stem();
      status.textContent = `Renamed to ${o.name}.`;
    };
    const meta = [formatBytes(file.size), `from ${o.source}`, ...o.notes].join(' · ');
    const look = el('button', { type: 'button', className: 'wf-ib', title: 'Preview' }, icon('eye'));
    look.dataset.preview = '';
    look.setAttribute('aria-label', `Preview ${o.name}`);
    look.onclick = () => show(outputs.indexOf(o));
    const save = el('button', { type: 'button', className: 'wf-ib', title: 'Download' }, icon('download'));
    save.dataset.download = '';
    save.setAttribute('aria-label', `Download ${o.name}`);
    save.onclick = () => downloadBlob(file, o.name);
    o.item.className = 'wf-out';
    o.item.replaceChildren(icon('check'), thumb,
      el('span', { className: 'wf-out-text' },
        el('span', { className: 'wf-out-line' }, name, el('span', { className: 'wf-ext', textContent: ext })),
        el('span', { className: 'wf-out-meta', textContent: meta })),
      look, save);
  }

  let shown = -1;
  let previewUrl: string | undefined;
  async function show(index: number) {
    const o = outputs[index];
    if (!o) return;
    shown = index;
    const { file } = o;
    const kind = kindOf(file);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = undefined;
    $('[data-preview-title]').textContent = o.name;
    $('[data-preview-meta]').textContent = `${index + 1} of ${outputs.length} · ${formatBytes(file.size)}`;
    $<HTMLButtonElement>('[data-preview-prev]').disabled = index === 0;
    $<HTMLButtonElement>('[data-preview-next]').disabled = index === outputs.length - 1;
    const body = $('[data-preview-body]');
    if (kind === 'image') body.replaceChildren(el('img', { src: o.url!, alt: file.name }));
    else if (kind === 'pdf' || kind === 'audio') {
      previewUrl = URL.createObjectURL(file);
      body.replaceChildren(kind === 'pdf'
        ? el('iframe', { src: previewUrl, title: `Preview of ${file.name}` })
        : el('audio', { src: previewUrl, controls: true }));
    } else if (kind === 'text') {
      const limit = 200 * 1024;
      const text = await file.slice(0, limit).text();
      if (shown !== index) return;
      body.replaceChildren(el('pre', { textContent: file.size > limit ? `${text}\n…` : text }));
    } else body.replaceChildren(el('p', { textContent: 'No preview for this file type. Download it to open it.' }));
    $('[data-preview-save]').replaceChildren(saveBarFor(file, o.name).el);
    if (!preview.open) preview.showModal();
  }
  $('[data-preview-prev]').onclick = () => show(shown - 1);
  $('[data-preview-next]').onclick = () => show(shown + 1);
  $('[data-preview-close]').onclick = () => preview.close();
  preview.addEventListener('keydown', e => {
    if ((e.target as HTMLElement).closest('input, select, textarea, audio')) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); void show(shown - 1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); void show(shown + 1); }
  });
  preview.addEventListener('click', e => { if (e.target === preview) preview.close(); });
  preview.addEventListener('close', () => {
    $('[data-preview-body]').replaceChildren();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = undefined;
    outputs[shown]?.item.querySelector<HTMLElement>('[data-preview]')?.focus();
  });

  /** Uploads need consent: one dialog for the whole run lists every cloud step. */
  function confirmCloud(steps: [Step, number][]): Promise<boolean> {
    const n = steps.length;
    $('[data-cloud-text]').textContent = `This workflow uploads every file that reaches ${n === 1 ? 'this step' : `these ${n} steps`} to our server:`;
    $('[data-cloud-list]').replaceChildren(...steps.map(([step, i]) => el('li', {}, icon('cloud'),
      el('span', { className: 'wf-num', textContent: `${i + 1}.` }),
      el('span', { textContent: step.value === undefined ? actions[step.action].label : `${actions[step.action].label} · ${step.value}` }))));
    return new Promise(resolve => {
      cloudDialog.returnValue = '';
      cloudDialog.onclose = () => resolve(cloudDialog.returnValue === 'ok');
      cloudDialog.showModal();
      cloudDialog.querySelector<HTMLElement>('[data-cloud-ok]')!.focus();
    });
  }

  run.onclick = async () => {
    if (controller || !selected.length) return;
    let recipe: Recipe;
    try { recipe = builder.recipe(); }
    catch (e) { status.textContent = (e as Error).message; return; }
    const cloud = recipe.steps.map((s, i): [Step, number] => [s, i]).filter(([s]) => actions[s.action].cloud);
    if (cloud.length && !(await confirmCloud(cloud))) { status.textContent = 'Not run. No file was uploaded.'; return; }
    if (controller || !selected.length) return;
    const batch = selected.splice(0);
    const runId = ++runs;
    const group = { id: `workflow-${Date.now()}-${runId}`, name: recipe.name };
    failed = [];
    live.clear();
    deepest = -1;
    runTotal = batch.length;
    runName = recipe.name;
    flow.style.setProperty('--reach', '0px');
    batch.forEach((file, i) => live.set(i, { id: i, name: file.name, origin: [i], step: -1, state: 'queued' }));
    controller = new AbortController();
    const { signal } = controller;
    render();
    sync();
    stop.focus();
    let done = 0;
    const skips = new Map<string, string[]>();
    const fail = (name: string, message: string, step = -1, origin: number[] = []) => {
      failed.push({ id: -1 - failed.length, name, origin, step, state: 'failed', message: message.replace(/^Step \d+ \([^)]*\): /, '') });
    };
    try {
      await runBatch(batch, recipe, signal, {
        progress(name, index, step, total) {
          status.textContent = `${index + 1}/${total} · ${name} · ${actions[recipe.steps[step].action].label}`;
        },
        at(items, step, state) {
          for (const item of items) live.set(item.id, { ...item, step, state });
          schedule();
        },
        left(ids) { for (const id of ids) live.delete(id); },
        skipped(source, step, reason) {
          const notes = skips.get(source) ?? [];
          notes.push(`Skipped step ${step + 1} (${reason})`);
          skips.set(source, notes);
        },
        success(file, source, item) {
          if (item) live.delete(item.id);
          deepest = Infinity;
          done++;
          const output: Output = { file, name: file.name, source, notes: skips.get(source) ?? [], origin: item?.origin ?? [], item: document.createElement('li'), run: runId };
          row(output);
          list.append(output.item);
          outputs.push(output);
          sync();
          schedule();
        },
        failure(source, message, items) {
          if (!items?.length) fail(source, message);
          for (const item of items ?? []) {
            fail(item.name, message, live.get(item.id)?.step ?? -1, item.origin);
            live.delete(item.id);
          }
          schedule();
        },
      }, cloud.length > 0);
    } catch (e) {
      if (!signal.aborted) fail('Workflow', e instanceof Error ? e.message : String(e));
    } finally {
      let back = 0;
      if (signal.aborted) {
        // Files that didn't finish start over next time, so drop anything they already produced.
        const unfinished = new Set([...live.values()].flatMap(c => c.origin));
        const touches = (origin: number[]) => origin.some(i => unfinished.has(i));
        selected.unshift(...batch.filter((_, i) => unfinished.has(i)));
        back = unfinished.size;
        outputs = outputs.filter(o => {
          if (o.run !== runId || !touches(o.origin)) return true;
          drop(o);
          done--;
          return false;
        });
        failed = failed.filter(c => !touches(c.origin));
      }
      for (const o of outputs) if (o.run === runId) publishOutput(o.file, o.name, group);
      live.clear();
      controller = undefined;
      runTotal = 0;
      if (frame) cancelAnimationFrame(frame), frame = 0;
      render();
      sync();
      const counts = `${done} succeeded, ${failed.length} failed`;
      status.textContent = signal.aborted ? `Stopped: ${counts}, ${plural(back)} back in the input.` : `Finished: ${counts}.`;
      (run.disabled ? picker : run).focus();
    }
  };

  zip.onclick = async () => {
    if (outputs.length === 1) { downloadBlob(outputs[0].file, outputs[0].name); return; }
    if (controller || outputs.length < 2) return;
    controller = new AbortController();
    const { signal } = controller;
    sync();
    try {
      status.textContent = 'Preparing ZIP…';
      const entries = archiveFiles(outputs.map(o => ({ file: o.name === o.file.name ? o.file : new File([o.file], o.name, { type: o.file.type }), dir: '' })));
      downloadBlob(await createZip(entries, 0, signal, () => {}), 'workflow-results.zip');
      status.textContent = 'ZIP downloaded.';
    } catch (e) {
      status.textContent = signal.aborted ? 'ZIP cancelled.' : `Could not build ZIP: ${(e as Error).message}. Individual files are still available.`;
    } finally {
      controller = undefined;
      sync();
    }
  };
  root.addEventListener('workflow:change', () => {
    if (controller) return;
    // Failures point at steps; once the steps can change they no longer line up.
    if (builder.view() === 'edit') failed = [];
    render();
    sync();
  });
  render();
  sync();
}
