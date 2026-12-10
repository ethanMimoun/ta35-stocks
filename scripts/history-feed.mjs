// The history feed: how much each share and index moved over a week, a
// month, 3 months and a year. The app reads it where the sheet has none.
//
// Why: the sheet computes the periods with GOOGLEFINANCE's historical form,
// and Google withholds historical data from the published sheet now and
// then (the cell comes out "#N/A" or empty, sometimes for hours). This job
// runs on GitHub several times a day and keeps the last good value of every
// period on the server, so a device that has never seen them gets them too.
//
// Sources, per value: (1) the published sheet itself, read a few times until
// its period cells are in; (2) Yahoo Finance's daily closes, best effort;
// (3) the job's own record of daily prices (closes.json), once it covers the
// period. A value kept from an earlier run is used for up to 10 days.
//
// Usage: node scripts/history-feed.mjs <out-dir>
// Writes <out-dir>/history.json (read by the app) and <out-dir>/closes.json.
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';

const OUT = process.argv[2] || 'out';
const RAW = 'https://raw.githubusercontent.com/ethanMimoun/ta35-stocks/data/';
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const setOf = name => {
  const m = html.match(new RegExp(`const ${name} = new Set\\(\\[([\\s\\S]*?)\\]\\)`));
  if (!m) throw new Error('no ' + name + ' in index.html');
  return [...m[1].matchAll(/'([A-Z0-9]+)'/g)].map(x => x[1]);
};
const SHARES = [...new Set([...setOf('TA35_IDS'), ...setOf('TA90_IDS')])];
const SHEET_URL = (html.match(/const SHEET_URL = '([^']+)'/) || [])[1];
const KEYS = ['w', 'm', 'q', 'y'];
const MAX_AGE = 10 * 864e5;
const now = Date.now(), today = new Date(now).toISOString().slice(0, 10);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ok = v => typeof v === 'number' && isFinite(v) && Math.abs(v) < 20;
const diag = { sheet: [], yahoo: { ok: 0, fail: 0, status: {} }, own: 0 };

async function getText(url, ms = 20000) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
  try { const r = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (history-feed)' } }); return r.ok ? await r.text() : null; }
  catch (e) { return null; } finally { clearTimeout(t); }
}
async function getJSON(url) { const t = await getText(url); try { return t ? JSON.parse(t) : null; } catch (e) { return null; } }

// ---- what the last run kept
const prev = (await getJSON(RAW + 'history.json?' + now)) || { stocks: {}, indices: {} };
const closes = (await getJSON(RAW + 'closes.json?' + now)) || {};

// ---- (1) the sheet, as the app reads it
function csvLine(line) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
    else if (ch === ',' && !q) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur); return out;
}
function pct(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s || /N\/A|#|Loading|טעינה|^[-—]$/i.test(s)) return null;
  const n = parseFloat(s.replace(/[₪%,\s]/g, ''));
  if (!isFinite(n)) return null;
  return s.includes('%') || Math.abs(n) >= 1 ? n / 100 : n;
}
function readSheet(text) {
  const lines = text.split('\n'), res = { stocks: {}, indices: {}, prices: {} };
  const head = csvLine(lines[1] || '').slice(0, 12);
  const col = (test, dflt) => { const i = head.findIndex(test); return i >= 7 ? i : dflt; };
  const C = { w: col(h => h.includes('שבוע'), 7), m: col(h => h.includes('חודש') && !h.includes('שלושה'), 8), q: col(h => h.includes('שלושה'), 9), y: col(h => h.includes('שנה'), 10) };
  const IX = { 'TLV:142': '35', 'TLV:137': 'all', 'TLV:143': '90' };
  lines.forEach((l, i) => {
    if (i < 2) return;
    const c = csvLine(l);
    const id = (c[2] || '').includes('TLV:') ? c[2].replace('TLV:', '').trim() : '';
    if (id) {
      const e = {}; KEYS.forEach(k => { const v = pct(c[C[k]]); if (ok(v)) e[k] = v; });
      res.stocks[id] = e;
      const price = parseFloat(String(c[3] || '').replace(/[₪,\s]/g, ''));
      if (price > 0) res.prices[id] = price;
    }
    const ix = IX[(c[13] || '').trim()];
    if (ix) { const e = {}; KEYS.forEach((k, j) => { const v = pct(c[16 + j]); if (ok(v)) e[k] = v; }); res.indices[ix] = e; }
  });
  return res;
}
let sheet = { stocks: {}, indices: {}, prices: {} };
if (SHEET_URL) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const text = await getText(SHEET_URL + '&t=' + Date.now(), 30000);
    if (!text || !/TLV:/.test(text)) { diag.sheet.push('no answer'); await sleep(20000); continue; }
    const r = readSheet(text);
    // keep the best of the tries, value by value
    Object.entries(r.stocks).forEach(([id, e]) => { sheet.stocks[id] = Object.assign(sheet.stocks[id] || {}, e); });
    Object.entries(r.indices).forEach(([k, e]) => { sheet.indices[k] = Object.assign(sheet.indices[k] || {}, e); });
    Object.assign(sheet.prices, r.prices);
    const cells = Object.values(sheet.stocks).reduce((t, e) => t + Object.keys(e).length, 0), all = Object.keys(sheet.stocks).length * 4;
    diag.sheet.push(`${cells}/${all}`);
    if (all && cells >= all * 0.95) break;
    await sleep(20000);
  }
}
// today's prices, for the job's own history (about 14 months of it)
if (Object.keys(sheet.prices).length > 30) closes[today] = sheet.prices;
Object.keys(closes).sort().slice(0, -430).forEach(d => delete closes[d]);

