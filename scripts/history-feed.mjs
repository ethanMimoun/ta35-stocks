// The history feed: how much each share and index moved over a week, a
// month, 3 months and a year, from daily closing prices (Yahoo Finance).
// The sheet's GOOGLEFINANCE historical cells are withheld by Google outside
// the editor now and then; this is the source that doesn't depend on them.
// Usage: node scripts/history-feed.mjs <out-dir>   (writes <out-dir>/history.json)
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';

const OUT = process.argv[2] || 'out';
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const setOf = name => {
  const m = html.match(new RegExp(`const ${name} = new Set\\(\\[([\\s\\S]*?)\\]\\)`));
  if (!m) throw new Error('no ' + name + ' in index.html');
  return [...m[1].matchAll(/'([A-Z0-9]+)'/g)].map(x => x[1]);
};
const SHARES = [...new Set([...setOf('TA35_IDS'), ...setOf('TA90_IDS')])];
const ALIAS = { CYBR: ['CYBR.TA', 'PANW.TA'] };
const INDICES = { '35': ['TA35.TA', '^TA35.TA'], all: ['^TA125.TA', 'TA125.TA'], '90': ['^TA90.TA', 'TA90.TA'] };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
async function chart(sym) {
  for (const host of ['query1', 'query2']) for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=2y&interval=1d`, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
      if (res.status === 404) return null;
      if (!res.ok) { await sleep(1500 * (attempt + 1)); continue; }
      const r = (await res.json())?.chart?.result?.[0];
      if (!r || !r.timestamp) return null;
      const close = r.indicators?.quote?.[0]?.close || [];
      const pts = r.timestamp.map((t, i) => [t * 1000, close[i]]).filter(p => typeof p[1] === 'number' && p[1] > 0);
      return pts.length > 5 ? pts : null;
    } catch (e) { await sleep(1500 * (attempt + 1)); }
  }
  return null;
}
const closeAt = (pts, t) => { let v = null; for (const [ts, c] of pts) { if (ts <= t) v = c; else break; } return v; };
function periods(pts) {
  const [lastT, last] = pts[pts.length - 1], d = new Date(lastT);
  const back = (months, days) => { const x = new Date(d); if (months) x.setUTCMonth(x.getUTCMonth() - months); if (days) x.setUTCDate(x.getUTCDate() - days); return x.getTime() + 12 * 3600e3; };
  const ch = t => { const c = closeAt(pts, t); if (!c) return null; const v = last / c - 1; return isFinite(v) && Math.abs(v) < 20 ? Math.round(v * 1e5) / 1e5 : null; };
  return { w: ch(back(0, 7)), m: ch(back(1)), q: ch(back(3)), y: ch(back(12)), d: d.toISOString().slice(0, 10) };
}
async function one(cands) { for (const s of cands) { const pts = await chart(s); if (pts) return { sym: s, ...periods(pts) }; } return null; }
const stocks = {}, missing = [], queue = SHARES.slice();
await Promise.all(Array.from({ length: 4 }, async () => {
  while (queue.length) {
    const id = queue.shift(), r = await one(ALIAS[id] || [id + '.TA']);
    if (r) { const { sym, ...rest } = r; stocks[id] = rest; } else missing.push(id);
    await sleep(250);
  }
}));
const indices = {};
for (const [k, cands] of Object.entries(INDICES)) { const r = await one(cands); if (r) { const { sym, ...rest } = r; indices[k] = rest; } }
const got = Object.keys(stocks).length;
console.log(`shares: ${got}/${SHARES.length}, indices: ${Object.keys(indices).join(',') || 'none'}, missing: ${missing.join(',') || 'none'}`);
if (got < SHARES.length * 0.6) { console.error('too few shares, not publishing'); process.exit(1); }
mkdirSync(OUT, { recursive: true });
writeFileSync(`${OUT}/history.json`, JSON.stringify({ v: 1, at: new Date().toISOString(), src: 'yahoo', stocks, indices, missing: missing.sort() }));
