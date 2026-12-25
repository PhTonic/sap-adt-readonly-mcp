// How much CDS source the parsers take on, asked once before any of them runs.
//
// The parsers of lib/annotations.mjs and lib/precedent.mjs are synchronous: while one works the
// server answers nobody. They read nested blocks again for each level, so a source written for it
// -- megabytes, or thousands of brackets never closed -- could hold the process for minutes. Real
// sources are far below both limits; one past them is not parsed and is SAID not to be, never
// answered as a view without annotations.

/** Characters. The largest CDS sources of a standard system are a small part of this. */
export const MAX_SOURCE = 300_000;
/** Brackets open at once, outside literals and comments. An annotation value nests a handful. */
export const MAX_NESTING = 40;

/**
 * Why this source is not parsed, or null. One pass; literals and comments are stepped over, so a
 * label full of brackets is not nesting.
 */
export function sourceLimit(source) {
  const s = String(source ?? '');
  if (s.length > MAX_SOURCE) return `the source has ${s.length} characters, past the ${MAX_SOURCE} this parser takes on`;
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "'") {
      // '' inside a literal closes it and opens the next one: the same result.
      i = s.indexOf("'", i + 1);
      if (i < 0) break;
    } else if ((c === '/' && s[i + 1] === '/') || (c === '-' && s[i + 1] === '-')) {
      i = s.indexOf('\n', i);
      if (i < 0) break;
    } else if (c === '*' && (i === 0 || s[i - 1] === '\n')) {
      i = s.indexOf('\n', i);
      if (i < 0) break;
    } else if (c === '/' && s[i + 1] === '*') {
      i = s.indexOf('*/', i + 2);
      if (i < 0) break;
      i += 1;
    } else if (c === '{' || c === '[' || c === '(') {
      depth += 1;
      if (depth > MAX_NESTING) return `more than ${MAX_NESTING} brackets are open at once: not the shape of a CDS source`;
    } else if (c === '}' || c === ']' || c === ')') depth = Math.max(0, depth - 1);
  }
  return null;
}
