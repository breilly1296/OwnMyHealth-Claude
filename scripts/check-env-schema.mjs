#!/usr/bin/env node
/**
 * Env-schema completeness guard (Tier 1, item 6).
 *
 * backend/src/config/envSchema.ts is meant to be the single description of
 * every environment variable the backend reads. This script compares the
 * `process.env.X` reads in backend/src (tests excluded) with ENV_SHAPE's
 * keys and fails when the code reads a variable the schema does not know
 * (a silent default with no type, no tier rule, no line in the boot report).
 * Schema keys the code no longer reads are reported so they can be pruned.
 *
 * Usage:  node scripts/check-env-schema.mjs [--print]
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'backend', 'src');
const SCHEMA = join(SRC, 'config', 'envSchema.ts');
const print = process.argv.includes('--print');

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.ts') && !p.endsWith('.test.ts') && !p.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

// Keys the schema declares: `  KEY: <zod>` lines inside ENV_SHAPE.
const schemaText = readFileSync(SCHEMA, 'utf8');
const shapeStart = schemaText.indexOf('export const ENV_SHAPE = z.object({');
const shapeEnd = schemaText.indexOf('\n});', shapeStart);
const schemaKeys = new Set(
  [...schemaText.slice(shapeStart, shapeEnd).matchAll(/^\s+([A-Z][A-Z0-9_]+):/gm)].map((m) => m[1])
);

// Keys the code reads — including the schema's own rules (`env.X`), which
// is where tier-only inputs such as OMH_DEPLOY_ENFORCE_PROD are consumed.
const reads = new Map();
for (const m of schemaText.slice(shapeEnd).matchAll(/\benv\.([A-Z][A-Z0-9_]+)/g)) {
  if (!reads.has(m[1])) reads.set(m[1], new Set());
  reads.get(m[1]).add('backend/src/config/envSchema.ts');
}
for (const file of walk(SRC)) {
  if (file === SCHEMA) continue;
  const text = readFileSync(file, 'utf8');
  for (const m of text.matchAll(/process\.env\.([A-Z][A-Z0-9_]+)/g)) {
    const key = m[1];
    if (key === 'VITEST') continue; // test-runner marker, not configuration
    if (!reads.has(key)) reads.set(key, new Set());
    reads.get(key).add(relative(ROOT, file).split(sep).join('/'));
  }
}

const unknown = [...reads.keys()].filter((k) => !schemaKeys.has(k)).sort();
const unread = [...schemaKeys].filter((k) => !reads.has(k)).sort();

console.log(`env-schema: ${schemaKeys.size} keys in ENV_SHAPE, ${reads.size} read by the code, ${unknown.length} unknown to the schema`);
if (print) {
  for (const k of [...reads.keys()].sort()) console.log(`  ${schemaKeys.has(k) ? 'ok   ' : 'NEW  '} ${k}  (${[...reads.get(k)].join(', ')})`);
}
for (const k of unread) console.log(`  prune: ${k} is in ENV_SHAPE but nothing reads it`);
if (unknown.length) {
  console.error('\nVariables read by the code but missing from backend/src/config/envSchema.ts ENV_SHAPE:');
  for (const k of unknown) console.error(`  ✗ ${k}  (${[...reads.get(k)].join(', ')})`);
  process.exit(1);
}
console.log('✓ every environment variable the backend reads is described by the schema.');
