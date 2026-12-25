// What is withheld until the installation allows it, and what "disabled" reaches: no read behind the
// caller's back (lib/sensitive.mjs, lib/dump-after-500.mjs).

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { SENSITIVE, installSensitive } from '../lib/sensitive.mjs';
import { CUSTOMIZING_TABLES, buildSelect, previewPost } from '../lib/data-preview.mjs';
import { installEnvironment, validateSetting } from '../lib/environment.mjs';
import { dumpAfter500 } from '../lib/dump-after-500.mjs';
import { buildTools } from '../tools/index.mjs';

const cfg = (over = {}) => ({ host: 'vhdemohost.example', client: '001', user: 'DEVUSER1', budget: { reads: 100 }, auditSink: () => {}, journalSink: () => {}, paths: {}, ...over });
const sessionOf = (sent) => ({
  user: 'DEVUSER1',
  api: { searchObject: async () => { throw Object.assign(new Error('boom'), { status: 500 }); } },
  raw: { httpClient: { request: async (url, opts) => { sent.push(url); return { status: 200, headers: {}, body: opts?.body ?? '<atom:feed/>' }; } } },
});
const tool = (name, c, s) => buildTools(c, s).find((t) => t.definition.name === name);
beforeEach(() => installSensitive([]));

test('the full dump report is refused before anything is asked, with the way to allow it', async () => {
  const sent = [];
  const errors = tool('adt_runtime_errors', cfg(), sessionOf(sent));
  await assert.rejects(() => errors.handler({ detail: { id: 'x', full: true } }), (e) => e.code === 'WITHHELD' && /sensitive\.allow dumpReport/.test(e.message));
  assert.deepEqual(sent, []);
  // The dump without its variables is still there: it gets as far as asking the feed.
  await assert.rejects(() => errors.handler({ detail: { id: 'x' } }), /is not among the 0 entries/);
  assert.equal(sent.length, 1);
});

test('TVARVC is withheld: not announced, not built, not sent', async () => {
  const sent = [];
  const customizing = tool('adt_customizing', cfg(), sessionOf(sent));
  assert.doesNotMatch(customizing.definition.description, /TVARVC/);
  await assert.rejects(() => customizing.handler({ table: 'TVARVC' }), /withheld by this installation.*sensitive\.allow tvarvc/);
  // The POST is a second fence: a statement that did not come from buildSelect meets the same rule.
  await assert.rejects(() => previewPost(sessionOf(sent).raw, 'SELECT * FROM TVARVC', 1), /withheld/);
  assert.deepEqual(sent, []);
  assert.ok(CUSTOMIZING_TABLES.has('TVARVC'), 'the table stays on the closed list; the installation decides');
});

test('the installation allows each by name, and only names that exist', () => {
  installEnvironment({ settings: { 'sensitive.allow': validateSetting('sensitive.allow', 'tvarvc;dumpReport') } });
  assert.equal(buildSelect({ table: 'TVARVC', fields: ['NAME'] }).sql, 'SELECT NAME FROM TVARVC');
  assert.match(tool('adt_customizing', cfg(), sessionOf([])).definition.description, /TVARVC/);
  installEnvironment({ settings: {} });
  assert.throws(() => buildSelect({ table: 'TVARVC' }), /withheld/, 'the list is replaced, not added to');
  assert.throws(() => validateSetting('sensitive.allow', 'everything'), /is not a withheld read/);
  assert.throws(() => installSensitive(['everything']), /is not a withheld read/);
  assert.deepEqual(Object.keys(SENSITIVE), ['dumpReport', 'tvarvc']);
});

test('adt_runtime_errors disabled: a 500 of another tool reads no dump', async () => {
  const failed = Object.assign(new Error('boom'), { status: 500 });
  for (const [disabledTools, reads] of [[['adt_runtime_errors'], 0], [['adt_transport'], 1], [undefined, 1]]) {
    const sent = [];
    const c = cfg({ disabledTools });
    const s = sessionOf(sent);
    await assert.rejects(() => tool('adt_search', c, s).handler({ query: 'Z*' }), /boom/);
    assert.equal(sent.filter((u) => u.includes('/runtime/dumps')).length, reads, String(disabledTools));
    if (!reads) assert.equal(await dumpAfter500({ cfg: c, session: s, tool: 't', error: failed, since: 0 }), null);
  }
});
