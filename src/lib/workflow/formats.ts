const formatLabels: Record<string, string> = {
  jpeg: 'JPEG', png: 'PNG', webp: 'WebP', svg: 'SVG', pdf: 'PDF',
  mp3: 'MP3', wav: 'WAV', ogg: 'Ogg Vorbis', opus: 'Opus', flac: 'FLAC', m4a: 'M4A', aac: 'AAC', webm: 'WebM',
  zip: 'ZIP', '7z': '7z', gzip: 'Gzip', rar: 'RAR', tar: 'Tar', xz: 'XZ', bz2: 'Bzip2', cab: 'CAB', iso: 'ISO',
  txt: 'Plain text', json: 'JSON', js: 'JavaScript', markdown: 'Markdown', css: 'CSS', html: 'HTML', gpx: 'GPX track',
};
const group = (value: string, label: string, formats: string[]) => ({
  value, label, formats: formats.map(value => ({ value, label: formatLabels[value] })),
});
export const inputGroups = [
  group('image', 'Images', ['jpeg', 'png', 'webp', 'svg']),
  group('pdf', 'PDF', []),
  group('audio', 'Audio', ['wav', 'mp3', 'ogg', 'opus', 'm4a', 'aac', 'flac', 'webm']),
  group('archive', 'Archives', ['zip', '7z', 'gzip', 'rar', 'tar', 'xz', 'bz2', 'cab', 'iso']),
  group('text', 'Text & code', ['txt', 'json', 'js', 'markdown', 'css', 'html']),
  group('gpx', 'GPX tracks', []),
  group('css', 'Color themes (CSS)', []),
  group('any', 'Any file', []),
];
export const typeLabel = (t: string) => formatLabels[t] ?? inputGroups.find(g => g.value === t)?.label ?? t;
export const knownType = (t: string) => Object.hasOwn(formatLabels, t) || inputGroups.some(g => g.value === t);
const extensions: Record<string, string> = {
  jpeg: '.jpeg,.jpg', gzip: '.gz,.gzip,.tgz', bz2: '.bz2,.tbz,.tbz2', xz: '.xz,.txz',
  markdown: '.md,.markdown', js: '.js,.mjs,.cjs', html: '.htm,.html', ogg: '.ogg,.oga', opus: '.opus,.ogg',
  txt: '.txt,text/plain', m4a: '.m4a,.m4b,.mp4', webm: '.webm,.weba',
};
export function fileAccept(t: string): string {
  if (t === 'any') return '';
  if (t === 'text') return 'text/*,' + inputGroups.find(g => g.value === t)!.formats.map(f => fileAccept(f.value)).join(',');
  const group = inputGroups.find(g => g.value === t);
  return group?.formats.length ? group.formats.map(f => fileAccept(f.value)).join(',') : extensions[t] ?? `.${t}`;
}
export function describeType(t: string): string {
  const formats = inputGroups.find(g => g.value === t)?.formats;
  return formats?.length ? `${typeLabel(t)} (${formats.map(f => f.label).join(', ')})` : typeLabel(t);
}
export function accepts(expected: string | string[], actual: string): boolean {
  if (Array.isArray(expected)) return expected.some(type => accepts(type, actual));
  return expected === 'any' || expected === actual || !!inputGroups.find(g => g.value === expected)?.formats.some(f => f.value === actual);
}
