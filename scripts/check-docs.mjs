#!/usr/bin/env node
/**
 * Documentation integrity guard.
 *
 * The `New Project Documents/` set is attached to a Claude.ai Project as a
 * substitute for repo access, and `prompts/` is what regenerates it. Both make
 * their claims with `file:line` citations and navigate by relative links. When
 * either rots, the failure is silent: a reader follows a dead anchor, or trusts
 * a line number that moved three refactors ago. Nothing else in CI looks at
 * markdown.
 *
 * Four checks:
 *
 *   1. RELATIVE LINKS      — every `](./x.md)` / `](../x.md)` target exists.
 *   2. HEADING ANCHORS     — every `#fragment` matches a real heading, using
 *                            GitHub's slug algorithm (see slugify).
 *   3. CITATION LINE RANGE — every `` `path/file.ts:123` `` whose basename
 *                            resolves to exactly one file points at a line that
 *                            file actually has.
 *
 *   4a. EXCERPT ANCHORING  — a fenced block headed by `// Source: file:L10-L20`
 *                            must share >= 50% of its identifiers with that
 *                            range. Build-failing, minus the baseline below.
 *   4b. SYMBOL ANCHORING   — a citation offered for `someSymbol` should land
 *                            inside that symbol's span. WARNING ONLY: these docs
 *                            deliberately cite call sites as well as
 *                            declarations, and the prose does not distinguish
 *                            them, so a real share of 4b hits are correct.
 *
 * Checks 1-3 and 4a each have a single correct answer, so a failure is a real
 * defect and never a judgement call. 4b is a reading aid and only warns.
 *
 * Checks 1-3 answered "does the cited line EXIST". That is silent about the
 * failure that actually happens: code is refactored, the symbol moves, and the
 * citation now points confidently at unrelated code. Check 4 covers that.
 *
 * Baseline: check 4a was added to a doc set that had already drifted, so its
 * pre-existing hits live in scripts/check-docs-baseline.json. Every entry there
 * is a real defect. The list may only SHRINK — regenerate with
 * `--update-baseline` after FIXING citations, never to silence a new failure.
 *
 * Baseline at introduction (2026-08-01): 0 broken links, 0 bad anchors,
 * 0 out-of-range citations, across 4,573 citations in ~80 markdown files.
 * Check 4 added 2026-09-01 after a citation audit found the FHIR and
 * usageTracker citation blocks pointing at code that had moved underneath them.
 *
 * Usage:  node scripts/check-docs.mjs [--warn-only] [--update-baseline]
 */

import { readFileSync, readdirSync, statSync, existsSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve, relative, basename, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WARN_ONLY = process.argv.includes('--warn-only');

/** Markdown trees whose links and citations are load-bearing. */
const DOC_DIRS = ['New Project Documents', 'prompts', 'docs', 'analysis'];
/** Never walk into these. */
const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'generated', 'build',
  'playwright-report', 'test-results', 'coverage', '.local-storage',
]);
/** Source extensions a `file:line` citation may point at. */
const SRC_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|sql|ya?ml|json|prisma|sh)$/;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function walk(dir, out = [], filter = () => true) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) walk(full, out, filter);
    else if (filter(full)) out.push(full);
  }
  return out;
}

/**
 * Strip fenced code blocks so a `# comment` inside a bash fence is not read as
 * a heading, and an example link inside a snippet is not resolved. Replaced
 * with blank lines so reported line numbers stay accurate.
 */
function stripFences(text) {
  const lines = text.split('\n');
  let fenced = false;
  return lines
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        fenced = !fenced;
        return '';
      }
      return fenced ? '' : line;
    })
    .join('\n');
}

/**
 * GitHub's heading-anchor algorithm. Getting this wrong produces confident
 * false positives, so the rules are spelled out:
 *   - lowercase
 *   - drop HTML tags, then backtick/asterisk emphasis marks
 *   - a markdown link collapses to its label text
 *   - drop every character that is not a word char, space, or hyphen
 *     (NOTE: `_` is a word char and IS KEPT — PHI_ENCRYPTION_KEY stays intact)
 *   - replace each space with a hyphen INDIVIDUALLY (runs are NOT collapsed,
 *     so "A — B" yields "a--b")
 *   - duplicate slugs in one file get -1, -2, … in document order
 */
