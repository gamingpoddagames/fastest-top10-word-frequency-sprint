// Fast exact top-10 word frequency counter for the make.fun Node sprint.
// Runs as `node main.ts` on Node 22+. Reads the single input file provided by
// the grader, counts words by scanning raw bytes, and writes the ten highest
// counts to the matching output file, ordered by count descending then word
// ascending.
//
// The counter is an open-addressed hash table over byte ranges of the input.
// It hashes as it scans, so repeated words never allocate a string, and it
// verifies hits with the original bytes: deliberately colliding 32-bit keys
// are still counted correctly.

import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const MOUNT_INPUT_DIR = '/input';
const MOUNT_OUTPUT_DIR = '/output';

function chooseInput() {
  // The grader may mount /input directly or pass MAKEFUN_INPUT_DIR instead.
  // INPUT_FILE keeps the public local command usable off the grader.
  const dirs = [process.env.MAKEFUN_INPUT_DIR, MOUNT_INPUT_DIR].filter(Boolean);
  for (const dir of dirs) {
    try {
      const names = readdirSync(dir).filter((n) => n.endsWith('.in')).sort();
      if (names.length > 0) {
        const name = names[0];
        return { id: name.slice(0, -3), path: join(dir, name) };
      }
    } catch {
      // This source of input is unavailable.
    }
  }
  const local = process.env.INPUT_FILE;
  if (local) {
    const base = local.split(/[\\/]/).pop() ?? 'local.in';
    return { id: base.endsWith('.in') ? base.slice(0, -3) : 'local', path: local };
  }
  throw new Error('no input file found and INPUT_FILE is unset');
}

function makeTable(capacity) {
  return {
    capacity,
    mask: capacity - 1,
    hashes: new Int32Array(capacity),
    starts: new Int32Array(capacity),
    lengths: new Int32Array(capacity),
    counts: new Int32Array(capacity),
    size: 0,
  };
}

function sameWord(buf, a, length, b) {
  for (let k = 0; k < length; k++) if (buf[a + k] !== buf[b + k]) return false;
  return true;
}

function insert(table, buf, hash, start, length, count = 1) {
  let slot = hash & table.mask;
  for (;;) {
    const occupied = table.counts[slot] !== 0;
    if (!occupied) {
      table.hashes[slot] = hash;
      table.starts[slot] = start;
      table.lengths[slot] = length;
      table.counts[slot] = count;
      table.size++;
      return;
    }
    if (table.hashes[slot] === hash && table.lengths[slot] === length &&
        sameWord(buf, table.starts[slot], length, start)) {
      table.counts[slot] += count;
      return;
    }
    slot = (slot + 1) & table.mask;
  }
}

function grow(table, buf) {
  const next = makeTable(table.capacity * 2);
  for (let s = 0; s < table.capacity; s++) {
    if (table.counts[s] !== 0) {
      insert(next, buf, table.hashes[s], table.starts[s], table.lengths[s], table.counts[s]);
    }
  }
  return next;
}

function countWords(buf) {
  // Start below the worst described distinct-word count and grow before the
  // table reaches half capacity, keeping linear-probe chains short.
  let cap = 256;
  const guess = (buf.length / 24) | 0;
  while (cap < guess) cap *= 2;
  let table = makeTable(cap);
  const n = buf.length;
  let i = 0;
  while (i < n) {
    while (i < n) {
      const c = buf[i];
      if (c >= 97 && c <= 122) break;
      i++;
    }
    if (i >= n) break;
    const start = i;
    let hash = 2166136261;
    while (i < n) {
      const c = buf[i];
      if (c < 97 || c > 122) break;
      hash = Math.imul(hash ^ c, 16777619);
      i++;
    }
    const length = i - start;
    if (table.size * 2 >= table.capacity) table = grow(table, buf);
    insert(table, buf, hash, start, length);
  }
  return table;
}

function compareWords(buf, a, b) {
  if (a.count !== b.count) return b.count - a.count;
  const n = a.length < b.length ? a.length : b.length;
  for (let k = 0; k < n; k++) {
    const x = buf[a.start + k];
    const y = buf[b.start + k];
    if (x !== y) return x - y;
  }
  return a.length - b.length;
}

function topTen(table, buf) {
  // Keep only the best ten candidates: O(10) per slot instead of sorting all
  // distinct words. The tenth candidate is the worst under count/byte order.
  const best = [];
  for (let s = 0; s < table.capacity; s++) {
    if (table.counts[s] === 0) continue;
    const item = { start: table.starts[s], length: table.lengths[s], count: table.counts[s] };
    if (best.length < 10) {
      best.push(item);
      best.sort((a, b) => compareWords(buf, a, b));
      continue;
    }
    if (compareWords(buf, item, best[9]) >= 0) continue;
    best[9] = item;
    for (let k = 8; k >= 0; k--) {
      if (compareWords(buf, best[k], best[k + 1]) <= 0) break;
      const t = best[k]; best[k] = best[k + 1]; best[k + 1] = t;
    }
  }
  const lines = [];
  for (let k = 0; k < best.length; k++) {
    const item = best[k];
    const word = Buffer.from(buf.buffer, buf.byteOffset + item.start, item.length).toString('latin1');
    lines.push(`${word} ${item.count}\n`);
  }
  return lines;
}

const { id, path } = chooseInput();
const bytes = readFileSync(path);
const out = topTen(countWords(bytes), bytes).join('');

const outputDirs = [process.env.MAKEFUN_OUTPUT_DIR, MOUNT_OUTPUT_DIR, process.env.OUTPUT_DIR]
  .filter(Boolean);
let written = false;
for (const dir of outputDirs) {
  try {
    writeFileSync(join(dir, `${id}.out`), out);
    written = true;
    break;
  } catch {
    // Try the next output location.
  }
}
if (!written) {
  // Local public-sample fallback: the brief's checker reads stdout.
  process.stdout.write(out);
}
