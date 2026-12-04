import { sniff } from '../tool';
import { isSvg } from '../image';
import { id3Offset } from '../audio';

const cache = new WeakMap<File, Promise<string>>();
/** Prefer bytes over the name or MIME hint. Plain-text syntaxes share the same encoding;
 * their own parsers validate the complete document when the corresponding action runs. */
export function detectFormat(file: File): Promise<string> {
  let result = cache.get(file);
  if (!result) { result = inspect(file); cache.set(file, result); }
  return result;
}

async function inspect(file: File): Promise<string> {
  const known = await sniff(file);
  if (known !== 'unknown' && known !== 'zip') return known;
  const bytes = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  const ascii = (pos: number, s: string, source = bytes) => [...s].every((c, i) => source[pos + i] === c.charCodeAt(0));
  if (ascii(0, 'PK\x03\x04') || ascii(0, 'PK\x05\x06') || ascii(0, 'PK\x07\x08')) return 'zip';
  if (ascii(0, "7z\xbc\xaf'\x1c")) return '7z';
  if (ascii(0, 'Rar!\x1a\x07')) return 'rar';
  if (ascii(0, '\xfd7zXZ\x00')) return 'xz';
  if (ascii(0, 'BZh')) return 'bz2';
  if (ascii(0, 'MSCF')) return 'cab';
  if (ascii(257, 'ustar')) return 'tar';
  if (ascii(0, 'RIFF') && ascii(8, 'WAVE')) return 'wav';
  if (ascii(0, 'OggS')) return ascii(27 + bytes[26], 'OpusHead') ? 'opus' : 'ogg';
  if (ascii(4, 'ftyp') && /^(M4[ABP] |mp4[12]|isom|iso[2-6]|dash|3gp)/.test(String.fromCharCode(...bytes.slice(8, 12)))) return 'm4a';
  if (ascii(0, '\x1aE\xdf\xa3')) return 'webm';
  let audio = bytes;
  if (ascii(0, 'ID3')) {
    const offset = id3Offset(bytes, file.size);
    if (offset === undefined) return 'any';
    audio = new Uint8Array(await file.slice(offset, offset + 4).arrayBuffer());
  }
  if (ascii(0, 'fLaC', audio)) return 'flac';
  if (audio[0] === 255 && (audio[1] & 0xf6) === 0xf0) return 'aac';
  if (audio[0] === 255 && (audio[1] & 0xe0) === 0xe0) return 'mp3';
  if (audio !== bytes) return 'any';
  if (file.size >= 32774 && String.fromCharCode(...new Uint8Array(await file.slice(32769, 32774).arrayBuffer())) === 'CD001') return 'iso';
  const ext = file.name.split('.').pop()?.toLowerCase();
  // Old tar headers have no signature; check the header checksum instead.
  if (bytes.length >= 512 && ext === 'tar') {
    const stored = parseInt(String.fromCharCode(...bytes.slice(148, 156)), 8);
    if (stored === bytes.slice(0, 512).reduce((s, b, i) => s + (i >= 148 && i < 156 ? 32 : b), 0)) return 'tar';
  }
  if (bytes.includes(0)) return 'any';
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: bytes.length < file.size }).trimStart(); }
  catch { return 'any'; }
  if (text.startsWith('<')) {
    if (await isSvg(file)) return 'svg';
    if (/<(?:[\w.-]+:)?gpx[\s>]/i.test(text)) return 'gpx';
    if (/^(?:<!doctype html|<html[\s>])/i.test(text)) return 'html';
  }
  if (ext === 'json' || file.type === 'application/json') return 'json';
  if (ext === 'css' || file.type === 'text/css') return 'css';
  if (['js', 'mjs', 'cjs'].includes(ext ?? '') || file.type.includes('javascript')) return 'js';
  if (ext === 'md' || ext === 'markdown' || file.type === 'text/markdown') return 'markdown';
  if (ext === 'html' || ext === 'htm' || file.type === 'text/html') return 'html';
  if (ext !== 'txt' && file.type !== 'text/plain' && /^[{[]/.test(text)) return 'json';
  return 'txt';
}
