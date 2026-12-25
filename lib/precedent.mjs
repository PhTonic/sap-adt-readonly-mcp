// What has already been bound to what: the value-help edges of a CDS source.
//
// The most useful evidence for "which value help does this field want" is not a rule -- it is
// what a source already binds. adt_value_help reads that from the system: the analysed entity's
// own source (which fields are already covered) and, opt-in, the source of another consumer of
// the recommended value help (to copy its additionalBinding instead of inventing one).
//
// It does not treat another consumer as a rule: it is quoted as a precedent with its object and
// line, never as a norm.
//
// Element attribution is positional, because that is how CDS works: annotations precede
// the element they belong to. The same parser therefore serves a view source and a plain-text
// excerpt, which a view parser would choke on.

import { stripComments, elementName } from './annotations.mjs';
import { sourceLimit } from './source-limits.mjs';

/** Read a balanced `[...]` or `{...}` starting at `from`, returning [text, end]. */
function readBalanced(text, from, open, close) {
  let depth = 0;
  let i = from;
  while (i < text.length) {
    const c = text[i];
    if (c === "'") {
      i++;
      while (i < text.length && !(text[i] === "'" && text[i + 1] !== "'")) {
        i += text[i] === "'" ? 2 : 1;
      }
      i++;
      continue;
    }
    if (c === open) depth++;
    else if (c === close) {
      depth--;
      if (depth === 0) return [text.slice(from, i + 1), i + 1];
    }
    i++;
  }
  return [text.slice(from), text.length];
}

/**
 * The records inside a `valueHelpDefinition` value.
 *
 * Values stay raw text, as in lib/annotations.mjs: `element: 'grund'` keeps its lower
 * case, and nothing is normalised into a shape SAP did not write.
 *
 * @param {string} raw e.g. `[{ entity: { name: 'ZI_X', element: 'Stcd2' } }]`
 */
export function parseVhdValue(raw) {
  const text = String(raw ?? '');
  const out = [];
  let i = text.indexOf('{');
  while (i >= 0) {
    const [block, end] = readBalanced(text, i, '{', '}');
    // additionalBinding is a nested array of records; take it out before reading the
    // scalars, so its own `element:` is not read as the entity's.
    const bindings = [];
    const abAt = block.search(/additionalBinding\s*:/i);
    let scalars = block;
    if (abAt >= 0) {
      const bracket = block.indexOf('[', abAt);
      if (bracket >= 0) {
        const [arr, arrEnd] = readBalanced(block, bracket, '[', ']');
        scalars = block.slice(0, abAt) + block.slice(arrEnd);
        let j = arr.indexOf('{');
        while (j >= 0) {
          const [b, bEnd] = readBalanced(arr, j, '{', '}');
          const rec = {};
          for (const [, k, v] of b.matchAll(/\b([A-Za-z]\w*)\s*:\s*('(?:[^']|'')*'|#\w+|\w+)/g)) {
            rec[k] = v.replace(/^'|'$/g, '').replace(/''/g, "'");
          }
          if (Object.keys(rec).length) bindings.push(rec);
          j = arr.indexOf('{', bEnd);
        }
      }
    }
    const entityBlock = /entity\s*:\s*\{([^}]*)\}/i.exec(scalars);
    const pick = (src, key) =>
      new RegExp(`${key}\\s*:\\s*'((?:[^']|'')*)'`, 'i').exec(src ?? '')?.[1]?.replace(/''/g, "'");
    const rec = {
      entity: {
        name: pick(entityBlock?.[1], 'name'),
        element: pick(entityBlock?.[1], 'element'),
      },
      ...(bindings.length ? { additionalBinding: bindings } : {}),
    };
    for (const key of ['qualifier', 'label', 'presentationVariantQualifier']) {
      const v = pick(scalars.replace(/entity\s*:\s*\{[^}]*\}/i, ''), key);
      if (v !== undefined) rec[key] = v;
    }
    if (rec.entity.name) out.push(rec);
    i = text.indexOf('{', end);
  }
  return out;
}

/**
 * Every `valueHelpDefinition` edge in one text, with the element each belongs to.
 *
 * @param {string} source file contents (CDS source or a text dump of one)
 * @param {string} [file] shown in the citation
 * @returns {{file?:string, line:number, element:string|null, entity:string,
 *            entityElement?:string, additionalBinding?:object[], raw:string}[]}  empty for a
 *            source past lib/source-limits.mjs: a caller that must tell the two apart asks
 *            `sourceLimit` first
 */
