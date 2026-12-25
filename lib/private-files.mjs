// The files only the operator reads: the store, the token, the audit trail, the journal.
//
// None of them holds the SAP password, and all of them say something about the installation: the
// host, the SAP user, the objects read, the hashes of the callers' tokens. On POSIX a file made
// with the default umask is readable by every user of the machine, so each is created 0600 in a
// 0700 folder, and one an earlier version left open is closed when it is next used.
//
// Windows has no mode bits worth setting: there the profile folder's access list decides, as for
// the password file (lib/password-file.mjs).

import fs from 'node:fs';

export const PRIVATE_FILE = 0o600;
export const PRIVATE_DIR = 0o700;

/** Paths already closed, or reported, in this process: one stat per path, not one per line. */
const DONE = new Set();

/**
 * Take the group's and everybody's access from an existing path. Returns true when nobody else has
 * access afterwards. A path of another owner cannot be changed (a mounted volume, a folder the
 * platform made): said once on stderr, never an error, because the server still has to start.
 */
export function closeToOthers(path, { platform = process.platform, fsx = fs, warn = (m) => process.stderr.write(m) } = {}) {
  if (platform === 'win32') return true;
  const { mode } = fsx.statSync(path);
  if ((mode & 0o077) === 0) return true;
  try {
    // A sticky folder (/tmp) is shared on purpose: closing it would break whoever shares it.
    if (mode & 0o1000) throw new Error('it is a shared folder');
    fsx.chmodSync(path, mode & 0o7700);
    return true;
  } catch (e) {
    warn(`[sap-adt] ${path} is open to other users of this machine and could not be closed (${e?.code ?? e?.message ?? e}): restrict it to the account that runs the server.\n`);
    return false;
  }
}

const closeOnce = (path) => {
  if (DONE.has(path)) return;
  DONE.add(path);
  closeToOthers(path);
};

/** The folder, created for its owner only; an existing one is closed. */
export function privateDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: PRIVATE_DIR });
  closeOnce(dir);
  return dir;
}

/** Append one text to a private file, creating it for its owner only. */
export function appendPrivate(file, text) {
  fs.appendFileSync(file, text, { mode: PRIVATE_FILE });
  closeOnce(file);
}

/** Make sure a file exists and is private BEFORE another library opens it (SQLite). */
export function touchPrivate(file) {
  fs.closeSync(fs.openSync(file, 'a', PRIVATE_FILE));
  closeOnce(file);
}
