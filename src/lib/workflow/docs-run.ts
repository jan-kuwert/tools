import { docsCatalog } from './docs-catalog.ts';
import type { Step } from './types.ts';
import type { Gpx, Track } from '../gpx.ts';
import type { Check, ColorFormat } from '../color.ts';

const MB = 1024 * 1024;
const stem = (name: string) => name.replace(/\.[^.]+$/, '') || 'document';
const fileOf = (text: string, name: string, type: string) => new File([text], name, { type });

async function read(file: File, maxMB: number, signal: AbortSignal) {
  signal.throwIfAborted();
  if (file.size > maxMB * MB) throw new Error(`${file.name} exceeds the ${maxMB} MB limit.`);
  const buffer = await file.arrayBuffer();
  signal.throwIfAborted();
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
  catch { throw new Error(`${file.name} is not valid UTF-8 text.`); }
  if (text.includes('\0')) throw new Error(`${file.name} contains binary data.`);
  return text;
}

async function textAction(files: File[], id: string, value: string, signal: AbortSignal) {
  const first = files[0];
  const base = stem(first.name);
  if (id === 'compareText' && files.length !== 2) throw new Error('Choose exactly two files to compare.');
  const text = await read(first, id === 'minifyJs' ? 10 : 50, signal);
  switch (id) {
    case 'validateJson':
    case 'formatJson': {
      const { jsonError, formatJson } = await import('../json.ts');
      const err = jsonError(text);
      if (err) throw new Error(`Invalid JSON in ${first.name}: ${err}`);
      if (id === 'validateJson') return [fileOf(text, `${base}.json`, 'application/json')];
      const indent = value === 'Minify' ? '' : value === 'Tab' ? '\t' : value === '4 spaces' ? '    ' : '  ';
      return [fileOf(formatJson(text, indent), `${base}${indent ? '' : '.min'}.json`, 'application/json')];
    }
    case 'minifyJs': {
      const { minify } = await import('terser');
      signal.throwIfAborted();
      const { code } = await minify(text, { module: value === 'Module' });
      if (code === undefined) throw new Error(`No JavaScript output for ${first.name}.`);
      return [fileOf(code, `${base}.min.js`, 'text/javascript')];
    }
    case 'markdownHtml': {
      const { markdownDocument, renderMarkdown } = await import('../markdown.ts');
      signal.throwIfAborted();
      return [fileOf(markdownDocument(base, renderMarkdown(text)), `${base}.html`, 'text/html')];
    }
    case 'compareText': {
      const { diffLines, sortJsonKeys } = await import('../diff.ts');
      const { jsonError, formatJson } = await import('../json.ts');
      const sources = [text, await read(files[1], 50, signal)];
      const [a, b] = sources.map((source, i) => {
        if (value === 'Normalize JSON') {
          const error = jsonError(source);
          if (error) throw new Error(`Invalid JSON in ${files[i].name}: ${error}`);
          source = formatJson(sortJsonKeys(source), '  ');
        }
        // A short line can otherwise allocate many times its source size as individual edit records.
        const lines = source.split(/\r?\n/, 250001);
        if (lines.length > 250000) throw new Error('Compare supports up to 250,000 lines per file.');
        return lines;
      });
      const { edits, exact } = diffLines(a, b, value === 'Ignore whitespace');
      const rows = edits.map(([op, i, j]) => op === 2 ? `+${b[j]}` : `${op === 1 ? '-' : ' '}${a[i]}`);
      const header = [`--- ${first.name}`, `+++ ${files[1].name}`];
      if (!exact) header.push('Changes too extensive for exact alignment; showing the changed block.');
      return [fileOf([...header, ...rows, ''].join('\n'), `${base}-comparison.txt`, 'text/plain')];
    }
    default: throw new Error(`Unknown text action: ${id}`);
  }
}

async function gpxAction(files: File[], id: string, value: string, signal: AbortSignal) {
  const g = await import('../gpx.ts');
  const docs: Gpx[] = [];
  for (const file of files) {
    const doc = g.parseGpx(await read(file, g.MAX_BYTES / MB, signal));
    if (!doc.tracks.length || doc.tracks.some(t => !g.count(t))) throw new Error(`${file.name} needs a non-empty GPX track or route.`);
    docs.push(doc);
  }
  let result = docs[0];
  if (id === 'mergeGpx') {
    const tracks = docs.flatMap(d => d.tracks);
    if (tracks.length < 2) throw new Error('Choose at least two GPX tracks to merge.');
    result = { ...result, ns: Object.fromEntries(docs.flatMap(d => Object.entries(d.ns))),
      wpts: docs.flatMap(d => d.wpts), tracks: [g.merge(tracks, value === 'Start time', false)] };
  } else {
    const edit = (t: Track): Track | Track[] => {
      const n = Number(value);
      const count = g.count(t);
      switch (id) {
        case 'reverseGpx': return g.reverse(t);
        case 'splitGpx':
          if (n >= count) throw new Error(`Split point must be inside the track (it has ${count} points).`);
          return g.split(t, n - 1);
        case 'trimGpx':
        case 'cutGpx': {
          const m = /^(\d+)\s*-\s*(\d+)$/.exec(value.trim());
          if (!m || +m[1] < 1 || +m[2] < +m[1] || +m[2] > count) throw new Error(`Enter an inclusive point range between 1 and ${count}.`);
          if (id === 'trimGpx') return g.trim(t, +m[1] - 1, +m[2] - 1);
          const cut = g.cut(t, +m[1] - 1, +m[2] - 1, false);
          // GPX routes have no segment breaks. Keep both sides as separate routes.
          return cut.route && cut.segs.length > 1 ? cut.segs.map(s => ({ ...cut, segs: [s] })) : cut;
        }
        case 'simplifyGpx': return g.simplify(t, n);
        case 'spikesGpx': return g.removeSpikes(t, n);
        case 'pausesGpx': return g.removePauses(t, 1, n, false);
        case 'endsGpx': return g.privacy(t, n, n);
        default: throw new Error(`Unknown GPX action: ${id}`);
      }
    };
    const tracks = result.tracks.flatMap(edit);
    if (tracks.some(t => !g.count(t))) throw new Error('This edit would remove every point from a track.');
    result = { ...result, tracks };
  }
  return [fileOf(g.serializeGpx(result), id === 'mergeGpx' ? 'merged.gpx' : `${stem(files[0].name)}.gpx`, 'application/gpx+xml')];
}

