import test from 'node:test';
import assert from 'node:assert/strict';
import { tools } from '../tools.ts';
import { parseGpx } from './gpx.ts';
import { docsCatalog } from './workflow/docs-catalog.ts';
import { runDocs } from './workflow/docs-run.ts';

const file = (name, text) => new File([text], name);
const run = (action, files, value) => runDocs(files, { action, value }, new AbortController().signal);
const one = async (...args) => {
  const outputs = await run(...args);
  assert.equal(outputs.length, 1);
  return outputs[0].text();
};

test('every Text, Colors and GPX tool has a corresponding action', () => {
  assert.deepEqual(new Set(Object.values(docsCatalog).map(a => a.tool)),
    new Set(tools.filter(t => ['text', 'colors', 'gpx'].includes(t.category)).map(t => t.slug)));
});

test('JSON output preserves tokens, not rounded JS numbers; invalid JSON stops execution', async () => {
  assert.equal(await one('formatJson', [file('n.json', ' { "n" : 9007199254740993 }')], 'Minify'), '{"n":9007199254740993}');
  await assert.rejects(run('validateJson', [file('n.json', '{x}')]), /Invalid JSON/);
});

test('compare uses input order and supports JSON normalization', async () => {
  assert.match(await one('compareText', [file('old.txt', 'a'), file('new.txt', 'b')]), /--- old.txt\n\+\+\+ new.txt\n-a\n\+b/);
  assert.doesNotMatch(await one('compareText', [file('a', '{"b":1,"a":2}'), file('b', '{"a":2,"b":1}')], 'Normalize JSON'), /^[+-](?![+-])/m);
  await assert.rejects(run('compareText', [file('only.txt', '')]), /exactly two/);
});

test('minify parses JavaScript and reports invalid source', async () => {
  assert.equal(await one('minifyJs', [file('in.js', 'console.log( 1 + 1 );')]), 'console.log(2);');
  await assert.rejects(run('minifyJs', [file('in.js', 'function {')]));
});

const gpx = (lat, year) => file(`${lat}.gpx`, `<gpx><wpt lat="${lat}" lon="0"/><trk><trkseg>${[0, 1, 2].map(n => `<trkpt lat="${lat}" lon="${n}"><time>${year}-01-01T00:00:0${n}Z</time></trkpt>`).join('')}</trkseg></trk></gpx>`);
test('GPX merge sorts by start time, retains waypoints and input segment boundaries', async () => {
  const later = gpx(20, 2025), earlier = gpx(10, 2024);
  const result = parseGpx(await one('mergeGpx', [later, earlier]));
  assert.equal(result.wpts.length, 2);
  assert.deepEqual(result.tracks[0].segs.map(s => s[0].lat), [10, 20]);
  assert.deepEqual(parseGpx(await one('mergeGpx', [later, earlier], 'Input order')).tracks[0].segs.map(s => s[0].lat), [20, 10]);
});

test('GPX edits apply the indicated point range and reject empty results', async () => {
  const files = [gpx(10, 2024)];
  assert.deepEqual(parseGpx(await one('trimGpx', files, '2-3')).tracks[0].segs[0].map(p => p.lon), [1, 2]);
  assert.equal(parseGpx(await one('splitGpx', files, 2)).tracks.length, 2);
  assert.equal(parseGpx(await one('simplifyGpx', files, 10)).tracks[0].segs[0].length, 2);
  const route = file('r.gpx', '<gpx><rte><rtept lat="0" lon="0"/><rtept lat="0" lon="1"/><rtept lat="0" lon="2"/></rte></gpx>');
  assert.deepEqual(parseGpx(await one('cutGpx', [route], '2-2')).tracks.map(t => [t.route, t.segs[0][0].lon]), [[true, 0], [true, 2]]);
  await assert.rejects(run('cutGpx', files, '1-3'), /every point/);
  await assert.rejects(run('trimGpx', files, '0-9'), /range/);
});

test('theme import, editing, export and WCAG report compose across light/dark variants', async () => {
  const src = file('site.css', ':root{--ink:#000;--paper:light-dark(#fff,#000);--gap:12px} body{margin:0}');
  const imported = await run('importTheme', [src]);
  assert.doesNotMatch(await imported[0].text(), /gap|margin/);
  await assert.rejects(run('importTheme', [src], 'Reject'), /--gap/);
  const edited = await run('setThemeColor', imported, '--ink: light-dark(#000,#fff)');
  assert.match(await one('exportTheme', edited, 'rgb'), /light-dark\(rgb\(/);
  const report = JSON.parse(await one('contrastTheme', edited, '--ink'));
  assert.deepEqual(report.checks.map(c => [c.variant, c.ratio, c.levels.AAA]), [['light', '21.00:1', true], ['dark', '21.00:1', true]]);
  await assert.rejects(run('setThemeColor', imported, '--ink:var(--other)'), /opaque/);
  await assert.rejects(run('contrastTheme', imported, '--absent'), /No color variable/);
});

test('cancellation and malformed input are surfaced instead of producing output', async () => {
  await assert.rejects(runDocs([], { action: 'formatJson' }, AbortSignal.abort()), { name: 'AbortError' });
  await assert.rejects(run('formatJson', [file('bad.json', new Uint8Array([0xff]))]), /UTF-8/);
  await assert.rejects(run('exportTheme', [file('bad.css', '')], 'invalid'), /choose/);
});
