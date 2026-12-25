#!/usr/bin/env node
/**
 * pull-media.mjs — download every /uploads/ media file referenced by the
 * frozen data snapshot into apps/hkrw2026/public/uploads/.
 *
 * The repo does NOT carry media files (frontend public/uploads is gitignored,
 * same as the live deployment where backend and frontend share a machine and
 * public/uploads is copied over after deploy). Run this once after clone /
 * before serving the static build.
 *
 * - Scans public/data/*.json for /uploads/... paths (recursive string scan)
 * - Downloads from MEDIA_BASE (default https://slf2026-admin.readingpromotion.gov.hk)
 * - Validates Content-Length == actual byte size per file; retries 3x on mismatch
 * - Skips files already present with the correct size
 * - Concurrency 5; supports --dry-run
 *
 * Usage: node scripts/pull-media.mjs [--dry-run]
 *        MEDIA_BASE=https://... node scripts/pull-media.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP = path.join(__dirname, '..');
const DATA_DIR = path.join(APP, 'public', 'data');
const UPLOADS_DIR = path.join(APP, 'public', 'uploads');

const BASE = (
  process.env.MEDIA_BASE ||
  process.env.STRAPI_BASE ||
  'https://slf2026-admin.readingpromotion.gov.hk'
).replace(/\/+$/, '');
const DRY_RUN = process.argv.includes('--dry-run');
const CONCURRENCY = 5;
const RETRIES = 3;

// --- collect /uploads/ paths from the data snapshot -------------------------
const UPLOADS_RE = /\/uploads\/[A-Za-z0-9._\-/%]+/g;

function collectFromValue(value, out) {
  if (typeof value === 'string') {
    for (const m of value.matchAll(UPLOADS_RE)) {
      out.add(decodeURIComponent(m[0].replace(/^.*\/uploads\//, '')));
    }
  } else if (Array.isArray(value)) {
    for (const v of value) collectFromValue(v, out);
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value)) collectFromValue(v, out);
  }
}

function collectMediaNames() {
  if (!fs.existsSync(DATA_DIR)) {
    throw new Error(`public/data not found — run scripts/build-static-data.mjs first`);
  }
  const names = new Set();
  for (const f of fs.readdirSync(DATA_DIR).filter((f) => f.endsWith('.json'))) {
    const json = JSON.parse(fs.readFileSync(path.join(DATA_DIR, f), 'utf8'));
    collectFromValue(json, names);
  }
  return [...names].sort();
}

// --- download one file with size validation ---------------------------------
async function downloadOne(name) {
  const dest = path.join(UPLOADS_DIR, name);
  if (!dest.startsWith(UPLOADS_DIR)) throw new Error('path traversal');
  const url = `${BASE}/uploads/${encodeURIComponent(name)}`;

  let lastErr;
  for (let attempt = 1; attempt <= RETRIES; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      const declared = res.headers.get('content-length');
      if (declared != null && Number(declared) !== buf.length) {
        throw new Error(`truncated: Content-Length ${declared} != received ${buf.length}`);
      }
      fs.writeFileSync(dest, buf);
      return buf.length;
    } catch (err) {
      lastErr = err;
      if (attempt < RETRIES) await new Promise((r) => setTimeout(r, attempt * 1000));
    }
  }
  throw lastErr;
}

// --- main --------------------------------------------------------------------
async function main() {
  console.log(`Media base: ${BASE}${DRY_RUN ? '  (dry-run)' : ''}`);
  const names = collectMediaNames();
  console.log(`Found ${names.length} media files referenced in public/data/*.json\n`);
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });

  // classify: already present with correct size?
  const todo = [];
  let skipped = 0;
  const heads = await Promise.all(
    names.map(async (name) => {
      let remoteSize = null;
      try {
        const r = await fetch(`${BASE}/uploads/${encodeURIComponent(name)}`, { method: 'HEAD' });
        if (r.ok) remoteSize = r.headers.get('content-length') != null ? Number(r.headers.get('content-length')) : null;
      } catch { /* treated as needing download */ }
      return [name, remoteSize];
    }),
  );
  for (const [name, remoteSize] of heads) {
    const local = path.join(UPLOADS_DIR, name);
    if (fs.existsSync(local)) {
      const size = fs.statSync(local).size;
      if (remoteSize == null || size === remoteSize) {
        skipped++;
        continue;
      }
    }
    todo.push([name, remoteSize]);
  }
  console.log(`Already present & size-correct: ${skipped}`);
  console.log(`To download: ${todo.length}\n`);

  if (DRY_RUN) {
    for (const [name] of todo) console.log(`  would download: ${name}`);
    console.log(`\nDry-run done. ${todo.length} file(s) would be downloaded.`);
    return;
  }

  let ok = 0;
  let bytes = 0;
  const failed = [];
  let idx = 0;
  async function worker() {
    while (idx < todo.length) {
      const [name] = todo[idx++];
      try {
        const size = await downloadOne(name);
        ok++;
        bytes += size;
        if (ok % 25 === 0) console.log(`  ${ok}/${todo.length}`);
      } catch (err) {
        failed.push([name, err.message]);
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  const mb = (bytes / 1024 / 1024).toFixed(1);
  console.log(`\nSummary: ${names.length} referenced | ${skipped} skipped (already correct) | ${ok} downloaded (${mb} MB) | ${failed.length} failed`);
  if (failed.length) {
    console.log('Failed files:');
    for (const [name, msg] of failed) console.log(`  ${name}: ${msg}`);
    process.exitCode = 1;
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
