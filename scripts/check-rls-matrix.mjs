#!/usr/bin/env node
/**
 * RLS policy × command guard.
 *
 * On a table with ROW LEVEL SECURITY enabled, PostgreSQL denies any command
 * that has no policy for it — silently returning zero rows for a locked
 * SELECT, or refusing an UPDATE outright. Development connects as a BYPASSRLS
 * role, so none of this is visible locally; it surfaces in CI under the
 * NOBYPASSRLS `omh_app` role, or in production. The class has recurred four
 * times (OF-22 sessions FOR UPDATE, OF-25 revoked_access_tokens upsert,
 * OF-26 maintenance-job UPDATEs, OF-32 user_encryption_keys DELETE), each
 * found by hand. This script makes the invariant mechanical:
 *
 *   for every RLS table, every command the CODE issues has a POLICY.
 *
 * How it decides, all deterministic:
 *
 *   1. POLICIES    — walk backend/prisma/migrations in order and apply
 *                    CREATE POLICY / DROP POLICY / DROP TABLE / ENABLE / FORCE
 *                    ROW LEVEL SECURITY as the database would. A `FOR ALL`
 *                    policy satisfies every command. (An order-insensitive
 *                    scan of CREATE POLICY alone manufactures phantom gaps —
 *                    see security-reviews/01-database-schema-review.md.)
 *   2. COMMANDS    — scan backend/src (tests excluded) for Prisma client calls
 *                    `.<model>.<op>(`, map the model to its table through the
 *                    schema's @@map, and the op to SQL: create* → INSERT,
 *                    update* → UPDATE, delete* → DELETE, upsert → INSERT+UPDATE,
 *                    findMany/findFirst/findUnique, count, aggregate, groupBy
 *                    → SELECT. Raw SQL row locks
 *                    (`FOR UPDATE` / `FOR SHARE`) count as UPDATE on the table
 *                    in the nearest preceding FROM — PostgreSQL checks the
 *                    UPDATE policy for a row lock (OF-22).
 *   3. GAPS        — a (table, command) the code issues with no covering
 *                    policy. Known, ledgered gaps are listed in
 *                    scripts/check-rls-matrix-known.json and do not fail the
 *                    build; that list may only SHRINK, and an entry the scan no
 *                    longer reproduces is reported so it can be removed.
 *
 * A gap this script cannot see: a command issued only from a migration, a
 * seed script, or `$executeRaw` text it cannot attribute to a table. Those
 * still need the reviewer.
 *
 * Usage:  node scripts/check-rls-matrix.mjs [--print]
 */

import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { join, dirname, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS = join(ROOT, 'backend', 'prisma', 'migrations');
const SCHEMA = join(ROOT, 'backend', 'prisma', 'schema.prisma');
const SRC = join(ROOT, 'backend', 'src');
const KNOWN_PATH = join(ROOT, 'scripts', 'check-rls-matrix-known.json');
const PRINT = process.argv.includes('--print');
const CMDS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'];

// ---------------------------------------------------------------------------
// 1. policies, applied in migration order
// ---------------------------------------------------------------------------
const policies = new Map(); // table -> Map(policyName -> command)
const enabled = new Set();
const dropped = new Set();

const STMT_RE =
  /(CREATE\s+POLICY\s+(\S+)\s+ON\s+([\w."]+)\s+FOR\s+(\w+))|(DROP\s+POLICY\s+(?:IF\s+EXISTS\s+)?(\S+)\s+ON\s+([\w."]+))|(ALTER\s+TABLE\s+([\w."]+)\s+(?:ENABLE|FORCE)\s+ROW\s+LEVEL\s+SECURITY)|(DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?([\w."]+))/gi;
const bare = (s) => s.replace(/"/g, '').replace(/^public\./, '');

for (const dir of readdirSync(MIGRATIONS).sort()) {
  const file = join(MIGRATIONS, dir, 'migration.sql');
  if (!existsSync(file)) continue;
  const sql = readFileSync(file, 'utf8');
  for (const m of sql.matchAll(STMT_RE)) {
    if (m[1]) {
      const t = bare(m[3]);
      if (!policies.has(t)) policies.set(t, new Map());
      policies.get(t).set(bare(m[2]), m[4].toUpperCase());
    } else if (m[5]) {
      policies.get(bare(m[7]))?.delete(bare(m[6]));
    } else if (m[8]) {
      enabled.add(bare(m[9]));
    } else if (m[10]) {
      const t = bare(m[11]);
      dropped.add(t);
      policies.delete(t);
      enabled.delete(t);
    }
  }
}

const rlsTables = [...enabled].filter((t) => !dropped.has(t)).sort();
const covers = (table, cmd) => {
  const set = new Set([...(policies.get(table)?.values() ?? [])]);
  return set.has('ALL') || set.has(cmd);
};

// ---------------------------------------------------------------------------
// 2. commands the code issues
// ---------------------------------------------------------------------------
const schema = readFileSync(SCHEMA, 'utf8');
const modelToTable = new Map();
for (const block of schema.matchAll(/model\s+(\w+)\s*\{([\s\S]*?)\n\}/g)) {
  const map = block[2].match(/@@map\("([^"]+)"\)/);
  modelToTable.set(block[1], map ? map[1] : block[1]);
}
const clientName = (model) => model[0].toLowerCase() + model.slice(1);
const clientToTable = new Map([...modelToTable].map(([m, t]) => [clientName(m), t]));

const OP_CMDS = {
  create: ['INSERT'], createMany: ['INSERT'], createManyAndReturn: ['INSERT'],
  update: ['UPDATE'], updateMany: ['UPDATE'], updateManyAndReturn: ['UPDATE'],
  delete: ['DELETE'], deleteMany: ['DELETE'],
  upsert: ['INSERT', 'UPDATE'],
  findMany: ['SELECT'], findFirst: ['SELECT'], findUnique: ['SELECT'],
  findFirstOrThrow: ['SELECT'], findUniqueOrThrow: ['SELECT'],
  count: ['SELECT'], aggregate: ['SELECT'], groupBy: ['SELECT'],
};
const CALL_RE = new RegExp(
  `\\.(${[...clientToTable.keys()].join('|')})\\.(${Object.keys(OP_CMDS).join('|')})\\(`,
  'g'
);
const LOCK_RE = /FOR\s+(?:UPDATE|SHARE)\b/g;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name !== 'node_modules') walk(full, out);
    } else if (/\.ts$/.test(name) && !/\.test\.ts$/.test(name)) out.push(full);
  }
  return out;
}

