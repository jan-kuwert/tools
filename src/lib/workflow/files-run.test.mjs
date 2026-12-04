import assert from 'node:assert/strict';
import test from 'node:test';
import { unzipSync } from 'fflate';
import { runFiles } from './files-run.ts';

const signal = new AbortController().signal;
const run = (files, action, value) => runFiles(files, { action, value }, signal);

test('ZIP retains folder paths and handles duplicate names without overwriting', async () => {
  const [zip] = await run([new File(['first'], 'folder/a'), new File(['second'], 'folder/a')], 'zip', 'Normal');
  const files = unzipSync(new Uint8Array(await zip.arrayBuffer()));
  assert.deepEqual(Object.keys(files), ['folder/a', 'folder/a (2)']);
  assert.equal(new TextDecoder().decode(files['folder/a (2)']), 'second');
});

test('gzip, gunzip and extract round-trip plain gzip data, including empty files', async () => {
  for (const text of ['', 'Unicode: 動物']) {
    const [gz] = await run([new File([text], 'log.txt')], 'gzip');
    assert.equal(gz.name, 'log.txt.gz');
    for (const action of ['gunzip', 'extract']) {
      const [file] = await run([gz], action);
      assert.equal(file.name, 'log.txt');
      assert.equal(await file.text(), text);
    }
  }
});

test('bulk rename uses batch order and preserves folder, extension, contents and metadata', async () => {
  const files = ['dir/First.txt', 'right/Next.TXT'].map((name, i) => new File([String(i)], name, { type: 'text/plain', lastModified: 1 }));
  const result = await run(files, 'rename', '{id}-{name}');
  assert.deepEqual(result.map(f => f.name), ['dir/1-First.txt', 'right/2-Next.TXT']);
  assert.equal(result[1].type, files[1].type);
  assert.equal(result[1].lastModified, 1);
  assert.equal(await result[1].text(), '1');
  await assert.rejects(run([files[0], files[0]], 'rename', '{name}'), /duplicate/);
  await assert.rejects(run(files, 'rename', '../{id}'), /path separators/);
});

test('invalid input, size limits and cancellation fail before returning any files', async () => {
  const file = new File(['no gzip data'], 'bad.gz');
  await assert.rejects(run([file], 'gunzip'), /gzip-compressed/);
  await assert.rejects(run([file, file], 'gzip'), /one file/);
  await assert.rejects(runFiles([file], { action: 'rename' }, AbortSignal.abort()), { name: 'AbortError' });
  class Oversized extends File { get size() { return 501 * 1024 * 1024; } }
  for (const action of ['gzip', 'gunzip', 'zip', 'sevenZip', 'extract']) {
    await assert.rejects(run([new Oversized([], 'large')], action), /[25]00 MB/);
  }
});
