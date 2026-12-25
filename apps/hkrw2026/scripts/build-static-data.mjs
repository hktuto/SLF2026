#!/usr/bin/env node
/**
 * build-static-data.mjs — one-shot Strapi → static JSON snapshot ("office 版").
 *
 * Fetches every content type from the live public Strapi API (no token needed),
 * writes the raw Strapi-shaped responses to public/data/*.json, and downloads
 * every referenced /uploads/ media file into public/uploads/.
 *
 * The frontend reads these files at runtime via the useStrapi shim
 * (composables/strapi.ts) — no Strapi server is needed anymore.
 *
 * Re-runnable: wipes & regenerates public/data/ and public/uploads/.
 *
 * Usage: node scripts/build-static-data.mjs
 *        STRAPI_BASE=https://... node scripts/build-static-data.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP = path.join(__dirname, '..');
const DATA_DIR = path.join(APP, 'public', 'data');
const UPLOADS_DIR = path.join(APP, 'public', 'uploads');

const BASE = (
  process.env.STRAPI_BASE ||
  process.env.STRAPI_URL ||
  'https://slf2026-admin.readingpromotion.gov.hk'
).replace(/\/+$/, '');

// Content types to snapshot. `populate` mirrors the deepest populate the
// frontend ever requests for that type, so one dump satisfies every call.
// `optional: true` = a 404 (unpublished / no public permission) is not fatal;
// no file is written and the frontend shim behaves like the live 404.
const TYPES = [
  { endpoint: 'events', file: 'events', populate: { photos: { populate: '*' }, programs: { populate: '*' }, categories: { populate: '*' }, slides: { populate: '*' }, tab: { populate: '*' } } },
  { endpoint: 'categories', file: 'categories', populate: { events: { populate: '*' }, feature: { populate: '*' } } },
  { endpoint: 'districts', file: 'districts', populate: '*' },
  { endpoint: 'half-an-hours', file: 'half-an-hours', populate: { district: { populate: '*' }, images: { populate: '*' } } },
  { endpoint: 'pages', file: 'pages', populate: '*' },
  { endpoint: 'books', file: 'books', populate: { thumbnail: { populate: '*' } } },
  { endpoint: 'book2s', file: 'book2s', populate: { cover: { populate: '*' } } },
  { endpoint: 'home', file: 'home', populate: { Slider: { populate: '*' }, menu: { populate: { subMenu: { populate: '*' } } } } },
  { endpoint: 'menu', file: 'menu', populate: { logo: { populate: '*' }, item: { populate: '*' } } },
  { endpoint: 'footer', file: 'footer', populate: '*' },
  { endpoint: 'popup', file: 'popup', populate: '*', optional: true },
  { endpoint: 'book-page', file: 'book-page', populate: { slides: { populate: '*' } }, optional: true },
];

// --- populate query params (Strapi bracket syntax) -------------------------
function populateParams(populate, prefix = 'populate') {
  const out = [];
  if (populate === '*' || typeof populate === 'string') {
    out.push([prefix, populate]);
    return out;
  }
  for (const [k, v] of Object.entries(populate)) {
    if (v && typeof v === 'object') out.push(...populateParams(v, `${prefix}[${k}]`));
    else out.push([`${prefix}[${k}]`, String(v)]);
  }
  return out;
}

// --- media collection ------------------------------------------------------
const mediaSet = new Set(); // path under /uploads (URL-decoded), e.g. "demo_xxx.jpg"
const UPLOADS_RE = /\/uploads\/[A-Za-z0-9._\-/%]+/g;
const DO_RE = /(?:https?:\/\/)?(?:[A-Za-z0-9.-]*\.)?digitaloceanspaces\.com\/([A-Za-z0-9._\-/%]+)/g;

// legacy admin hosts seen inside markdown/URL fields (see utils/helpers.ts
// replaceMarkdownContent) — normalized to the live base before rewriting
const LEGACY_BASES = ['http://47.242.219.240:1338', 'https://slf.readingpromotion.gov.hk'];

function collectAndRewrite(value) {
  if (typeof value === 'string') {
    let out = value;
    for (const legacy of LEGACY_BASES) {
      out = out.split(legacy).join(BASE);
    }
    // normalize own-host absolute media URLs to relative
    out = out.replace(new RegExp(`${BASE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/uploads/`, 'g'), '/uploads/');
    // DigitalOcean Spaces URLs → local /uploads/ (same handling as the 2025 static site)
    out = out.replace(DO_RE, (_m, p) => {
      const decoded = decodeURIComponent(p.split('/').pop() || p);
      mediaSet.add(decoded);
      return `/uploads/${decoded}`;
    });
    for (const m of out.matchAll(UPLOADS_RE)) {
      mediaSet.add(decodeURIComponent(m[0].replace('/uploads/', '')));
    }
    return out;
  }
  if (Array.isArray(value)) return value.map(collectAndRewrite);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = collectAndRewrite(v);
    return out;
  }
  return value;
}

// --- fetching ---------------------------------------------------------------
async function fetchType({ endpoint, populate }) {
  const all = [];
  const limit = 100;
  for (let page = 1; ; page++) {
    const params = new URLSearchParams([
      ...populateParams(populate),
      ['pagination[page]', String(page)],
      ['pagination[pageSize]', String(limit)],
    ]);
    const res = await fetch(`${BASE}/api/${endpoint}?${params}`);
    if (!res.ok) throw new Error(`${endpoint}: HTTP ${res.status}`);
    const json = await res.json();
    if (json.error) throw new Error(`${endpoint}: ${json.error.message}`);
    const batch = Array.isArray(json.data) ? json.data : null;
    if (!batch) return json; // single type
    all.push(...batch);
    const total = json.meta?.pagination?.total ?? all.length;
    console.log(`  ${endpoint}: ${all.length}/${total}`);
    if (all.length >= total || batch.length === 0) break;
    if (page > 200) throw new Error(`${endpoint}: too many pages, aborting`);
  }
  return { data: all, meta: { pagination: { page: 1, pageSize: limit, pageCount: 1, total: all.length } } };
}

// --- main --------------------------------------------------------------------
async function main() {
  console.log(`Strapi base: ${BASE}`);
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.rmSync(UPLOADS_DIR, { recursive: true, force: true });
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });

  for (const type of TYPES) {
    console.log(`Fetching ${type.endpoint} ...`);
    try {
      const json = await fetchType(type);
      const cleaned = collectAndRewrite(json);
      fs.writeFileSync(path.join(DATA_DIR, `${type.file}.json`), JSON.stringify(cleaned));
      const n = Array.isArray(cleaned.data) ? cleaned.data.length : 'single';
      console.log(`  ✓ wrote data/${type.file}.json (${n})`);
    } catch (err) {
      if (type.optional && /HTTP 40[34]/.test(String(err.message))) {
        console.log(`  - ${type.endpoint}: ${err.message} (optional, skipped — frontend behaves like live)`);
        continue;
      }
      throw err;
    }
  }

  // --- download media --------------------------------------------------------
  console.log(`\nDownloading ${mediaSet.size} media files ...`);
  let ok = 0;
  const failed = [];
  let i = 0;
  for (const name of [...mediaSet].sort()) {
    i++;
    const dest = path.join(UPLOADS_DIR, name);
    if (!dest.startsWith(UPLOADS_DIR)) { failed.push([name, 'path traversal']); continue; }
    try {
      const res = await fetch(`${BASE}/uploads/${encodeURIComponent(name)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
      ok++;
      if (i % 25 === 0) console.log(`  ${ok}/${mediaSet.size}`);
    } catch (err) {
      failed.push([name, err.message]);
    }
  }
  console.log(`  ✓ downloaded ${ok}/${mediaSet.size}`);
  if (failed.length) {
    console.log(`  ✗ failed ${failed.length}:`);
    for (const [name, msg] of failed.slice(0, 30)) console.log(`    ${name}: ${msg}`);
    fs.writeFileSync(path.join(APP, 'scripts', 'static-data-failed-media.txt'), failed.map(([n, m]) => `${n}\t${m}`).join('\n') + '\n');
  }

  const size = (dir) => { const r = (d) => fs.readdirSync(d).reduce((s, f) => { const p = path.join(d, f); return s + (fs.statSync(p).isDirectory() ? r(p) : fs.statSync(p).size); }, 0); return (r(dir) / 1024 / 1024).toFixed(1); };
  console.log(`\nDone. public/data: ${fs.readdirSync(DATA_DIR).join(', ')}`);
  console.log(`public/uploads: ${fs.readdirSync(UPLOADS_DIR).length} files, ${size(UPLOADS_DIR)} MB`);
}

main().catch((err) => { console.error(err); process.exit(1); });
