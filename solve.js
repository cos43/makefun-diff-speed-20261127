// Fast drop-in for makefun-diff 1.0.0: returns exactly the same patch string
// for every input, with far less CPU. Written from the published rule
// (the competition's RULES.txt / the reference header): lines are cut after
// every "\n", the common prefix then the common suffix are kept, and between
// them Myers's greedy search runs with the deletion preferred on ties.
//
// Speed comes from three changes versus the reference implementation:
//  1. lines are interned to small integers once, so every comparison in the
//     search is an int comparison instead of a string comparison;
//  2. the search keeps its furthest-reaching x per (d, k) in flat Int32Array
//     rows (one row per d) instead of allocating a path object per step;
//  3. the edit script is rebuilt by backtracking those rows, so the search
//     itself allocates nothing per diagonal step.
//
// The tie-break, the scan order (d ascending, k ascending) and the
// snake-following are the reference's own, so the script — and therefore the
// patch — is identical for every input.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** Split a text into lines, each keeping its "\n" (the last one without). */
function tokenize(text) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const lines = new Array(last + 1);
  for (let i = 0; i < last; i++) lines[i] = parts[i] + '\n';
  if (parts[last] !== '') {
    lines[last] = parts[last];
    return lines;
  }
  lines.length = last;
  return lines;
}

/**
 * The edit runs of the middle (after prefix/suffix trim) as [kind, count]
 * triples in order, kind 0 = keep, 1 = delete, 2 = insert. a and b hold line
 * ids; n and m are their lengths.
 */
function editRuns(a, b, n, m) {
  if (n === 0 && m === 0) return [];
  if (n === 0) return [[INSERT, m]];
  if (m === 0) return [[DELETE, n]];

  // trace[d] is an Int32Array of length d + 1, index (k + d) / 2, holding
  // the furthest old position x reached on diagonal k at d edits, stored
  // as x + 2 (0 means "no path on this diagonal").
  const trace = [];
  let x = -1;
  // d = 0: the common prefix snake from (-1, -1).
  {
    let y = -1;
    while (x + 1 < n && y + 1 < m && a[x + 1] === b[y + 1]) { x++; y++; }
  }
  const row0 = new Int32Array(1);
  row0[0] = x + 2;
  trace.push(row0);
  if (x + 1 >= n && x + 1 >= m) return [[KEEP, x + 1]];

  const maxEdit = n + m;
  let endD = -1;
  let endK = 0;
  outer:
  for (let d = 1; d <= maxEdit; d++) {
    const prev = trace[d - 1];
    const row = new Int32Array(d + 1);
    for (let k = -d, idx = 0; k <= d; k += 2, idx++) {
      // Candidates from d - 1: deletion from diagonal k - 1 (index idx - 1),
      // insertion from diagonal k + 1 (index idx).
      let vDown = -2; // furthest x on k - 1, -2 when no path there
      let vRight = -2; // furthest x on k + 1, -2 when no path there
      if (idx - 1 >= 0 && prev[idx - 1] !== 0) vDown = prev[idx - 1] - 2;
      if (idx < d && prev[idx] !== 0) vRight = prev[idx] - 2;
      const canRemove = vDown !== -2 && vDown + 1 < n;
      const canAdd = vRight !== -2 && vRight - k < m;
      if (!canRemove && !canAdd) continue;
      // The reference's tie-break: further into the old text wins, and the
      // deletion wins when both reach the same point.
      const byDeletion = canRemove ? vDown + 1 : -2;
      const byInsertion = canAdd ? vRight : -2;
      let px = byDeletion >= byInsertion ? vDown + 1 : vRight;
      let py = px - k;
      while (px + 1 < n && py + 1 < m && a[px + 1] === b[py + 1]) { px++; py++; }
      row[idx] = px + 2;
      if (px + 1 >= n && py + 1 >= m) { endD = d; endK = k; trace.push(row); break outer; }
    }
    trace.push(row);
  }
  if (endD < 0) throw new Error('diff: the search ended without reaching both ends');

  // Backtrack from (endD, endK), re-deriving each step's choice with the
  // same rule the forward pass used, and collect the runs in reverse.
  const rev = [];
  let d = endD;
  let k = endK;
  let cx = trace[d][(k + d) / 2] - 2;
  while (d > 0) {
    const prev = trace[d - 1];
    const idx = (k + d) / 2;
    let vDown = -2;
    let vRight = -2;
    if (idx - 1 >= 0 && prev[idx - 1] !== 0) vDown = prev[idx - 1] - 2;
    if (idx < d && prev[idx] !== 0) vRight = prev[idx] - 2;
    const canRemove = vDown !== -2 && vDown + 1 < n;
    const canAdd = vRight !== -2 && vRight - k < m;
    const byDeletion = canRemove ? vDown + 1 : -2;
    const byInsertion = canAdd ? vRight : -2;
    if (byDeletion >= byInsertion) {
      const xEdit = vDown + 1;
      const snake = cx - xEdit;
      if (snake > 0) rev.push([KEEP, snake]);
      rev.push([DELETE, 1]);
      k = k - 1;
      cx = vDown;
    } else {
      const xEdit = vRight;
      const snake = cx - xEdit;
      if (snake > 0) rev.push([KEEP, snake]);
      rev.push([INSERT, 1]);
      k = k + 1;
      cx = vRight;
    }
    d--;
  }
  const firstKeep = trace[0][0] - 2 + 1;
  if (firstKeep > 0) rev.push([KEEP, firstKeep]);

  // Reverse and merge consecutive runs of the same kind.
  const runs = [];
  for (let i = rev.length - 1; i >= 0; i--) {
    const [kind, count] = rev[i];
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === kind) last[1] += count;
    else runs.push([kind, count]);
  }
  return runs;
}

/** A line as the patch writes it: op, the line, a newline, "%" when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** makefun-diff 1.0.0's answer for one case's input { old, new }. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const aLines = tokenize(input.old);
  const bLines = tokenize(input.new);
  const n = aLines.length;
  const m = bLines.length;

  // Intern lines to ids so the search compares integers.
  const ids = new Map();
  const a = new Int32Array(n);
  const b = new Int32Array(m);
  let nextId = 0;
  for (let i = 0; i < n; i++) {
    const s = aLines[i];
    let id = ids.get(s);
    if (id === undefined) { id = nextId++; ids.set(s, id); }
    a[i] = id;
  }
  for (let i = 0; i < m; i++) {
    const s = bLines[i];
    let id = ids.get(s);
    if (id === undefined) { id = nextId++; ids.set(s, id); }
    b[i] = id;
  }

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;

  const midRuns = editRuns(
    a.subarray(prefix, n - suffix), b.subarray(prefix, m - suffix),
    n - prefix - suffix, m - prefix - suffix,
  );
  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  for (const r of midRuns) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === r[0]) last[1] += r[1];
    else runs.push([r[0], r[1]]);
  }
  if (suffix > 0) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === KEEP) last[1] += suffix;
    else runs.push([KEEP, suffix]);
  }

  // The change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const [kind, count] of runs) {
    if (kind === KEEP) { o += count; p += count; continue; }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DELETE) { c.dels += count; o += count; deleted += count; }
    else { c.ins += count; p += count; inserted += count; }
  }

  // The hunks: change runs at most 6 kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 6) h.push(c);
    else hunks.push([c]);
  }

  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - 3);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(3, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', aLines[at]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', aLines[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', bLines[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', aLines[at]));
  }
  return out.join('');
}
