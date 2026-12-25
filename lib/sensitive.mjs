// The reads whose answers are the likeliest to hold a secret or a person's data, withheld until the
// installation allows each by name (`sensitive.allow`; docs/security.md, "Withheld by default").
//
// An answer of this server goes to a language model, and from there to whoever operates it. Two
// reads carry free content nobody reviewed: the whole ST22 report prints the variables of the
// program that dumped, and TVARVC holds whatever custom code keeps in a variant variable. Neither
// is needed to read code, so neither is offered by accident.
//
// Nothing is masked on purpose: a pattern that finds some secrets reads as a promise that it finds
// all of them. A read is offered whole or not at all.

import { ToolError } from './tool-error.mjs';

/** Each withheld read, by the name the setting takes, and what it may carry. */
export const SENSITIVE = Object.freeze({
  dumpReport: 'the whole ST22 report, with the values of the chosen variables',
  tvarvc: 'the rows of TVARVC, which hold whatever custom code stores there',
});

/** The tables behind a name of SENSITIVE. */
const TABLES = new Map([['TVARVC', 'tvarvc']]);

let allowed = new Set();

/** Install what the environment allows; replaces the previous list. */
export function installSensitive(names = []) {
  for (const n of names) if (!Object.hasOwn(SENSITIVE, n)) throw new Error(`'${n}' is not a withheld read (${Object.keys(SENSITIVE).join(', ')})`);
  allowed = new Set(names);
}

export const isAllowed = (name) => allowed.has(name);

const how = (name) => `Only the operator can offer it: npm run config -- set sensitive.allow ${name}`;

/** Refuse a withheld read, before anything is asked of the system. */
export function assertAllowed(name) {
  if (isAllowed(name)) return;
  throw new ToolError(`Withheld by this installation: ${SENSITIVE[name]}. ${how(name)}`, { code: 'WITHHELD' });
}

/** Why a table is withheld, or null. */
export function tableWithheld(table) {
  const name = TABLES.get(table);
  return name && !isAllowed(name) ? `table ${table} is withheld by this installation: ${SENSITIVE[name]}. ${how(name)}` : null;
}
