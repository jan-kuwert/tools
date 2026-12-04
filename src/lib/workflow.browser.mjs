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
    q('[data-next]').value = id;
    q('[data-add]').click();
  }
  function choose(selector, files) {
    const dt = new DataTransfer();
    files.forEach(f => dt.items.add(f));
    const input = q(selector);
    input.files = dt.files;
    input.dispatchEvent(new Event('change'));
  }
  add('resize');
  const width = q('[data-setting] input');
  width.value = '24';
  width.dispatchEvent(new Event('input'));
  assert(q('[data-steps] [data-action-title]').textContent.endsWith('24'), 'Step row should show its setting');
  add('rotate');
  add('toPdf');
  const choices = [...q('[data-next]').options].map(o => o.value);
  assert(choices.includes('rotatePdf') && choices.includes('splitPdf') && !choices.includes('resize'), 'Next actions should follow the PDF output');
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
  return 'PASS: type-aware steps, safe imports, batch error isolation, rename, actual PDF dimensions and rotation';
}