// ---- (2) Yahoo, for what is still missing (quick, best effort)
async function yahoo(sym) {
  for (const host of ['query1', 'query2']) {
    try {
      const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 10000);
      const res = await fetch(`https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=2y&interval=1d`,
        { signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36', Accept: 'application/json' } });
      clearTimeout(t);
      diag.yahoo.status[res.status] = (diag.yahoo.status[res.status] || 0) + 1;
      if (!res.ok) continue;
      const r = (await res.json())?.chart?.result?.[0];
      const cl = r?.indicators?.quote?.[0]?.close || [];
      const pts = (r?.timestamp || []).map((t, i) => [t * 1000, cl[i]]).filter(p => typeof p[1] === 'number' && p[1] > 0);
      if (pts.length > 5) return pts;
    } catch (e) { diag.yahoo.status.error = (diag.yahoo.status.error || 0) + 1; }
  }
  return null;
}
function fromPoints(pts) {
  const at = t => { let v = null; for (const [ts, c] of pts) { if (ts <= t) v = c; else break; } return v; };
  const [lastT, last] = pts[pts.length - 1], d = new Date(lastT);
  const back = (mo, days) => { const x = new Date(d); if (mo) x.setUTCMonth(x.getUTCMonth() - mo); if (days) x.setUTCDate(x.getUTCDate() - days); return x.getTime() + 12 * 3600e3; };
  const ch = t => { const c = at(t); const v = c ? last / c - 1 : null; return ok(v) ? Math.round(v * 1e5) / 1e5 : undefined; };
  return { w: ch(back(0, 7)), m: ch(back(1)), q: ch(back(3)), y: ch(back(12)) };
}
const need = SHARES.filter(id => KEYS.some(k => !ok((sheet.stocks[id] || {})[k])));
const deadline = Date.now() + 3 * 60e3;
let blocked = 0;
const queue = need.slice();
await Promise.all(Array.from({ length: 6 }, async () => {
  while (queue.length && Date.now() < deadline && blocked < 12) {
    const id = queue.shift();
    const pts = await yahoo(id === 'CYBR' ? 'PANW.TA' : id + '.TA');
    if (!pts) { diag.yahoo.fail++; blocked++; continue; }
    blocked = 0; diag.yahoo.ok++;
    const y = fromPoints(pts), e = sheet.stocks[id] || (sheet.stocks[id] = {});
    KEYS.forEach(k => { if (!ok(e[k]) && ok(y[k])) e[k] = y[k]; });
  }
}));

// ---- (3) the job's own record of prices
const days = Object.keys(closes).sort();
if (days.length > 6) {
  SHARES.forEach(id => {
    const pts = days.map(d => [Date.parse(d + 'T15:00:00Z'), (closes[d] || {})[id]]).filter(p => p[1] > 0);
    if (pts.length < 6) return;
    const o = fromPoints(pts), e = sheet.stocks[id] || (sheet.stocks[id] = {});
    // only a period the record really covers
    const span = (pts[pts.length - 1][0] - pts[0][0]) / 864e5;
    const covers = { w: 7, m: 30, q: 91, y: 365 };
    KEYS.forEach(k => { if (!ok(e[k]) && ok(o[k]) && span >= covers[k]) { e[k] = o[k]; diag.own++; } });
  });
}

// ---- merge with what was kept: a new value replaces, a missing one keeps the old for up to 10 days
function merge(fresh, old) {
  const out = {};
  KEYS.forEach(k => {
    if (ok(fresh[k])) { out[k] = Math.round(fresh[k] * 1e5) / 1e5; out[k + 't'] = now; }
    else if (old && ok(old[k]) && now - (old[k + 't'] || 0) < MAX_AGE) { out[k] = old[k]; out[k + 't'] = old[k + 't']; }
  });
  return out;
}
const stocks = {}, indices = {};
SHARES.forEach(id => { const e = merge(sheet.stocks[id] || {}, (prev.stocks || {})[id]); if (Object.keys(e).length) stocks[id] = e; });
['35', 'all', '90'].forEach(k => { const e = merge(sheet.indices[k] || {}, (prev.indices || {})[k]); if (Object.keys(e).length) indices[k] = e; });

const full = Object.values(stocks).filter(e => KEYS.every(k => ok(e[k]))).length;
diag.shares = `${full}/${SHARES.length} complete`;
console.log(JSON.stringify(diag));
mkdirSync(OUT, { recursive: true });
writeFileSync(`${OUT}/history.json`, JSON.stringify({ v: 2, at: new Date(now).toISOString(), stocks, indices, diag }));
writeFileSync(`${OUT}/closes.json`, JSON.stringify(closes));
if (!Object.keys(stocks).length) { console.error('nothing to publish'); process.exit(1); }
