import { archiveFiles, createZip, safeEntryName } from '../archive.ts';
import { renameOne, ymd, type RenameOpts } from '../rename.ts';
import { runSevenZip } from '../sevenzip.ts';
import { formatBytes, sniff } from '../tool.ts';
import { filesCatalog } from './files-catalog.ts';
import { archivePassword } from './password.ts';
import type { Step } from './types.ts';

const MB = 1024 * 1024;
const MAX_ARCHIVE = 500 * MB;
const MAX_ENTRIES = 10_000;
const noProgress = () => {};

// Keep nested archive paths in the output names so an extract → ZIP recipe preserves folders.
function pathOf(file: File): string {
  return safeEntryName(file.webkitRelativePath || file.name) || 'file';
}

function rename(files: File[], pattern: string): File[] {
  const options: RenameOpts = {
    template: pattern, start: 1, pad: 1, kase: 'keep', spaces: 'keep', find: '', replace: '',
    strip: false, keepExt: true, lowerExt: false,
  };
  const used = new Set<string>();
  const today = ymd(Date.now());
  return files.map((file, i) => {
    const path = pathOf(file);
    const start = path.lastIndexOf('/') + 1;
    const leaf = renameOne({ name: path.slice(start), size: formatBytes(file.size), lastModified: file.lastModified }, i, options, today);
    if (!leaf || safeEntryName(leaf) !== leaf || /[\\/]/.test(leaf)) {
      throw new Error('The rename pattern must produce a nonempty file name without path separators.');
    }
    const name = path.slice(0, start) + leaf;
    const key = name.toLocaleLowerCase();
    if (used.has(key)) throw new Error(`The pattern produces duplicate name “${name}”. Include {id} to number the files.`);
    used.add(key);
    return new File([file], name, { type: file.type, lastModified: file.lastModified });
  });
}

async function gzip(file: File, compress: boolean, signal: AbortSignal): Promise<File> {
  if (file.size > 200 * MB) throw new Error('Gzip input exceeds 200 MB.');
  if (!compress && await sniff(file) !== 'gzip') throw new Error('Expected gzip-compressed data.');
  const codec = compress ? new CompressionStream('gzip') : new DecompressionStream('gzip');
  const reader = file.stream().pipeThrough(codec, { signal }).getReader();
  const chunks: BlobPart[] = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_ARCHIVE) throw new Error('Gzip output exceeds 500 MB.');
      chunks.push(value as BlobPart);
    }
  } catch (error) {
    await reader.cancel().catch(noProgress);
    signal.throwIfAborted();
    throw error;
  } finally {
    reader.releaseLock();
  }
  const path = pathOf(file);
  const name = compress ? `${path}.gz` : path.replace(/\.tgz$/i, '.tar').replace(/\.gz$/i, '');
  return new File(chunks, safeEntryName(name) || 'decompressed', { type: compress ? 'application/gzip' : 'application/octet-stream' });
}

async function pack(files: File[], format: '7z' | 'zip', compression: Step['value'], signal: AbortSignal): Promise<File> {
  if (files.reduce((sum, file) => sum + file.size, 0) > MAX_ARCHIVE) throw new Error('Archive inputs exceed 500 MB in total.');
  const entries = archiveFiles(files.map(file => ({ file, dir: (file.webkitRelativePath || '').split('/').slice(0, -1).join('/') })));
  const level = compression === 'Maximum' ? 9 : compression === 'Store' ? 0 : format === 'zip' ? 6 : 5;
  if (format === 'zip') {
    const blob = await createZip(entries, level, signal, noProgress);
    return new File([blob], 'archive.zip', { type: blob.type });
  }
  const password = compression === 'Encrypted (AES-256)' ? await archivePassword('Password for the new 7z archive', signal) : undefined;
  const result = await runSevenZip({ op: 'create', format, files: entries, level, password }, { signal, onProgress: noProgress });
  signal.throwIfAborted();
  if (result.type === 'error') throw new Error(result.message);
  if (result.type !== 'created') throw new Error('7-Zip did not return an archive.');
  return new File([result.data], 'archive.7z', { type: 'application/x-7z-compressed' });
}

async function extract(file: File, signal: AbortSignal): Promise<File[]> {
  if (file.size > MAX_ARCHIVE) throw new Error('Archive exceeds 500 MB.');
  if (await sniff(file) === 'gzip' && !/\.(tgz|tar\.gz)$/i.test(file.name)) return [await gzip(file, false, signal)];
  // The worker checks advertised sizes and actual writes, skips links, and handles compressed tar.
  const unpack = (password?: string) => runSevenZip({
    op: 'extract', name: file.name, blob: file, maxBytes: MAX_ARCHIVE, maxEntries: MAX_ENTRIES, password,
  }, { signal, onProgress: noProgress });
  let result = await unpack();
  if (result.type === 'error') {
    // With encrypted 7z headers, this WASM build can throw its numeric C++ exception
    // before it emits a listing (and thus before it can report "password required").
    const unreadableHeader = /^7-Zip stopped unexpectedly: \d+$/.test(result.message)
      && String.fromCharCode(...new Uint8Array(await file.slice(0, 6).arrayBuffer())) === "7z\xbc\xaf'\x1c";
    if (unreadableHeader || ['password', 'wrong-password'].includes(result.code)) {
      result = await unpack(await archivePassword(unreadableHeader
        ? `Cannot read the header of ${file.name}. If it is encrypted, enter its password.`
        : `Password for ${file.name}`, signal));
      if (result.type === 'error') throw new Error('Could not open the archive. Check the password and that the archive is intact.');
    }
  }
  signal.throwIfAborted();
  if (result.type === 'error') {
    if (result.code === 'password' || result.code === 'wrong-password') {
      throw new Error('Could not open this archive with that password.');
    }
    throw new Error(result.message);
  }
  if (result.type !== 'extracted') throw new Error('7-Zip did not return extracted files.');
  if (result.warning) throw new Error(result.warning); // Do not feed partial results to subsequent steps.
  const entries = result.entries.flatMap(({ name, data }) => {
    const path = safeEntryName(name);
    return path && !path.startsWith('__MACOSX/') ? [{ file: new File([data], path), dir: '' }] : [];
  });
  if (!entries.length) throw new Error('The archive contains no files.');
  return archiveFiles(entries).map(({ name, blob }) => new File([blob], name));
}

export async function runFiles(files: File[], step: Step, signal: AbortSignal): Promise<File[]> {
  signal.throwIfAborted();
  if (!Object.hasOwn(filesCatalog, step.action)) throw new Error('Unknown file action.');
  if (!files.length) throw new Error('Select at least one file.');
  if (!filesCatalog[step.action].batch && files.length !== 1) throw new Error('This step takes one file at a time.');
  switch (step.action) {
    case 'zip': case 'sevenZip': return [await pack(files, step.action === 'zip' ? 'zip' : '7z', step.value, signal)];
    case 'gzip': case 'gunzip': return [await gzip(files[0], step.action === 'gzip', signal)];
    case 'extract': return extract(files[0], signal);
    case 'rename': return rename(files, String(step.value ?? filesCatalog.rename.field!.initial));
    default: throw new Error('Unknown file action.');
  }
}