export function edgesFromText(source, file) {
  if (sourceLimit(source)) return [];
  const s = stripComments(String(source ?? ''));
  const elementAfter = elementFinder(s);
  const before = positions(s);
  // An annotation written inside a literal is text, not an annotation.
  const matches = [...withoutLiterals(s).matchAll(/@\s*Consumption\.valueHelpDefinition\s*:/gi)];
  const out = [];
  const owned = new Set();
  // Last first: what follows an annotation is then already known when the one before it asks, so
  // a run of annotations is walked once and not once per annotation in it.
  for (const m of matches.reverse()) {
    const valueAt = s.indexOf('[', m.index + m[0].length - 1);
    // A value belongs to the annotation nearest before it; one with no value of its own has none.
    if (valueAt < 0 || owned.has(valueAt)) continue;
    owned.add(valueAt);
    const [raw, end] = readBalanced(s, valueAt, '[', ']');
    const { asElement, asParameter } = elementAfter(end, m.index);
    const element = asElement ?? asParameter ?? null;
    const { line, inParameters } = before(m.index);
    const kind = inParameters || (!asElement && asParameter) ? 'parameter'
      : asElement ? 'element'
      : 'unknown';
    const rows = parseVhdValue(raw).map((rec) => ({
      ...(file ? { file } : {}),
      line,
      element,
      kind,
      entity: rec.entity.name,
      entityElement: rec.entity.element,
      ...(rec.additionalBinding ? { additionalBinding: rec.additionalBinding } : {}),
      ...(rec.qualifier ? { qualifier: rec.qualifier } : {}),
      raw: raw.replace(/\s+/g, ' ').trim(),
    }));
    out.push(...rows.reverse());
  }
  return out.reverse();
}

/** The same text with what stands between quotes blanked: same length, same offsets. */
const withoutLiterals = (s) => s.replace(/'[^']*(?:'|$)/g, (l) => ' '.repeat(l.length));

/**
 * What stands before an offset: its line, and whether it is in the parameter list. In a DDLX a
 * parameter is a bare name, indistinguishable from an element by shape alone -- `p_channel` reads
 * as both. What separates them is position: everything between the `parameters` keyword and the
 * `{` that opens the body is a parameter.
 */
function positions(s) {
  const offsets = (re) => [...s.matchAll(re)].map((m) => m.index);
  const newlines = offsets(/\n/g);
  const braces = offsets(/\{/g);
  const parameters = offsets(/\bparameters\b/gi);
  /** How many of the sorted offsets are below `at`. */
  const below = (list, at) => {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid] < at) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  return (at) => {
    const p = below(parameters, at);
    const b = below(braces, at);
    return { line: below(newlines, at) + 1, inParameters: p > 0 && (b === 0 || parameters[p - 1] > braces[b - 1]) };
  };
}

/**
 * The element an annotation belongs to: the next one declared after its value. Any further
 * annotations are skipped, then the text is read up to the statement separator.
 *
 * A PARAMETER is declared `P_Plant : werks_d` (or, in a DDLX, is a bare name under `parameters`),
 * which is not a select-list element and elementName does not see it. Five of a measured
 * workspace's edges sit on parameters, so this is the common case, not an edge case -- and the two
 * forms are reported apart, because a binding copied from a parameter to an element is not the
 * same annotation.
 */
function elementFinder(s) {
  /** Offset of an annotation -> what follows the run of annotations it is in. */
  const known = new Map();
  /** Offset of a statement -> its element. */
  const statements = new Map();
  // Statements that hold one another (no separator between them) are the one thing still read more
  // than once: past this much text the element is not looked for, and the edge says so (`unknown`).
  let left = Math.max(200_000, s.length * 4);
  const NL = /[\n;]/g;

  const statementAt = (j) => {
    if (statements.has(j)) return statements.get(j);
    let k = j;
    let depth = 0;
    while (k < s.length) {
      const c = s[k];
      // A `{` at depth 0 opens the select list or the DDLX body -- it ends the
      // statement, it is not part of it. That is the DDLX parameter case:
      // `parameters @... p_channel` and then `{` on the next line.
      if (c === '{' && depth === 0) break;
      if (c === '(' || c === '{' || c === '[') depth++;
      else if (c === ')' || c === '}' || c === ']') {
        if (depth === 0) break;
        depth--;
      } else if (c === ',' && depth === 0) break;
      k++;
      if (--left < 0) return {};
    }
    const statement = s.slice(j, k);
    // elementName returns '' (not null) when it finds no select-list element, so `??`
    // would keep the empty string and the parameter form would never be tried.
    const found = {
      asElement: elementName(statement) || null,
      asParameter: /^\s*([A-Za-z_]\w*)\s*(?::\s*[A-Za-z_$]|$)/.exec(statement.trim())?.[1] ?? null,
    };
    statements.set(j, found);
    return found;
  };

  return (from, at) => {
    const walked = [at];
    let j = from;
    let found;
    for (;;) {
      while (j < s.length && /\s/.test(s[j])) j++;
      if (known.has(j)) {
        found = known.get(j);
        break;
      }
      if (s[j] !== '@') break;
      walked.push(j);
      NL.lastIndex = j;
      const nl = NL.exec(s)?.index;
      if (nl === undefined) break;
      // An annotation value can itself be a block: step over it if one starts first.
      const first = s.slice(j + 1, nl).search(/[{[]/);
      if (first >= 0) {
        const open = j + 1 + first;
        [, j] = readBalanced(s, open, s[open], s[open] === '{' ? '}' : ']');
      } else {
        j = nl + 1;
      }
    }
    found ??= statementAt(j);
    for (const w of walked) known.set(w, found);
    return found;
  };
}
