// How often would a call hit? Replays the program's own rule over real one-second prices:
// volatility from one sample a minute (EWMA), target = m x sigma x sqrt(horizon), checked once a second.
import { writeFileSync } from "node:fs";
const HOURS = Number(process.argv[2] ?? 24), HORIZON = 60, MS = [0.4, 0.5, 0.6, 0.7, 0.8, 1.0, 1.5, 2.0];
async function prices(symbol: string) {
  const out: number[] = []; let start = Date.now() - HOURS * 3600_000;
  while (out.length < HOURS * 3600) {
    const r = await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${symbol}&interval=1s&limit=1000&startTime=${start}`);
    const rows = (await r.json()) as (string | number)[][]; if (!Array.isArray(rows) || !rows.length) break;
    for (const k of rows) out.push(Number(k[4])); start = Number(rows.at(-1)![0]) + 1000;
  }
  return out;
}
const table: Record<string, Record<string, number>> = {}; let medianSigma: Record<string, number> = {};
for (const coin of ["SOL", "BTC", "ETH"]) {
  const p = await prices(`${coin}USDT`), hits = MS.map(() => 0), sig: number[] = []; let n = 0, v = 0;
  for (let i = 60, k = 0; i + HORIZON < p.length; i += 60, k++) {
    const r = Math.floor((Math.abs(p[i] - p[i - 60]) * 10_000) / p[i - 60]); v = k === 0 ? r * r : Math.floor((v * 9 + r * r) / 10);
    if (k < 10) continue;
    const sigma = Math.max(1, Math.floor(Math.sqrt(v))); sig.push(sigma);
    for (const side of [1, -1]) { n++; MS.forEach((m, j) => { const target = Math.max(3, Math.floor(m * sigma)); for (let s = 1; s <= HORIZON; s++) if (Math.trunc((side * (p[i + s] - p[i]) * 10_000) / p[i]) >= target) { hits[j]++; break; } }); }
  }
  medianSigma[coin] = sig.sort((a, b) => a - b)[sig.length >> 1];
  table[coin] = Object.fromEntries(MS.map((m, j) => [String(m), +(hits[j] / n).toFixed(3)])); console.log(coin, "samples", n, "median sigma bps", medianSigma[coin], table[coin]);
}
writeFileSync("docs/evidence/touch.json", JSON.stringify({ at: new Date().toISOString(), hours: HOURS, horizonSecs: HORIZON, source: "Binance one-second closes", medianSigmaBps: medianSigma, hitRateByMultiplier: table }, null, 2));
