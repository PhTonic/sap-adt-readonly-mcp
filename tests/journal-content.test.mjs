// The journal keeps codes, never what the system said. Every tool is driven against a system that
// fails, in several ways, with bait in every text it answers: none of it may reach the journal or
// the audit trail. The caller still gets the message; only the disk does not.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildTools } from '../tools/index.mjs';
import { readOnly } from '../lib/guard.mjs';
import { ownReads } from '../lib/adt-reads.mjs';
import { httpError } from '../lib/adt-http.mjs';
import { shape } from '../lib/journal.mjs';
import { failureOf, pathOf, ToolError } from '../lib/tool-error.mjs';

const BAIT = 'BAITTEXT';
const SAID = `${BAIT} order of a.person at 4711`;
const HIT = (type, uri) =>
  `<adtcore:objectReferences xmlns:adtcore="x"><adtcore:objectReference adtcore:uri="${uri}" adtcore:type="${type}" adtcore:name="ZDEMO" adtcore:packageName="ZDEMO_PKG"/></adtcore:objectReferences>`;
const EXCEPTION = `<exc:exception xmlns:exc="e"><type id="${BAIT}"/><localizedMessage lang="EN">${SAID}</localizedMessage></exc:exception>`;

/** Calls that reach the system through every tool; the schema of each accepts them. */
const CALLS = {
  adt_search: [{ query: 'ZDEMO*' }, { query: 'ZDEMO', objectType: 'CHKV' }],
  adt_read_source: [{ objectName: 'ZDEMO' }, { objectNames: ['ZDEMO'] }, { objectName: 'ZDEMO', enhancements: true }, { objectName: 'ZDEMO', textElements: true }, { objectName: 'ZDEMO', version: 'active' }, { objectName: 'ZDEMO', method: 'RUN' }],
  adt_object_info: [{ objectName: 'ZDEMO' }],
  adt_where_used: [{ objectName: 'ZDEMO' }],
  adt_package_tree: [{ packageName: 'ZDEMO_PKG' }],
  adt_annotation_scan: [{ package: 'ZDEMO_PKG' }],
  adt_annotation_chain: [{ entity: 'ZC_DEMO', element: 'Plant' }],
  adt_contract_check: [{ service: 'ZDEMO_SRVD' }],
  adt_transport: [{ number: 'DEVK900107' }, { number: 'DEVK900107', logs: true }, { recent: true }, { saved: true }, { object: { name: 'ZDEMO' } }],
  adt_transport_routes: [{}],
  adt_customizing: [{ table: 'T000' }],
  adt_runtime_errors: [{ feeds: true }, { list: { feed: 'dumps', filters: [{ attribute: 'user', value: BAIT }] } }, { list: { feed: 'gateway' } }],
  adt_atc_run: [{ objectName: 'ZDEMO' }],
  adt_launchpad: [{ kind: 'spaces' }, { kind: 'semobjs' }, { kind: 'catalogs' }],
  adt_syntax_check: [{ objectName: 'ZDEMO' }],
  adt_package_health: [{ package: 'ZDEMO_PKG' }],
  adt_find_definition: [{ objectName: 'ZDEMO', line: 1, column: 1 }],
  adt_used_objects: [{ objectName: 'ZDEMO' }],
  adt_value_help: [{ dataElement: 'ZDEMO_DE' }, { entity: 'ZC_DEMO', readAnnotations: true }],
  adt_clean_core_scan: [{ package: 'ZDEMO_PKG' }],
};

const catalog = path.join(import.meta.dirname, 'fixtures', 'clean-core-release.json');