const issued = new Map(); // "table|CMD" -> Set(relPath:line)
const note = (table, cmd, where) => {
  const k = `${table}|${cmd}`;
  if (!issued.has(k)) issued.set(k, new Set());
  issued.get(k).add(where);
};

for (const file of walk(SRC)) {
  const text = readFileSync(file, 'utf8');
  const rel = relative(ROOT, file).split(sep).join('/');
  const lineOf = (i) => text.slice(0, i).split('\n').length;
  for (const m of text.matchAll(CALL_RE)) {
    const table = clientToTable.get(m[1]);
    for (const cmd of OP_CMDS[m[2]]) note(table, cmd, `${rel}:${lineOf(m.index)}`);
  }
  for (const m of text.matchAll(LOCK_RE)) {
    // ignore prose: require the lock to sit inside a template literal / string
    const before = text.slice(Math.max(0, m.index - 800), m.index);
    if (!/[`'"]/.test(before)) continue;
    const from = [...before.matchAll(/FROM\s+"?(\w+)"?/gi)].pop();
    if (from) note(from[1], 'UPDATE', `${rel}:${lineOf(m.index)} (row lock)`);
  }
}

// ---------------------------------------------------------------------------
// 3. compare
// ---------------------------------------------------------------------------
let known = { known: [] };
if (existsSync(KNOWN_PATH)) known = JSON.parse(readFileSync(KNOWN_PATH, 'utf8'));
const knownKeys = new Set(known.known.map((k) => `${k.table}|${k.command}`));

const gaps = [];
for (const table of rlsTables) {
  for (const cmd of CMDS) {
    const sites = issued.get(`${table}|${cmd}`);
    if (sites && !covers(table, cmd)) gaps.push({ table, cmd, sites: [...sites] });
  }
}
const newGaps = gaps.filter((g) => !knownKeys.has(`${g.table}|${g.cmd}`));
const reproducedKnown = new Set(gaps.map((g) => `${g.table}|${g.cmd}`));
const staleKnown = known.known.filter((k) => !reproducedKnown.has(`${k.table}|${k.command}`));

if (PRINT) {
  console.log('TABLE'.padEnd(26) + CMDS.map((c) => c.padEnd(9)).join('') + 'ISSUED BY CODE');
  for (const table of rlsTables) {
    const cells = CMDS.map((c) => {
      const has = covers(table, c);
      const used = issued.has(`${table}|${c}`);
      return (has ? (used ? 'ok' : 'ok·') : used ? 'GAP' : '–').padEnd(9);
    }).join('');
    const used = CMDS.filter((c) => issued.has(`${table}|${c}`)).join(',');
    console.log(table.padEnd(26) + cells + used);
  }
  console.log('\n(ok = policy present and command issued · ok· = policy present, unused · – = neither · GAP = issued without a policy)\n');
}

console.log(
  `RLS matrix: ${rlsTables.length} RLS tables, ${issued.size} (table, command) pairs issued by code, ` +
    `${gaps.length} gap(s) — ${gaps.length - newGaps.length} known, ${newGaps.length} new.`
);

if (staleKnown.length) {
  console.log(`\n${staleKnown.length} known entr${staleKnown.length === 1 ? 'y' : 'ies'} no longer reproduced — remove from ${relative(ROOT, KNOWN_PATH)}:`);
  for (const k of staleKnown) console.log(`  ${k.table} ${k.command} (${k.ledger})`);
}

if (newGaps.length === 0) {
  console.log('\n✓ Every command the code issues against an RLS table has a policy (or is a ledgered known gap).');
  process.exit(0);
}

console.error(`\n✗ ${newGaps.length} RLS gap(s) not in the ledger:\n`);
for (const g of newGaps) {
  console.error(`  ${g.table}: code issues ${g.cmd} but no policy covers it`);
  for (const s of g.sites) console.error(`      ${s}`);
}
console.error(
  '\nUnder FORCE ROW LEVEL SECURITY with a NOBYPASSRLS role this command is denied — silently for a row\n' +
    'lock, outright for a write. Either add the policy in a migration, or change the code so it does not\n' +
    'issue that command. If it is a deliberate, ledgered gap, add it to scripts/check-rls-matrix-known.json\n' +
    'with its OF-NN id.'
);
process.exit(1);
