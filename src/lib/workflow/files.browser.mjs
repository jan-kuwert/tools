// On the built or dev workflow page: await page.evaluate(checkEncryptedRoundTrip).
export default async function checkEncryptedRoundTrip() {
  const q = s => document.querySelector(s);
  const wait = async fn => {
    const end = performance.now() + 15000;
    while (!fn()) {
      if (performance.now() > end) throw new Error(`Timed out: ${q('#batch-status').textContent} ${q('#batch-list').textContent}`);
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  };
  const choose = (select, value) => { select.value = value; select.dispatchEvent(new Event('change')); };
  choose(q('[data-category]'), 'any');
  for (const id of ['sevenZip', 'extract']) {
    choose(q('[data-next]'), id); q('[data-add]').click();
    if (id === 'sevenZip') choose(q('[data-setting] select'), 'Encrypted (AES-256)');
  }
  const files = new DataTransfer();
  files.items.add(new File(['hello'], 'test.txt'));
  q('[data-input]').files = files.files; q('[data-input]').dispatchEvent(new Event('change'));
  q('#run-batch').click();
  for (let i = 0; i < 2; i++) {
    await wait(() => q('dialog[open] input'));
    q('dialog[open] input').value = 'round-trip-test';
    q('dialog[open] button[value="continue"]').click();
  }
  await wait(() => q('#batch-status').textContent.startsWith('Finished'));
  if (!q('#batch-status').textContent.includes('1 succeeded, 0 failed') || !q('#batch-list').textContent.includes('test.txt'))
    throw new Error(q('#batch-list').textContent);
  return 'PASS: password-protected archive created and extracted, no password in workflow';
}