async function colorAction(file: File, id: string, value: string, signal: AbortSignal) {
  const c = await import('../color.ts');
  const parse = (css: string) => {
    const p = c.parseCssColors(css);
    if (p.names.some(n => !c.parseHex(String(p.light[n])) || !c.parseHex(String(p.dark[n])))) throw new Error('Invalid color variable in stylesheet.');
    return p;
  };
  const p = parse(await read(file, 5, signal));
  if (!p.names.length && id !== 'setThemeColor') throw new Error('No opaque color custom properties found in the stylesheet.');
  const base = stem(file.name);
  if (id === 'contrastTheme') {
    if (p.names.length < 2) throw new Error('Contrast checking needs at least two color variables.');
    const auto = value.trim() === 'auto';
    const fg = auto ? p.names[0] : value.trim().replace(/^--/, '');
    if (!p.names.includes(fg)) throw new Error(`No color variable named --${fg}.`);
    const roles = auto ? c.CHECKS.filter(check => p.names.includes(check.fg) && p.names.includes(check.bg)) : [];
    const pairs: Check[] = roles.length ? roles : p.names.filter(n => n !== fg).map(bg => ({ fg, bg, kind: 'text', label: `--${fg} on --${bg}` }));
    const variants = p.hasDark ? ['light', 'dark'] as const : ['light'] as const;
    const checks = pairs.flatMap(pair => variants.map(variant => {
      const ratio = c.contrast(c.parseHex(p[variant][pair.fg])!, c.parseHex(p[variant][pair.bg])!);
      return { ...pair, variant, ratio: c.formatRatio(ratio), levels: Object.fromEntries(c.LEVELS[pair.kind].map(l => [l.label, ratio >= l.min])) };
    }));
    return [fileOf(JSON.stringify({ standard: 'WCAG 2.2 contrast', checks, skipped: p.skipped }, null, 2), `${base}-contrast.json`, 'application/json')];
  }
  if (id === 'importTheme' && value === 'Reject' && p.skipped.length) throw new Error(`Unsupported color values: ${p.skipped.map(n => `--${n}`).join(', ')}.`);
  if (id === 'setThemeColor') {
    if (!/^--[\w-]+\s*:\s*[^;{}]+;?$/.test(value.trim())) throw new Error('Enter one CSS color declaration, e.g. --primary: #4f46e5.');
    const patch = parse(`:root { ${value.trim()} }`);
    if (patch.names.length !== 1) throw new Error('Use an opaque hex, RGB, HSL, or light-dark() color.');
    const [n] = patch.names;
    if (!p.names.includes(n)) p.names.push(n);
    p.light[n] = patch.light[n];
    p.dark[n] = patch.dark[n];
    p.hasDark ||= patch.hasDark;
  }
  const format: ColorFormat = id === 'exportTheme' ? value as ColorFormat : 'hex';
  return [fileOf(c.paletteCss(p.names, p.light, p.dark, p.hasDark, format), `${base}-theme.css`, 'text/css')];
}

/** Group actions consume the selected files in order; other actions process one file per invocation. */
export async function runDocs(files: File[], step: Step, signal: AbortSignal): Promise<File[]> {
  signal.throwIfAborted();
  if (!Object.hasOwn(docsCatalog, step.action)) throw new Error(`Unknown document action: ${step.action}`);
  const { field, batch, module, label } = docsCatalog[step.action];
  if (!files.length || (!batch && files.length !== 1)) throw new Error(`${label}: choose ${batch ? 'input files' : 'one input file'}.`);
  const value = step.value ?? field?.initial;
  if (!field && step.value !== undefined) throw new Error(`${label} takes no value.`);
  if (field) {
    if (field.options && !field.options.includes(String(value))) throw new Error(`${field.label}: choose ${field.options.join(', ')}.`);
    if (field.min !== undefined && (typeof value !== 'number' || !Number.isInteger(value) || value < field.min || value > field.max!)) throw new Error(`${field.label}: enter a whole number from ${field.min} to ${field.max}.`);
    if (typeof field.initial === 'string' && (typeof value !== 'string' || !value.trim())) throw new Error(`Enter ${field.label.toLowerCase()}.`);
  }
  const param = String(value ?? '');
  const outputs = module === 'text' ? await textAction(files, step.action, param, signal)
    : module === 'gpx' ? await gpxAction(files, step.action, param, signal)
    : await colorAction(files[0], step.action, param, signal);
  signal.throwIfAborted();
  return outputs;
}