/** Run every call against one kind of failure; returns the lines written and what the callers saw. */
async function run(reply) {
  const lines = [];
  const seen = [];
  const request = async (url, opts = {}) => {
    const r = reply(url, opts);
    if (r instanceof Error) throw r;
    return { status: 200, headers: { 'content-type': 'application/xml' }, body: r };
  };
  const raw = { httpClient: { request } };
  const cfg = {
    host: 'vhdemohost.example', client: '001', user: 'DEVUSER1', budget: { reads: 1e6 }, paths: { catalog },
    auditSink: (l) => lines.push(l),
    journalSink: (stream, r) => lines.push(`${stream} ${JSON.stringify(r)}`),
  };
  const tools = buildTools(cfg, { raw, user: 'DEVUSER1', api: readOnly(ownReads(raw)) });
  assert.deepEqual(tools.map((t) => t.definition.name).filter((n) => !CALLS[n]), [], 'every tool is driven here');
  for (const t of tools) {
    for (const args of CALLS[t.definition.name]) {
      try {
        seen.push(JSON.stringify(await t.handler(args, {})));
      } catch (e) {
        assert.notEqual(e.code, 'INVALID_ARGUMENTS', `${t.definition.name} ${JSON.stringify(args)}: ${e.message}`);
        seen.push(String(e.message));
      }
    }
  }
  return { lines, seen };
}

const search = (url) => url.includes('/informationsystem/search');
const refused = (status, url) => httpError(status, EXCEPTION, { 'content-type': 'application/xml' }, url);
const KINDS = {
  'everything answers 403': (url) => refused(403, url),
  'everything answers 500': (url) => refused(500, url),
  'a class is found, every read after it fails': (url) => (search(url) ? HIT('CLAS/OC', '/sap/bc/adt/oo/classes/zdemo') : refused(500, url)),
  'a program is found, every read after it fails': (url) => (search(url) ? HIT('PROG/P', '/sap/bc/adt/programs/programs/zdemo') : refused(404, url)),
  'a data element is found, its document fails': (url) => (search(url) ? HIT('DTEL/DE', '/sap/bc/adt/ddic/dataelements/zdemo') : refused(403, url)),
  'a class is found, the rest is another document': (url) => (search(url) ? HIT('CLAS/OC', '/sap/bc/adt/oo/classes/zdemo') : `<other>${SAID}</other>`),
};

for (const [kind, reply] of Object.entries(KINDS)) {
  test(`${kind}: no text of the system reaches the disk`, async () => {
    const { lines, seen } = await run(reply);
    assert.deepEqual(lines.filter((l) => l.includes(BAIT)), []);
    assert.ok(lines.some((l) => l.startsWith('calls ')) && lines.length > 20, 'the calls were journaled');
    if (!kind.includes('another document')) assert.ok(seen.some((s) => s.includes(BAIT)), 'the caller still reads what the system said');
  });
}

test('failureOf and pathOf: a code and an address, nothing else', () => {
  assert.equal(failureOf(refused(403, '/x')), 'HTTP_403');
  assert.equal(failureOf(new ToolError(SAID, { code: 'NOT_FOUND' })), 'NOT_FOUND');
  assert.equal(failureOf(new Error(SAID)), 'FAILED');
  assert.equal(pathOf(`/sap/bc/adt/runtime/dumps?$query=and+(+equals+(+user+,+${BAIT}+)+)`), '/sap/bc/adt/runtime/dumps');
  assert.equal(pathOf(undefined, 'feedCatalog'), 'feedCatalog');
});

test('an outcome that is a sentence is not written, whoever hands it over', () => {
  assert.equal(shape('calls', { tool: 't', ok: false, outcome: SAID }).outcome, 'UNCODED');
  assert.equal(shape('calls', { tool: 't', ok: false, outcome: 'HTTP_500' }).outcome, 'HTTP_500');
});

test('no journal line is built from the message of an error', () => {
  const root = path.join(import.meta.dirname, '..');
  const offenders = [];
  for (const dir of ['lib', 'tools']) {
    for (const f of fs.readdirSync(path.join(root, dir)).filter((n) => n.endsWith('.mjs'))) {
      fs.readFileSync(path.join(root, dir, f), 'utf8').split('\n').forEach((line, i) => {
        if (/\bdetail:.*\.(message|localizedMessage|reason|statusText|url)\b/.test(line) && !/pathOf\(/.test(line)) offenders.push(`${dir}/${f}:${i + 1} ${line.trim()}`);
      });
    }
  }
  // Two sentences of this server, not of the system: the state of its own catalogue file, and a
  // count of its own cap.
  const own = /^lib\/catalog\.mjs.*status\.reason|^tools\/used-objects\.mjs.*past maxReleaseReads/;
  assert.deepEqual(offenders.filter((o) => !own.test(o)), []);
});