function slugify(heading) {
  let s = heading.trim().toLowerCase();
  s = s.replace(/<[^>]+>/g, '');
  s = s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
  s = s.replace(/[`*]/g, '');
  s = s.replace(/[^\p{L}\p{N}\s_-]/gu, '');
  return s.replace(/ /g, '-');
}

function headingSlugs(mdText) {
  const seen = new Map();
  const slugs = new Set();
  for (const line of stripFences(mdText).split('\n')) {
    const m = /^#{1,6}\s+(.+?)\s*$/.exec(line);
    if (!m) continue;
    const base = slugify(m[1]);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    slugs.add(n === 0 ? base : `${base}-${n}`);
  }
  return slugs;
}

// ---------------------------------------------------------------------------
// gather inputs
// ---------------------------------------------------------------------------

const mdFiles = [];
for (const d of DOC_DIRS) {
  const full = join(ROOT, d);
  if (existsSync(full)) walk(full, mdFiles, (f) => f.endsWith('.md'));
}
for (const f of ['README.md', 'CLAUDE.md', 'AGENTS.md', 'DEPLOY.md']) {
  if (existsSync(join(ROOT, f))) mdFiles.push(join(ROOT, f));
}

// basename -> [absolute paths], for resolving shorthand citations like
// `config/index.ts:61` which really means backend/src/config/index.ts
const byBase = new Map();
for (const f of walk(ROOT, [], (p) => SRC_EXT.test(p))) {
  const b = basename(f);
  if (!byBase.has(b)) byBase.set(b, []);
  byBase.get(b).push(f);
}

const lineCount = new Map();
function linesIn(absPath) {
  if (!lineCount.has(absPath)) {
    try {
      lineCount.set(absPath, readFileSync(absPath, 'utf8').split('\n').length);
    } catch {
      lineCount.set(absPath, null);
    }
  }
  return lineCount.get(absPath);
}


/** Resolve a cited path to candidate absolute files (shared by checks 3 and 4). */
function resolveCite(citedPath) {
  let cands = byBase.get(basename(citedPath)) ?? [];
  if (cands.length > 1) {
    const tail = citedPath.split('/').join(sep);
    const narrowed = cands.filter((c) => c.endsWith(tail));
    if (narrowed.length) cands = narrowed;
  }
  return cands;
}

const srcLines = new Map();
function sourceLines(absPath) {
  if (!srcLines.has(absPath)) {
    try {
      srcLines.set(absPath, readFileSync(absPath, 'utf8').split(/\r?\n/));
    } catch {
      srcLines.set(absPath, null);
    }
  }
  return srcLines.get(absPath);
}

const anchorCache = new Map();
function slugsFor(absPath) {
  if (!anchorCache.has(absPath)) {
    try {
      anchorCache.set(absPath, headingSlugs(readFileSync(absPath, 'utf8')));
    } catch {
      anchorCache.set(absPath, null);
    }
  }
  return anchorCache.get(absPath);
}

/**
 * Group markdown into paragraphs (runs of non-blank lines), so a wrapped bullet
 * is one unit. A symbol and the citation backing it routinely land on different
 * physical lines; comparing per line would report that as a defect.
 */
function paragraphs(lines) {
  const out = [];
  let buf = [];
  let start = 1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() === '') {
      if (buf.length) out.push({ line: start, text: buf.join(' ') });
      buf = [];
      start = i + 2;
    } else {
      if (!buf.length) start = i + 1;
      buf.push(lines[i]);
    }
  }
  if (buf.length) out.push({ line: start, text: buf.join(' ') });
  return out;
}

/**
 * Span of a top-level declaration of `id`, as [firstLine, lastLine] 1-based, or
 * null if this file does not declare it. The end is the line before the NEXT
 * top-level declaration — not merely the next column-0 line, which would end a
 * function at the `): Promise<void> {` of its own wrapped signature — so citing
 * a branch deep inside a long function still counts as anchored to it.
 */
const KEYWORDS = ['function', 'const', 'let', 'class', 'interface', 'type', 'enum'];
const DECL_START =
  /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|const|let|var|class|interface|type|enum)\s/;
function declSpan(src, id) {
  const declares = (t) => {
    for (const kw of KEYWORDS) if (t.includes(`${kw} ${id}`)) return true;
    return t.startsWith(`${id}(`) || t.startsWith(`${id}:`) || t.startsWith(`${id} =`);
  };
  let at = -1;
  for (let i = 0; i < src.length; i++) {
    if (declares(src[i].trim())) {
      at = i;
      break;
    }
  }
  if (at < 0) return null;
  let end = src.length;
  for (let i = at + 1; i < src.length; i++) {
    if (DECL_START.test(src[i])) {
      end = i;
      break;
    }
  }
  return [at + 1, end];
}

/**
 * Is `id` specific enough to anchor a citation? A bare lowercase word (`value`,
 * `quest`, `security`) collides with unrelated locals and YAML keys all over the
 * tree, so it proves nothing. Require a real symbol shape: camelCase, PascalCase
 * or UPPER_SNAKE.
 */
function isSymbolLike(id) {
  if (id.length < 5) return false;
  if (id === id.toLowerCase() && !id.includes('_')) return false;
  return true;
}

// ---------------------------------------------------------------------------
// checks
// ---------------------------------------------------------------------------

const errors = [];
const warnings = [];
let nLinks = 0;
let nAnchors = 0;
let nCites = 0;
let nAnchored = 0;
let nSnippets = 0;
let knownAnchor = 0;

/**
 * Check 4 (symbol anchoring) was added 2026-09-01 to a doc set that had already
 * drifted. Those pre-existing hits are REAL defects, not false positives — they
 * are listed in the baseline file so this check can fail the build on any NEW
 * drift immediately while the known backlog is burned down separately.
 * The baseline may only ever SHRINK. Regenerate with `--update-baseline` only
 * after fixing citations, never to silence a fresh failure.
 */
const BASELINE_PATH = join(ROOT, 'scripts', 'check-docs-baseline.json');
let baseline = new Set();
try {
  baseline = new Set(JSON.parse(readFileSync(BASELINE_PATH, 'utf8')).anchored);
} catch {
  /* no baseline yet — every finding is new */
}
const anchorFindings = [];

const LINK_RE = /\[[^\]]*\]\((\.{1,2}\/[^)\s]+|#[^)\s]+)\)/g;
const CITE_RE = /`([A-Za-z0-9_@./-]+\.(?:ts|tsx|js|jsx|mjs|cjs|sql|ya?ml|json|prisma|sh)):(\d+)(?:-L?\d+)?`/g;
/** Same, but keeps the END of a range and tolerates the `:L123-L456` snippet form. */
const CITE_RANGE_RE =
  /`?([A-Za-z0-9_@./-]+\.(?:ts|tsx|js|jsx|mjs|cjs|sql|ya?ml|json|prisma|sh)):L?(\d+)(?:-L?(\d+))?`?/g;
/** A backticked identifier: `foo`, `Foo.bar`, `foo()`. Not a path, not prose. */
const IDENT_RE = /`([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)(?:\(\))?`/g;
/** `// Source: path/to/file.ts:L10-L20` heading a fenced excerpt. */
const SNIPPET_SRC_RE =
  /^\s*(?:\/\/|#|--)\s*Source:\s*([A-Za-z0-9_@./-]+\.(?:ts|tsx|js|jsx|mjs|cjs|sql|ya?ml|json|prisma|sh)):L?(\d+)(?:-L?(\d+))?\s*$/;
/** How far outside a cited range a named symbol may still legitimately sit. */
const ANCHOR_SLACK = 12;

for (const md of mdFiles) {
  const raw = readFileSync(md, 'utf8');
  const body = stripFences(raw);
  const rel = relative(ROOT, md).split(sep).join('/');
  const lineOf = (idx) => body.slice(0, idx).split('\n').length;

  // --- 1 & 2: links and anchors ---
  for (const m of body.matchAll(LINK_RE)) {
    const target = m[1];
    const ln = lineOf(m.index);
    let targetFile = md;
    let frag = null;

    if (target.startsWith('#')) {
      frag = decodeURIComponent(target.slice(1));
    } else {
      const [pathPart, fragPart] = target.split('#');
      frag = fragPart ? decodeURIComponent(fragPart) : null;
      const decoded = decodeURIComponent(pathPart);
      targetFile = resolve(dirname(md), decoded);

      // A prompt is a template for a doc that will live in
      // `New Project Documents/`, so it quotes the cross-links that doc should
      // emit — `./ARCHITECTURE.md` means "relative to the OUTPUT", not to
      // `prompts/`. Resolving those against the prompt's own directory yields
      // ~130 false positives. Inside `prompts/`, only links to prompt-library
      // files (`NN-name.md`, `_name.md`) are real navigation; everything else
      // is illustrative output. Links that escape the directory (`../`) are
      // always checked, since those are genuine references.
      if (rel.startsWith('prompts/') && decoded.startsWith('./')) {
        if (!/^(\d{2}-|_)/.test(basename(decoded))) continue;
      }

      nLinks++;
      if (!existsSync(targetFile)) {
        errors.push(`${rel}:${ln}  broken link -> ${pathPart}`);
        continue;
      }
      // a link to a directory is fine; it has no anchors to check
      if (statSync(targetFile).isDirectory()) continue;
      if (!targetFile.endsWith('.md')) continue;
    }

    if (frag) {
      nAnchors++;
      const slugs = slugsFor(targetFile);
      if (slugs && !slugs.has(frag)) {
        const where = targetFile === md ? '(this file)' : basename(targetFile);
        errors.push(`${rel}:${ln}  bad anchor -> ${where}#${frag}`);
      }
    }
  }

  // --- 3: citation line ranges ---
  for (const m of body.matchAll(CITE_RE)) {
    const [, citedPath, lineStr] = m;
    const ln = lineOf(m.index);
    const want = Number(lineStr);
    nCites++;

    let cands = byBase.get(basename(citedPath)) ?? [];
    if (cands.length > 1) {
      const tail = citedPath.split('/').join(sep);
      const narrowed = cands.filter((c) => c.endsWith(tail));
      if (narrowed.length) cands = narrowed;
    }
    if (cands.length === 0) {
      warnings.push(`${rel}:${ln}  citation path not found -> ${citedPath}`);
      continue;
    }
    if (cands.length > 1) continue; // ambiguous basename — not decidable, skip
    const total = linesIn(cands[0]);
    if (total !== null && want > total) {
      errors.push(
        `${rel}:${ln}  citation past EOF -> ${citedPath}:${want} ` +
          `(${relative(ROOT, cands[0]).split(sep).join('/')} has ${total} lines)`
      );
    }
  }

  // --- 4: symbol anchoring (added 2026-09-01) ---
  // Check 3 only proves a cited line EXISTS. That is silent about the failure
  // that actually happens: code is refactored, the symbol moves, and the
  // citation now points confidently at unrelated code. Both halves below have a
  // single correct answer, so a failure is a real defect, never a judgement call.
  const rawLines = raw.split(/\r?\n/);

  // 4a. A fenced excerpt headed by `// Source: file:L10-L20` must actually be
  //     that excerpt. This is the highest-severity form — the doc SHOWS code.
  //     Excerpts are legitimately condensed, re-indented and annotated, so the
  //     test is identifier OVERLAP, not a literal line match: a correctly-cited
  //     excerpt shares most of its identifiers with the range it names, and a
  //     range that has drifted onto unrelated code shares almost none.
  //     Only `Source:` lines INSIDE a fence count — the same comment in prose is
  //     a reference, not a quotation, and has no excerpt to compare.
  {
    let inFence = false;
    for (let i = 0; i < rawLines.length; i++) {
      if (rawLines[i].startsWith('```')) {
        inFence = !inFence;
        continue;
      }
      if (!inFence) continue;
      const sm = rawLines[i].match(SNIPPET_SRC_RE);
      if (!sm) continue;
      const [, citedPath, startStr, endStr] = sm;
      const cands = resolveCite(citedPath);
      if (cands.length !== 1) continue;
      const src = sourceLines(cands[0]);
      if (!src) continue;
      const excerpt = [];
      let j = i + 1;
      while (j < rawLines.length && !rawLines[j].startsWith('```')) excerpt.push(rawLines[j++]);
      const idsOf = (text) => new Set(text.match(/[A-Za-z_$][\w$]{3,}/g) ?? []);
      const want = idsOf(excerpt.join('\n'));
      if (want.size < 4) continue; // too small to judge
      nSnippets++;
      const start = Number(startStr);
      const end = endStr ? Number(endStr) : start;
      const have = idsOf(src.slice(Math.max(0, start - 1 - 3), end + 3).join('\n'));
      let hit = 0;
      for (const id of want) if (have.has(id)) hit++;
      const ratio = hit / want.size;
      if (ratio >= 0.5) continue;
      anchorFindings.push({
        kind: '4a',
        key: `${rel}|4a|${citedPath}:${start}-${end}`,
        msg:
          `${rel}:${i + 1}  excerpt does not match its Source: range -> ` +
          `${citedPath}:${start}${endStr ? '-' + end : ''} shares only ` +
          `${Math.round(ratio * 100)}% of the excerpt's identifiers ` +
          `(missing e.g. ${[...want].filter((x) => !have.has(x)).slice(0, 3).join(', ')})`,
      });
    }
  }

  // 4b. These docs cite in one consistent shape: `symbolName` (`file.ts:123`).
  //     So pair each citation with the identifier immediately preceding it, and
  //     require the cited range to land inside that symbol's span. Deliberately
  //     narrow — it pairs one citation with one symbol, never a paragraph's worth
  //     of symbols with a paragraph's worth of citations — because this check
  //     fails the build and a false positive would train people to ignore it.
  //     Evaluated per paragraph so a wrapped bullet still reads as one sentence.
  for (const para of paragraphs(rawLines)) {
    for (const m of para.text.matchAll(CITE_RANGE_RE)) {
      const [full, citedPath, startStr, endStr] = m;
      const cands = resolveCite(citedPath);
      if (cands.length !== 1) continue;
      const src = sourceLines(cands[0]);
      if (!src) continue;
      // last backticked identifier in the 90 chars of prose before the citation
      const before = para.text.slice(Math.max(0, m.index - 90), m.index);
      const ids = [...before.matchAll(IDENT_RE)].map((x) => x[1].split('.').pop());
      const id = ids.length ? ids[ids.length - 1] : null;
      if (!id || !isSymbolLike(id)) continue;
      const span = declSpan(src, id);
      if (!span) continue; // the cited file does not declare it -> prose
      nAnchored++;
      const [lo, hi] = span;
      const start = Number(startStr);
      const end = endStr ? Number(endStr) : start;
      if (end >= lo - ANCHOR_SLACK && start <= hi + ANCHOR_SLACK) continue;
      anchorFindings.push({
        kind: '4b',
        key: `${rel}|4b|${citedPath}:${startStr}|${id}`,
        msg:
          `${rel}:${para.line}  citation not anchored to its symbol -> ` +
          `${citedPath}:${startStr}${endStr ? '-' + endStr : ''} is offered for ` +
          `\`${id}\`, which spans :${lo}-${hi}`,
      });
    }
  }

}

// ---------------------------------------------------------------------------
// check 4: partition findings
// ---------------------------------------------------------------------------
//
// 4a (excerpt vs its Source: range) is deterministic — a quoted block either
// shares its identifiers with the range it names or it does not — so it FAILS
// the build, minus a baseline of hits that predate the check.
//
// 4b (citation vs its symbol's span) is a review aid and only WARNS. These docs
// deliberately cite call sites as well as declarations ("the paid
// `client.processDocument` call, `ocrService.ts:300`"), and nothing in the text
// distinguishes the two, so a meaningful share of 4b hits are correct citations.
// Gating CI on a check that cries wolf teaches people to ignore it. Read the
// warnings when touching a file; do not treat them as a to-do list.

const anchorKeys = anchorFindings.filter((f) => f.kind === '4a').map((f) => f.key);
if (process.argv.includes('--update-baseline')) {
  writeFileSync(
    BASELINE_PATH,
    JSON.stringify(
      {
        note: 'Stale excerpt attributions (check 4a) known when the check was introduced, 2026-09-01. Every entry is a real defect. This list may only SHRINK — never add to it to silence a new failure.',
        generated: new Date().toISOString().slice(0, 10),
        anchored: anchorKeys.slice().sort(),
      },
      null,
      2
    ) + '\n'
  );
  console.log(`Baseline written: ${anchorKeys.length} known excerpt finding(s).`);
}
for (const f of anchorFindings) {
  if (f.kind !== '4a') warnings.push(f.msg);
  else if (baseline.has(f.key)) knownAnchor++;
  else errors.push(f.msg);
}
const fixedSinceBaseline = [...baseline].filter((b) => !anchorKeys.includes(b));
if (fixedSinceBaseline.length) {
  console.log(
    `\n${fixedSinceBaseline.length} baselined excerpt citation(s) now fixed — ` +
      'shrink the baseline with `node scripts/check-docs.mjs --update-baseline`.'
  );
}

// ---------------------------------------------------------------------------
// report
// ---------------------------------------------------------------------------

console.log(
  `Checked ${mdFiles.length} markdown files: ` +
    `${nLinks} relative links, ${nAnchors} anchors, ${nCites} file:line citations, ` +
    `${nAnchored} symbol-anchored, ${nSnippets} excerpts` +
    (knownAnchor ? ` (${knownAnchor} baselined).` : '.')
);

if (warnings.length) {
  console.log(`\n${warnings.length} warning(s) — not build-failing:`);
  for (const w of warnings.slice(0, 20)) console.log(`  ${w}`);
  if (warnings.length > 20) console.log(`  … and ${warnings.length - 20} more`);
}

if (errors.length === 0) {
  console.log('\n✓ Documentation integrity OK.');
  process.exit(0);
}

console.error(`\n✗ ${errors.length} documentation error(s):\n`);
for (const e of errors) console.error(`  ${e}`);
console.error(
  '\nFix by correcting the link, anchor, or line number. Anchors follow ' +
    "GitHub's slug rules — see slugify() in this script; note `_` is kept and " +
    'each space becomes its own hyphen, so "A — B" is "a--b".'
);
process.exit(WARN_ONLY ? 0 : 1);
