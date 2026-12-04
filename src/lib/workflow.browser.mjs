// On a fresh <BASE>/workflows/ dev page: await tab.evaluate(checkWorkflow).
export default async function checkWorkflow() {
  const q = s => document.querySelector(s);
  const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
  const wait = async fn => {
    const end = performance.now() + 15000;
    while (!fn()) {
      assert(performance.now() < end, 'Timed out waiting for workflow');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  };
  function add(id) {
    q(`[data-next] [data-value="${id}"]`).click();
  }
  function choose(selector, files) {
    const dt = new DataTransfer();
    files.forEach(f => dt.items.add(f));
    const input = q(selector);
    input.files = dt.files;
    input.dispatchEvent(new Event('change'));
  }
  assert(q('[data-category]').value === 'any', 'A new workflow should start with Any file');
  q('[data-category]').value = 'image';
  q('[data-category]').dispatchEvent(new Event('change'));
  add('resize');
  let width = q('[data-setting] input');
  const initialWidth = width.value;
  width.value = '';
  width.dispatchEvent(new Event('input'));
  width.dispatchEvent(new Event('change'));
  q('[data-undo]').click();
  assert(q('[data-setting] input').value === initialWidth, 'Undo must restore the numeric setting');
  q('[data-redo]').click();
  assert(q('[data-setting] input').value === '' && !q('[data-step-error]').hidden, 'Redo must preserve an empty, invalid setting');
  const key = 'tools:workflow:v1:Untitled workflow';
  const saved = localStorage.getItem(key);
  const click = HTMLAnchorElement.prototype.click;
  /** @type {Promise<string> | undefined} */
  let exported;
  try {
    q('[data-save]').click();
    await wait(() => q('[data-warn]').open);
    q('[data-warn-ok]').click();
    await wait(() => q('[data-notice]').textContent.startsWith('Saved'));
    assert(JSON.parse(localStorage.getItem(key)).steps[0].value === '', 'Save anyway must retain the empty numeric draft');
    HTMLAnchorElement.prototype.click = function () { exported = fetch(this.href).then(r => r.text()); };
    q('[data-export]').click();
    await wait(() => q('[data-warn]').open);
    q('[data-warn-ok]').click();
    await wait(() => exported);
    const text = await exported;
    assert(JSON.parse(text).steps[0].value === '', 'Export anyway must retain the empty numeric draft');
    choose('[data-json]', [new File([text], 'empty-setting.json')]);
    await wait(() => q('[data-notice]').textContent.startsWith('Imported'));
    assert(q('[data-setting] input').value === '' && !q('[data-step-error]').hidden, 'Reimport must keep the empty setting editable and invalid');
  } finally {
    HTMLAnchorElement.prototype.click = click;
    if (saved === null) localStorage.removeItem(key);
    else localStorage.setItem(key, saved);
  }
  width = q('[data-setting] input');
  width.value = '24';
  width.dispatchEvent(new Event('input'));
  assert(q('[data-steps] [data-action-title]').textContent.endsWith('24'), 'Step row should show its setting');
  add('rotate');
  add('toPdf');
  const listed = [...q('[data-next]').querySelectorAll('[role="option"]')].map(o => o.dataset.value);
  const groups = [...q('[data-next]').querySelectorAll('.wf-optgroup-head')].map(h => h.textContent.trim());
  assert(listed.includes('rotatePdf') && listed.includes('splitPdf') && !listed.includes('resize'), 'Next actions should follow the PDF output');
  assert(groups.length === new Set(groups).size, 'Each app appears once');
  add('rotatePdf');
  const errors = () => q('[data-steps]').querySelectorAll('li[data-error]').length;
  q('[data-steps] li:nth-child(3) [data-up]').click();
  assert(errors() > 0 && q('[data-steps] li:nth-child(3)').hasAttribute('data-error'), 'Moving an image step after the PDF conversion should be allowed and flagged');
  q('[data-steps] li:nth-child(3) [data-select]').click();
  assert(!q('[data-step-error]').hidden && q('[data-step-error]').textContent.includes('PDF'), 'The sidebar should explain the error');
  const category = q('[data-category]');
  category.value = 'archive';
  category.dispatchEvent(new Event('change'));
  assert(q('[data-steps] li:nth-child(1)').hasAttribute('data-error'), 'Changing the input type should be allowed and flag the first step');
  q('[data-undo]').click();
  q('[data-undo]').click();
  assert(errors() === 0 && q('[data-category]').value === 'image', 'Undo should restore the input type and step order');
  q('[data-redo]').click();
  assert(errors() > 0, 'Redo should reapply the move');
  q('[data-undo]').click();
  choose('[data-json]', [new File(['{'], 'bad.json')]);
  await wait(() => q('[data-notice]').textContent.includes('not valid JSON'));
  q('[data-steps] li:nth-child(1) [data-select]').click();
  assert(q('[data-steps]').children.length === 4 && q('[data-setting] input').value === '24', 'Bad imports must preserve the draft');

  const canvas = Object.assign(document.createElement('canvas'), { width: 8, height: 4 });
  const png = await new Promise(resolve => canvas.toBlob(resolve));
  choose('[data-input]', [new File([png], 'photo.png'), new File(['bad'], 'invalid.png'), new File([png], 'other')]);
  assert(q('[data-workflow-builder]').dataset.view === 'run' && q('[data-steps]').inert && q('[data-name]').readOnly,
    'Adding files should switch to the locked run mode');
  q('#run-batch').click();
  await wait(() => q('#batch-status').textContent.startsWith('Finished'));
  assert(q('#batch-status').textContent.includes('2 succeeded, 1 failed'), 'One bad file should not stop the batch');
  assert(!q('#batch-zip').hidden, 'Multi-file output should offer a ZIP');
  const failures = [...document.querySelectorAll('.wf-failed-list > span')].map(e => e.textContent);
  assert(failures.length === 1 && failures[0].includes('invalid.png') && !document.querySelector('[data-steps] li[data-state="running"], .wf-flow[data-flowing]'),
    'The failed file should be reported where it failed, and nothing should still be running');
  assert(document.querySelectorAll('#batch-list .wf-out').length === 2 && q('[data-queue-head]').hidden,
    'Finished files should be checked off in the result and leave the input');

  // Capture an individual download and inspect the actual output, not just its file name.
  const original = HTMLAnchorElement.prototype.click;
  /** @type {Promise<Blob> | undefined} */
  let download, downloadName;
  HTMLAnchorElement.prototype.click = function () { downloadName = this.download; download = fetch(this.href).then(r => r.blob()); };
  try {
    const rename = q('#batch-list .wf-out-name');
    rename.value = 'renamed result';
    rename.dispatchEvent(new Event('change'));
    q('#batch-list [data-download]').click();
    await wait(() => download);
    assert(downloadName === 'renamed result.pdf', `Renaming in the result should name the download, got ${downloadName}`);
    await wait(() => download);
    const { loadPdf } = await import(new URL('src/lib/pdf.ts', q('link[rel~="icon"]').href).href);
    const { doc } = await loadPdf(await download);
    const page = doc.getPages()[0];
    assert(page.getWidth() === 12 && page.getHeight() === 24 && page.getRotation().angle === 90,
      'Result must reflect resize, image rotation, conversion and PDF rotation in order');
  } finally { HTMLAnchorElement.prototype.click = original; }
  q('[data-clear-results]').click();
  choose('[data-json]', [new File([JSON.stringify({ version: 1, name: 'Scrollable results', input: 'txt',
    steps: [{ action: 'rename', value: '{id}-{name}' }] })], 'scroll.json')]);
  await wait(() => q('[data-notice]').textContent.includes('Imported “Scrollable results”'));
  choose('[data-input]', Array.from({ length: 30 }, (_, i) => new File([`file ${i}`], `${i}.txt`, { type: 'text/plain' })));
  q('#run-batch').click();
  await wait(() => q('#batch-status').textContent.startsWith('Finished'));
  const results = q('#batch-list');
  assert(results.children.length === 30 && results.scrollHeight > results.clientHeight, 'Long results must exceed the visible list');
  assert(getComputedStyle(results).overflowY === 'auto', 'Long results must allow vertical scrolling');
  results.scrollTop = results.scrollHeight;
  assert(results.scrollTop > 0 && results.lastElementChild.getBoundingClientRect().bottom <= results.getBoundingClientRect().bottom + 1,
    'The last result and its download controls must be reachable by scrolling');
  return 'PASS: empty numeric draft save/export/import and undo/redo; type-aware steps, batch isolation, actual PDF output and scrollable results';
}

// In the hub's Workflows frame, via the dev-server module import.
export async function checkCancellation() {
  const q = s => document.querySelector(s);
  const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
  const wait = async fn => {
    const end = performance.now() + 15000;
    while (!fn()) {
      assert(performance.now() < end, 'Timed out waiting for cancellation');
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  };
  function choose(selector, files) {
    const dt = new DataTransfer();
    files.forEach(f => dt.items.add(f));
    q(selector).files = dt.files;
    q(selector).dispatchEvent(new Event('change'));
  }
  assert(window !== parent, 'Run cancellation regression in the hub Workflows frame');
  q('[data-clear-results]').click();
  const { PDFDocument } = await import('@cantoo/pdf-lib');
  const doc = await PDFDocument.create();
  doc.addPage([10, 20]);
  const complete = new File([await doc.save()], 'complete.pdf', { type: 'application/pdf' });
  doc.addPage([30, 40]);
  const partial = new File([await doc.save()], 'partial.pdf', { type: 'application/pdf' });
  choose('[data-json]', [new File([JSON.stringify({ version: 1, name: 'Cancellation regression', input: 'pdf',
    steps: [{ action: 'splitPdf', value: 'each' }, { action: 'rotatePdf' }] })], 'cancel.json')]);
  await wait(() => q('[data-notice]').textContent.includes('Imported “Cancellation regression”'));
  const messages = [];
  const receive = e => { if (e.source === window && e.data?.type === 'tools:output') messages.push(e.data); };
  parent.addEventListener('message', receive);
  const observer = new MutationObserver(() => {
    if (q('#batch-list').children.length === 2) q('#stop-batch').click();
  });
  observer.observe(q('#batch-list'), { childList: true });
  try {
    choose('[data-input]', [complete, partial]);
    q('#run-batch').click();
    await wait(() => q('#batch-status').textContent.startsWith('Stopped'));
    observer.disconnect();
    await wait(() => messages.length);
    assert(q('#batch-list').children.length === 1 && q('#batch-status').textContent.includes('1 file back in the input'),
      'Cancel must remove partial split outputs and return their input while retaining the completed input');
    assert(messages.length === 1 && messages[0].name === 'complete-part-1.pdf', 'The hub must receive only retained outputs, never a cancelled split branch');
    q('#run-batch').click();
    await wait(() => q('#batch-status').textContent.startsWith('Finished'));
    await wait(() => messages.length >= 3);
    assert(q('#batch-status').textContent.includes('2 succeeded, 0 failed') && q('#batch-list').children.length === 3,
      'Rerun must finish both branches without repeating the completed input');
    assert(messages.length === 3 && new Set(messages.map(m => m.name)).size === 3,
      'Hub outputs must contain each completed file exactly once after rerunning');
  } finally {
    observer.disconnect();
    q('#stop-batch').click();
    parent.removeEventListener('message', receive);
  }
  return 'PASS: cancellation drops partial fan-out hub outputs, retains completed inputs and reruns without duplicates';
}
