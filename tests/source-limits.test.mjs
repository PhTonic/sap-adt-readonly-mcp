// A CDS source written to hold the parser: refused when it is past the limits, linear when it is not,
// and said either way (lib/source-limits.mjs, lib/precedent.mjs).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_NESTING, MAX_SOURCE, sourceLimit } from '../lib/source-limits.mjs';
import { parseAnnotations } from '../lib/annotations.mjs';
import { edgesFromText } from '../lib/precedent.mjs';
import { indexSources } from '../lib/annotation-index.mjs';
import { dataSourcesFrom } from '../lib/datasources.mjs';

const VHD = '@Consumption.valueHelpDefinition';
const VIEW = 'define view entity ZI_Demo as select from t001 {\n';
const fill = (piece, n = MAX_SOURCE - 200) => piece.repeat(Math.floor(n / piece.length));

test('the limits: size, brackets open at once; literals and comments are not nesting', () => {
  assert.equal(sourceLimit(`${VIEW} key bukrs }`), null);
  assert.equal(sourceLimit(undefined), null);
  assert.match(sourceLimit('x'.repeat(MAX_SOURCE + 1)), /300001 characters/);
  assert.equal(sourceLimit('x'.repeat(MAX_SOURCE)), null);
  assert.equal(sourceLimit('['.repeat(MAX_NESTING)), null);
  assert.match(sourceLimit('['.repeat(MAX_NESTING + 1)), /more than 40 brackets/);
  assert.equal(sourceLimit('{}'.repeat(500)), null, 'closed ones do not add up');
  const many = '{'.repeat(MAX_NESTING + 1);
  for (const s of [`@A: '${many}'`, `@A: 'it\'\'s ${many}'`, `// ${many}\n`, `-- ${many}\n`, `* ${many}\n`, `/* ${many} */`, `'${many}`, `/* ${many}`, `// ${many}`, `* ${many}`]) {
    assert.equal(sourceLimit(s), null, s.slice(0, 12));
  }
  assert.match(sourceLimit(`'a' ${many}`), /brackets/);
});

test('a refused source is unread by name, never a view without annotations', () => {
  const deep = `${VIEW}@UI: ${'{a: '.repeat(60)}`;
  const parsed = parseAnnotations(deep);
  assert.equal(parsed.name, 'ZI_Demo');
  assert.equal(parsed.unread, true);
  assert.match(parsed.limit, /brackets/);
  assert.deepEqual(edgesFromText(deep), []);
  const index = indexSources([{ file: 'ZDEMO/ZI_DEMO', repo: 'ZDEMO', layer: 'ddls', text: deep }]);
  assert.deepEqual(index.unread.map((u) => [u.entity, u.declares]), [['ZI_Demo', null]]);
  assert.match(index.unread[0].reason, /brackets/);
  assert.equal(index.entities.size, 0);
  assert.equal(parseAnnotations('x'.repeat(MAX_SOURCE + 1)).name, undefined, 'no header, no name');
});

test('sources just inside the limits do not hold the process', () => {
  // Each of these took between seconds and minutes before. The bound is loose on purpose: it tells
  // linear from quadratic on a slow machine, it does not measure.
  const pieces = [`${VHD}: [{}] @`, `${VHD}: [{ entity: { name: 'A' } }] `, `${VHD}: `, '@A.b: 1\n', 'a1,\n', ' ', 'parameters ', 'association [', 'x as '];
  for (const piece of pieces) {
    for (const text of [VIEW + fill(piece), `'${fill(piece).replace(/'/g, '')}'`]) {
      const started = performance.now();
      if (!sourceLimit(text)) {
        parseAnnotations(text);
        edgesFromText(text);
        indexSources([{ file: 'f', repo: 'r', layer: 'ddls', text }]);
      }
      dataSourcesFrom(text, 'f', { aliases: true });
      const ms = performance.now() - started;
      assert.ok(ms < 15_000, `${JSON.stringify(piece)}: ${Math.round(ms)} ms`);
    }
  }
});

test('the element of an edge is found through a run of annotations, whoever asks first', () => {
  const src = `${VIEW}  ${VHD}: [{ entity: { name: 'I_A', element: 'X' } }]\n  @UI.hidden: true\n  ${VHD}: [{ entity: { name: 'I_B', element: 'Y' } }]\n  key a.bukrs as CompanyCode,\n  ${VHD}: [{ entity: { name: 'I_C', element: 'Z' } }] name1 }`;
  assert.deepEqual(edgesFromText(src, 'f').map((e) => [e.line, e.kind, e.element, e.entity]), [
    [2, 'element', 'CompanyCode', 'I_A'],
    [4, 'element', 'CompanyCode', 'I_B'],
    [6, 'element', 'name1', 'I_C'],
  ]);
});

test('an annotation inside a literal is text, and one without a value borrows none', () => {
  assert.deepEqual(edgesFromText(`${VIEW} @EndUserText.label: '${VHD}: [{ entity: { name: X } }]' a }`), []);
  const bare = `${VIEW} ${VHD}: a, ${VHD}: [{ entity: { name: 'I_B', element: 'Y' } }] b }`;
  assert.deepEqual(edgesFromText(bare).map((e) => [e.element, e.entity]), [['b', 'I_B']]);
});
