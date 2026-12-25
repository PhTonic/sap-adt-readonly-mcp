// The store, the token, the audit trail and the journal are the operator's: created for their owner
// only, and closed when an earlier version left them open (lib/private-files.mjs).

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendPrivate, closeToOthers, privateDir, touchPrivate } from '../lib/private-files.mjs';
import { loopbackToken, stateDir } from '../lib/config.mjs';
import { recordStart } from '../lib/audit.mjs';
import { openJournal } from '../lib/journal.mjs';
import { openStore } from '../lib/store.mjs';
import { rewriteJsonl } from '../lib/prune.mjs';
import { STATE_DIR_VARIABLE } from '../lib/environment.mjs';

const posix = { skip: process.platform === 'win32' && 'mode bits mean nothing on Windows' };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sap-adt-private-'));
const before = process.env[STATE_DIR_VARIABLE];
const umask = process.umask(0o022);
after(() => {
  process.umask(umask);
  if (before === undefined) delete process.env[STATE_DIR_VARIABLE];
  else process.env[STATE_DIR_VARIABLE] = before;
  fs.rmSync(root, { recursive: true, force: true });
});
const modeOf = (p) => (fs.statSync(p).mode & 0o777).toString(8);

test('a new installation: the folder and every file are the owner s alone', posix, () => {
  const dir = path.join(root, 'new');
  process.env[STATE_DIR_VARIABLE] = dir;
  stateDir({ check: () => {} });
  loopbackToken();
  openStore(path.join(dir, 'sap-adt.db')).close();
  recordStart({ host: 'vhdemohost.example', client: '001', user: 'DEVUSER1' });
  const logs = path.join(dir, 'logs');
  openJournal({ paths: { logs } }).call({ tool: 'adt_search', ok: true });
  assert.equal(modeOf(dir), '700');
  for (const f of ['token', 'sap-adt.db', 'audit.log']) assert.equal(modeOf(path.join(dir, f)), '600', f);
  const [day] = fs.readdirSync(path.join(logs, 'calls'));
  assert.equal(modeOf(path.join(logs, 'calls')), '700');
  assert.equal(modeOf(path.join(logs, 'calls', day)), '600');
});

test('an installation of an earlier version is closed when it is next used', posix, () => {
  const dir = path.join(root, 'old');
  fs.mkdirSync(dir, { mode: 0o755 });
  for (const f of ['token', 'audit.log']) fs.writeFileSync(path.join(dir, f), 'x\n', { mode: 0o644 });
  openStoreAsBefore(path.join(dir, 'sap-adt.db'));
  process.env[STATE_DIR_VARIABLE] = dir;
  assert.equal(loopbackToken(), 'x', 'the token stays the one the clients registered');
  recordStart({ host: 'vhdemohost.example', client: '001', user: 'DEVUSER1' });
  openStore(path.join(dir, 'sap-adt.db')).close();
  assert.equal(modeOf(dir), '700');
  for (const f of ['token', 'sap-adt.db', 'audit.log']) assert.equal(modeOf(path.join(dir, f)), '600', f);
});

/** A store as an earlier version left it: valid, and readable by everybody. */
function openStoreAsBefore(file) {
  const made = path.join(root, 'made.db');
  openStore(made).close();
  fs.copyFileSync(made, file);
  fs.chmodSync(file, 0o644);
}

test('a folder the state check refuses is left as it was found', posix, () => {
  const dir = path.join(root, 'refused');
  fs.mkdirSync(dir, { mode: 0o755 });
  process.env[STATE_DIR_VARIABLE] = dir;
  assert.throws(() => stateDir({ check: () => { throw new Error('Refusing to start'); } }), /Refusing/);
  assert.equal(modeOf(dir), '755');
});

test('a pruned file stays private', posix, () => {
  const file = path.join(root, 'audit.log');
  appendPrivate(file, 'a\n');
  rewriteJsonl(file, ['b']);
  assert.equal(modeOf(file), '600');
});

test('what cannot be closed is said, and never stops the server', posix, () => {
  const said = [];
  const warn = (m) => said.push(m);
  const denied = { statSync: () => ({ mode: 0o100644 }), chmodSync: () => { throw Object.assign(new Error('no'), { code: 'EPERM' }); } };
  assert.equal(closeToOthers('/x/audit.log', { fsx: denied, warn }), false);
  assert.match(said[0], /audit\.log is open to other users .*EPERM/);
  // /tmp named as the state directory: shared on purpose, so it is reported and not closed.
  let changed = false;
  const sticky = { statSync: () => ({ mode: 0o041777 }), chmodSync: () => { changed = true; } };
  assert.equal(closeToOthers('/tmp', { fsx: sticky, warn }), false);
  assert.equal(changed, false);
  assert.match(said[1], /shared folder/);
});

test('Windows: nothing is asked of the mode bits', () => {
  const never = { statSync: () => assert.fail('asked'), chmodSync: () => assert.fail('changed') };
  assert.equal(closeToOthers('x', { platform: 'win32', fsx: never }), true);
});

test('the helpers create what is missing', () => {
  const dir = privateDir(path.join(root, 'a', 'b'));
  const file = path.join(dir, 'f');
  touchPrivate(file);
  appendPrivate(file, 'x');
  assert.equal(fs.readFileSync(file, 'utf8'), 'x');
});
