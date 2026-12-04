import { archiveFiles, createZip } from './archive';
import { downloadBlob, el, formatBytes, saveBarFor } from './tool';
import { actions, type Recipe, type Step } from './workflow';
import { setupBuilder } from './workflow-builder';
import { runBatch } from './workflow-runner';

/** A file in a run. `step` -1 is the input; `origin` holds positions in the run's batch. */
type Chip = { id: number; name: string; origin: number[]; step: number; state: 'queued' | 'running' | 'waiting' | 'failed'; message?: string };
type Output = { file: File; origin: number[]; item: HTMLLIElement; run: number };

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
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const stepRows = () => Array.from(root.querySelectorAll<HTMLElement>('[data-steps] > li'));
  const icon = (n: string) => root.querySelector<HTMLTemplateElement>(`template[data-icon="${n}"]`)!.content.cloneNode(true);
  const plural = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`;
  const selected: File[] = [];
  const live = new Map<number, Chip>();
  let failed: Chip[] = [];
  let outputs: Output[] = [];
  let runs = 0;
  let controller: AbortController | undefined;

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
    zip.hidden = outputs.length < 2;
    zip.disabled = running;
    clearResults.hidden = running || (!outputs.length && !failed.length);
    const issue = $('[data-run-problem]');
    issue.hidden = !problem || running;
    issue.textContent = problem ? `${problem} Switch to Edit to fix it.` : '';
    results.hidden = !outputs.length;
    $('[data-results-empty]').hidden = !!outputs.length;
    root.toggleAttribute('data-busy', running);
    builder.setBusy(running);
  }

  function chip(key: string, name: string, state: Chip['state'] | 'idle', title?: string) {
    const item = el('li', { className: 'wf-chip', title: title ?? name });
    item.dataset.key = key;
    item.dataset.state = state;
    if (state === 'running') item.append(el('span', { className: 'wf-spin' }));
    else if (state === 'waiting') item.append(icon('clock'));
    else if (state === 'failed') item.append(icon('warning'));
    item.append(el('span', { className: 'wf-nm', textContent: name }));
    return item;
  }
  const liveChip = (c: Chip) => chip(`f${c.id}`, c.name, c.state,
    c.state === 'waiting' ? `${c.name} waits until every file reached this step` : c.state === 'failed' ? c.message : c.name);
  function failures(container: HTMLElement, items: Chip[]) {
    let box = container.querySelector<HTMLElement>(':scope > .wf-failed-list');
    if (!box) box = container.appendChild(el('span', { className: 'wf-failed-list' }));
    box.replaceChildren(...items.map(c => el('span', { textContent: `${c.name}: ${c.message}` })));
  }
  function queuedChips() {
    return selected.map((file, i) => {
      const item = chip(`q${i}`, file.name, 'idle', `${file.name} · ${formatBytes(file.size)}`);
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
  /** Moves every chip to where its file is now, animating chips that changed place. */
  function render() {
    const before = new Map<string, DOMRect>();
    for (const c of root.querySelectorAll<HTMLElement>('.wf-chip[data-key]')) before.set(c.dataset.key!, c.getBoundingClientRect());
    const all = [...live.values()];
    const at = (step: number) => all.filter(c => c.step === step);
    const stuck = (step: number) => failed.filter(c => c.step === step);
    const waiting = at(-1);
    queue.replaceChildren(...(controller ? waiting.map(liveChip) : queuedChips()), ...stuck(-1).map(liveChip));
    failures(queue.parentElement!, stuck(-1));
    const count = controller ? waiting.length : selected.length;
    $('[data-queue-head]').hidden = !count;
    $('[data-queue-label]').textContent = controller ? `${plural(count)} waiting to start` : `${plural(count)} to process`;
    stepRows().forEach((row, i) => {
      const here = at(i);
      row.querySelector('[data-chips]')!.replaceChildren(...here.map(liveChip), ...stuck(i).map(liveChip));
      failures(row.querySelector('[data-select]')!, stuck(i));
      row.toggleAttribute('data-running', here.some(c => c.state === 'running'));
    });
    if (reduced.matches) return;
    for (const c of root.querySelectorAll<HTMLElement>('.wf-chip[data-key]')) {
      const old = before.get(c.dataset.key!);
      if (!old) continue;
      const now = c.getBoundingClientRect();
      const dx = old.left - now.left, dy = old.top - now.top;
      if (Math.abs(dx) + Math.abs(dy) > 1) c.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0 0' }], { duration: 320, easing: 'cubic-bezier(.2,.7,.3,1)' });
    }
  }
  let frame = 0;
  const schedule = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; render(); }); };

  function select(files: File[]) {
    if (controller || !files.length) return;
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
    render();
    sync();
    status.textContent = 'Cleared the file list.';
    picker.focus();
  };
  clearResults.onclick = () => {
    for (const o of outputs) o.item.remove();
    outputs = [];
    failed = [];
    render();
    sync();
    status.textContent = 'Cleared the results.';
  };
  stop.onclick = () => controller?.abort();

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
    failed = [];
    live.clear();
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
          done++;
          const row = el('li', {},
            el('span', { className: 'wf-from' }, icon('check'), el('span', { textContent: [`From ${source}`, ...skips.get(source) ?? []].join(' · ') })),
            saveBarFor(file, file.name).el);
          list.append(row);
          outputs.push({ file, origin: item?.origin ?? [], item: row, run: runId });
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
          o.item.remove();
          done--;
          return false;
        });
        failed = failed.filter(c => !touches(c.origin));
      }
      live.clear();
      controller = undefined;
      if (frame) cancelAnimationFrame(frame), frame = 0;
      render();
      sync();
      const counts = `${done} succeeded, ${failed.length} failed`;
      status.textContent = signal.aborted ? `Stopped: ${counts}, ${plural(back)} back in the input.` : `Finished: ${counts}.`;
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
      const entries = archiveFiles(outputs.map(o => ({ file: o.file, dir: '' })));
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
