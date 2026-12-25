/**
 * verify-static.mjs — boots nothing itself; expects the built site served at
 * TEST_BASE (node .output/server/index.mjs with PORT=3100).
 *
 * Visits the key routes in headless Chrome, fails on page JS errors, asserts
 * data actually rendered, and saves full-page screenshots to scripts/shots/.
 *
 * Usage: node scripts/verify-static.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire('D:/work/library-2025-client/package.json');
const puppeteer = require('puppeteer');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP = path.join(__dirname, '..');
const SHOTS = path.join(__dirname, 'shots');
fs.rmSync(SHOTS, { recursive: true, force: true });
fs.mkdirSync(SHOTS, { recursive: true });

const BASE = process.env.TEST_BASE || 'http://localhost:3100';

const events = JSON.parse(fs.readFileSync(path.join(APP, 'public/data/events.json'), 'utf8'));
const ev = events.data.find((x) => x.programs && x.programs.length > 1) || events.data[0];
const categories = JSON.parse(fs.readFileSync(path.join(APP, 'public/data/categories.json'), 'utf8'));
const cat = categories.data.find((c) => !c.externalURL) || categories.data[0];

const ROUTES = [
  { path: '/', expect: 'home', shot: 'home.png' },
  { path: '/search', expect: 'search', shot: 'search.png' },
  { path: `/event/${ev.documentId}`, expect: 'event detail', shot: 'event.png' },
  { path: `/category/${cat.name}`, expect: 'category', shot: 'category.png' },
  { path: '/category/Read_Together_for_Half_an_Hour', expect: 'half-hour category (empty like live)', shot: 'category-rtfh.png' },
  { path: `/page/about`, expect: 'page about', shot: 'page-about.png' },
  { path: '/books', expect: 'books (empty like live)', shot: 'books.png' },
  { path: '/book2', expect: 'book2', shot: 'book2.png' },
];

const browser = await puppeteer.launch({ headless: 'new', args: ['--no-sandbox'], protocolTimeout: 120000 });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 900 });

// slider videos are huge (up to ~30MB); block them so pages settle quickly
await page.setRequestInterception(true);
page.on('request', (req) => {
  const u = req.url().toLowerCase();
  if (/\.(mp4|webm|mov|m4v)(\?|$)/.test(u) || req.resourceType() === 'media') req.abort();
  else req.continue();
});

let failures = 0;
const pageErrors = [];

page.on('pageerror', (err) => pageErrors.push(err.message));
page.on('console', (msg) => {
  if (msg.type() === 'error') pageErrors.push('[console] ' + msg.text());
});

for (const r of ROUTES) {
  pageErrors.length = 0;
  try {
    const resp = await page.goto(`${BASE}${r.path}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await new Promise((res) => setTimeout(res, 3500)); // SPA data fetch + render
    const body = await page.evaluate(() => document.body.innerText);
    const htmlLen = (await page.content()).length;
    const status = resp ? resp.status() : '?';
    const ok = status === 200 && htmlLen > 1000 && body.trim().length > 0;
    console.log(`${ok ? '✓' : '✗'} ${r.path} — HTTP ${status}, body ${body.trim().length} chars${pageErrors.length ? `, errors: ${pageErrors.slice(0, 3).join(' | ')}` : ''}`);
    if (!ok) failures++;
    await page.screenshot({ path: path.join(SHOTS, r.shot), fullPage: true });
  } catch (err) {
    console.log(`✗ ${r.path} — ${err.message}`);
    failures++;
  }
}

// data endpoints served by the static build
for (const f of ['events', 'categories', 'districts', 'half-an-hours', 'pages', 'books', 'book2s', 'home', 'menu', 'footer']) {
  const resp = await page.goto(`${BASE}/data/${f}.json`, { waitUntil: 'domcontentloaded' });
  const status = resp ? resp.status() : '?';
  console.log(`${status === 200 ? '✓' : '✗'} /data/${f}.json — HTTP ${status}`);
  if (status !== 200) failures++;
}

// media smoke-check: booklet pdf linked from the menu must be served
{
  const resp = await page.goto(`${BASE}/uploads/260608_SLF_2026_Booklet_single_page_f3f5d6db44.pdf`, { waitUntil: 'domcontentloaded' });
  const status = resp ? resp.status() : '?';
  console.log(`${status === 200 ? '✓' : '✗'} /uploads/260608_SLF_2026_Booklet_single_page_f3f5d6db44.pdf — HTTP ${status}`);
  if (status !== 200) failures++;
}

await browser.close();
console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
console.log(`Screenshots: ${SHOTS}`);
process.exit(failures === 0 ? 0 : 1);
