#!/usr/bin/env node
/**
 * Bounded-query guard (Tier 1, item 5 of analysis/improvement-analysis-2026-09-02.md).
 *
 * A `findMany` with no top-level `take` returns every matching row. On a
 * per-user table that is fine for one founder account and unbounded for a
 * large one: a single request can load an account's whole history. The
 * analysis counted 45 such calls in controllers and routes with 12 bounded.
 * The rule this script enforces:
 *
 *   every findMany in backend/src (tests excluded) carries a top-level
 *   `take` — from parsePagination(), or one of the LIST_CAPS in
 *   utils/queryHelpers.ts — unless it is listed, with a reason, in
 *   scripts/check-bounded-queries-known.json.
 *
 * How it decides, deterministically:
 *
 *   1. Find each `.findMany(` in every .ts file and read its argument by
 *      brace matching (strings and comments are skipped).
 *   2. A `take:` at depth 1 of that argument object bounds the call; a
 *      `take` nested under `include`/`select` does not.
 *   3. The model comes from the receiver text (`tx.biomarker.findMany`).
 *      Sites are keyed `file:model` with a count, so line drift does not
 *      churn the known list.
 *   4. Known entries may only SHRINK: a key whose unbounded count went
 *      down is reported so the entry can be trimmed; a count that went up,
 *      or a key not listed, fails the build.
 *
 * Usage:  node scripts/check-bounded-queries.mjs [--print] [--write-known]
 *   --print        list every unbounded site, known or not
 *   --write-known  rewrite the known file from the current scan (review it!)
 */

import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'backend', 'src');
const KNOWN_FILE = join(ROOT, 'scripts', 'check-bounded-queries-known.json');
const args = new Set(process.argv.slice(2));

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.ts') && !p.endsWith('.test.ts') && !p.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

/**
 * Starting at the index of the `(` after findMany, return the argument text
 * and whether a depth-1 `take:` key is present. Skips strings, template
 * literals and comments so a brace inside a string cannot mislead it.
 */
function readArgument(text, openParen) {
  let i = openParen + 1;
  let paren = 1;
  let brace = 0;
  let hasTake = false;
  let lastTopLevelKeyStart = -1;
  const n = text.length;
  while (i < n && paren > 0) {
    const c = text[i];
    const next = text[i + 1];
    if (c === '/' && next === '/') {
      while (i < n && text[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && next === '*') {
      i = text.indexOf('*/', i + 2);
      if (i < 0) break;
      i += 2;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      const q = c;
      i++;
      while (i < n && text[i] !== q) {
        if (text[i] === '\\') i++;
        i++;
      }
      i++;
      continue;
    }
    if (c === '(') paren++;
    else if (c === ')') paren--;
    else if (c === '{') brace++;
    else if (c === '}') brace--;
    else if (brace === 1 && paren === 1 && /[A-Za-z_]/.test(c)) {
      // A bare identifier at depth 1 followed by ':' is an object key.
      // Track key starts only where preceded by '{', ',' or whitespace.
      const prev = text[i - 1];
      if (lastTopLevelKeyStart < 0 || /[\s{,]/.test(prev)) {
        let j = i;
        while (j < n && /[A-Za-z0-9_]/.test(text[j])) j++;
        const word = text.slice(i, j);
        let k = j;
        while (k < n && /\s/.test(text[k])) k++;
        if (word === 'take' && text[k] === ':') hasTake = true;
        lastTopLevelKeyStart = i;
        i = j;
        continue;
      }
    }
    i++;
  }
  return { hasTake };
}

function scan() {
  const sites = [];
  for (const file of walk(SRC)) {
    const text = readFileSync(file, 'utf8');
    const rel = relative(ROOT, file).split(sep).join('/');
    const re = /(\b[A-Za-z_$][\w$]*)\s*\.\s*findMany\s*\(/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      // Ignore prose in comments (the RLS explainer in database.ts has
      // `prisma.biomarker.findMany(` inside a block comment).
      const lineStart = text.lastIndexOf('\n', m.index) + 1;
      const linePrefix = text.slice(lineStart, m.index);
      if (/^\s*(\*|\/\/)/.test(linePrefix)) continue;
      const open = m.index + m[0].length - 1;
      const { hasTake } = readArgument(text, open);
      const line = text.slice(0, m.index).split('\n').length;
      sites.push({ file: rel, model: m[1], line, bounded: hasTake });
    }
  }
  return sites;
}

function loadKnown() {
  try {
    const parsed = JSON.parse(readFileSync(KNOWN_FILE, 'utf8'));
    return Array.isArray(parsed.known) ? parsed.known : [];
  } catch {
    return [];
  }
}

const sites = scan();
const unbounded = sites.filter((s) => !s.bounded);
const byKey = new Map();
for (const s of unbounded) {
  const key = `${s.file}:${s.model}`;
  if (!byKey.has(key)) byKey.set(key, []);
  byKey.get(key).push(s.line);
}

if (args.has('--write-known')) {
  const previous = new Map(loadKnown().map((k) => [`${k.file}:${k.model}`, k]));
  const known = [...byKey.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, lines]) => {
      const [file, model] = [key.slice(0, key.lastIndexOf(':')), key.slice(key.lastIndexOf(':') + 1)];
      return {
        file,
        model,
        count: lines.length,
        reason: previous.get(key)?.reason ?? 'TODO: state why this read is whole-set by design',
      };
    });
  writeFileSync(KNOWN_FILE, JSON.stringify({ known }, null, 2) + '\n');
  console.log(`wrote ${known.length} known entries to ${relative(ROOT, KNOWN_FILE)}`);
  process.exit(0);
}

const known = new Map(loadKnown().map((k) => [`${k.file}:${k.model}`, k]));
const failures = [];
const shrinkable = [];
for (const [key, lines] of byKey) {
  const entry = known.get(key);
  if (!entry) failures.push(`${key} — ${lines.length} unbounded findMany (lines ${lines.join(', ')}); not in known list`);
  else if (lines.length > entry.count) failures.push(`${key} — ${lines.length} unbounded (known allows ${entry.count}); lines ${lines.join(', ')}`);
  else if (lines.length < entry.count) shrinkable.push(`${key} — now ${lines.length} unbounded, known says ${entry.count}: trim the entry`);
}
for (const [key, entry] of known) {
  if (!byKey.has(key)) shrinkable.push(`${key} — no longer unbounded (known says ${entry.count}): remove the entry`);
}

console.log(
  `bounded-queries: ${sites.length} findMany sites, ${sites.length - unbounded.length} bounded, ` +
    `${unbounded.length} unbounded (${[...byKey.values()].reduce((n, l) => n + l.length, 0) - failures.length > 0 ? 'known' : 'none known'}), ` +
    `${failures.length} new`
);
if (args.has('--print')) {
  for (const [key, lines] of [...byKey.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const entry = known.get(key);
    console.log(`  ${entry ? 'known' : 'NEW  '}  ${key}  lines ${lines.join(', ')}${entry ? ` — ${entry.reason}` : ''}`);
  }
}
for (const s of shrinkable) console.log(`  shrink: ${s}`);
if (failures.length) {
  console.error('\nUnbounded findMany outside the known list:');
  for (const f of failures) console.error(`  ✗ ${f}`);
  console.error('\nAdd a top-level `take` (parsePagination() or LIST_CAPS from utils/queryHelpers.ts), or list the site with a reason in scripts/check-bounded-queries-known.json.');
  process.exit(1);
}
console.log('✓ every findMany is bounded or ledgered.');
