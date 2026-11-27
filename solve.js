// diff-speed-1127-syukuran: a fast drop-in for makefun-diff 1.0.0.
//
// run(input) returns exactly what makefun-diff 1.0.0 returns for { old, new }:
// the makefun-diff/1 patch of the two texts as one JSON string. Rule (kit
// RULES.txt): lines split on '\n' only; common prefix kept, then common
// suffix; Myers greedy search between them with the deletion-preferred
// tie-break, no edge-diagonal pruning, snakes followed to the end; patch
// header + hunks with up to 3 context lines, deletions before insertions.
//
// Speed vs the house baseline (which allocates a linked-list path object per
// search step and compares strings in its snakes): lines are interned to
// integer ids once per case, the search keeps one furthest-x value per
// (depth, diagonal) in a single flat reused Int32Array (no per-step
// allocation), the insertion source of one cell is carried over as the next
// cell's deletion source so each trace entry is loaded once, and the script
// is rebuilt by backtracking that trace. The choices match the baseline's
// exactly (same candidates, same tie-break, same diagonal order), so the
// patch is identical.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;
const CONTEXT = 3;

/**
 * Split text into lines (each keeping its trailing '\n' except a last bare
 * line) and intern every distinct line to an integer id in one pass. The ids
 * are shared between the two texts of one call, so equal lines get equal ids.
 */
function tokenize(text, table) {
  const lines = [];
  const ids = [];
  let start = 0;
  for (;;) {
    const idx = text.indexOf('\n', start);
    if (idx === -1) break;
    const line = text.slice(start, idx + 1);
    lines.push(line);
    let id = table.get(line);
    if (id === undefined) {
      id = table.size;
      table.set(line, id);
    }
    ids.push(id);
    start = idx + 1;
  }
  if (start < text.length) {
    const line = text.slice(start);
    lines.push(line);
    let id = table.get(line);
    if (id === undefined) {
      id = table.size;
      table.set(line, id);
    }
    ids.push(id);
  }
  return { lines, ids: Int32Array.from(ids) };
}

// Scratch buffer for the trace: one flat Int32Array, row d at offset d*d,
// entry j (k = j - d) the furthest old-lines-consumed x on diagonal k after
// the depth-d snake, or -1 when unreachable. Reused across calls (scratch
// only; every row is fully rewritten for every case).
let trace = new Int32Array(1 << 24);

/** Grow the trace so row d fits (doubling, copying the rows written so far). */
function ensureTrace(d) {
  const need = (d + 1) * (d + 1);
  if (trace.length >= need) return;
  let size = trace.length;
  while (size < need) size *= 2;
  const next = new Int32Array(size);
  next.set(trace);
  trace = next;
}

/**
 * The edit script of the middle region aIds[a0..a1) into bIds[b0..b1), as
 * [{ kind, count }] runs in order. x counts old lines consumed; on diagonal k,
 * y = x - k counts new lines consumed. Entry -1 means unreachable.
 */
function editRuns(aIds, bIds, a0, a1, b0, b1) {
  const n = a1 - a0;
  const m = b1 - b0;
  const A = aIds.subarray(a0, a1);
  const B = bIds.subarray(b0, b1);
  let V = trace;
  // Depth 0: the snake from the start.
  let x = 0;
  while (x < n && x < m && A[x] === B[x]) x++;
  V[0] = x;
  let D = 0;
  let kf = 0;
  let found = x >= n && x >= m;
  if (!found) {
    const maxEdit = n + m;
    for (let d = 1; d <= maxEdit && !found; d++) {
      ensureTrace(d);
      V = trace;
      const base = d * d;
      const pbase = (d - 1) * (d - 1);
      // The insertion source of this cell (prev row, diagonal k+1) is the
      // deletion source of the next cell (diagonal k+1 = (k+2)-1), so one
      // load serves both: carry it in rm.
      let rm = -1;
      for (let j = 0, k = -d; k <= d; k += 2, j += 2) {
        const ad = j <= 2 * d - 2 ? V[pbase + j] : -1;
        const canRemove = rm !== -1 && rm < n;
        const canAdd = ad !== -1 && ad - k <= m;
        if (!canRemove && !canAdd) { V[base + j] = -1; rm = ad; continue; }
        // Furthest into the old text wins; ties go to the deletion.
        let xx;
        if (canRemove && (!canAdd || rm + 1 >= ad)) xx = rm + 1;
        else xx = ad;
        let yy = xx - k;
        while (xx < n && yy < m && A[xx] === B[yy]) { xx++; yy++; }
        V[base + j] = xx;
        if (xx >= n && yy >= m) { D = d; kf = k; found = true; break; }
        rm = ad;
      }
    }
    if (!found) throw new Error('makefun-diff: the search ended without reaching both ends');
  }
  // Backtrack the trace into runs, collected in reverse then flipped.
  const rev = [];
  let cx = trace[D * D + kf + D];
  let ck = kf;
  for (let d = D; d >= 1; d--) {
    const pbase = (d - 1) * (d - 1);
    const rm = ck > -d ? trace[pbase + ck + d - 2] : -1;
    const ad = ck < d ? trace[pbase + ck + d] : -1;
    const canRemove = rm !== -1 && rm < n;
    const canAdd = ad !== -1 && ad - ck <= m;
    let xMid;
    let prevK;
    let isDel;
    if (canRemove && (!canAdd || rm + 1 >= ad)) { isDel = true; xMid = rm + 1; prevK = ck - 1; }
    else { isDel = false; xMid = ad; prevK = ck + 1; }
    const snake = cx - xMid;
    if (snake > 0) rev.push([KEEP, snake]);
    rev.push([isDel ? DELETE : INSERT, 1]);
    cx = isDel ? rm : ad;
    ck = prevK;
  }
  if (cx > 0) rev.push([KEEP, cx]);
  rev.reverse();
  const runs = [];
  for (let i = 0; i < rev.length; i++) {
    const kind = rev[i][0];
    const count = rev[i][1];
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else runs.push({ kind, count });
  }
  return runs;
}

/** A patch line: op + line, with a '%' line after a line that had no newline. */
function pushLine(out, op, line) {
  if (line.charCodeAt(line.length - 1) === 10) out.push(op, line);
  else out.push(op + line + '\n%\n');
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const table = new Map();
  const a = tokenize(input.old, table);
  const b = tokenize(input.new, table);
  const aIds = a.ids;
  const bIds = b.ids;
  const aLines = a.lines;
  const bLines = b.lines;
  const n = aLines.length;
  const m = bLines.length;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aIds[n - 1 - suffix] === bIds[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...editRuns(aIds, bIds, prefix, n - suffix, prefix, m - suffix));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i];
    if (r.kind === KEEP) { o += r.count; p += r.count; continue; }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) { c.dels += r.count; o += r.count; deleted += r.count; }
    else { c.ins += r.count; p += r.count; inserted += r.count; }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i];
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (let hi = 0; hi < hunks.length; hi++) {
    const h = hunks[hi];
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (let ci = 0; ci < h.length; ci++) {
      const c = h[ci];
      for (; at < c.o; at++) pushLine(out, '=', aLines[at]);
      for (let k = 0; k < c.dels; k++) pushLine(out, '-', aLines[c.o + k]);
      for (let k = 0; k < c.ins; k++) pushLine(out, '+', bLines[c.p + k]);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) pushLine(out, '=', aLines[at]);
  }
  return out.join('');
}
